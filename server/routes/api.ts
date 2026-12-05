 
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import {Router} from 'express';
import fs from 'fs';
import nodemailer from 'nodemailer';
import path from 'path';

import type {
  OfflineMutation,
  Product,
  PublicUser,
  StockMovement,
} from '../../src/types/index.ts';

import {
  addAuditLog,
  flushPostgresWrites,
  getDb,
  getStorageStatus,
  initDb,
  persist,
  replaceDb,
  uid,
} from '../db/store.ts';

import {
  adjustProductStock,
  evaluateProductAlerts,
  pushAlert,
} from '../services/inventoryService.ts';

import {
  closeSalesAllocation,
  createStockRequisition,
  reviewStockRequisition,
} from '../services/requisitionService.ts';

import {
  processPurchaseReceipt,
  processSaleTransaction,
  softDeleteSaleTransaction,
  updatePurchaseReceipt,
  updateSaleTransaction,
} from '../services/transactionService.ts';

import {
  type AuthedRequest,
  parseClientMeta,
  requireAuth,
  requirePermission,
  signJwt,
  verifyJwt,
} from '../middleware/auth.ts';

import {
  isValidEthiopianPhone,
  issueOtp,
  normalizeEthiopianPhone,
  validatePasswordAgainstPolicy,
  verifyOtpCode,
} from '../utils/otp.ts';

export const apiRouter = Router();


function sanitizeUser(user: ReturnType<typeof getDb>['users'][number]): PublicUser {
  const db = getDb();
  const role = db.roles.find((r) => r.id === user.roleId && !r.deletedAt);
  const branch = db.branches.find((b) => b.id === user.branchId && !b.deletedAt);
  const {passwordHash: _pw, ...rest} = user;
  return {
    ...rest,
    roleName: role?.name || 'Unknown',
    branchName: branch?.name || 'All Branches',
    permissions: role?.permissions,
  };
}

apiRouter.get('/health', (_req, res) => {
  const storage = getStorageStatus();
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    database: storage.backend,
    postgresConfigured: storage.postgresConfigured,
    postgresConnected: storage.postgresConnected,
    postgresTarget: storage.postgresTarget,
    postgresError: storage.postgresError,
  });
});

apiRouter.get('/public-config', (_req, res) => {
  const db = getDb();
  res.json({
    company: db.config.company,
    theme: db.config.theme,
    security: {
      globalOtpEnabled: db.config.security.globalOtpEnabled,
      otpExpirationMinutes: db.config.security.otpExpirationMinutes || 5,
      sessionTimeoutMinutes: db.config.security.sessionTimeoutMinutes,
    },
  });
});

// ==================== AUTHENTICATION ====================

apiRouter.post('/auth/login', async (req, res) => {
  const {identifier, password} = req.body as {
    identifier?: string;
    password?: string;
  };
  if (!identifier || !password) {
    res.status(400).json({error: 'Username/Email and password are required'});
    return;
  }

  const db = getDb();
  const meta = parseClientMeta(req);
  const normalized = identifier.trim().toLowerCase();
  const user = db.users.find(
    (u) =>
      !u.deletedAt &&
      (u.username.toLowerCase() === normalized ||
        u.email.toLowerCase() === normalized)
  );

  if (!user) {
    addAuditLog({
      eventName: 'Failed Login Attempt',
      description: `Unknown account login attempt for "${identifier}".`,
      actorId: 'anonymous',
      actorName: identifier,
      action: 'Login Failed',
      impactedEntity: identifier,
      module: 'Auth',
      ...meta,
    });
    res.status(401).json({error: 'Invalid credentials'});
    return;
  }

  if (user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now()) {
    res.status(423).json({
      error: `Account temporarily locked due to repeated failed attempts. Try again after ${new Date(user.lockedUntil).toLocaleTimeString()}.`,
    });
    return;
  }

  if (user.status === 'DISABLED') {
    res.status(403).json({error: 'This user account has been disabled by an administrator.'});
    return;
  }

  const match = bcrypt.compareSync(password, user.passwordHash || '');
  if (!match) {
    user.failedAttempts = (user.failedAttempts || 0) + 1;
    const maxAttempts = db.config.security.maxLoginAttempts || 5;
    if (user.failedAttempts >= maxAttempts) {
      user.status = 'LOCKED';
      user.lockedUntil = new Date(
        Date.now() + (db.config.security.lockoutMinutes || 15) * 60000
      ).toISOString();
    }
    db.deviceSessions.unshift({
      id: uid('dev'),
      userId: user.id,
      username: user.username,
      ipAddress: meta.ipAddress,
      device: meta.deviceInfo,
      browser: meta.browserInfo,
      location: meta.location,
      status: 'FAILED',
      loginAt: new Date().toISOString(),
    });
    pushAlert({
      type: 'FAILED_LOGIN',
      severity: user.failedAttempts >= maxAttempts ? 'CRITICAL' : 'WARNING',
      title: `Failed Login Alert: ${user.username}`,
      message: `${user.failedAttempts} consecutive failed login attempt(s) from ${meta.ipAddress} (${meta.browserInfo}).`,
    });
    addAuditLog({
      eventName: 'Failed Login Attempt',
      description: `Invalid password entered for user ${user.username} (Attempt #${user.failedAttempts}).`,
      actorId: user.id,
      actorName: user.fullName,
      action: 'Login Failed',
      impactedEntity: user.username,
      module: 'Auth',
      ...meta,
    });
    persist();
    res.status(401).json({error: 'Invalid credentials'});
    return;
  }

  user.failedAttempts = 0;
  user.lockedUntil = null;
  if (user.status === 'LOCKED') user.status = 'ACTIVE';

  // Password expiry check
  const expiryDays = db.config.security.passwordPolicy.expiryDays || 90;
  const ageDays =
    (Date.now() - new Date(user.passwordUpdatedAt).getTime()) / 86400000;
  if (ageDays > expiryDays) {
    pushAlert({
      type: 'PASSWORD_EXPIRY',
      severity: 'WARNING',
      title: `Password Expiry Alert: ${user.fullName}`,
      message: `Password is ${Math.floor(ageDays)} days old (policy: ${expiryDays} days). Please update password.`,
    });
  }

  const requiresOtp =
    db.config.security.globalOtpEnabled ||
    db.config.security.twoFactorEnforced ||
    user.otpEnabled;

  if (requiresOtp) {
    const role = db.roles.find((r) => r.id === user.roleId && !r.deletedAt);
    const expiryMinutes = Math.max(
      1,
      Number(role?.otpExpirationMinutes || db.config.security.otpExpirationMinutes || 5)
    );
    const otpInfo = await issueOtp({
      userId: user.id,
      email: user.email,
      phone: user.phone,
      fullName: user.fullName,
      expiryMinutes,
    });
    const otpToken = signJwt(
      {
        userId: user.id,
        username: user.username,
        roleId: user.roleId,
        type: 'otp_pending',
      },
      Math.max(1, Math.ceil(expiryMinutes / 60))
    );
    db.deviceSessions.unshift({
      id: uid('dev'),
      userId: user.id,
      username: user.username,
      ipAddress: meta.ipAddress,
      device: meta.deviceInfo,
      browser: meta.browserInfo,
      location: meta.location,
      status: 'OTP_PENDING',
      loginAt: new Date().toISOString(),
    });
    persist();
    res.json({
      otpRequired: true,
      otpToken,
      emailDestination: otpInfo.emailDestination,
      phoneDestination: otpInfo.phoneDestination,
      deliveredChannels: otpInfo.deliveredChannels,
      expiresInMinutes: otpInfo.expiresInMinutes,
    });
    return;
  }

  user.lastLogin = new Date().toISOString();
  db.deviceSessions.unshift({
    id: uid('dev'),
    userId: user.id,
    username: user.username,
    ipAddress: meta.ipAddress,
    device: meta.deviceInfo,
    browser: meta.browserInfo,
    location: meta.location,
    status: 'SUCCESS',
    loginAt: user.lastLogin,
  });
  addAuditLog({
    eventName: 'User Login',
    description: `${user.fullName} (@${user.username}) signed in successfully.`,
    actorId: user.id,
    actorName: user.fullName,
    action: 'User Sign-In',
    impactedEntity: user.username,
    module: 'Auth',
    ...meta,
  });
  persist();

  const token = signJwt(
    {
      userId: user.id,
      username: user.username,
      roleId: user.roleId,
      type: 'session',
    },
    db.config.security.jwtExpirationHours || 12
  );
  res.json({
    otpRequired: false,
    token,
    user: sanitizeUser(user),
  });
});

apiRouter.post('/auth/verify-otp', (req, res) => {
  const {otpToken, code} = req.body as {otpToken?: string; code?: string};
  if (!otpToken || !code) {
    res.status(400).json({error: 'OTP token and verification code are required'});
    return;
  }
  try {
    const decoded = verifyJwt(otpToken);
    if (decoded.type !== 'otp_pending') {
      res.status(400).json({error: 'Invalid OTP session token'});
      return;
    }
    const valid = verifyOtpCode(decoded.userId, code);
    if (!valid) {
      res.status(401).json({error: 'Invalid or expired OTP verification code'});
      return;
    }
    const db = getDb();
    const user = db.users.find((u) => u.id === decoded.userId && !u.deletedAt);
    if (!user) {
      res.status(404).json({error: 'User not found'});
      return;
    }
    const meta = parseClientMeta(req);
    user.lastLogin = new Date().toISOString();
    db.deviceSessions.unshift({
      id: uid('dev'),
      userId: user.id,
      username: user.username,
      ipAddress: meta.ipAddress,
      device: meta.deviceInfo,
      browser: meta.browserInfo,
      location: meta.location,
      status: 'SUCCESS',
      loginAt: user.lastLogin,
    });
    addAuditLog({
      eventName: 'User Login (OTP Verified)',
      description: `${user.fullName} (@${user.username}) verified OTP code and signed in.`,
      actorId: user.id,
      actorName: user.fullName,
      action: 'OTP Login Verified',
      impactedEntity: user.username,
      module: 'Auth',
      ...meta,
    });
    persist();

    const token = signJwt(
      {
        userId: user.id,
        username: user.username,
        roleId: user.roleId,
        type: 'session',
      },
      db.config.security.jwtExpirationHours || 12
    );
    res.json({token, user: sanitizeUser(user)});
  } catch {
    res.status(401).json({error: 'OTP verification session expired'});
  }
});

