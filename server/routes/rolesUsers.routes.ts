import bcrypt from 'bcryptjs';
import {Router} from 'express';
import {addAuditLog, getDb, persist, uid} from '../db/store.ts';
import {
  type AuthedRequest,
  parseClientMeta,
  requireAuth,
  requirePermission,
} from '../middleware/auth.ts';
import {
  isValidEthiopianPhone,
  normalizeEthiopianPhone,
  validatePasswordAgainstPolicy,
} from '../utils/otp.ts';
import {sanitizeUser} from './shared.ts';

export const rolesUsersRouter = Router();

// ==================== ROLES ====================

rolesUsersRouter.get('/roles', requireAuth, requirePermission('roles', 'view'), (_req, res) => {
  res.json(getDb().roles.filter((r) => !r.deletedAt));
});

rolesUsersRouter.post('/roles', requireAuth, requirePermission('roles', 'create'), (req: AuthedRequest, res) => {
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
  const expiryMins = Math.max(
    1,
    Math.min(120, Number(otpExpirationMinutes || db.config.security.otpExpirationMinutes || 5))
  );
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
  addAuditLog({
    eventName: 'Role Created',
    description: `Created role "${role.name}" with OTP expiry ${expiryMins} min.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Role Created',
    impactedEntity: role.name,
    module: 'Roles',
    ...parseClientMeta(req),
  });
  persist();
  res.status(201).json(role);
});

rolesUsersRouter.put('/roles/:id', requireAuth, requirePermission('roles', 'update'), (req: AuthedRequest, res) => {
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
      for (const sp of [
        'resetPassword',
        'manageUsers',
        'manualRecipeOverride',
        'viewAllStockAllocations',
        'manageApprovedRequisitions',
      ]) {
        const oldVal = Boolean((role.permissions.special as any)[sp]);
        const newVal = Boolean(permissions.special[sp]);
        if (oldVal !== newVal) {
          permChanges.push(`${sp}: ${oldVal ? 'ON' : 'OFF'} → ${newVal ? 'ON' : 'OFF'}`);
        }
      }
    }
    if (permChanges.length > 0) {
      changes.push(
        `Permissions: ${permChanges.slice(0, 5).join('; ')}${
          permChanges.length > 5 ? ` (+${permChanges.length - 5} more)` : ''
        }`
      );
    }
    role.permissions = permissions;
  }
  role.updatedAt = new Date().toISOString();
  addAuditLog({
    eventName: 'Role Updated',
    description:
      changes.length > 0
        ? `Updated role "${role.name}": ${changes.join('; ')}.`
        : `Saved role "${role.name}" with no field changes.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Role Permissions / Policy Updated',
    impactedEntity: role.name,
    module: 'Roles',
    ...parseClientMeta(req),
  });
  persist();
  res.json(role);
});

