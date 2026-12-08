import dotenv from 'dotenv';
import {Router} from 'express';
import fs from 'fs';
import nodemailer from 'nodemailer';
import path from 'path';
import {
  addAuditLog,
  flushPostgresWrites,
  getDb,
  getStorageStatus,
  initDb,
  persist,
  replaceDb,
  setAuditPruneCutoff,
  syncRequestContextAfterReconnect,
  uid,
} from '../db/store.ts';
import {isAlertVisibleForPermissions} from '../../src/lib/alertAccess.ts';
import {
  type AuthedRequest,
  getUserAllowedBranchIds,
  hasAllBranchAccess,
  parseClientMeta,
  requireAuth,
  requirePermission,
} from '../middleware/auth.ts';
import {evaluateExpiryAndOverstockAlerts} from '../services/inventoryService.ts';
import {isAlertInBranchScope} from './system.routes.ts';

export const adminRouter = Router();

// ==================== BRANCHES ====================

adminRouter.post('/branches', requireAuth, requirePermission('settings', 'update'), (req: AuthedRequest, res) => {
  const {name, code, location, phone, isMain} = req.body;
  if (!name || !code) {
    res.status(400).json({error: 'Branch name and code are required'});
    return;
  }
  const db = getDb();
  const branch = {
    id: uid('branch'),
    name: String(name).trim(),
    code: String(code).trim().toUpperCase(),
    location: String(location || ''),
    phone: String(phone || ''),
    isMain: Boolean(isMain),
    status: 'ACTIVE' as const,
    createdAt: new Date().toISOString(),
    deletedAt: null,
  };
  db.branches.push(branch);
  addAuditLog({
    eventName: 'Branch Created',
    description: `Added store branch "${branch.name}" (${branch.code}) at ${branch.location || 'N/A'}.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Branch Created',
    impactedEntity: branch.name,
    module: 'Settings',
    ...parseClientMeta(req),
  });
  persist();
  res.status(201).json(branch);
});

adminRouter.put('/branches/:id', requireAuth, requirePermission('settings', 'update'), (req: AuthedRequest, res) => {
  const db = getDb();
  const branch = db.branches.find((b) => b.id === req.params.id && !b.deletedAt);
  if (!branch) {
    res.status(404).json({error: 'Branch not found'});
    return;
  }
  const {name, code, location, phone, status} = req.body;
  if (name !== undefined && !String(name).trim()) {
    res.status(400).json({error: 'Branch name cannot be empty'});
    return;
  }
  if (code !== undefined && !String(code).trim()) {
    res.status(400).json({error: 'Branch code cannot be empty'});
    return;
  }
  const nextCode = code ? String(code).trim().toUpperCase() : branch.code;
  if (
    nextCode !== branch.code &&
    db.branches.some((b) => b.id !== branch.id && !b.deletedAt && b.code === nextCode)
  ) {
    res.status(409).json({error: `Branch code "${nextCode}" is already in use`});
    return;
  }

  const changes: string[] = [];
  if (name && String(name).trim() !== branch.name) {
    changes.push(`Name: "${branch.name}" → "${String(name).trim()}"`);
    branch.name = String(name).trim();
  }
  if (nextCode !== branch.code) {
    changes.push(`Code: "${branch.code}" → "${nextCode}"`);
    branch.code = nextCode;
  }
  if (location !== undefined && String(location) !== branch.location) {
    changes.push(`Location: "${branch.location}" → "${String(location)}"`);
    branch.location = String(location);
  }
  if (phone !== undefined && String(phone) !== branch.phone) {
    changes.push(`Phone: "${branch.phone}" → "${String(phone)}"`);
    branch.phone = String(phone);
  }
  if (status && status !== branch.status) {
    changes.push(`Status: ${branch.status} → ${status}`);
    branch.status = status;
  }

  addAuditLog({
    eventName: 'Branch Updated',
    description:
      changes.length > 0
        ? `Updated branch "${branch.name}" (${branch.code}): ${changes.join('; ')}.`
        : `Saved branch "${branch.name}" (${branch.code}) with no field changes.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Branch Store Updated',
    impactedEntity: branch.name,
    module: 'Settings',
    ...parseClientMeta(req),
  });
  persist();
  res.json(branch);
});