apiRouter.post('/auth/resend-otp', async (req, res) => {
  const {otpToken} = req.body as {
    otpToken?: string;
  };
  if (!otpToken) {
    res.status(400).json({error: 'OTP token required'});
    return;
  }
  try {
    const decoded = verifyJwt(otpToken);
    const db = getDb();
    const user = db.users.find((u) => u.id === decoded.userId && !u.deletedAt);
    if (!user) {
      res.status(404).json({error: 'User not found'});
      return;
    }
    const role = db.roles.find((r) => r.id === user.roleId && !r.deletedAt);
    const expiryMinutes = Math.max(
      1,
      Number(role?.otpExpirationMinutes || db.config.security.otpExpirationMinutes || 5)
    );
    const otpInfo = await issueOtp({
      userId: user.id,
      email: user.email,
      phone: user.phone,
      fullName: user.fullName,
      expiryMinutes,
    });
    res.json({
      emailDestination: otpInfo.emailDestination,
      phoneDestination: otpInfo.phoneDestination,
      deliveredChannels: otpInfo.deliveredChannels,
      expiresInMinutes: otpInfo.expiresInMinutes,
    });
  } catch {
    res.status(401).json({error: 'OTP token expired'});
  }
});

apiRouter.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({user: req.authUser});
});

apiRouter.post('/auth/logout', requireAuth, (req: AuthedRequest, res) => {
  const meta = parseClientMeta(req);
  addAuditLog({
    eventName: 'User Logout',
    description: `${req.authUser!.fullName} (@${req.authUser!.username}) signed out.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'User Sign-Out',
    impactedEntity: req.authUser!.username,
    module: 'Auth',
    ...meta,
  });
  res.json({success: true});
});

apiRouter.post('/auth/change-password', requireAuth, (req: AuthedRequest, res) => {
  const {oldPassword, newPassword, confirmPassword} = req.body as {
    oldPassword?: string;
    newPassword?: string;
    confirmPassword?: string;
  };
  if (!newPassword || !confirmPassword) {
    res.status(400).json({error: 'New password and confirmation are required'});
    return;
  }
  if (newPassword !== confirmPassword) {
    res.status(400).json({error: 'New password and confirm password do not match'});
    return;
  }
  const policyError = validatePasswordAgainstPolicy(newPassword);
  if (policyError) {
    res.status(400).json({error: policyError});
    return;
  }

  const db = getDb();
  const user = db.users.find((u) => u.id === req.authUser!.id && !u.deletedAt);
  if (!user) {
    res.status(404).json({error: 'User not found'});
    return;
  }

  if (!user.mustChangePassword) {
    if (!oldPassword || !bcrypt.compareSync(oldPassword, user.passwordHash || '')) {
      res.status(400).json({error: 'Current password is incorrect'});
      return;
    }
  }

  user.passwordHash = bcrypt.hashSync(newPassword, 10);
  user.mustChangePassword = false;
  user.passwordUpdatedAt = new Date().toISOString();
  const meta = parseClientMeta(req);
  addAuditLog({
    eventName: 'Password Changed',
    description: `${user.fullName} (@${user.username}) changed their account password.`,
    actorId: user.id,
    actorName: user.fullName,
    action: 'Self Password Change',
    impactedEntity: user.username,
    module: 'Auth',
    ...meta,
  });
  persist();
  res.json({success: true, user: sanitizeUser(user)});
});

// ==================== BOOTSTRAP & OFFLINE SYNC ====================

apiRouter.get('/bootstrap', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const perms = req.authPermissions!;
  const canSeeAllAllocations = Boolean(
    perms.special?.viewAllStockAllocations ||
      perms.modules.requisitions?.update ||
      perms.modules.inventory?.update ||
      perms.modules.reports?.view
  );
  const allReqs = (db.requisitions || []).filter((r) => !r.deletedAt);
  const allAllocs = db.allocations || [];

  res.json({
    user: req.authUser,
    branches: db.branches.filter((b) => !b.deletedAt),
    roles: perms.modules.roles.view || perms.modules.users.view || perms.modules.settings.view
      ? db.roles.filter((r) => !r.deletedAt)
      : [],
    users: perms.modules.users.view || perms.modules.reports.view
      ? db.users.filter((u) => !u.deletedAt).map(sanitizeUser)
      : [],
    deviceSessions: perms.modules.settings.view ? db.deviceSessions.slice(0, 100) : [],
    categories: db.categories.filter((c) => !c.deletedAt),
    products: db.products.filter((p) => !p.deletedAt),
    batches: db.batches.filter((b) => !b.deletedAt),
    movements: db.movements.slice(0, 400),
    recipes: db.recipes.filter((r) => !r.deletedAt),
    purchases: db.purchases.filter((p) => !p.deletedAt),
    sales: db.sales.filter((s) => !s.deletedAt),
    transfers: db.transfers.filter((t) => !t.deletedAt),
    requisitions: perms.modules.requisitions?.view
      ? canSeeAllAllocations
        ? allReqs
        : allReqs.filter((r) => r.requestedById === req.authUser!.id)
      : [],
    allocations:
      perms.modules.requisitions?.view || perms.modules.sales?.create || canSeeAllAllocations
        ? canSeeAllAllocations
          ? allAllocs
          : allAllocs.filter((a) => a.salesPersonId === req.authUser!.id)
        : [],
    auditLogs: perms.modules.auditLogs.view || perms.modules.reports.view
      ? db.auditLogs.slice(0, 500)
      : [],
    alerts: db.alerts.slice(0, 100),
    config: db.config,
  });
});

apiRouter.post('/sync', requireAuth, (req: AuthedRequest, res) => {
  const {mutations} = req.body as {mutations?: OfflineMutation[]};
  if (!Array.isArray(mutations)) {
    res.status(400).json({error: 'mutations array required'});
    return;
  }
  const db = getDb();
  const actor = req.authUser!;
  const meta = parseClientMeta(req);
  const results: Array<{id: string; status: 'ok' | 'error'; error?: string}> = [];

  for (const m of mutations) {
    try {
      const p = m.payload as Record<string, any>;
      switch (m.type) {
        case 'CREATE_PRODUCT': {
          const newProd: Product = {
            id: p.id || uid('prod'),
            name: String(p.name),
            sku: String(p.sku),
            barcode: String(p.barcode || `2001${Date.now().toString().slice(-9)}`),
            categoryId: String(p.categoryId),
            unit: String(p.unit || 'Piece'),
            variant: String(p.variant || ''),
            costPrice: Number(p.costPrice || 0),
            sellingPrice: Number(p.sellingPrice || 0),
            reorderLevel: Number(p.reorderLevel || 5),
            currentQty: Number(p.currentQty || 0),
            branchStocks: p.branchStocks || {[actor.branchId || 'branch-bole']: Number(p.currentQty || 0)},
            imageUrl: p.imageUrl,
            trackExpiry: Boolean(p.trackExpiry),
            isFinishedGood: Boolean(p.isFinishedGood),
            status: 'ACTIVE',
            createdAt: m.createdAt,
            updatedAt: new Date().toISOString(),
            deletedAt: null,
          };
          if (!db.products.some((x) => x.sku === newProd.sku && !x.deletedAt)) {
            db.products.unshift(newProd);
            evaluateProductAlerts(newProd);
          }
          break;
        }
        case 'CREATE_SALE': {
          if (!db.sales.some((s) => s.invoiceNumber === p.invoiceNumber)) {
            processSaleTransaction({
              invoiceNumber: p.invoiceNumber,
              customerName: p.customerName || 'Walk-in Guest',
              branchId: p.branchId || actor.branchId || 'branch-bole',
              paymentMethod: p.paymentMethod || 'CASH',
              items: p.items || [],
              discount: Number(p.discount || 0),
              manualOverride: Boolean(p.manualOverride),
              actorId: actor.id,
              actorName: `${actor.fullName} (Offline Sync)`,
            });
          }
          break;
        }
        case 'CREATE_PURCHASE': {
          if (!db.purchases.some((x) => x.grnNumber === p.grnNumber)) {
            processPurchaseReceipt({
              grnNumber: p.grnNumber,
              supplierName: p.supplierName || 'Local Supplier',
              branchId: p.branchId || actor.branchId || 'branch-bole',
              items: p.items || [],
              notes: p.notes || 'Offline synchronized purchase',
              actorId: actor.id,
              actorName: `${actor.fullName} (Offline Sync)`,
            });
          }
          break;
        }
        case 'STOCK_RECEIVE':
        case 'STOCK_OUT': {
          const prod = db.products.find((x) => x.id === p.productId && !x.deletedAt);
          if (prod) {
            adjustProductStock({
              product: prod,
              branchId: p.branchId || actor.branchId || 'branch-bole',
              delta: m.type === 'STOCK_RECEIVE' ? Math.abs(Number(p.quantity)) : -Math.abs(Number(p.quantity)),
              type: p.movementType || (m.type === 'STOCK_RECEIVE' ? 'GRN_RECEIVE' : 'ADJUSTMENT'),
              reason: p.reason || 'Offline synchronized stock update',
              reference: p.reference || `SYNC-${m.id}`,
              batchNumber: p.batchNumber,
              actorId: actor.id,
              actorName: `${actor.fullName} (Offline Sync)`,
            });
          }
          break;
        }
        default:
          break;
      }
      results.push({id: m.id, status: 'ok'});
    } catch (err: any) {
      results.push({id: m.id, status: 'error', error: err?.message || 'Sync error'});
    }
  }

  addAuditLog({
    eventName: 'Offline Queue Synchronized',
    description: `Synchronized ${results.filter((r) => r.status === 'ok').length}/${mutations.length} offline queued operations.`,
    actorId: actor.id,
    actorName: actor.fullName,
    action: 'OFFLINE_SYNC',
    impactedEntity: 'SystemSync',
    module: 'Inventory',
    ...meta,
  });
  persist();
  res.json({results});
});

// ==================== GLOBAL SEARCH ====================

apiRouter.get('/search', requireAuth, (req: AuthedRequest, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  if (!q) {
    res.json({results: []});
    return;
  }
  const db = getDb();
  const perms = req.authPermissions!;
  const results: Array<{
    id: string;
    entityType: string;
    title: string;
    subtitle: string;
    route: string;
  }> = [];

  if (perms.modules.products.view) {
    for (const p of db.products.filter((x) => !x.deletedAt)) {
      if (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q)
      ) {
        results.push({
          id: p.id,
          entityType: 'Product',
          title: p.name,
          subtitle: `${p.sku} · ${p.currentQty} ${p.unit} · ${p.sellingPrice} ETB`,
          route: '/products',
        });
      }
    }
  }

  if (perms.modules.categories.view) {
    for (const c of db.categories.filter((x) => !x.deletedAt)) {
      if (c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q)) {
        results.push({
          id: c.id,
          entityType: 'Category',
          title: c.name,
          subtitle: c.description || 'Product Category',
          route: '/categories',
        });
      }
    }
  }

  if (perms.modules.recipes.view) {
    for (const r of db.recipes.filter((x) => !x.deletedAt)) {
      if (r.name.toLowerCase().includes(q) || r.notes.toLowerCase().includes(q)) {
        results.push({
          id: r.id,
          entityType: 'Recipe',
          title: r.name,
          subtitle: `Yield: ${r.outputYieldQty} ${r.outputUnit}`,
          route: '/recipes',
        });
      }
    }
  }

  if (perms.modules.purchases.view) {
    for (const pur of db.purchases.filter((x) => !x.deletedAt)) {
      if (
        pur.grnNumber.toLowerCase().includes(q) ||
        pur.supplierName.toLowerCase().includes(q)
      ) {
        results.push({
          id: pur.id,
          entityType: pur.supplierName.toLowerCase().includes(q) ? 'Supplier / Purchase' : 'Purchase Order',
          title: `${pur.grnNumber} — ${pur.supplierName}`,
          subtitle: `${pur.totalAmount.toLocaleString()} ETB · ${new Date(pur.createdAt).toLocaleDateString()}`,
          route: '/purchases',
        });
      }
    }
  }

  if (perms.modules.sales.view) {
    for (const s of db.sales.filter((x) => !x.deletedAt)) {
      if (
        s.invoiceNumber.toLowerCase().includes(q) ||
        s.customerName.toLowerCase().includes(q)
      ) {
        results.push({
          id: s.id,
          entityType: s.customerName.toLowerCase().includes(q) ? 'Customer / Sale' : 'Sales Order',
          title: `${s.invoiceNumber} — ${s.customerName}`,
          subtitle: `${s.totalAmount.toLocaleString()} ETB · ${s.paymentMethod}`,
          route: '/sales',
        });
      }
    }
  }

  if (perms.modules.inventory.view) {
    for (const m of db.movements.slice(0, 150)) {
      if (
        m.reference.toLowerCase().includes(q) ||
        m.reason.toLowerCase().includes(q)
      ) {
        results.push({
          id: m.id,
          entityType: 'Inventory Transaction',
          title: `${m.type} (${m.reference})`,
          subtitle: m.reason,
          route: '/inventory',
        });
      }
    }
  }

  if (perms.modules.users.view) {
    for (const u of db.users.filter((x) => !x.deletedAt)) {
      if (
        u.fullName.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q)
      ) {
        results.push({
          id: u.id,
          entityType: 'User',
          title: u.fullName,
          subtitle: `@${u.username} · ${u.email}`,
          route: '/users',
        });
      }
    }
  }

  if (perms.modules.auditLogs.view) {
    for (const a of db.auditLogs.slice(0, 150)) {
      if (
        a.eventName.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        a.eventId.toLowerCase().includes(q)
      ) {
        results.push({
          id: a.id,
          entityType: 'Audit Log',
          title: `${a.eventId}: ${a.eventName}`,
          subtitle: a.description,
          route: '/audit-logs',
        });
      }
    }
  }

  res.json({results: results.slice(0, 20)});
});

// ==================== ROLES ====================

apiRouter.get('/roles', requireAuth, requirePermission('roles', 'view'), (_req, res) => {
  res.json(getDb().roles.filter((r) => !r.deletedAt));
});

apiRouter.post('/roles', requireAuth, requirePermission('roles', 'create'), (req: AuthedRequest, res) => {
  const {name, description, otpExpirationMinutes, permissions} = req.body;
  if (!name) {
    res.status(400).json({error: 'Role name is required'});
    return;
  }
  const db = getDb();
  if (db.roles.some((r) => r.name.toLowerCase() === String(name).toLowerCase() && !r.deletedAt)) {
    res.status(409).json({error: 'A role with this name already exists'});
    return;
  }
  const expiryMins = Math.max(1, Math.min(120, Number(otpExpirationMinutes || db.config.security.otpExpirationMinutes || 5)));
  const role = {
    id: uid('role'),
    name: String(name).trim(),
    description: String(description || ''),
    isSystem: false,
    otpExpirationMinutes: expiryMins,
    permissions,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    deletedAt: null,
  };
  db.roles.push(role);
  const meta = parseClientMeta(req);
  addAuditLog({
    eventName: 'Role Created',
    description: `Created role "${role.name}" with OTP expiry ${expiryMins} min.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Role Created',
    impactedEntity: role.name,
    module: 'Roles',
    ...meta,
  });
  persist();
  res.status(201).json(role);
});

