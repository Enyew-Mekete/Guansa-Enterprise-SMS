import {AsyncLocalStorage} from 'async_hooks';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {Pool} from 'pg';
import type {AppDatabase, AuditLog} from '../../src/types/index.ts';
import {
  getDatabaseUrl,
  hasValidPostgresConfig,
  isAutoSeedAllowed,
  isJsonMigrationAllowed,
  isPlaceholderDatabaseUrl,
  isProductionEnv,
  sanitizePgTarget,
} from '../config/env.ts';
import {runPostgresMigration} from './migrate.ts';
import {loadDatabaseFromPostgres, syncDatabaseToPostgres} from './pgSync.ts';
import {createSeedDatabase} from './seedData.ts';

function getDataDir(): string {
  return path.dirname(getDbFilePath());
}

function getDbFilePath(): string {
  return process.env.LOCAL_DB_FILE
    ? path.resolve(process.env.LOCAL_DB_FILE)
    : path.resolve(process.cwd(), 'server', 'data', 'guansa_db.json');
}

export class DatabaseUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseUnavailableError';
  }
}

export interface DbRequestContext {
  db: AppDatabase;
  baseline: AppDatabase;
  dirty: boolean;
  fullReplace: boolean;
  committed: boolean;
  mode: 'postgres' | 'local-json';
  auditPruneCutoff?: string;
  holdsWriteLock: boolean;
}

const dbContextStorage = new AsyncLocalStorage<DbRequestContext>();

let memoryDb: AppDatabase | null = null;
let pgPool: Pool | null = null;
let activeBackend: 'postgres' | 'local-json' =
  isProductionEnv() || hasValidPostgresConfig() ? 'postgres' : 'local-json';
let postgresTarget: string | null = null;
let lastPostgresError: string | null = null;
let initialized = false;
let initPromise: Promise<{backend: 'postgres' | 'local-json'; error?: string}> | null = null;
let writeQueue: Promise<void> = Promise.resolve();
let writeLockChain: Promise<void> = Promise.resolve();

async function acquireWriteLock(): Promise<() => void> {
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const prev = writeLockChain;
  writeLockChain = writeLockChain.then(
    () => next,
    () => next
  );
  await prev;
  return release;
}

function loadLocalJson(): AppDatabase | null {
  const dbFile = getDbFilePath();
  if (!fs.existsSync(dbFile)) return null;
  try {
    const raw = fs.readFileSync(dbFile, 'utf-8');
    return JSON.parse(raw) as AppDatabase;
  } catch (err) {
    console.error('Failed to parse local JSON DB file:', err);
    return null;
  }
}