rolesUsersRouter.put('/security/role-otp-expiry', requireAuth, requirePermission('settings', 'update'), (req: AuthedRequest, res) => {
  const {roleId, otpExpirationMinutes} = req.body as {
    roleId?: string;
    otpExpirationMinutes?: number;
  };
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

rolesUsersRouter.delete('/roles/:id', requireAuth, requirePermission('roles', 'delete'), (req: AuthedRequest, res) => {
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
  addAuditLog({
    eventName: 'Role Deleted',
    description: `Archived role "${role.name}".`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Role Archived',
    impactedEntity: role.name,
    module: 'Roles',
    ...parseClientMeta(req),
  });
  persist();
  res.json({success: true});
});

// ==================== USERS ====================

rolesUsersRouter.get('/users', requireAuth, requirePermission('users', 'view'), (_req, res) => {
  res.json(getDb().users.filter((u) => !u.deletedAt).map(sanitizeUser));
});

rolesUsersRouter.post('/users', requireAuth, requirePermission('users', 'create'), (req: AuthedRequest, res) => {
  const {
    fullName,
    username,
    email,
    phone,
    password,
    roleId,
    branchId,
    branchAccessMode,
    allowedBranchIds,
    otpEnabled,
    otpChannel,
  } = req.body;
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
  const normalizedUsername = String(username).trim().toLowerCase();
  const normalizedEmail = String(email).trim().toLowerCase();
  const normalizedPhone = normalizeEthiopianPhone(String(phone));

  if (
    db.users.some(
      (u) => !u.deletedAt && u.username.trim().toLowerCase() === normalizedUsername
    )
  ) {
    res.status(409).json({error: 'Username already exists. Please choose a unique username.'});
    return;
  }
  if (
    db.users.some(
      (u) => !u.deletedAt && u.email.trim().toLowerCase() === normalizedEmail
    )
  ) {
    res.status(409).json({error: 'Email address already exists. Each user must have a unique email.'});
    return;
  }
  if (
    db.users.some(
      (u) => !u.deletedAt && normalizeEthiopianPhone(u.phone || '') === normalizedPhone
    )
  ) {
    res.status(409).json({error: 'Phone number already exists. Each user must have a unique phone number.'});
    return;
  }

  const targetRole = db.roles.find((r) => r.id === String(roleId) && !r.deletedAt);
  const isSuperRole =
    String(roleId) === 'role-super-admin' ||
    (targetRole?.name || '').trim().toLowerCase() === 'super admin';
  const primaryBranchId = String(branchId || 'branch-bole');
  const activeBranchSet = new Set(db.branches.filter((b) => !b.deletedAt).map((b) => b.id));
  const resolvedMode = isSuperRole
    ? ('ALL' as const)
    : branchAccessMode === 'ALL' || branchAccessMode === 'SELECTED' || branchAccessMode === 'SINGLE'
    ? (branchAccessMode as 'SINGLE' | 'SELECTED' | 'ALL')
    : ('SINGLE' as const);
  const resolvedAllowedIds =
    resolvedMode === 'ALL'
      ? Array.from(activeBranchSet)
      : resolvedMode === 'SELECTED'
      ? Array.from(
          new Set([
            primaryBranchId,
            ...(Array.isArray(allowedBranchIds)
              ? allowedBranchIds.map(String).filter((id) => activeBranchSet.has(id))
              : []),
          ])
        )
      : [primaryBranchId];

  const user = {
    id: uid('user'),
    fullName: String(fullName).trim(),
    username: String(username).trim(),
    email: String(email).trim(),
    phone: normalizedPhone,
    passwordHash: bcrypt.hashSync(password, 10),
    roleId: String(roleId),
    branchId: primaryBranchId,
    branchAccessMode: resolvedMode,
    allowedBranchIds: resolvedAllowedIds,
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
  const roleName = targetRole?.name || user.roleId;
  const branchName = db.branches.find((b) => b.id === user.branchId)?.name || user.branchId;
  const scopeLabel =
    resolvedMode === 'ALL'
      ? 'All Branches'
      : resolvedMode === 'SELECTED'
      ? `Selected (${resolvedAllowedIds.length} branches)`
      : `Single (${branchName})`;
  addAuditLog({
    eventName: 'User Created',
    description: `Created user ${user.fullName} (@${user.username}) with Role "${roleName}", Branch "${branchName}", Branch Scope: ${scopeLabel}, OTP ${user.otpEnabled ? 'ON (Email & SMS)' : 'OFF'}.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'User Account Created',
    impactedEntity: user.username,
    module: 'Users',
    ...parseClientMeta(req),
  });
  persist();
  res.status(201).json(sanitizeUser(user));
});

rolesUsersRouter.put('/users/:id', requireAuth, requirePermission('users', 'update'), (req: AuthedRequest, res) => {
  const db = getDb();
  const user = db.users.find((u) => u.id === req.params.id && !u.deletedAt);
  if (!user) {
    res.status(404).json({error: 'User not found'});
    return;
  }
  const {
    fullName,
    email,
    phone,
    roleId,
    branchId,
    branchAccessMode,
    allowedBranchIds,
    otpEnabled,
    otpChannel,
    status,
  } = req.body;
  if (phone && !isValidEthiopianPhone(phone)) {
    res.status(400).json({error: 'Invalid Ethiopian phone number'});
    return;
  }

  if (email !== undefined && String(email).trim()) {
    const nextEmailNorm = String(email).trim().toLowerCase();
    if (
      db.users.some(
        (u) =>
          !u.deletedAt &&
          u.id !== user.id &&
          u.email.trim().toLowerCase() === nextEmailNorm
      )
    ) {
      res.status(409).json({error: 'Email address already exists. Each user must have a unique email.'});
      return;
    }
  }
  if (phone !== undefined && String(phone).trim()) {
    const nextPhoneNorm = normalizeEthiopianPhone(String(phone));
    if (
      db.users.some(
        (u) =>
          !u.deletedAt &&
          u.id !== user.id &&
          normalizeEthiopianPhone(u.phone || '') === nextPhoneNorm
      )
    ) {
      res.status(409).json({error: 'Phone number already exists. Each user must have a unique phone number.'});
      return;
    }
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
  if (branchAccessMode !== undefined || allowedBranchIds !== undefined) {
    const activeBranchSet = new Set(db.branches.filter((b) => !b.deletedAt).map((b) => b.id));
    const currentRole = db.roles.find((r) => r.id === user.roleId && !r.deletedAt);
    const isSuperRole =
      user.roleId === 'role-super-admin' ||
      (currentRole?.name || '').trim().toLowerCase() === 'super admin';
    const prevMode = user.branchAccessMode || 'SINGLE';
    const nextMode = isSuperRole
      ? ('ALL' as const)
      : branchAccessMode === 'ALL' || branchAccessMode === 'SELECTED' || branchAccessMode === 'SINGLE'
      ? (branchAccessMode as 'SINGLE' | 'SELECTED' | 'ALL')
      : prevMode;
    const nextAllowed =
      nextMode === 'ALL'
        ? Array.from(activeBranchSet)
        : nextMode === 'SELECTED'
        ? Array.from(
            new Set([
              user.branchId,
              ...(Array.isArray(allowedBranchIds)
                ? allowedBranchIds.map(String).filter((id) => activeBranchSet.has(id))
                : (user.allowedBranchIds || []).filter((id) => activeBranchSet.has(id))),
            ])
          )
        : [user.branchId];
    if (
      prevMode !== nextMode ||
      JSON.stringify([...(user.allowedBranchIds || [])].sort()) !==
        JSON.stringify([...nextAllowed].sort())
    ) {
      changes.push(`Branch Access: ${prevMode} → ${nextMode} (${nextAllowed.length} branch(es))`);
    }
    user.branchAccessMode = nextMode;
    user.allowedBranchIds = nextAllowed;
  } else if (user.branchAccessMode === 'SINGLE') {
    user.allowedBranchIds = [user.branchId];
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
    ...parseClientMeta(req),
  });
  persist();
  res.json(sanitizeUser(user));
});

rolesUsersRouter.post('/users/:id/reset-password', requireAuth, (req: AuthedRequest, res) => {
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

  addAuditLog({
    eventName: 'Password Reset',
    description: `Administrator reset password for ${user.fullName} (@${user.username}). First-login password change enforced.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Admin Password Reset',
    impactedEntity: user.username,
    module: 'Users',
    ...parseClientMeta(req),
  });
  persist();
  res.json({success: true, temporaryPassword: temp});
});

rolesUsersRouter.delete('/users/:id', requireAuth, requirePermission('users', 'delete'), (req: AuthedRequest, res) => {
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
  addAuditLog({
    eventName: 'User Deleted',
    description: `Archived user account ${user.fullName} (@${user.username}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'User Archived',
    impactedEntity: user.username,
    module: 'Users',
    ...parseClientMeta(req),
  });
  persist();
  res.json({success: true});
});
