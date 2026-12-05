import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import {pathToFileURL} from 'url';
import {Pool} from 'pg';
import type {AppDatabase} from '../../src/types/index.ts';
import {
  getDatabaseUrl,
  isAutoSeedAllowed,
  isJsonMigrationAllowed,
  isPlaceholderDatabaseUrl,
  sanitizePgTarget,
} from '../config/env.ts';
import {ensureRelationalSchema} from './schema.ts';
import {
  hasRelationalData,
  isDatabaseInitialized,
  loadDatabaseFromPostgres,
  loadLegacyJsonbState,
  markDatabaseInitialized,
  syncDatabaseToPostgres,
} from './pgSync.ts';
import {createSeedDatabase} from './seedData.ts';
import {consolidateActiveAllocations} from '../services/requisitionService.ts';

function getDbFilePath(): string {
  return process.env.LOCAL_DB_FILE
    ? path.resolve(process.env.LOCAL_DB_FILE)
    : path.resolve(process.cwd(), 'server', 'data', 'guansa_db.json');
}

function loadLocalJsonSnapshot(): AppDatabase | null {
  const dbFile = getDbFilePath();
  if (!fs.existsSync(dbFile)) return null;
  try {
    return JSON.parse(fs.readFileSync(dbFile, 'utf-8')) as AppDatabase;
  } catch {
    return null;
  }
}

export interface PostgresMigrationOptions {
  hydrateFn?: (db: AppDatabase) => AppDatabase;
  allowLegacyJsonbMigration?: boolean;
  allowLocalJsonMigration?: boolean;
  allowAutoSeed?: boolean;
}

export async function runPostgresMigration(
  pool: Pool,
  optionsOrHydrate?: PostgresMigrationOptions | ((db: AppDatabase) => AppDatabase)
): Promise<{
  migrated: boolean;
  source: 'relational-tables' | 'legacy-jsonb' | 'local-json' | 'seed' | 'empty-postgres';
  db: AppDatabase;
}> {
  const options: PostgresMigrationOptions =
    typeof optionsOrHydrate === 'function'
      ? {hydrateFn: optionsOrHydrate}
      : optionsOrHydrate || {};

  const hydrateFn = options.hydrateFn;
  await ensureRelationalSchema(pool);

  const [initialized, alreadyPopulated] = await Promise.all([
    isDatabaseInitialized(pool),
    hasRelationalData(pool),
  ]);

  // If the database has already been initialized or contains data in ANY relational table,
  // ALWAYS treat PostgreSQL as the single source of truth — never re-seed or re-import JSON.
  if (initialized || alreadyPopulated) {
    if (!initialized) {
      await markDatabaseInitialized(pool, 'existing-relational-tables');
    }
    const loaded = await loadDatabaseFromPostgres(pool);
    const hydrated = hydrateFn ? hydrateFn(loaded) : loaded;
    return {migrated: false, source: 'relational-tables', db: hydrated};
  }

  // Only reached on a genuinely uninitialized, completely empty PostgreSQL database.
  if (options.allowLegacyJsonbMigration !== false) {
    const legacyState = await loadLegacyJsonbState(pool);
    if (legacyState) {
      const hydrated = hydrateFn ? hydrateFn(legacyState) : legacyState;
      consolidateActiveAllocations(hydrated);
      await syncDatabaseToPostgres(pool, hydrated, {fullReplace: false});
      await markDatabaseInitialized(pool, 'legacy-jsonb');
      return {migrated: true, source: 'legacy-jsonb', db: hydrated};
    }
  }

  if (options.allowLocalJsonMigration === true) {
    const localSnapshot = loadLocalJsonSnapshot();
    if (localSnapshot) {
      const hydrated = hydrateFn ? hydrateFn(localSnapshot) : localSnapshot;
      consolidateActiveAllocations(hydrated);
      await syncDatabaseToPostgres(pool, hydrated, {fullReplace: false});
      await markDatabaseInitialized(pool, 'local-json');
      return {migrated: true, source: 'local-json', db: hydrated};
    }
  }

  if (options.allowAutoSeed === true) {
    const seed = createSeedDatabase();
    const hydrated = hydrateFn ? hydrateFn(seed) : seed;
    await syncDatabaseToPostgres(pool, hydrated, {fullReplace: false});
    await markDatabaseInitialized(pool, 'seed');
    return {migrated: true, source: 'seed', db: hydrated};
  }

  // Empty PostgreSQL in production without explicit migration/seeding: stay empty rather than restoring JSON/seed.
  const emptyLoaded = await loadDatabaseFromPostgres(pool);
  return {migrated: false, source: 'empty-postgres', db: emptyLoaded};
}

async function runCli() {
  const dbUrl = getDatabaseUrl();
  if (!dbUrl || isPlaceholderDatabaseUrl(dbUrl)) {
    console.error('[Migrate] Valid DATABASE_URL is required in .env to run PostgreSQL migration.');
    process.exit(1);
  }
  const args = new Set(process.argv.slice(2));
  const allowLocalJsonMigration = args.has('--from-json') || isJsonMigrationAllowed();
  const allowAutoSeed = !args.has('--no-seed') && (args.has('--seed') || isAutoSeedAllowed() || true);

  const useSsl =
    dbUrl.includes('sslmode=') ||
    dbUrl.includes('neon.tech') ||
    process.env.PGSSLMODE === 'require';

  const pool = new Pool({
    connectionString: dbUrl,
    ssl: useSsl ? {rejectUnauthorized: false} : undefined,
    max: 5,
    connectionTimeoutMillis: 10_000,
  });

  try {
    console.log(`[Migrate] Connecting to ${sanitizePgTarget(dbUrl)}...`);
    await pool.query('SELECT 1');
    const result = await runPostgresMigration(pool, {
      allowLegacyJsonbMigration: true,
      allowLocalJsonMigration,
      allowAutoSeed,
    });
    console.log(
      `[Migrate] Complete (source=${result.source}, migrated=${result.migrated}). Tables ready: ` +
        `${result.db.users.length} users, ${result.db.roles.length} roles, ` +
        `${result.db.categories.length} categories, ${result.db.products.length} products, ` +
        `${result.db.purchases.length} purchases, ${result.db.sales.length} sales, ` +
        `${result.db.auditLogs.length} audit logs.`
    );
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli().catch((err) => {
    console.error('[Migrate] Failed:', err);
    process.exit(1);
  });
}