function writeLocalJson(db: AppDatabase): void {
  // Never overwrite local JSON when PostgreSQL is active or on Vercel read-only filesystem.
  if (process.env.VERCEL || activeBackend !== 'local-json') return;
  try {
    const dataDir = getDataDir();
    const dbFile = getDbFilePath();
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, {recursive: true});
    }
    const tmpFile = `${dbFile}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf-8');
    fs.renameSync(tmpFile, dbFile);
  } catch (err) {
    console.warn('[DB] Could not write local JSON store:', err instanceof Error ? err.message : err);
  }
}

function enqueueOutsideRequestPostgresWrite(
  snapshot: AppDatabase,
  options?: {baseline?: AppDatabase; fullReplace?: boolean; auditPruneCutoff?: string}
): void {
  if (!pgPool || activeBackend !== 'postgres') return;
  const poolRef = pgPool;
  const cloned = structuredClone(snapshot);
  const clonedBaseline = options?.baseline ? structuredClone(options.baseline) : undefined;
  writeQueue = writeQueue
    .then(async () => {
      const release = await acquireWriteLock();
      try {
        await syncDatabaseToPostgres(poolRef, cloned, {
          baseline: clonedBaseline,
          fullReplace: options?.fullReplace,
          auditPruneCutoff: options?.auditPruneCutoff,
        });
        lastPostgresError = null;
      } finally {
        release();
      }
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      lastPostgresError = msg;
      console.error('[DB] PostgreSQL relational sync error:', msg);
    });
}

export async function flushPostgresWrites(): Promise<void> {
  const ctx = dbContextStorage.getStore();
  if (ctx && ctx.dirty && !ctx.committed) {
    await commitRequestContext(ctx);
  }
  await writeQueue;
}

export function getStorageStatus() {
  const dbUrl = getDatabaseUrl();
  return {
    backend: activeBackend,
    postgresConfigured: Boolean(dbUrl) && !isPlaceholderDatabaseUrl(dbUrl),
    postgresConnected: activeBackend === 'postgres' && Boolean(pgPool),
    postgresTarget,
    postgresError: lastPostgresError,
  };
}

export function hydrateDatabaseDefaults(db: AppDatabase): AppDatabase {
  if (!Array.isArray(db.branches)) db.branches = [];
  if (!Array.isArray(db.roles)) db.roles = [];
  if (!Array.isArray(db.users)) db.users = [];
  if (!Array.isArray(db.deviceSessions)) db.deviceSessions = [];
  if (!Array.isArray(db.categories)) db.categories = [];
  if (!Array.isArray(db.products)) db.products = [];
  if (!Array.isArray(db.batches)) db.batches = [];
  if (!Array.isArray(db.movements)) db.movements = [];
  if (!Array.isArray(db.recipes)) db.recipes = [];
  if (!Array.isArray(db.purchases)) db.purchases = [];
  if (!Array.isArray(db.sales)) db.sales = [];
  if (!Array.isArray(db.transfers)) db.transfers = [];
  if (!Array.isArray(db.requisitions)) db.requisitions = [];
  if (!Array.isArray(db.allocations)) db.allocations = [];
  if (!Array.isArray(db.purchaseRequests)) db.purchaseRequests = [];
  if (!Array.isArray(db.recipeProductions)) db.recipeProductions = [];
  if (!Array.isArray(db.auditLogs)) db.auditLogs = [];
  if (!Array.isArray(db.alerts)) db.alerts = [];

  for (const role of db.roles) {
    if (!role.permissions) continue;
    const mods = role.permissions.modules as Record<string, any>;
    if (!mods.requisitions) {
      if (role.id === 'role-super-admin' || role.id === 'role-admin' || role.id === 'role-store-manager') {
        mods.requisitions = {view: true, create: true, update: true, delete: true, export: true};
      } else if (role.id === 'role-inventory-officer') {
        mods.requisitions = {view: true, create: true, update: true, delete: false, export: true};
      } else if (role.id === 'role-sales-manager' || role.id === 'role-sales-person') {
        mods.requisitions = {view: true, create: true, update: false, delete: false, export: true};
      } else if (role.id === 'role-cashier') {
        mods.requisitions = {view: true, create: true, update: false, delete: false, export: false};
      } else if (role.id === 'role-auditor') {
        mods.requisitions = {view: true, create: false, update: false, delete: false, export: true};
      } else {
        const canSell = Boolean(mods.sales?.create);
        const canStock = Boolean(mods.inventory?.update);
        const canReport = Boolean(mods.reports?.view);
        mods.requisitions = {
          view: canSell || canStock || canReport,
          create: canSell || canStock,
          update: canStock,
          delete: false,
          export: canStock || canReport,
        };
      }
    }
    if (role.permissions.special && role.permissions.special.viewAllStockAllocations === undefined) {
      role.permissions.special.viewAllStockAllocations =
        role.id === 'role-super-admin' ||
        role.id === 'role-admin' ||
        role.id === 'role-store-manager' ||
        role.id === 'role-inventory-officer' ||
        role.id === 'role-sales-manager' ||
        role.id === 'role-auditor' ||
        Boolean(mods.inventory?.update || mods.reports?.view);
    }
    if (role.permissions.special && role.permissions.special.manageApprovedRequisitions === undefined) {
      role.permissions.special.manageApprovedRequisitions =
        role.id === 'role-super-admin' || role.name.toLowerCase() === 'super admin';
    }
  }

  for (const user of db.users) {
    const userRole = db.roles.find((r) => r.id === user.roleId);
    const isSuper =
      user.roleId === 'role-super-admin' ||
      (userRole?.name || '').trim().toLowerCase() === 'super admin';
    if (!user.branchAccessMode) {
      user.branchAccessMode = isSuper ? 'ALL' : 'SINGLE';
    }
    if (!Array.isArray(user.allowedBranchIds)) {
      user.allowedBranchIds = user.branchId ? [user.branchId] : [];
    }
  }

  if (db.config?.notifications) {
    const n = db.config.notifications;
    if (n.lowStockAlerts === undefined) n.lowStockAlerts = true;
    if (n.outOfStockAlerts === undefined) n.outOfStockAlerts = true;
    if (n.nearExpiryAlerts === undefined) n.nearExpiryAlerts = true;
    if (n.lossVarianceAlerts === undefined) n.lossVarianceAlerts = true;
    if (n.failedLoginAlerts === undefined) n.failedLoginAlerts = true;
    if (n.passwordExpiryAlerts === undefined) n.passwordExpiryAlerts = true;
    if (n.defaultReorderLevel === undefined) n.defaultReorderLevel = 10;
    if (n.highStockExpiryAlerts === undefined) n.highStockExpiryAlerts = true;
    if (n.highStockExpiryThreshold === undefined) n.highStockExpiryThreshold = 100;
    if (n.highStockExpiryIntervalDays === undefined) n.highStockExpiryIntervalDays = 2;
  }

  if (db.config?.theme && db.config.theme.primaryColor?.toUpperCase() === '#0787F5') {
    db.config.theme.primaryColor = '#2563EB';
  }
  if (db.config) {
    if (!db.config.sales) {
      db.config.sales = {
        defaultVatRate: 15,
        allowPosDiscount: true,
        maxDiscountPercent: 50,
        allowReturns: true,
        requireReturnReason: true,
        autoPrintReceipt: false,
      };
    }
    if (!db.config.purchases) {
      db.config.purchases = {
        requireApprovalForGrn: true,
        defaultLeadTimeDays: 3,
        autoSyncRecipeCostOnGrn: true,
        allowPartialPrApproval: true,
      };
    }
    if (!db.config.recipes) {
      db.config.recipes = {
        defaultMarkupPercent: 30,
        autoSuggestSellingPrice: true,
        allowManualOverrideAlert: true,
        defaultYieldUnit: 'Portion',
      };
    }
  }

  const rawCatIds = new Set(['cat-raw', 'cat-vegetables', 'cat-meat', 'cat-dry-sweeteners']);
  for (const cat of db.categories) {
    if (!cat.categoryType) {
      const isRaw =
        rawCatIds.has(cat.id) ||
        /\b(raw|vegetable|meat|spice|sweetener|grain|flour|oil)\b/i.test(cat.name);
      cat.categoryType = isRaw ? 'RAW_MATERIAL' : 'PRODUCT';
    }
  }

  const recipeFinishedProductIds = new Set(
    db.recipes.filter((r) => !r.deletedAt).map((r) => r.finishedProductId)
  );
  for (const prod of db.products) {
    if (prod.allowDirectSale === undefined) {
      prod.allowDirectSale = Boolean(prod.isFinishedGood && !recipeFinishedProductIds.has(prod.id));
    }
  }

  for (const pur of db.purchases) {
    if (pur.purchaseRequestId && !pur.purchaseRequestOrderedBy) {
      const pr = db.purchaseRequests.find((r) => r.id === pur.purchaseRequestId);
      if (pr) pur.purchaseRequestOrderedBy = pr.requestedByName;
    }
    for (const item of pur.items || []) {
      if (item.productId) {
        const linked = db.products.find((p) => p.id === item.productId);
        if (linked) {
          if (!item.materialName) item.materialName = linked.name;
          if (!item.categoryId) item.categoryId = linked.categoryId;
          if (!item.sku) item.sku = linked.sku;
          if (!item.barcode) item.barcode = linked.barcode;
          if (!item.unit) item.unit = linked.unit;
          if (!item.variant) item.variant = linked.variant;
          if (item.reorderLevel === undefined) item.reorderLevel = linked.reorderLevel;
          if (item.trackExpiry === undefined) item.trackExpiry = linked.trackExpiry;
        }
      }
      if (item.categoryId && !item.categoryName) {
        const cat = db.categories.find((c) => c.id === item.categoryId);
        if (cat) item.categoryName = cat.name;
      }
    }
  }

  for (const pr of db.purchaseRequests) {
    if (!Array.isArray(pr.items) || pr.items.length === 0) {
      const cat = db.categories.find((c) => c.id === pr.categoryId);
      pr.items = [
        {
          id: `${pr.id}-item-0`,
          isNewMaterial: !pr.productId,
          productId: pr.productId || undefined,
          materialName: pr.materialName,
          sku: pr.sku || undefined,
          categoryId: pr.categoryId || '',
          categoryName: cat?.name,
          unit: pr.unit || 'kg',
          requestedQty: Number(pr.requestedQty ?? 0),
          accepted: pr.status === 'ACCEPTED' || pr.status === 'PURCHASED' ? true : undefined,
          acceptedQty:
            pr.status === 'ACCEPTED' || pr.status === 'PURCHASED'
              ? Number(pr.requestedQty ?? 0)
              : undefined,
          estimatedUnitPrice: pr.estimatedUnitPrice,
        },
      ];
    } else {
      pr.items = pr.items.map((it, idx) => {
        const cat = db.categories.find((c) => c.id === it.categoryId);
        return {
          ...it,
          id: it.id || `${pr.id}-item-${idx}`,
          categoryName: it.categoryName || cat?.name,
        };
      });
    }
    if (pr.acceptedTotalQty === undefined && (pr.status === 'ACCEPTED' || pr.status === 'PURCHASED')) {
      pr.acceptedTotalQty = pr.items
        .filter((it) => it.accepted !== false)
        .reduce((sum, it) => sum + Number(it.acceptedQty ?? it.requestedQty ?? 0), 0);
    }
  }

  for (const rec of db.recipes) {
    const batchCost = (rec.ingredients || []).reduce((sum, ing) => {
      const ingProd = db.products.find((p) => p.id === ing.ingredientId);
      return sum + (Number(ing.quantity) || 0) * (Number(ingProd?.costPrice) || 0);
    }, 0);
    const unitCost = rec.outputYieldQty > 0 ? batchCost / rec.outputYieldQty : 0;
    if (rec.calculatedBatchCost === undefined) {
      rec.calculatedBatchCost = Number(batchCost.toFixed(2));
    }
    if (rec.calculatedUnitCost === undefined) {
      rec.calculatedUnitCost = Number(unitCost.toFixed(2));
    }
    if (rec.sellingPrice === undefined) {
      const finished = db.products.find((p) => p.id === rec.finishedProductId);
      rec.sellingPrice = finished ? Number(finished.sellingPrice) : Number(unitCost.toFixed(2));
    }
  }

  return db;
}

export async function initDb(): Promise<{
  backend: 'postgres' | 'local-json';
  error?: string;
}> {
  const dbUrl = getDatabaseUrl();
  const requirePostgres =
    isProductionEnv() ||
    process.env.REQUIRE_POSTGRES === 'true' ||
    (hasValidPostgresConfig() && process.env.FALLBACK_LOCAL_JSON !== 'true');

  if (dbUrl) {
    postgresTarget = sanitizePgTarget(dbUrl);
    if (isPlaceholderDatabaseUrl(dbUrl)) {
      lastPostgresError =
        'DATABASE_URL in .env still uses a placeholder password. Replace it with your actual Neon PostgreSQL password.';
      console.warn(`[DB] ${lastPostgresError}`);
      if (isProductionEnv() || process.env.REQUIRE_POSTGRES === 'true') {
        pgPool = null;
        activeBackend = 'postgres';
        memoryDb = null;
        initialized = true;
        return {backend: 'postgres', error: lastPostgresError};
      }
    } else {
      try {
        const useSsl =
          dbUrl.includes('sslmode=') ||
          dbUrl.includes('neon.tech') ||
          process.env.PGSSLMODE === 'require';

        const pool = new Pool({
          connectionString: dbUrl,
          ssl: useSsl ? {rejectUnauthorized: false} : undefined,
          max: 10,
          idleTimeoutMillis: 30_000,
          connectionTimeoutMillis: 8_000,
        });

        await pool.query('SELECT 1');
        const migrationResult = await runPostgresMigration(pool, {
          hydrateFn: hydrateDatabaseDefaults,
          allowLegacyJsonbMigration: true,
          allowLocalJsonMigration: isJsonMigrationAllowed(),
          allowAutoSeed: isAutoSeedAllowed(),
        });

        if (pgPool && pgPool !== pool) {
          await pgPool.end().catch(() => undefined);
        }
        pgPool = pool;
        activeBackend = 'postgres';
        lastPostgresError = null;
        memoryDb = migrationResult.db;
        initialized = true;

        console.log(
          `[DB] Connected to PostgreSQL (${postgresTarget}) using normalized gm_* tables (source: ${migrationResult.source}, migrated: ${migrationResult.migrated}).`
        );
        return {backend: 'postgres'};
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        lastPostgresError = msg;
        console.error(`[DB] Failed to connect to PostgreSQL (${postgresTarget}): ${msg}`);
        if (requirePostgres) {
          pgPool = null;
          activeBackend = 'postgres';
          memoryDb = null;
          initialized = true;
          return {backend: 'postgres', error: msg};
        }
      }
    }
  } else if (isProductionEnv() || process.env.REQUIRE_POSTGRES === 'true') {
    lastPostgresError = 'DATABASE_URL is not configured in production environment.';
    pgPool = null;
    activeBackend = 'postgres';
    memoryDb = null;
    initialized = true;
    return {backend: 'postgres', error: lastPostgresError};
  }

  activeBackend = 'local-json';
  const existingLocal = loadLocalJson();
  if (existingLocal) {
    memoryDb = hydrateDatabaseDefaults(existingLocal);
  } else {
    memoryDb = hydrateDatabaseDefaults(createSeedDatabase());
    writeLocalJson(memoryDb);
  }
  initialized = true;
  return {
    backend: 'local-json',
    error: lastPostgresError || undefined,
  };
}

export async function ensureDbInitialized(): Promise<{
  backend: 'postgres' | 'local-json';
  error?: string;
}> {
  if (initialized && (activeBackend === 'local-json' || pgPool !== null)) {
    return {backend: activeBackend, error: lastPostgresError || undefined};
  }
  if (!initPromise) {
    initPromise = initDb().finally(() => {
      initPromise = null;
    });
  }
  return initPromise;
}

export async function commitRequestContext(ctx: DbRequestContext): Promise<void> {
  if (!ctx.dirty || ctx.committed) return;

  const doCommit = async () => {
    if (ctx.mode === 'postgres' || (activeBackend === 'postgres' && pgPool)) {
      if (!pgPool) {
        throw new DatabaseUnavailableError(
          lastPostgresError || 'PostgreSQL connection is not available'
        );
      }
      await syncDatabaseToPostgres(pgPool, ctx.db, {
        baseline: ctx.baseline,
        fullReplace: ctx.fullReplace,
        auditPruneCutoff: ctx.auditPruneCutoff,
      });
      memoryDb = ctx.db;
      lastPostgresError = null;
    } else {
      memoryDb = ctx.db;
      writeLocalJson(ctx.db);
    }

    ctx.committed = true;
    ctx.dirty = false;
    ctx.fullReplace = false;
    ctx.auditPruneCutoff = undefined;
    ctx.baseline = structuredClone(ctx.db);
  };

  if (ctx.holdsWriteLock) {
    await doCommit();
  } else {
    const release = await acquireWriteLock();
    try {
      await doCommit();
    } finally {
      release();
    }
  }
}

export async function runWithDbRequest<T>(
  options: {writable: boolean},
  fn: (ctx: DbRequestContext) => Promise<T> | T
): Promise<T> {
  await ensureDbInitialized();

  let releaseLock: (() => void) | null = null;
  if (options.writable) {
    releaseLock = await acquireWriteLock();
  }

  try {
    let db: AppDatabase;
    let mode: 'postgres' | 'local-json';

    if (activeBackend === 'postgres') {
      if (!pgPool) {
        throw new DatabaseUnavailableError(
          lastPostgresError || 'PostgreSQL connection is not available'
        );
      }
      const loaded = await loadDatabaseFromPostgres(pgPool);
      db = hydrateDatabaseDefaults(loaded);
      memoryDb = db;
      mode = 'postgres';
    } else {
      db = ensureLocalLoaded();
      mode = 'local-json';
    }

    const ctx: DbRequestContext = {
      db,
      baseline: structuredClone(db),
      dirty: false,
      fullReplace: false,
      committed: false,
      mode,
      holdsWriteLock: Boolean(releaseLock),
    };

    return await dbContextStorage.run(ctx, () => fn(ctx));
  } finally {
    releaseLock?.();
  }
}

export async function syncRequestContextAfterReconnect(): Promise<void> {
  const ctx = dbContextStorage.getStore();
  if (!ctx) return;
  if (activeBackend === 'postgres' && pgPool) {
    const loaded = await loadDatabaseFromPostgres(pgPool);
    const hydrated = hydrateDatabaseDefaults(loaded);
    ctx.db = hydrated;
    ctx.baseline = structuredClone(hydrated);
    ctx.mode = 'postgres';
    ctx.dirty = false;
    ctx.committed = false;
    ctx.fullReplace = false;
    memoryDb = hydrated;
  }
}

export function setAuditPruneCutoff(cutoffIso: string): void {
  const ctx = dbContextStorage.getStore();
  if (ctx) {
    ctx.auditPruneCutoff = cutoffIso;
  }
}

function ensureLocalLoaded(): AppDatabase {
  if (memoryDb) return hydrateDatabaseDefaults(memoryDb);
  const existing = loadLocalJson();
  if (existing) {
    memoryDb = hydrateDatabaseDefaults(existing);
    return memoryDb;
  }
  memoryDb = hydrateDatabaseDefaults(createSeedDatabase());
  writeLocalJson(memoryDb);
  return memoryDb;
}

export function getDb(): AppDatabase {
  const ctx = dbContextStorage.getStore();
  if (ctx) return ctx.db;
  if (activeBackend === 'postgres') {
    if (!memoryDb) {
      throw new DatabaseUnavailableError(
        lastPostgresError || 'PostgreSQL snapshot is unavailable outside request context'
      );
    }
    return memoryDb;
  }
  return ensureLocalLoaded();
}

export function replaceDb(next: AppDatabase): void {
  const hydrated = hydrateDatabaseDefaults(next);
  const ctx = dbContextStorage.getStore();
  if (ctx) {
    ctx.db = hydrated;
    ctx.dirty = true;
    ctx.committed = false;
    ctx.fullReplace = true;
    return;
  }
  memoryDb = hydrated;
  writeLocalJson(memoryDb);
  enqueueOutsideRequestPostgresWrite(memoryDb, {fullReplace: true});
}

export function persist(): void {
  const ctx = dbContextStorage.getStore();
  if (ctx) {
    ctx.dirty = true;
    ctx.committed = false;
    return;
  }
  if (!memoryDb) return;
  writeLocalJson(memoryDb);
  enqueueOutsideRequestPostgresWrite(memoryDb);
}

export function uid(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

export function addAuditLog(params: {
  eventName: string;
  description: string;
  actorId: string;
  actorName: string;
  action: string;
  impactedEntity: string;
  module: string;
  ipAddress?: string;
  deviceInfo?: string;
  browserInfo?: string;
  location?: string;
}): AuditLog {
  const db = getDb();
  const nextSeq = 1001 + db.auditLogs.length;
  const log: AuditLog = {
    id: uid('aud'),
    eventId: `EVT-${nextSeq}`,
    eventName: params.eventName,
    description: params.description,
    actorId: params.actorId,
    actorName: params.actorName,
    action: params.action,
    impactedEntity: params.impactedEntity,
    module: params.module,
    ipAddress: params.ipAddress || '127.0.0.1',
    deviceInfo: params.deviceInfo || 'Workstation',
    browserInfo: params.browserInfo || 'Web Client',
    location: params.location || 'Addis Ababa, ET',
    createdAt: new Date().toISOString(),
  };
  db.auditLogs.unshift(log);
  persist();
  return log;
}