adminRouter.delete('/branches/:id', requireAuth, requirePermission('settings', 'update'), (req: AuthedRequest, res) => {
  const db = getDb();
  const branch = db.branches.find((b) => b.id === req.params.id && !b.deletedAt);
  if (!branch) {
    res.status(404).json({error: 'Branch not found'});
    return;
  }
  if (branch.isMain) {
    res.status(400).json({error: 'Main warehouse branch cannot be deleted'});
    return;
  }
  branch.deletedAt = new Date().toISOString();
  addAuditLog({
    eventName: 'Branch Deleted',
    description: `Archived branch "${branch.name}" (${branch.code}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Branch Archived',
    impactedEntity: branch.name,
    module: 'Settings',
    ...parseClientMeta(req),
  });
  persist();
  res.json({success: true});
});

// ==================== ALERTS & AUDIT LOGS ====================

adminRouter.patch('/alerts/:id/read', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const alert = db.alerts.find((a) => a.id === req.params.id);
  if (alert) {
    const perms = req.authPermissions;
    const hasFullDashboard = Boolean(
      perms?.modules?.dashboard?.view &&
        perms?.modules?.dashboard?.create &&
        perms?.modules?.dashboard?.update &&
        perms?.modules?.dashboard?.delete &&
        perms?.modules?.dashboard?.export
    );
    if (!hasFullDashboard && !isAlertVisibleForPermissions(alert.type, perms)) {
      res.status(403).json({error: 'Permission denied for this alert type'});
      return;
    }
    const actor = req.authUser!;
    const allBranchesAllowed = hasAllBranchAccess(actor, db);
    if (!allBranchesAllowed) {
      const allowedSet = new Set(getUserAllowedBranchIds(actor, db));
      const allBranches = db.branches.filter((b) => !b.deletedAt);
      const productsById = new Map(db.products.filter((p) => !p.deletedAt).map((p) => [p.id, p]));
      const activeUsers = db.users.filter((u) => !u.deletedAt);
      if (!isAlertInBranchScope(alert, allBranches, productsById, activeUsers, allowedSet)) {
        res.status(403).json({error: 'Branch access denied for this alert'});
        return;
      }
    }
    alert.isRead = true;
    addAuditLog({
      eventName: 'Alert Dismissed',
      description: `Marked alert "${alert.title}" (${alert.type}) as read.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'Alert Marked Read',
      impactedEntity: alert.title,
      module: 'Alerts',
      ...parseClientMeta(req),
    });
  }
  persist();
  res.json({success: true});
});

adminRouter.post('/alerts/read-all', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const perms = req.authPermissions;
  const hasFullDashboard = Boolean(
    perms?.modules?.dashboard?.view &&
      perms?.modules?.dashboard?.create &&
      perms?.modules?.dashboard?.update &&
      perms?.modules?.dashboard?.delete &&
      perms?.modules?.dashboard?.export
  );
  const actor = req.authUser!;
  const allBranchesAllowed = hasAllBranchAccess(actor, db);
  const allowedSet = new Set(getUserAllowedBranchIds(actor, db));
  const allBranches = db.branches.filter((b) => !b.deletedAt);
  const productsById = new Map(db.products.filter((p) => !p.deletedAt).map((p) => [p.id, p]));
  const activeUsers = db.users.filter((u) => !u.deletedAt);

  const visibleUnread = db.alerts.filter(
    (a) =>
      !a.isRead &&
      (hasFullDashboard || isAlertVisibleForPermissions(a.type, perms)) &&
      (allBranchesAllowed ||
        isAlertInBranchScope(a, allBranches, productsById, activeUsers, allowedSet))
  );
  visibleUnread.forEach((a) => {
    a.isRead = true;
  });
  addAuditLog({
    eventName: 'All Alerts Dismissed',
    description: `Marked ${visibleUnread.length} unread alert(s) as read.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'All Alerts Marked Read',
    impactedEntity: 'Alerts',
    module: 'Alerts',
    ...parseClientMeta(req),
  });
  persist();
  res.json({success: true, markedCount: visibleUnread.length});
});

adminRouter.post('/audit-logs/prune', requireAuth, requirePermission('auditLogs', 'delete'), (req: AuthedRequest, res) => {
  const db = getDb();
  const retentionDays = Number(req.body.retentionDays || db.config.security.auditRetentionDays || 365);
  const cutoff = Date.now() - retentionDays * 86400000;
  const before = db.auditLogs.length;
  db.auditLogs = db.auditLogs.filter((a) => new Date(a.createdAt).getTime() >= cutoff);
  const removed = before - db.auditLogs.length;
  setAuditPruneCutoff(new Date(cutoff).toISOString());
  addAuditLog({
    eventName: 'Audit Retention Applied',
    description: `Pruned ${removed} audit log entries older than ${retentionDays} days.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Audit Logs Pruned',
    impactedEntity: 'AuditLogs',
    module: 'AuditLogs',
    ...parseClientMeta(req),
  });
  persist();
  res.json({removed});
});