apiRouter.put('/roles/:id', requireAuth, requirePermission('roles', 'update'), (req: AuthedRequest, res) => {
  const db = getDb();
  const role = db.roles.find((r) => r.id === req.params.id && !r.deletedAt);
  if (!role) {
    res.status(404).json({error: 'Role not found'});
    return;
  }
  const {name, description, otpExpirationMinutes, permissions} = req.body;
  const changes: string[] = [];

  if (name && String(name).trim() !== role.name) {
    changes.push(`Name: "${role.name}" → "${String(name).trim()}"`);
    role.name = String(name).trim();
  }
  if (description !== undefined && String(description) !== role.description) {
    changes.push(`Description updated`);
    role.description = String(description);
  }
  if (otpExpirationMinutes !== undefined) {
    const prevExp = role.otpExpirationMinutes || db.config.security.otpExpirationMinutes || 5;
    const nextExp = Math.max(1, Math.min(120, Number(otpExpirationMinutes)));
    if (prevExp !== nextExp) {
      changes.push(`OTP Expiry: ${prevExp} min → ${nextExp} min`);
    }
    role.otpExpirationMinutes = nextExp;
  }
  if (permissions) {
    const permChanges: string[] = [];
    const oldMods = (role.permissions?.modules || {}) as Record<string, any>;
    const newMods = (permissions.modules || {}) as Record<string, any>;
    for (const modKey of Object.keys(newMods)) {
      const oldM = oldMods[modKey] || {};
      const newM = newMods[modKey] || {};
      const actDiffs: string[] = [];
      for (const act of ['view', 'create', 'update', 'delete', 'export']) {
        if (Boolean(oldM[act]) !== Boolean(newM[act])) {
          actDiffs.push(`${act}: ${oldM[act] ? 'ON' : 'OFF'} → ${newM[act] ? 'ON' : 'OFF'}`);
        }
      }
      if (actDiffs.length > 0) {
        permChanges.push(`${modKey} (${actDiffs.join(', ')})`);
      }
    }
    if (role.permissions?.special && permissions.special) {
      for (const sp of ['resetPassword', 'manageUsers', 'manualRecipeOverride', 'viewAllStockAllocations']) {
        const oldVal = Boolean((role.permissions.special as any)[sp]);
        const newVal = Boolean(permissions.special[sp]);
        if (oldVal !== newVal) {
          permChanges.push(`${sp}: ${oldVal ? 'ON' : 'OFF'} → ${newVal ? 'ON' : 'OFF'}`);
        }
      }
    }
    if (permChanges.length > 0) {
      changes.push(`Permissions: ${permChanges.slice(0, 5).join('; ')}${permChanges.length > 5 ? ` (+${permChanges.length - 5} more)` : ''}`);
    }
    role.permissions = permissions;
  }
  role.updatedAt = new Date().toISOString();
  const meta = parseClientMeta(req);
  addAuditLog({
    eventName: 'Role Updated',
    description: changes.length > 0
      ? `Updated role "${role.name}": ${changes.join('; ')}.`
      : `Saved role "${role.name}" with no field changes.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Role Permissions / Policy Updated',
    impactedEntity: role.name,
    module: 'Roles',
    ...meta,
  });
  persist();
  res.json(role);
});

apiRouter.put('/security/role-otp-expiry', requireAuth, requirePermission('settings', 'update'), (req: AuthedRequest, res) => {
  const {roleId, otpExpirationMinutes} = req.body as {roleId?: string; otpExpirationMinutes?: number};
  const db = getDb();
  const role = db.roles.find((r) => r.id === roleId && !r.deletedAt);
  if (!role) {
    res.status(404).json({error: 'Role not found'});
    return;
  }
  const prevExp = role.otpExpirationMinutes || db.config.security.otpExpirationMinutes || 5;
  const nextExp = Math.max(1, Math.min(120, Number(otpExpirationMinutes || 5)));
  role.otpExpirationMinutes = nextExp;
  role.updatedAt = new Date().toISOString();
  addAuditLog({
    eventName: 'Role OTP Expiry Updated',
    description: `Updated OTP expiration for role "${role.name}" from ${prevExp} min to ${nextExp} min.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'OTP Expiry Policy Changed',
    impactedEntity: role.name,
    module: 'Roles',
    ...parseClientMeta(req),
  });
  persist();
  res.json(role);
});

apiRouter.delete('/roles/:id', requireAuth, requirePermission('roles', 'delete'), (req: AuthedRequest, res) => {
  const db = getDb();
  const role = db.roles.find((r) => r.id === req.params.id && !r.deletedAt);
  if (!role) {
    res.status(404).json({error: 'Role not found'});
    return;
  }
  if (role.id === 'role-super-admin') {
    res.status(400).json({error: 'Super Admin system role cannot be deleted'});
    return;
  }
  role.deletedAt = new Date().toISOString();
  const meta = parseClientMeta(req);
  addAuditLog({
    eventName: 'Role Soft Deleted',
    description: `Archived role "${role.name}".`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Role Archived',
    impactedEntity: role.name,
    module: 'Roles',
    ...meta,
  });
  persist();
  res.json({success: true});
});

// ==================== USERS ====================

apiRouter.get('/users', requireAuth, requirePermission('users', 'view'), (_req, res) => {
  res.json(getDb().users.filter((u) => !u.deletedAt).map(sanitizeUser));
});