// ==================== SETTINGS, BACKUP & RECONNECT ====================

adminRouter.put('/settings', requireAuth, requirePermission('settings', 'update'), (req: AuthedRequest, res) => {
  const db = getDb();
  const prev = JSON.parse(JSON.stringify(db.config));
  const next = req.body;
  db.config = {
    ...db.config,
    ...next,
    company: {...db.config.company, ...(next.company || {})},
    smtp: {...db.config.smtp, ...(next.smtp || {})},
    sms: {...db.config.sms, ...(next.sms || {})},
    security: {
      ...db.config.security,
      ...(next.security || {}),
      passwordPolicy: {
        ...db.config.security.passwordPolicy,
        ...(next.security?.passwordPolicy || {}),
      },
    },
    theme: {...db.config.theme, ...(next.theme || {})},
    notifications: {...db.config.notifications, ...(next.notifications || {})},
    backup: {...db.config.backup, ...(next.backup || {})},
    sales: {...(db.config.sales || {}), ...(next.sales || {})},
    purchases: {...(db.config.purchases || {}), ...(next.purchases || {})},
    recipes: {...(db.config.recipes || {}), ...(next.recipes || {})},
  };

  const changes: string[] = [];
  if (prev.company.name !== db.config.company.name) {
    changes.push(`Company Name: "${prev.company.name}" → "${db.config.company.name}"`);
  }
  if (prev.company.tagline !== db.config.company.tagline) {
    changes.push(`Tagline: "${prev.company.tagline}" → "${db.config.company.tagline}"`);
  }
  if (prev.company.currency !== db.config.company.currency) {
    changes.push(`Currency: "${prev.company.currency}" → "${db.config.company.currency}"`);
  }
  if (prev.security.globalOtpEnabled !== db.config.security.globalOtpEnabled) {
    changes.push(`Global OTP: ${prev.security.globalOtpEnabled ? 'ON' : 'OFF'} → ${db.config.security.globalOtpEnabled ? 'ON' : 'OFF'}`);
  }
  if ((prev.security.otpExpirationMinutes ?? 5) !== (db.config.security.otpExpirationMinutes ?? 5)) {
    changes.push(`Default OTP Expiry: ${prev.security.otpExpirationMinutes ?? 5}m → ${db.config.security.otpExpirationMinutes ?? 5}m`);
  }
  if (prev.security.sessionTimeoutMinutes !== db.config.security.sessionTimeoutMinutes) {
    changes.push(`Session Timeout: ${prev.security.sessionTimeoutMinutes}m → ${db.config.security.sessionTimeoutMinutes}m`);
  }
  if (prev.security.jwtExpirationHours !== db.config.security.jwtExpirationHours) {
    changes.push(`JWT Expiration: ${prev.security.jwtExpirationHours}h → ${db.config.security.jwtExpirationHours}h`);
  }
  if (prev.security.maxLoginAttempts !== db.config.security.maxLoginAttempts) {
    changes.push(`Login Attempts: ${prev.security.maxLoginAttempts} → ${db.config.security.maxLoginAttempts}`);
  }
  if (prev.security.lockoutMinutes !== db.config.security.lockoutMinutes) {
    changes.push(`Lockout: ${prev.security.lockoutMinutes}m → ${db.config.security.lockoutMinutes}m`);
  }
  if (prev.theme.mode !== db.config.theme.mode) {
    changes.push(`Theme Mode: ${prev.theme.mode} → ${db.config.theme.mode}`);
  }
  if (prev.theme.primaryColor !== db.config.theme.primaryColor) {
    changes.push(`Primary Color: ${prev.theme.primaryColor} → ${db.config.theme.primaryColor}`);
  }
  if ((prev.theme.buttonColor || '') !== (db.config.theme.buttonColor || '')) {
    changes.push(`Button Color: ${prev.theme.buttonColor || 'Default'} → ${db.config.theme.buttonColor || 'Default'}`);
  }
  if ((prev.theme.headingColor || '') !== (db.config.theme.headingColor || '')) {
    changes.push(`Heading & Breadcrumb Color: ${prev.theme.headingColor || 'Inherit Primary'} → ${db.config.theme.headingColor || 'Inherit Primary'}`);
  }
  if ((prev.theme.cardBorderColor || '') !== (db.config.theme.cardBorderColor || '')) {
    changes.push(`Card Border Color: ${prev.theme.cardBorderColor || 'Default'} → ${db.config.theme.cardBorderColor || 'Default'}`);
  }
  if ((prev.theme.cardBorderDisplay || 'hairline') !== (db.config.theme.cardBorderDisplay || 'hairline')) {
    changes.push(`Card Display Method: ${prev.theme.cardBorderDisplay || 'hairline'} → ${db.config.theme.cardBorderDisplay || 'hairline'}`);
  }
  if ((prev.theme.cardBgColor || '') !== (db.config.theme.cardBgColor || '')) {
    changes.push(`Card Surface Color: ${prev.theme.cardBgColor || 'Default'} → ${db.config.theme.cardBgColor || 'Default'}`);
  }
  if ((prev.theme.tableBorderColor || '') !== (db.config.theme.tableBorderColor || '')) {
    changes.push(`Table Border Color: ${prev.theme.tableBorderColor || 'Default'} → ${db.config.theme.tableBorderColor || 'Default'}`);
  }
  if ((prev.theme.tableHeaderTextColor || '') !== (db.config.theme.tableHeaderTextColor || '')) {
    changes.push(`Table Header Color: ${prev.theme.tableHeaderTextColor || 'Default'} → ${db.config.theme.tableHeaderTextColor || 'Default'}`);
  }
  if ((prev.theme.backgroundColor || '') !== (db.config.theme.backgroundColor || '')) {
    changes.push(`Background Color: ${prev.theme.backgroundColor || 'Default'} → ${db.config.theme.backgroundColor || 'Default'}`);
  }
  if ((prev.theme.textColor || '') !== (db.config.theme.textColor || '')) {
    changes.push(`Text Color: ${prev.theme.textColor || 'Default'} → ${db.config.theme.textColor || 'Default'}`);
  }
  if ((prev.theme.sidebarBgColor || '') !== (db.config.theme.sidebarBgColor || '')) {
    changes.push(`Sidebar Background: ${prev.theme.sidebarBgColor || 'Default'} → ${db.config.theme.sidebarBgColor || 'Default'}`);
  }
  if ((prev.theme.sidebarTextColor || '') !== (db.config.theme.sidebarTextColor || '')) {
    changes.push(`Sidebar Text: ${prev.theme.sidebarTextColor || 'Default'} → ${db.config.theme.sidebarTextColor || 'Default'}`);
  }
  if (prev.sms.providerName !== db.config.sms.providerName || prev.sms.senderId !== db.config.sms.senderId) {
    changes.push(`SMS Gateway updated (${db.config.sms.providerName})`);
  }
  if (JSON.stringify(prev.notifications) !== JSON.stringify(db.config.notifications)) {
    db.config.notifications.highStockExpiryThreshold = Math.max(
      1,
      Number(db.config.notifications.highStockExpiryThreshold ?? 100)
    );
    db.config.notifications.highStockExpiryIntervalDays = Math.max(
      1,
      Number(db.config.notifications.highStockExpiryIntervalDays ?? 2)
    );
    changes.push(
      `Alert Rules updated (Default Reorder: ${db.config.notifications.defaultReorderLevel ?? 10}, Near Expiry: ${db.config.notifications.nearExpiryDays}d, High-Qty Pre-Expiry: >${db.config.notifications.highStockExpiryThreshold} every ${db.config.notifications.highStockExpiryIntervalDays}d)`
    );
  }
  evaluateExpiryAndOverstockAlerts();

  addAuditLog({
    eventName: 'System Configuration Changes',
    description:
      changes.length > 0
        ? `Updated system configuration: ${changes.join('; ')}.`
        : `Saved system configuration settings.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'System Configuration Updated',
    impactedEntity: 'SystemConfig',
    module: 'Settings',
    ...parseClientMeta(req),
  });
  persist();
  res.json({config: db.config});
});

adminRouter.post('/settings/test-smtp', requireAuth, requirePermission('settings', 'update'), async (req: AuthedRequest, res) => {
  const smtp = req.body.smtp || getDb().config.smtp;
  if (!smtp.host || !smtp.user || !smtp.pass) {
    res.status(400).json({
      error: 'Please enter SMTP Host, User, and App Password to test live SMTP delivery.',
    });
    return;
  }
  try {
    const transporter = nodemailer.createTransport({
      host: smtp.host,
      port: Number(smtp.port || 465),
      secure: Number(smtp.port || 465) === 465,
      auth: {user: smtp.user, pass: smtp.pass},
    });
    await transporter.verify();
    addAuditLog({
      eventName: 'SMTP Connection Verified',
      description: `Verified SMTP connection to ${smtp.host}:${smtp.port || 465} for ${smtp.user}.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'SMTP Test Passed',
      impactedEntity: String(smtp.host),
      module: 'Settings',
      ...parseClientMeta(req),
    });
    res.json({success: true, message: `SMTP connection to ${smtp.host} verified successfully.`});
  } catch (err: any) {
    addAuditLog({
      eventName: 'SMTP Connection Test Failed',
      description: `SMTP test to ${smtp.host} failed: ${err.message}`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'SMTP Test Failed',
      impactedEntity: String(smtp.host),
      module: 'Settings',
      ...parseClientMeta(req),
    });
    res.status(400).json({error: `SMTP verification failed: ${err.message}`});
  }
});