apiRouter.post('/users', requireAuth, requirePermission('users', 'create'), (req: AuthedRequest, res) => {
  const {fullName, username, email, phone, password, roleId, branchId, otpEnabled, otpChannel} = req.body;
  if (!fullName || !username || !email || !phone || !password || !roleId) {
    res.status(400).json({error: 'All user fields are required'});
    return;
  }
  if (!isValidEthiopianPhone(phone)) {
    res.status(400).json({error: 'Please enter a valid Ethiopian phone number (+2519... or 09...)'});
    return;
  }
  const pwErr = validatePasswordAgainstPolicy(password);
  if (pwErr) {
    res.status(400).json({error: pwErr});
    return;
  }
  const db = getDb();
  if (
    db.users.some(
      (u) =>
        !u.deletedAt &&
        (u.username.toLowerCase() === String(username).toLowerCase() ||
          u.email.toLowerCase() === String(email).toLowerCase())
    )
  ) {
    res.status(409).json({error: 'Username or email already exists'});
    return;
  }

  const user = {
    id: uid('user'),
    fullName: String(fullName).trim(),
    username: String(username).trim(),
    email: String(email).trim(),
    phone: normalizeEthiopianPhone(phone),
    passwordHash: bcrypt.hashSync(password, 10),
    roleId: String(roleId),
    branchId: String(branchId || 'branch-bole'),
    otpEnabled: Boolean(otpEnabled),
    otpChannel: (otpChannel || 'SMS') as 'SMS' | 'EMAIL',
    status: 'ACTIVE' as const,
    mustChangePassword: true,
    failedAttempts: 0,
    lockedUntil: null,
    passwordUpdatedAt: new Date().toISOString(),
    lastLogin: null,
    createdBy: req.authUser!.username,
    createdAt: new Date().toISOString(),
    deletedAt: null,
  };
  db.users.unshift(user);
  const roleName = db.roles.find((r) => r.id === user.roleId)?.name || user.roleId;
  const branchName = db.branches.find((b) => b.id === user.branchId)?.name || user.branchId;
  const meta = parseClientMeta(req);
  addAuditLog({
    eventName: 'User Created',
    description: `Created user ${user.fullName} (@${user.username}) with Role "${roleName}", Branch "${branchName}", OTP ${user.otpEnabled ? 'ON (Email & SMS)' : 'OFF'}.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'User Account Created',
    impactedEntity: user.username,
    module: 'Users',
    ...meta,
  });
  persist();
  res.status(201).json(sanitizeUser(user));
});

apiRouter.put('/users/:id', requireAuth, requirePermission('users', 'update'), (req: AuthedRequest, res) => {
  const db = getDb();
  const user = db.users.find((u) => u.id === req.params.id && !u.deletedAt);
  if (!user) {
    res.status(404).json({error: 'User not found'});
    return;
  }
  const {fullName, email, phone, roleId, branchId, otpEnabled, otpChannel, status} = req.body;
  if (phone && !isValidEthiopianPhone(phone)) {
    res.status(400).json({error: 'Invalid Ethiopian phone number'});
    return;
  }

  const changes: string[] = [];
  if (fullName && String(fullName).trim() !== user.fullName) {
    changes.push(`Full Name: "${user.fullName}" → "${String(fullName).trim()}"`);
    user.fullName = String(fullName).trim();
  }
  if (email && String(email).trim() !== user.email) {
    changes.push(`Email: "${user.email}" → "${String(email).trim()}"`);
    user.email = String(email).trim();
  }
  if (phone) {
    const nextPhone = normalizeEthiopianPhone(phone);
    if (nextPhone !== user.phone) {
      changes.push(`Phone: "${user.phone}" → "${nextPhone}"`);
      user.phone = nextPhone;
    }
  }
  if (roleId && String(roleId) !== user.roleId) {
    const prevRole = db.roles.find((r) => r.id === user.roleId)?.name || user.roleId;
    const nextRole = db.roles.find((r) => r.id === String(roleId))?.name || String(roleId);
    changes.push(`Role: "${prevRole}" → "${nextRole}"`);
    user.roleId = String(roleId);
  }
  if (branchId && String(branchId) !== user.branchId) {
    const prevBranch = db.branches.find((b) => b.id === user.branchId)?.name || user.branchId;
    const nextBranch = db.branches.find((b) => b.id === String(branchId))?.name || String(branchId);
    changes.push(`Branch: "${prevBranch}" → "${nextBranch}"`);
    user.branchId = String(branchId);
  }
  if (otpEnabled !== undefined && Boolean(otpEnabled) !== user.otpEnabled) {
    changes.push(`OTP: ${user.otpEnabled ? 'ON' : 'OFF'} → ${Boolean(otpEnabled) ? 'ON' : 'OFF'}`);
    user.otpEnabled = Boolean(otpEnabled);
  }
  if (otpChannel) user.otpChannel = otpChannel;
  if (status && status !== user.status) {
    changes.push(`Status: ${user.status} → ${status}`);
    user.status = status;
    if (status === 'ACTIVE') {
      user.failedAttempts = 0;
      user.lockedUntil = null;
    }
  }

  const meta = parseClientMeta(req);
  addAuditLog({
    eventName: 'User Profile & Role Updated',
    description:
      changes.length > 0
        ? `Updated ${user.fullName} (@${user.username}): ${changes.join('; ')}.`
        : `Saved ${user.fullName} (@${user.username}) with no field changes.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: changes.some((c) => c.startsWith('Role:'))
      ? 'User Role & Profile Changed'
      : changes.some((c) => c.startsWith('Status:'))
      ? 'User Status Changed'
      : 'User Profile Updated',
    impactedEntity: user.username,
    module: 'Users',
    ...meta,
  });
  persist();
  res.json(sanitizeUser(user));
});

apiRouter.post('/users/:id/reset-password', requireAuth, (req: AuthedRequest, res) => {
  if (!req.authPermissions?.special.resetPassword) {
    res.status(403).json({error: 'Missing Reset Password privilege'});
    return;
  }
  const db = getDb();
  const user = db.users.find((u) => u.id === req.params.id && !u.deletedAt);
  if (!user) {
    res.status(404).json({error: 'User not found'});
    return;
  }
  const {temporaryPassword} = req.body as {temporaryPassword?: string};
  const temp =
    temporaryPassword && temporaryPassword.trim().length >= 6
      ? temporaryPassword.trim()
      : `Guansa@${Math.floor(1000 + Math.random() * 9000)}`;

  user.passwordHash = bcrypt.hashSync(temp, 10);
  user.mustChangePassword = true;
  user.failedAttempts = 0;
  user.lockedUntil = null;
  if (user.status === 'LOCKED') user.status = 'ACTIVE';
  user.passwordUpdatedAt = new Date().toISOString();

  const meta = parseClientMeta(req);
  addAuditLog({
    eventName: 'Password Reset',
    description: `Administrator reset password for ${user.fullName} (@${user.username}). First-login password change enforced.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Admin Password Reset',
    impactedEntity: user.username,
    module: 'Users',
    ...meta,
  });
  persist();
  res.json({success: true, temporaryPassword: temp});
});

apiRouter.delete('/users/:id', requireAuth, requirePermission('users', 'delete'), (req: AuthedRequest, res) => {
  const db = getDb();
  if (req.params.id === req.authUser!.id) {
    res.status(400).json({error: 'You cannot delete your own active account'});
    return;
  }
  const user = db.users.find((u) => u.id === req.params.id && !u.deletedAt);
  if (!user) {
    res.status(404).json({error: 'User not found'});
    return;
  }
  user.deletedAt = new Date().toISOString();
  const meta = parseClientMeta(req);
  addAuditLog({
    eventName: 'User Soft Deleted',
    description: `Archived user account ${user.fullName} (@${user.username}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'User Archived',
    impactedEntity: user.username,
    module: 'Users',
    ...meta,
  });
  persist();
  res.json({success: true});
});

// ==================== BRANCHES ====================

apiRouter.post('/branches', requireAuth, requirePermission('settings', 'update'), (req: AuthedRequest, res) => {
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

apiRouter.put('/branches/:id', requireAuth, requirePermission('settings', 'update'), (req: AuthedRequest, res) => {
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

apiRouter.delete('/branches/:id', requireAuth, requirePermission('settings', 'update'), (req: AuthedRequest, res) => {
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
    eventName: 'Branch Soft Deleted',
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

// ==================== CATEGORIES ====================

apiRouter.post('/categories', requireAuth, requirePermission('categories', 'create'), (req: AuthedRequest, res) => {
  const {name, description, parentId, status} = req.body;
  if (!name) {
    res.status(400).json({error: 'Category name is required'});
    return;
  }
  const db = getDb();
  const category = {
    id: uid('cat'),
    name: String(name).trim(),
    description: String(description || ''),
    parentId: parentId || null,
    status: (status || 'ACTIVE') as 'ACTIVE' | 'INACTIVE',
    createdAt: new Date().toISOString(),
    deletedAt: null,
  };
  db.categories.unshift(category);
  addAuditLog({
    eventName: 'Category Created',
    description: `Created category "${category.name}" (Status: ${category.status}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Category Created',
    impactedEntity: category.name,
    module: 'Categories',
    ...parseClientMeta(req),
  });
  persist();
  res.status(201).json(category);
});

apiRouter.put('/categories/:id', requireAuth, requirePermission('categories', 'update'), (req: AuthedRequest, res) => {
  const db = getDb();
  const cat = db.categories.find((c) => c.id === req.params.id && !c.deletedAt);
  if (!cat) {
    res.status(404).json({error: 'Category not found'});
    return;
  }
  const {name, description, parentId, status} = req.body;
  const changes: string[] = [];
  if (name && String(name).trim() !== cat.name) {
    changes.push(`Name: "${cat.name}" → "${String(name).trim()}"`);
    cat.name = String(name).trim();
  }
  if (description !== undefined && String(description) !== cat.description) {
    changes.push(`Description updated`);
    cat.description = String(description);
  }
  if (parentId !== undefined && (parentId || null) !== cat.parentId) {
    const prevParent = db.categories.find((c) => c.id === cat.parentId)?.name || 'Root';
    const nextParent = db.categories.find((c) => c.id === parentId)?.name || 'Root';
    changes.push(`Parent: "${prevParent}" → "${nextParent}"`);
    cat.parentId = parentId || null;
  }
  if (status && status !== cat.status) {
    changes.push(`Status: ${cat.status} → ${status}`);
    cat.status = status;
  }
  addAuditLog({
    eventName: 'Category Updated',
    description:
      changes.length > 0
        ? `Updated category "${cat.name}": ${changes.join('; ')}.`
        : `Saved category "${cat.name}" with no field changes.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Category Updated',
    impactedEntity: cat.name,
    module: 'Categories',
    ...parseClientMeta(req),
  });
  persist();
  res.json(cat);
});

apiRouter.delete('/categories/:id', requireAuth, requirePermission('categories', 'delete'), (req: AuthedRequest, res) => {
  const db = getDb();
  const cat = db.categories.find((c) => c.id === req.params.id && !c.deletedAt);
  if (!cat) {
    res.status(404).json({error: 'Category not found'});
    return;
  }
  cat.deletedAt = new Date().toISOString();
  addAuditLog({
    eventName: 'Category Soft Deleted',
    description: `Archived category "${cat.name}".`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Category Archived',
    impactedEntity: cat.name,
    module: 'Categories',
    ...parseClientMeta(req),
  });
  persist();
  res.json({success: true});
});

// ==================== PRODUCTS ====================

apiRouter.post('/products', requireAuth, requirePermission('products', 'create'), (req: AuthedRequest, res) => {
  const body = req.body;
  if (!body.name || !body.sku || !body.categoryId) {
    res.status(400).json({error: 'Product name, SKU, and category are required'});
    return;
  }
  const db = getDb();
  if (db.products.some((p) => p.sku.toLowerCase() === String(body.sku).toLowerCase() && !p.deletedAt)) {
    res.status(409).json({error: 'A product with this SKU already exists'});
    return;
  }
  const initialQty = Number(body.currentQty || 0);
  const targetBranch = body.branchId || req.authUser!.branchId || 'branch-bole';
  const branchStocks: Record<string, number> = {};
  for (const b of db.branches.filter((br) => !br.deletedAt)) {
    branchStocks[b.id] = b.id === targetBranch ? initialQty : 0;
  }

  const product: Product = {
    id: uid('prod'),
    name: String(body.name).trim(),
    sku: String(body.sku).trim().toUpperCase(),
    barcode: String(body.barcode || `2001${Math.floor(100000000 + Math.random() * 899999999)}`),
    categoryId: String(body.categoryId),
    unit: String(body.unit || 'Piece'),
    variant: String(body.variant || ''),
    costPrice: Number(body.costPrice || 0),
    sellingPrice: Number(body.sellingPrice || 0),
    reorderLevel: Number(body.reorderLevel || 5),
    currentQty: initialQty,
    branchStocks,
    imageUrl: body.imageUrl || undefined,
    trackExpiry: Boolean(body.trackExpiry),
    isFinishedGood: Boolean(body.isFinishedGood),
    status: 'ACTIVE',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    deletedAt: null,
  };
  db.products.unshift(product);
  if (initialQty > 0) {
    db.movements.unshift({
      id: uid('mov'),
      productId: product.id,
      branchId: targetBranch,
      type: 'GRN_RECEIVE',
      reason: 'Opening stock balance',
      quantity: initialQty,
      balanceAfter: initialQty,
      reference: `INIT-${product.sku}`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      createdAt: new Date().toISOString(),
    });
  }
  evaluateProductAlerts(product);
  addAuditLog({
    eventName: 'Product Added',
    description: `Registered product "${product.name}" (SKU: ${product.sku}, Cost: ${product.costPrice} ETB, Selling: ${product.sellingPrice} ETB, Opening Qty: ${initialQty} ${product.unit}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Product Registered',
    impactedEntity: product.name,
    module: 'Products',
    ...parseClientMeta(req),
  });
  persist();
  res.status(201).json(product);
});

apiRouter.post('/products/import', requireAuth, requirePermission('products', 'create'), (req: AuthedRequest, res) => {
  const {items, branchId} = req.body as {items: Array<Record<string, any>>; branchId?: string};
  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({error: 'No products found to import'});
    return;
  }
  const db = getDb();
  const targetBranch = branchId || req.authUser!.branchId || 'branch-bole';
  let imported = 0;

  for (const row of items) {
    if (!row.name || !row.sku) continue;
    const sku = String(row.sku).trim().toUpperCase();
    if (db.products.some((p) => p.sku === sku && !p.deletedAt)) continue;
    const cat =
      db.categories.find(
        (c) => !c.deletedAt && c.name.toLowerCase() === String(row.category || '').toLowerCase()
      ) || db.categories.find((c) => !c.deletedAt);

    const qty = Number(row.currentQty || 0);
    const prod: Product = {
      id: uid('prod'),
      name: String(row.name).trim(),
      sku,
      barcode: String(row.barcode || `2001${Math.floor(100000000 + Math.random() * 899999999)}`),
      categoryId: cat?.id || 'cat-raw',
      unit: String(row.unit || 'Piece'),
      variant: String(row.variant || ''),
      costPrice: Number(row.costPrice || 0),
      sellingPrice: Number(row.sellingPrice || 0),
      reorderLevel: Number(row.reorderLevel || 5),
      currentQty: qty,
      branchStocks: {[targetBranch]: qty},
      trackExpiry: Boolean(row.trackExpiry),
      isFinishedGood: Boolean(row.isFinishedGood),
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      deletedAt: null,
    };
    db.products.unshift(prod);
    evaluateProductAlerts(prod);
    imported++;
  }

  addAuditLog({
    eventName: 'Products Bulk Imported',
    description: `Imported ${imported} products from Excel/CSV sheet into branch "${db.branches.find((b) => b.id === targetBranch)?.name || targetBranch}".`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Products Bulk Imported',
    impactedEntity: `${imported} Products`,
    module: 'Products',
    ...parseClientMeta(req),
  });
  persist();
  res.json({imported});
});

apiRouter.put('/products/:id', requireAuth, requirePermission('products', 'update'), (req: AuthedRequest, res) => {
  const db = getDb();
  const product = db.products.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!product) {
    res.status(404).json({error: 'Product not found'});
    return;
  }
  const body = req.body;
  const changes: string[] = [];

  if (body.name && String(body.name).trim() !== product.name) {
    changes.push(`Name: "${product.name}" → "${String(body.name).trim()}"`);
    product.name = String(body.name).trim();
  }
  if (body.sku && String(body.sku).trim().toUpperCase() !== product.sku) {
    changes.push(`SKU: "${product.sku}" → "${String(body.sku).trim().toUpperCase()}"`);
    product.sku = String(body.sku).trim().toUpperCase();
  }
  if (body.barcode && String(body.barcode).trim() !== product.barcode) {
    changes.push(`Barcode: "${product.barcode}" → "${String(body.barcode).trim()}"`);
    product.barcode = String(body.barcode).trim();
  }
  if (body.categoryId && String(body.categoryId) !== product.categoryId) {
    const prevCat = db.categories.find((c) => c.id === product.categoryId)?.name || product.categoryId;
    const nextCat = db.categories.find((c) => c.id === body.categoryId)?.name || body.categoryId;
    changes.push(`Category: "${prevCat}" → "${nextCat}"`);
    product.categoryId = String(body.categoryId);
  }
  if (body.unit && String(body.unit) !== product.unit) {
    changes.push(`Unit: "${product.unit}" → "${String(body.unit)}"`);
    product.unit = String(body.unit);
  }
  if (body.variant !== undefined && String(body.variant) !== product.variant) {
    changes.push(`Variant: "${product.variant || '—'}" → "${String(body.variant) || '—'}"`);
    product.variant = String(body.variant);
  }
  if (body.costPrice !== undefined && Number(body.costPrice) !== product.costPrice) {
    changes.push(`Cost Price: ${product.costPrice} → ${Number(body.costPrice)} ETB`);
    product.costPrice = Number(body.costPrice);
  }
  if (body.sellingPrice !== undefined && Number(body.sellingPrice) !== product.sellingPrice) {
    changes.push(`Selling Price: ${product.sellingPrice} → ${Number(body.sellingPrice)} ETB`);
    product.sellingPrice = Number(body.sellingPrice);
  }
  if (body.reorderLevel !== undefined && Number(body.reorderLevel) !== product.reorderLevel) {
    changes.push(`Reorder Level: ${product.reorderLevel} → ${Number(body.reorderLevel)}`);
    product.reorderLevel = Number(body.reorderLevel);
  }
  if (body.imageUrl !== undefined && (body.imageUrl || undefined) !== product.imageUrl) {
    changes.push(`Product image updated`);
    product.imageUrl = body.imageUrl || undefined;
  }
  if (body.trackExpiry !== undefined && Boolean(body.trackExpiry) !== product.trackExpiry) {
    changes.push(`Track Expiry: ${product.trackExpiry ? 'Yes' : 'No'} → ${Boolean(body.trackExpiry) ? 'Yes' : 'No'}`);
    product.trackExpiry = Boolean(body.trackExpiry);
  }
  if (body.isFinishedGood !== undefined && Boolean(body.isFinishedGood) !== product.isFinishedGood) {
    changes.push(`Finished Good: ${product.isFinishedGood ? 'Yes' : 'No'} → ${Boolean(body.isFinishedGood) ? 'Yes' : 'No'}`);
    product.isFinishedGood = Boolean(body.isFinishedGood);
  }
  if (body.status && body.status !== product.status) {
    changes.push(`Status: ${product.status} → ${body.status}`);
    product.status = body.status;
  }
  product.updatedAt = new Date().toISOString();

  evaluateProductAlerts(product);
  addAuditLog({
    eventName: 'Product Edited',
    description:
      changes.length > 0
        ? `Updated product "${product.name}" (SKU: ${product.sku}): ${changes.join('; ')}.`
        : `Saved product "${product.name}" (SKU: ${product.sku}) with no field changes.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Product Catalog Updated',
    impactedEntity: product.name,
    module: 'Products',
    ...parseClientMeta(req),
  });
  persist();
  res.json(product);
});

apiRouter.delete('/products/:id', requireAuth, requirePermission('products', 'delete'), (req: AuthedRequest, res) => {
  const db = getDb();
  const product = db.products.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!product) {
    res.status(404).json({error: 'Product not found'});
    return;
  }
  product.deletedAt = new Date().toISOString();
  addAuditLog({
    eventName: 'Product Soft Deleted',
    description: `Archived product "${product.name}" (SKU: ${product.sku}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Product Archived',
    impactedEntity: product.name,
    module: 'Products',
    ...parseClientMeta(req),
  });
  persist();
  res.json({success: true});
});

// ==================== INVENTORY & TRANSFERS ====================

apiRouter.post('/inventory/receive', requireAuth, requirePermission('inventory', 'create'), (req: AuthedRequest, res) => {
  const {productId, branchId, quantity, unitCost, receiveType, reference, batchNumber, expiryDate, reason} = req.body;
  if (!productId || !branchId || !quantity || Number(quantity) <= 0) {
    res.status(400).json({error: 'Product, branch, and positive quantity are required'});
    return;
  }
  const db = getDb();
  const product = db.products.find((p) => p.id === productId && !p.deletedAt);
  if (!product) {
    res.status(404).json({error: 'Product not found'});
    return;
  }
  const qty = Number(quantity);
  if (unitCost !== undefined && Number(unitCost) > 0) {
    product.costPrice = Number(unitCost);
  }
  const ref = reference || `GRN-${Date.now().toString().slice(-6)}`;
  const movType = (receiveType || 'GRN_RECEIVE') as StockMovement['type'];
  adjustProductStock({
    product,
    branchId,
    delta: qty,
    type: movType,
    reason: reason || `Stock received (${movType})`,
    reference: ref,
    batchNumber,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
  });

  if (batchNumber || expiryDate) {
    db.batches.unshift({
      id: uid('batch'),
      productId: product.id,
      branchId,
      batchNumber: batchNumber || `BCH-${Date.now().toString().slice(-6)}`,
      quantity: qty,
      unitCost: product.costPrice,
      receivedAt: new Date().toISOString(),
      expiryDate: expiryDate || null,
      deletedAt: null,
    });
  }

  const branchName = db.branches.find((b) => b.id === branchId)?.name || branchId;
  addAuditLog({
    eventName: 'Stock Received',
    description: `Received ${qty} ${product.unit} of "${product.name}" at "${branchName}" (Ref: ${ref}, Type: ${movType}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Stock Received (GRN)',
    impactedEntity: product.name,
    module: 'Inventory',
    ...parseClientMeta(req),
  });
  persist();
  res.json({product});
});

apiRouter.post('/inventory/out', requireAuth, requirePermission('inventory', 'update'), (req: AuthedRequest, res) => {
  const {productId, branchId, quantity, outType, reason, reference} = req.body;
  if (!productId || !branchId || !quantity || Number(quantity) <= 0) {
    res.status(400).json({error: 'Product, branch, and positive quantity are required'});
    return;
  }
  const db = getDb();
  const product = db.products.find((p) => p.id === productId && !p.deletedAt);
  if (!product) {
    res.status(404).json({error: 'Product not found'});
    return;
  }
  const qty = Number(quantity);
  const available = product.branchStocks[branchId] ?? 0;
  if (available < qty && outType !== 'ADJUSTMENT') {
    res.status(400).json({error: `Insufficient stock at selected branch (available: ${available} ${product.unit})`});
    return;
  }
  const ref = reference || `OUT-${Date.now().toString().slice(-6)}`;
  const movType = (outType || 'INTERNAL_CONSUMPTION') as StockMovement['type'];
  adjustProductStock({
    product,
    branchId,
    delta: -qty,
    type: movType,
    reason: reason || `Stock issued (${movType})`,
    reference: ref,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
  });

  const branchName = db.branches.find((b) => b.id === branchId)?.name || branchId;
  addAuditLog({
    eventName: 'Stock Issued',
    description: `Issued ${qty} ${product.unit} of "${product.name}" from "${branchName}" (${movType} · Ref: ${ref}${reason ? ` · ${reason}` : ''}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Stock Issued / Adjusted',
    impactedEntity: product.name,
    module: 'Inventory',
    ...parseClientMeta(req),
  });
  persist();
  res.json({product});
});

apiRouter.post('/inventory/transfer', requireAuth, requirePermission('inventory', 'update'), (req: AuthedRequest, res) => {
  const {fromBranchId, toBranchId, productId, quantity, notes} = req.body;
  if (!fromBranchId || !toBranchId || !productId || !quantity || Number(quantity) <= 0) {
    res.status(400).json({error: 'Source branch, target branch, product, and quantity required'});
    return;
  }
  if (fromBranchId === toBranchId) {
    res.status(400).json({error: 'Source and destination branches must be different'});
    return;
  }
  const db = getDb();
  const product = db.products.find((p) => p.id === productId && !p.deletedAt);
  if (!product) {
    res.status(404).json({error: 'Product not found'});
    return;
  }
  const qty = Number(quantity);
  const avail = product.branchStocks[fromBranchId] ?? 0;
  if (avail < qty) {
    res.status(400).json({error: `Insufficient stock in source branch (available: ${avail} ${product.unit})`});
    return;
  }
  const code = `TRF-${Date.now().toString().slice(-6)}`;
  adjustProductStock({
    product,
    branchId: fromBranchId,
    delta: -qty,
    type: 'TRANSFER_OUT',
    reason: notes || `Transfer to ${toBranchId}`,
    reference: code,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
  });
  adjustProductStock({
    product,
    branchId: toBranchId,
    delta: qty,
    type: 'TRANSFER_IN',
    reason: notes || `Transfer from ${fromBranchId}`,
    reference: code,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
  });

  const transfer = {
    id: uid('trf'),
    transferCode: code,
    fromBranchId,
    toBranchId,
    productId,
    quantity: qty,
    notes: String(notes || ''),
    status: 'COMPLETED' as const,
    createdBy: req.authUser!.fullName,
    createdAt: new Date().toISOString(),
    deletedAt: null,
  };
  db.transfers.unshift(transfer);
  const fromName = db.branches.find((b) => b.id === fromBranchId)?.name || fromBranchId;
  const toName = db.branches.find((b) => b.id === toBranchId)?.name || toBranchId;
  addAuditLog({
    eventName: 'Stock Transfer Completed',
    description: `Transferred ${qty} ${product.unit} of "${product.name}" from "${fromName}" → "${toName}" (${code}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Branch Stock Transfer',
    impactedEntity: product.name,
    module: 'Inventory',
    ...parseClientMeta(req),
  });
  persist();
  res.status(201).json({transfer, product});
});

// ==================== RAW MATERIAL REQUISITIONS & ALLOCATIONS ====================

apiRouter.get('/requisitions', requireAuth, requirePermission('requisitions', 'view'), (req: AuthedRequest, res) => {
  const db = getDb();
  const perms = req.authPermissions!;
  const canSeeAll = Boolean(
    perms.special?.viewAllStockAllocations ||
      perms.modules.requisitions?.update ||
      perms.modules.inventory?.update ||
      perms.modules.reports?.view
  );
  const reqs = (db.requisitions || []).filter((r) => !r.deletedAt);
  const allocs = db.allocations || [];
  res.json({
    requisitions: canSeeAll ? reqs : reqs.filter((r) => r.requestedById === req.authUser!.id),
    allocations: canSeeAll ? allocs : allocs.filter((a) => a.salesPersonId === req.authUser!.id),
  });
});

apiRouter.post('/requisitions', requireAuth, requirePermission('requisitions', 'create'), (req: AuthedRequest, res) => {
  const {productId, branchId, requestedQty, notes} = req.body as {
    productId?: string;
    branchId?: string;
    requestedQty?: number;
    notes?: string;
  };
  if (!productId || !branchId || !requestedQty || Number(requestedQty) <= 0) {
    res.status(400).json({error: 'Raw material, branch, and positive quantity are required'});
    return;
  }
  try {
    const db = getDb();
    const record = createStockRequisition({
      productId: String(productId),
      branchId: String(branchId),
      requestedQty: Number(requestedQty),
      notes: String(notes || ''),
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
    const prodName = db.products.find((p) => p.id === record.productId)?.name || record.productId;
    const branchName = db.branches.find((b) => b.id === record.branchId)?.name || record.branchId;
    addAuditLog({
      eventName: 'Raw Material Requested',
      description: `${req.authUser!.fullName} requested ${record.requestedQty} ${record.unit} of "${prodName}" from "${branchName}" (${record.requestCode}).`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'Raw Material Request Submitted',
      impactedEntity: `${record.requestCode} — ${prodName}`,
      module: 'Inventory',
      ...parseClientMeta(req),
    });
    res.status(201).json(record);
  } catch (err: any) {
    res.status(400).json({error: err.message});
  }
});

apiRouter.put('/requisitions/:id/review', requireAuth, requirePermission('requisitions', 'update'), (req: AuthedRequest, res) => {
  const {decision, approvedQty, reviewNotes} = req.body as {
    decision?: 'APPROVED' | 'REJECTED';
    approvedQty?: number;
    reviewNotes?: string;
  };
  if (decision !== 'APPROVED' && decision !== 'REJECTED') {
    res.status(400).json({error: 'Decision must be APPROVED or REJECTED'});
    return;
  }
  try {
    const db = getDb();
    const {requisition, allocation} = reviewStockRequisition({
      requisitionId: req.params.id,
      decision,
      approvedQty: approvedQty !== undefined ? Number(approvedQty) : undefined,
      reviewNotes: reviewNotes ? String(reviewNotes) : undefined,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
    const prodName = db.products.find((p) => p.id === requisition.productId)?.name || requisition.productId;
    const branchName = db.branches.find((b) => b.id === requisition.branchId)?.name || requisition.branchId;
    addAuditLog({
      eventName: decision === 'APPROVED' ? 'Raw Material Approved & Issued' : 'Raw Material Request Rejected',
      description:
        decision === 'APPROVED'
          ? `Approved ${requisition.requestCode}: deducted ${allocation?.allocatedQty} ${requisition.unit} of "${prodName}" from "${branchName}" stock and allocated to ${requisition.requestedByName} (${allocation?.allocationCode}).`
          : `Rejected ${requisition.requestCode} from ${requisition.requestedByName} for ${requisition.requestedQty} ${requisition.unit} "${prodName}"${reviewNotes ? `: ${reviewNotes}` : ''}.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: decision === 'APPROVED' ? 'Raw Material Approved' : 'Raw Material Rejected',
      impactedEntity: `${requisition.requestCode} — ${prodName}`,
      module: 'Inventory',
      ...parseClientMeta(req),
    });
    res.json({requisition, allocation});
  } catch (err: any) {
    const status = err.message.includes('not found') ? 404 : 400;
    res.status(status).json({error: err.message});
  }
});

apiRouter.delete('/requisitions/:id', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const reqRecord = (db.requisitions || []).find((r) => r.id === req.params.id && !r.deletedAt);
  if (!reqRecord) {
    res.status(404).json({error: 'Requisition not found'});
    return;
  }
  const perms = req.authPermissions!;
  const isOwnerPending = reqRecord.requestedById === req.authUser!.id && reqRecord.status === 'PENDING' && perms.modules.requisitions?.create;
  if (!perms.modules.requisitions?.delete && !isOwnerPending) {
    res.status(403).json({error: 'Permission denied to delete this request'});
    return;
  }
  if (reqRecord.status === 'APPROVED' && !perms.modules.requisitions?.delete) {
    res.status(400).json({error: 'Approved requests cannot be cancelled directly'});
    return;
  }
  reqRecord.deletedAt = new Date().toISOString();
  addAuditLog({
    eventName: 'Raw Material Request Cancelled',
    description: `Cancelled request ${reqRecord.requestCode} (${reqRecord.requestedQty} ${reqRecord.unit}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Requisition Archived',
    impactedEntity: reqRecord.requestCode,
    module: 'Inventory',
    ...parseClientMeta(req),
  });
  persist();
  res.json({success: true});
});

apiRouter.post('/allocations/:id/close', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const existing = (db.allocations || []).find((a) => a.id === req.params.id);
  if (!existing) {
    res.status(404).json({error: 'Allocation not found'});
    return;
  }
  const perms = req.authPermissions!;
  const canClose =
    Boolean(perms.modules.requisitions?.update || perms.special?.viewAllStockAllocations) ||
    (Boolean(perms.modules.requisitions?.create) && existing.salesPersonId === req.authUser!.id);
  if (!canClose) {
    res.status(403).json({error: 'Permission denied to finish or close this allocation'});
    return;
  }
  const {actualRemainingQty, notes} = req.body as {
    actualRemainingQty?: number;
    notes?: string;
  };
  try {
    const updated = closeSalesAllocation({
      allocationId: req.params.id,
      actualRemainingQty: actualRemainingQty !== undefined ? Number(actualRemainingQty) : 0,
      notes,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
    const prodName = db.products.find((p) => p.id === updated.productId)?.name || updated.productId;
    addAuditLog({
      eventName: 'Raw Material Batch Closed',
      description: `Closed ${updated.allocationCode} ("${prodName}" issued to ${updated.salesPersonName}): Allocated ${updated.allocatedQty} ${updated.unit}, Sales Used ${updated.usedQty} ${updated.unit}, Returned ${updated.returnedQty} ${updated.unit} → Status: ${updated.varianceStatus}${updated.varianceQty > 0 ? ` (${updated.varianceQty} ${updated.unit} / ${updated.varianceAmount.toLocaleString()} ETB)` : ''}.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: `Batch Variance: ${updated.varianceStatus}`,
      impactedEntity: `${updated.allocationCode} — ${prodName}`,
      module: 'Sales',
      ...parseClientMeta(req),
    });
    res.json(updated);
  } catch (err: any) {
    res.status(400).json({error: err.message});
  }
});

// ==================== RECIPES ====================

apiRouter.post('/recipes', requireAuth, requirePermission('recipes', 'create'), (req: AuthedRequest, res) => {
  const {name, finishedProductId, outputYieldQty, outputUnit, ingredients, notes} = req.body;
  if (!name || !finishedProductId || !outputYieldQty || !Array.isArray(ingredients) || ingredients.length === 0) {
    res.status(400).json({error: 'Recipe name, finished product, yield, and at least one ingredient are required'});
    return;
  }
  const db = getDb();
  const recipe = {
    id: uid('rec'),
    name: String(name).trim(),
    finishedProductId: String(finishedProductId),
    outputYieldQty: Number(outputYieldQty),
    outputUnit: String(outputUnit || 'Cup'),
    ingredients,
    notes: String(notes || ''),
    isActive: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    deletedAt: null,
  };
  db.recipes.unshift(recipe);
  addAuditLog({
    eventName: 'Recipe Created',
    description: `Configured recipe "${recipe.name}" yielding ${recipe.outputYieldQty} ${recipe.outputUnit} (${ingredients.length} ingredients).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Recipe Created',
    impactedEntity: recipe.name,
    module: 'Recipes',
    ...parseClientMeta(req),
  });
  persist();
  res.status(201).json(recipe);
});

apiRouter.put('/recipes/:id', requireAuth, requirePermission('recipes', 'update'), (req: AuthedRequest, res) => {
  const db = getDb();
  const recipe = db.recipes.find((r) => r.id === req.params.id && !r.deletedAt);
  if (!recipe) {
    res.status(404).json({error: 'Recipe not found'});
    return;
  }
  const {name, finishedProductId, outputYieldQty, outputUnit, ingredients, notes, isActive} = req.body;
  const changes: string[] = [];

  if (name && String(name).trim() !== recipe.name) {
    changes.push(`Name: "${recipe.name}" → "${String(name).trim()}"`);
    recipe.name = String(name).trim();
  }
  if (finishedProductId && String(finishedProductId) !== recipe.finishedProductId) {
    const prevProd = db.products.find((p) => p.id === recipe.finishedProductId)?.name || recipe.finishedProductId;
    const nextProd = db.products.find((p) => p.id === finishedProductId)?.name || finishedProductId;
    changes.push(`Finished Product: "${prevProd}" → "${nextProd}"`);
    recipe.finishedProductId = String(finishedProductId);
  }
  if (outputYieldQty !== undefined && Number(outputYieldQty) !== recipe.outputYieldQty) {
    changes.push(`Yield: ${recipe.outputYieldQty} → ${Number(outputYieldQty)}`);
    recipe.outputYieldQty = Number(outputYieldQty);
  }
  if (outputUnit && String(outputUnit) !== recipe.outputUnit) {
    changes.push(`Output Unit: "${recipe.outputUnit}" → "${String(outputUnit)}"`);
    recipe.outputUnit = String(outputUnit);
  }
  if (Array.isArray(ingredients) && JSON.stringify(ingredients) !== JSON.stringify(recipe.ingredients)) {
    changes.push(`Ingredients: ${recipe.ingredients.length} → ${ingredients.length} items updated`);
    recipe.ingredients = ingredients;
  }
  if (notes !== undefined && String(notes) !== recipe.notes) {
    changes.push(`Production notes updated`);
    recipe.notes = String(notes);
  }
  if (isActive !== undefined && Boolean(isActive) !== recipe.isActive) {
    changes.push(`Active: ${recipe.isActive ? 'Yes' : 'No'} → ${Boolean(isActive) ? 'Yes' : 'No'}`);
    recipe.isActive = Boolean(isActive);
  }
  recipe.updatedAt = new Date().toISOString();

  addAuditLog({
    eventName: 'Recipe Updated',
    description:
      changes.length > 0
        ? `Updated recipe "${recipe.name}": ${changes.join('; ')}.`
        : `Saved recipe "${recipe.name}" with no field changes.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Recipe Updated',
    impactedEntity: recipe.name,
    module: 'Recipes',
    ...parseClientMeta(req),
  });
  persist();
  res.json(recipe);
});

apiRouter.post('/recipes/:id/produce', requireAuth, requirePermission('recipes', 'update'), (req: AuthedRequest, res) => {
  const db = getDb();
  const recipe = db.recipes.find((r) => r.id === req.params.id && !r.deletedAt);
  if (!recipe) {
    res.status(404).json({error: 'Recipe not found'});
    return;
  }
  const {batchesCount, branchId, manualOverride} = req.body as {
    batchesCount: number;
    branchId: string;
    manualOverride?: boolean;
  };
  const count = Number(batchesCount || 1);
  if (count <= 0) {
    res.status(400).json({error: 'Production batch count must be positive'});
    return;
  }
  const ref = `PRD-${Date.now().toString().slice(-6)}`;
  const targetBranch = branchId || req.authUser!.branchId || 'branch-bole';

  for (const ing of recipe.ingredients) {
    const ingProd = db.products.find((p) => p.id === ing.ingredientId && !p.deletedAt);
    if (!ingProd) continue;
    const needed = Number((ing.quantity * count).toFixed(4));
    if (!manualOverride && ingProd.currentQty < needed) {
      res.status(400).json({error: `Insufficient ${ingProd.name}: needs ${needed} ${ingProd.unit}`});
      return;
    }
    const useBranch =
      (ingProd.branchStocks[targetBranch] ?? 0) >= needed
        ? targetBranch
        : Object.keys(ingProd.branchStocks)[0] || targetBranch;
    adjustProductStock({
      product: ingProd,
      branchId: useBranch,
      delta: -needed,
      type: 'RECIPE_CONSUMPTION',
      reason: `Production run: ${recipe.name} (x${count})`,
      reference: ref,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
  }

  const finished = db.products.find((p) => p.id === recipe.finishedProductId && !p.deletedAt);
  const producedUnits = Number((recipe.outputYieldQty * count).toFixed(3));
  if (finished) {
    adjustProductStock({
      product: finished,
      branchId: targetBranch,
      delta: producedUnits,
      type: 'GRN_RECEIVE',
      reason: `Produced from recipe ${recipe.name}`,
      reference: ref,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
  }

  addAuditLog({
    eventName: 'Recipe Production Executed',
    description: `Produced ${producedUnits} ${recipe.outputUnit} via "${recipe.name}" (${ref}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Recipe Production Executed',
    impactedEntity: recipe.name,
    module: 'Recipes',
    ...parseClientMeta(req),
  });
  persist();
  res.json({success: true, reference: ref, producedUnits});
});

apiRouter.delete('/recipes/:id', requireAuth, requirePermission('recipes', 'delete'), (req: AuthedRequest, res) => {
  const db = getDb();
  const recipe = db.recipes.find((r) => r.id === req.params.id && !r.deletedAt);
  if (!recipe) {
    res.status(404).json({error: 'Recipe not found'});
    return;
  }
  recipe.deletedAt = new Date().toISOString();
  addAuditLog({
    eventName: 'Recipe Soft Deleted',
    description: `Archived recipe "${recipe.name}".`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Recipe Archived',
    impactedEntity: recipe.name,
    module: 'Recipes',
    ...parseClientMeta(req),
  });
  persist();
  res.json({success: true});
});

// ==================== PURCHASES ====================

apiRouter.post('/purchases', requireAuth, requirePermission('purchases', 'create'), (req: AuthedRequest, res) => {
  const {supplierName, branchId, items, notes, grnNumber, attachmentName, attachmentDataUrl} = req.body;
  if (!supplierName || !branchId || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({error: 'Supplier, branch, and at least one item are required'});
    return;
  }
  try {
    const grn = grnNumber || `GRN-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`;
    const purchase = processPurchaseReceipt({
      grnNumber: grn,
      supplierName: String(supplierName).trim(),
      branchId: String(branchId),
      items,
      notes: String(notes || ''),
      attachmentName,
      attachmentDataUrl,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
    addAuditLog({
      eventName: 'Purchase Recorded',
      description: `Recorded purchase ${purchase.grnNumber} from "${purchase.supplierName}" totaling ${purchase.totalAmount.toLocaleString()} ETB (${purchase.items.length} line items).`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'Purchase Recorded',
      impactedEntity: purchase.grnNumber,
      module: 'Purchases',
      ...parseClientMeta(req),
    });
    res.status(201).json(purchase);
  } catch (err: any) {
    res.status(400).json({error: err.message});
  }
});

apiRouter.put('/purchases/:id', requireAuth, requirePermission('purchases', 'update'), (req: AuthedRequest, res) => {
  const {supplierName, branchId, items, notes, attachmentName, attachmentDataUrl} = req.body;
  if (!supplierName || !branchId || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({error: 'Supplier, branch, and at least one item are required'});
    return;
  }
  try {
    const db = getDb();
    const {purchase, prev} = updatePurchaseReceipt({
      purchaseId: req.params.id,
      supplierName: String(supplierName).trim(),
      branchId: String(branchId),
      items,
      notes: String(notes || ''),
      attachmentName,
      attachmentDataUrl,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });

    const changes: string[] = [];
    if (prev.supplierName !== purchase.supplierName) {
      changes.push(`Supplier: "${prev.supplierName}" → "${purchase.supplierName}"`);
    }
    if (prev.branchId !== purchase.branchId) {
      const prevBr = db.branches.find((b) => b.id === prev.branchId)?.name || prev.branchId;
      const nextBr = db.branches.find((b) => b.id === purchase.branchId)?.name || purchase.branchId;
      changes.push(`Branch: "${prevBr}" → "${nextBr}"`);
    }
    if (prev.totalAmount !== purchase.totalAmount) {
      changes.push(`Total: ${prev.totalAmount.toLocaleString()} → ${purchase.totalAmount.toLocaleString()} ETB`);
    }
    if (prev.itemsCount !== purchase.items.length) {
      changes.push(`Line items: ${prev.itemsCount} → ${purchase.items.length} rows`);
    }
    if (prev.notes !== purchase.notes) {
      changes.push(`Notes updated`);
    }

    addAuditLog({
      eventName: 'Purchase Updated',
      description:
        changes.length > 0
          ? `Updated purchase ${purchase.grnNumber}: ${changes.join('; ')}.`
          : `Saved purchase ${purchase.grnNumber} with no field changes.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'Purchase Updated',
      impactedEntity: purchase.grnNumber,
      module: 'Purchases',
      ...parseClientMeta(req),
    });
    res.json(purchase);
  } catch (err: any) {
    const status = err.message === 'Purchase record not found' ? 404 : 400;
    res.status(status).json({error: err.message});
  }
});

apiRouter.delete('/purchases/:id', requireAuth, requirePermission('purchases', 'delete'), (req: AuthedRequest, res) => {
  const db = getDb();
  const pur = db.purchases.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!pur) {
    res.status(404).json({error: 'Purchase record not found'});
    return;
  }
  pur.deletedAt = new Date().toISOString();
  addAuditLog({
    eventName: 'Purchase Soft Deleted',
    description: `Archived purchase record ${pur.grnNumber} (${pur.supplierName}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Purchase Archived',
    impactedEntity: pur.grnNumber,
    module: 'Purchases',
    ...parseClientMeta(req),
  });
  persist();
  res.json({success: true});
});

// ==================== SALES ====================

apiRouter.post('/sales', requireAuth, requirePermission('sales', 'create'), (req: AuthedRequest, res) => {
  const {customerName, branchId, paymentMethod, items, discount, manualOverride, salesPersonId} = req.body;
  if (!branchId || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({error: 'Branch and at least one sale item are required'});
    return;
  }
  if (manualOverride && !req.authPermissions?.special.manualRecipeOverride) {
    res.status(403).json({error: 'Your role does not permit manual recipe override'});
    return;
  }
  const canAttributeOthers = Boolean(
    req.authPermissions?.special?.viewAllStockAllocations ||
      req.authPermissions?.modules.requisitions?.update ||
      req.authPermissions?.modules.sales?.update
  );
  const resolvedSellerId =
    salesPersonId && canAttributeOthers ? String(salesPersonId) : req.authUser!.id;
  try {
    const invoice = `INV-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`;
    const sale = processSaleTransaction({
      invoiceNumber: invoice,
      customerName: String(customerName || 'Walk-in Guest').trim(),
      branchId: String(branchId),
      paymentMethod: paymentMethod || 'CASH',
      items,
      discount: Number(discount || 0),
      manualOverride: Boolean(manualOverride),
      salesPersonId: resolvedSellerId,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });


  const recipeSummary = sale.items
  .filter(
    (item: (typeof sale.items)[number]) =>
      item.recipeUsed && (item.recipeDeductions?.length ?? 0) > 0
  )
  .flatMap((item: (typeof sale.items)[number]) =>
    (item.recipeDeductions ?? []).map(
      (deduction) =>
        `${deduction.deductedQty} ${deduction.unit} ${deduction.ingredientName}`
    )
  )
  .join(', ');


    addAuditLog({
      eventName: 'Sale Recorded',
      description: `Completed ${sale.invoiceNumber} for "${sale.customerName}" (${sale.totalAmount.toLocaleString()} ETB, ${sale.paymentMethod})${recipeSummary ? `; auto-consumed: ${recipeSummary}` : ''}.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'Sale Completed',
      impactedEntity: sale.invoiceNumber,
      module: 'Sales',
      ...parseClientMeta(req),
    });
    res.status(201).json(sale);
  } catch (err: any) {
    res.status(400).json({error: err.message});
  }
});

apiRouter.put('/sales/:id', requireAuth, requirePermission('sales', 'update'), (req: AuthedRequest, res) => {
  const {customerName, branchId, paymentMethod, items, discount, manualOverride} = req.body;
  if (!branchId || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({error: 'Branch and at least one sale item are required'});
    return;
  }
  const db = getDb();
  const existing = db.sales.find((s) => s.id === req.params.id && !s.deletedAt);
  if (!existing) {
    res.status(404).json({error: 'Sale record not found'});
    return;
  }
  if (
    Boolean(manualOverride) !== existing.manualOverride &&
    Boolean(manualOverride) &&
    !req.authPermissions?.special.manualRecipeOverride
  ) {
    res.status(403).json({error: 'Your role does not permit manual recipe override'});
    return;
  }
  try {
    const {sale, prev} = updateSaleTransaction({
      saleId: req.params.id,
      customerName: String(customerName || 'Walk-in Guest').trim(),
      branchId: String(branchId),
      paymentMethod: paymentMethod || 'CASH',
      items,
      discount: Number(discount || 0),
      manualOverride: Boolean(manualOverride),
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });

    const changes: string[] = [];
    if (prev.customerName !== sale.customerName) {
      changes.push(`Customer: "${prev.customerName}" → "${sale.customerName}"`);
    }
    if (prev.branchId !== sale.branchId) {
      const prevBr = db.branches.find((b) => b.id === prev.branchId)?.name || prev.branchId;
      const nextBr = db.branches.find((b) => b.id === sale.branchId)?.name || sale.branchId;
      changes.push(`Branch: "${prevBr}" → "${nextBr}"`);
    }
    if (prev.paymentMethod !== sale.paymentMethod) {
      changes.push(`Payment: ${prev.paymentMethod} → ${sale.paymentMethod}`);
    }
    if (prev.discount !== sale.discount) {
      changes.push(`Discount: ${prev.discount} → ${sale.discount} ETB`);
    }
    if (prev.totalAmount !== sale.totalAmount) {
      changes.push(`Total: ${prev.totalAmount.toLocaleString()} → ${sale.totalAmount.toLocaleString()} ETB`);
    }
    if (prev.manualOverride !== sale.manualOverride) {
      changes.push(`Manual Override: ${prev.manualOverride ? 'Yes' : 'No'} → ${sale.manualOverride ? 'Yes' : 'No'}`);
    }
    if (prev.itemsCount !== sale.items.length) {
      changes.push(`Line items: ${prev.itemsCount} → ${sale.items.length} items`);
    }

    addAuditLog({
      eventName: 'Sale Updated',
      description:
        changes.length > 0
          ? `Updated sale ${sale.invoiceNumber}: ${changes.join('; ')}.`
          : `Saved sale ${sale.invoiceNumber} with no field changes.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'Sale Updated',
      impactedEntity: sale.invoiceNumber,
      module: 'Sales',
      ...parseClientMeta(req),
    });
    res.json(sale);
  } catch (err: any) {
    const status = err.message === 'Sale record not found' ? 404 : 400;
    res.status(status).json({error: err.message});
  }
});

apiRouter.post('/sales/import', requireAuth, requirePermission('sales', 'create'), (req: AuthedRequest, res) => {
  const {rows, branchId} = req.body as {rows: Array<Record<string, any>>; branchId?: string};
  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({error: 'No sales rows found to import'});
    return;
  }
  const db = getDb();
  const targetBranch = branchId || req.authUser!.branchId || 'branch-piassa';
  let imported = 0;

  for (const row of rows) {
    const prod = db.products.find(
      (p) =>
        !p.deletedAt &&
        (p.sku.toLowerCase() === String(row.sku || '').toLowerCase() ||
          p.name.toLowerCase() === String(row.productName || '').toLowerCase())
    );
    if (!prod) continue;
    const qty = Number(row.quantity || 1);
    const price = Number(row.unitPrice || prod.sellingPrice);
    try {
      processSaleTransaction({
        invoiceNumber: String(row.invoiceNumber || `POS-${Date.now().toString().slice(-5)}-${imported}`),
        customerName: String(row.customerName || 'POS Import'),
        branchId: targetBranch,
        paymentMethod: (row.paymentMethod || 'CASH') as 'CASH' | 'TELEBIRR' | 'BANK_TRANSFER' | 'CARD',
        items: [{productId: prod.id, quantity: qty, unitPrice: price}],
        discount: Number(row.discount || 0),
        manualOverride: true,
        actorId: req.authUser!.id,
        actorName: req.authUser!.fullName,
      });
      imported++;
    } catch {
      // skip invalid row
    }
  }

  addAuditLog({
    eventName: 'POS Sales Imported',
    description: `Imported ${imported} POS sales rows via Excel/CSV into branch "${db.branches.find((b) => b.id === targetBranch)?.name || targetBranch}".`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'POS Sales Imported',
    impactedEntity: `${imported} Sales`,
    module: 'Sales',
    ...parseClientMeta(req),
  });
  res.json({imported});
});

apiRouter.delete('/sales/:id', requireAuth, requirePermission('sales', 'delete'), (req: AuthedRequest, res) => {
  try {
    const sale = softDeleteSaleTransaction({
      saleId: req.params.id,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
    addAuditLog({
      eventName: 'Sale Soft Deleted',
      description: `Archived sale invoice ${sale.invoiceNumber} (${sale.customerName}) and restored stock/allocation balances.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'Sale Archived',
      impactedEntity: sale.invoiceNumber,
      module: 'Sales',
      ...parseClientMeta(req),
    });
    res.json({success: true});
  } catch (err: any) {
    const status = err.message === 'Sale not found' ? 404 : 400;
    res.status(status).json({error: err.message});
  }
});

// ==================== ALERTS & AUDIT LOGS ====================

apiRouter.patch('/alerts/:id/read', requireAuth, (req, res) => {
  const db = getDb();
  const alert = db.alerts.find((a) => a.id === req.params.id);
  if (alert) alert.isRead = true;
  persist();
  res.json({success: true});
});

apiRouter.post('/alerts/read-all', requireAuth, (_req, res) => {
  const db = getDb();
  db.alerts.forEach((a) => {
    a.isRead = true;
  });
  persist();
  res.json({success: true});
});

apiRouter.post('/audit-logs/prune', requireAuth, requirePermission('auditLogs', 'delete'), (req: AuthedRequest, res) => {
  const db = getDb();
  const retentionDays = Number(req.body.retentionDays || db.config.security.auditRetentionDays || 365);
  const cutoff = Date.now() - retentionDays * 86400000;
  const before = db.auditLogs.length;
  db.auditLogs = db.auditLogs.filter((a) => new Date(a.createdAt).getTime() >= cutoff);
  const removed = before - db.auditLogs.length;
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

// ==================== SETTINGS & BACKUP ====================

apiRouter.put('/settings', requireAuth, requirePermission('settings', 'update'), (req: AuthedRequest, res) => {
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

apiRouter.post('/settings/test-smtp', requireAuth, requirePermission('settings', 'update'), async (req: AuthedRequest, res) => {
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
    res.json({success: true, message: `SMTP connection to ${smtp.host} verified successfully.`});
  } catch (err: any) {
    res.status(400).json({error: `SMTP verification failed: ${err.message}`});
  }
});

apiRouter.get('/backup/export', requireAuth, requirePermission('settings', 'export'), (req: AuthedRequest, res) => {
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

apiRouter.post('/backup/restore', requireAuth, requirePermission('settings', 'update'), async (req: AuthedRequest, res) => {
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

apiRouter.post('/database/reconnect', requireAuth, requirePermission('settings', 'update'), async (_req: AuthedRequest, res) => {
  const envPath = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(envPath)) {
    dotenv.config({path: envPath, override: true});
  }
  const result = await initDb();
  const status = getStorageStatus();
  res.json({
    ...status,
    reconnected: result.backend === 'postgres',
  });
});