adminRouter.get('/backup/export', requireAuth, requirePermission('settings', 'export'), (req: AuthedRequest, res) => {
  const db = getDb();
  db.config.backup.lastBackupAt = new Date().toISOString();
  addAuditLog({
    eventName: 'System Backup Exported',
    description: `Downloaded full database backup snapshot.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Backup Exported',
    impactedEntity: 'Database',
    module: 'Settings',
    ...parseClientMeta(req),
  });
  persist();
  res.json(db);
});

adminRouter.post('/backup/restore', requireAuth, requirePermission('settings', 'update'), async (req: AuthedRequest, res) => {
  const snapshot = req.body;
  if (!snapshot || !Array.isArray(snapshot.users) || !Array.isArray(snapshot.products)) {
    res.status(400).json({error: 'Invalid backup snapshot format'});
    return;
  }
  replaceDb(snapshot);
  await flushPostgresWrites();
  addAuditLog({
    eventName: 'System Backup Restored',
    description: `Restored system state from backup snapshot.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Backup Restored',
    impactedEntity: 'Database',
    module: 'Settings',
    ...parseClientMeta(req),
  });
  res.json({success: true});
});

adminRouter.post('/database/reconnect', requireAuth, requirePermission('settings', 'update'), async (req: AuthedRequest, res) => {
  const envPath = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(envPath)) {
    dotenv.config({path: envPath, override: true});
  }
  const result = await initDb();
  await syncRequestContextAfterReconnect();
  const status = getStorageStatus();
  addAuditLog({
    eventName: 'Database Reconnect Tested',
    description: `Executed database reconnect check (active backend: ${result.backend}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Database Reconnect',
    impactedEntity: 'Database',
    module: 'Settings',
    ...parseClientMeta(req),
  });
  res.json({
    ...status,
    reconnected: result.backend === 'postgres',
  });
});
