// server/app.ts
import express from "express";

// server/db/store.ts
import { AsyncLocalStorage } from "async_hooks";
import crypto2 from "crypto";
import fs2 from "fs";
import path2 from "path";
import { Pool as Pool2 } from "pg";

// server/config/env.ts
import crypto from "crypto";
var runtimeEphemeralJwtSecret = null;
function getJwtSecret() {
  const fromEnv = (process.env.JWT_SECRET || process.env.AUTH_SECRET || "").trim();
  if (fromEnv) return fromEnv;
  if (!runtimeEphemeralJwtSecret) {
    runtimeEphemeralJwtSecret = crypto.randomBytes(32).toString("hex");
  }
  return runtimeEphemeralJwtSecret;
}
function getDatabaseUrl() {
  return (process.env.DATABASE_URL || "").trim();
}
function sanitizePgTarget(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.hostname}${parsed.pathname}`;
  } catch {
    return "postgresql-target";
  }
}
function isPlaceholderDatabaseUrl(rawUrl) {
  const lower = rawUrl.toLowerCase();
  return lower.includes("my_password") || lower.includes(":password@localhost") || lower.includes("your_password");
}
function isProductionEnv() {
  return process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
}
function hasValidPostgresConfig() {
  const url = getDatabaseUrl();
  return Boolean(url && !isPlaceholderDatabaseUrl(url));
}
function isJsonMigrationAllowed() {
  return process.env.ALLOW_JSON_MIGRATION === "true";
}
function isAutoSeedAllowed() {
  if (process.env.AUTO_SEED_ON_EMPTY === "true") return true;
  if (process.env.AUTO_SEED_ON_EMPTY === "false") return false;
  return !isProductionEnv();
}

// server/db/migrate.ts
import "dotenv/config";
import fs from "fs";
import path from "path";
import { pathToFileURL } from "url";
import { Pool } from "pg";

// server/db/schema.ts
var POSTGRES_TABLES_DDL = `
  CREATE TABLE IF NOT EXISTS gm_branches (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    code TEXT NOT NULL,
    location TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    is_main BOOLEAN NOT NULL DEFAULT FALSE,
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ NULL
  );

  CREATE TABLE IF NOT EXISTS gm_roles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    is_system BOOLEAN NOT NULL DEFAULT FALSE,
    otp_expiration_minutes INTEGER NOT NULL DEFAULT 5,
    permissions JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ NULL
  );

  CREATE TABLE IF NOT EXISTS gm_users (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    username TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    role_id TEXT NOT NULL REFERENCES gm_roles(id),
    branch_id TEXT NOT NULL,
    branch_access_mode TEXT NOT NULL DEFAULT 'SINGLE',
    allowed_branch_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    otp_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    otp_channel TEXT NOT NULL DEFAULT 'SMS',
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TIMESTAMPTZ NULL,
    password_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_login TIMESTAMPTZ NULL,
    created_by TEXT NOT NULL DEFAULT 'system',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ NULL
  );

  CREATE TABLE IF NOT EXISTS gm_device_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    username TEXT NOT NULL,
    ip_address TEXT NOT NULL DEFAULT '127.0.0.1',
    device TEXT NOT NULL DEFAULT 'Workstation',
    browser TEXT NOT NULL DEFAULT 'Web Client',
    location TEXT NOT NULL DEFAULT 'Addis Ababa, ET',
    status TEXT NOT NULL DEFAULT 'SUCCESS',
    login_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS gm_categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category_type TEXT NOT NULL DEFAULT 'PRODUCT',
    parent_id TEXT NULL,
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ NULL
  );

  CREATE TABLE IF NOT EXISTS gm_products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    sku TEXT NOT NULL,
    barcode TEXT NOT NULL DEFAULT '',
    category_id TEXT NOT NULL REFERENCES gm_categories(id),
    unit TEXT NOT NULL DEFAULT 'Piece',
    variant TEXT NOT NULL DEFAULT '',
    cost_price NUMERIC(14, 4) NOT NULL DEFAULT 0,
    selling_price NUMERIC(14, 4) NOT NULL DEFAULT 0,
    reorder_level NUMERIC(14, 4) NOT NULL DEFAULT 5,
    current_qty NUMERIC(14, 4) NOT NULL DEFAULT 0,
    branch_stocks JSONB NOT NULL DEFAULT '{}'::jsonb,
    image_url TEXT NULL,
    track_expiry BOOLEAN NOT NULL DEFAULT FALSE,
    is_finished_good BOOLEAN NOT NULL DEFAULT FALSE,
    allow_direct_sale BOOLEAN NOT NULL DEFAULT FALSE,
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ NULL
  );

  CREATE TABLE IF NOT EXISTS gm_product_batches (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES gm_products(id),
    branch_id TEXT NOT NULL,
    batch_number TEXT NOT NULL,
    quantity NUMERIC(14, 4) NOT NULL DEFAULT 0,
    unit_cost NUMERIC(14, 4) NOT NULL DEFAULT 0,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expiry_date TEXT NULL,
    deleted_at TIMESTAMPTZ NULL
  );

  CREATE TABLE IF NOT EXISTS gm_stock_movements (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL,
    branch_id TEXT NOT NULL,
    type TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    quantity NUMERIC(14, 4) NOT NULL DEFAULT 0,
    balance_after NUMERIC(14, 4) NOT NULL DEFAULT 0,
    reference TEXT NOT NULL DEFAULT '',
    batch_number TEXT NULL,
    actor_id TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS gm_recipes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    finished_product_id TEXT NOT NULL,
    output_yield_qty NUMERIC(14, 4) NOT NULL DEFAULT 1,
    output_unit TEXT NOT NULL DEFAULT 'Cup',
    calculated_unit_cost NUMERIC(14, 4) NULL,
    calculated_batch_cost NUMERIC(14, 4) NULL,
    selling_price NUMERIC(14, 4) NULL,
    branch_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    notes TEXT NOT NULL DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ NULL
  );

  CREATE TABLE IF NOT EXISTS gm_recipe_ingredients (
    id TEXT PRIMARY KEY,
    recipe_id TEXT NOT NULL REFERENCES gm_recipes(id) ON DELETE CASCADE,
    line_index INTEGER NOT NULL DEFAULT 0,
    ingredient_id TEXT NOT NULL,
    quantity NUMERIC(14, 4) NOT NULL DEFAULT 0,
    unit TEXT NOT NULL DEFAULT 'kg'
  );

  CREATE TABLE IF NOT EXISTS gm_purchases (
    id TEXT PRIMARY KEY,
    grn_number TEXT NOT NULL,
    supplier_name TEXT NOT NULL,
    branch_id TEXT NOT NULL,
    total_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION',
    purchase_date TIMESTAMPTZ NULL,
    verified_by_id TEXT NULL,
    verified_by TEXT NULL,
    verified_at TIMESTAMPTZ NULL,
    confirmed_by_id TEXT NULL,
    confirmed_by TEXT NULL,
    confirmed_at TIMESTAMPTZ NULL,
    rejected_by_id TEXT NULL,
    rejected_by TEXT NULL,
    rejected_at TIMESTAMPTZ NULL,
    rejection_reason TEXT NULL,
    purchase_request_id TEXT NULL,
    purchase_request_code TEXT NULL,
    purchase_request_ordered_by TEXT NULL,
    notes TEXT NOT NULL DEFAULT '',
    attachment_name TEXT NULL,
    attachment_data_url TEXT NULL,
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ NULL
  );

  CREATE TABLE IF NOT EXISTS gm_purchase_items (
    id TEXT PRIMARY KEY,
    purchase_id TEXT NOT NULL REFERENCES gm_purchases(id) ON DELETE CASCADE,
    line_index INTEGER NOT NULL DEFAULT 0,
    product_id TEXT NULL,
    material_name TEXT NULL,
    category_id TEXT NULL,
    category_name TEXT NULL,
    sku TEXT NULL,
    barcode TEXT NULL,
    unit TEXT NULL,
    variant TEXT NULL,
    reorder_level NUMERIC(14, 4) NULL,
    track_expiry BOOLEAN NOT NULL DEFAULT FALSE,
    quantity NUMERIC(14, 4) NOT NULL DEFAULT 0,
    received_quantity NUMERIC(14, 4) NOT NULL DEFAULT 0,
    unit_cost NUMERIC(14, 4) NOT NULL DEFAULT 0,
    batch_number TEXT NULL,
    expiry_date TEXT NULL
  );

  CREATE TABLE IF NOT EXISTS gm_sales (
    id TEXT PRIMARY KEY,
    invoice_number TEXT NOT NULL,
    customer_name TEXT NOT NULL DEFAULT 'Walk-in Guest',
    branch_id TEXT NOT NULL,
    payment_method TEXT NOT NULL DEFAULT 'CASH',
    subtotal NUMERIC(14, 2) NOT NULL DEFAULT 0,
    discount_type TEXT NOT NULL DEFAULT 'FIXED',
    discount_value NUMERIC(14, 2) NOT NULL DEFAULT 0,
    discount_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
    discount NUMERIC(14, 2) NOT NULL DEFAULT 0,
    tax NUMERIC(14, 2) NOT NULL DEFAULT 0,
    total_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
    total_cogs NUMERIC(14, 2) NOT NULL DEFAULT 0,
    manual_override BOOLEAN NOT NULL DEFAULT FALSE,
    sales_person_id TEXT NULL,
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ NULL
  );

  CREATE TABLE IF NOT EXISTS gm_sale_items (
    id TEXT PRIMARY KEY,
    sale_id TEXT NOT NULL REFERENCES gm_sales(id) ON DELETE CASCADE,
    line_index INTEGER NOT NULL DEFAULT 0,
    product_id TEXT NOT NULL REFERENCES gm_products(id),
    quantity NUMERIC(14, 4) NOT NULL DEFAULT 0,
    unit_price NUMERIC(14, 4) NOT NULL DEFAULT 0,
    unit_cost NUMERIC(14, 4) NOT NULL DEFAULT 0,
    recipe_used BOOLEAN NOT NULL DEFAULT FALSE,
    recipe_deductions JSONB NULL
  );

  CREATE TABLE IF NOT EXISTS gm_stock_transfers (
    id TEXT PRIMARY KEY,
    transfer_code TEXT NOT NULL,
    from_branch_id TEXT NOT NULL,
    to_branch_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    quantity NUMERIC(14, 4) NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'COMPLETED',
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ NULL
  );

  CREATE TABLE IF NOT EXISTS gm_stock_requisitions (
    id TEXT PRIMARY KEY,
    request_code TEXT NOT NULL,
    product_id TEXT NOT NULL,
    branch_id TEXT NOT NULL,
    requested_by_id TEXT NOT NULL,
    requested_by_name TEXT NOT NULL,
    requested_qty NUMERIC(14, 4) NOT NULL DEFAULT 0,
    approved_qty NUMERIC(14, 4) NULL,
    unit TEXT NOT NULL DEFAULT 'kg',
    status TEXT NOT NULL DEFAULT 'PENDING',
    notes TEXT NOT NULL DEFAULT '',
    review_notes TEXT NULL,
    reviewed_by_id TEXT NULL,
    reviewed_by_name TEXT NULL,
    reviewed_at TIMESTAMPTZ NULL,
    allocation_id TEXT NULL,
    reversed_by_id TEXT NULL,
    reversed_by_name TEXT NULL,
    reversed_at TIMESTAMPTZ NULL,
    reverse_reason TEXT NULL,
    edited_by_id TEXT NULL,
    edited_by_name TEXT NULL,
    edited_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ NULL
  );

  CREATE TABLE IF NOT EXISTS gm_sales_allocations (
    id TEXT PRIMARY KEY,
    allocation_code TEXT NOT NULL,
    requisition_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    branch_id TEXT NOT NULL,
    sales_person_id TEXT NOT NULL,
    sales_person_name TEXT NOT NULL,
    allocated_qty NUMERIC(14, 4) NOT NULL DEFAULT 0,
    used_qty NUMERIC(14, 4) NOT NULL DEFAULT 0,
    remaining_qty NUMERIC(14, 4) NOT NULL DEFAULT 0,
    returned_qty NUMERIC(14, 4) NOT NULL DEFAULT 0,
    actual_consumed_qty NUMERIC(14, 4) NOT NULL DEFAULT 0,
    unit_cost NUMERIC(14, 4) NOT NULL DEFAULT 0,
    variance_status TEXT NOT NULL DEFAULT 'NORMAL',
    variance_qty NUMERIC(14, 4) NOT NULL DEFAULT 0,
    variance_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
    unit TEXT NOT NULL DEFAULT 'kg',
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    usage_history JSONB NOT NULL DEFAULT '[]'::jsonb,
    approved_by_id TEXT NOT NULL,
    approved_by_name TEXT NOT NULL,
    reversed_by_id TEXT NULL,
    reversed_by_name TEXT NULL,
    reversed_at TIMESTAMPTZ NULL,
    reverse_reason TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    closed_at TIMESTAMPTZ NULL,
    notes TEXT NULL
  );

  CREATE TABLE IF NOT EXISTS gm_audit_logs (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    event_name TEXT NOT NULL,
    description TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    action TEXT NOT NULL,
    impacted_entity TEXT NOT NULL,
    module TEXT NOT NULL,
    ip_address TEXT NOT NULL DEFAULT '127.0.0.1',
    device_info TEXT NOT NULL DEFAULT 'Workstation',
    browser_info TEXT NOT NULL DEFAULT 'Web Client',
    location TEXT NOT NULL DEFAULT 'Addis Ababa, ET',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS gm_alerts (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    severity TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    product_id TEXT NULL,
    branch_id TEXT NULL,
    batch_id TEXT NULL,
    last_notified_at TIMESTAMPTZ NULL,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS gm_purchase_requests (
    id TEXT PRIMARY KEY,
    request_code TEXT NOT NULL,
    product_id TEXT NULL,
    material_name TEXT NOT NULL,
    sku TEXT NOT NULL DEFAULT '',
    category_id TEXT NOT NULL DEFAULT '',
    branch_id TEXT NOT NULL,
    requested_qty NUMERIC(14, 4) NOT NULL DEFAULT 0,
    accepted_total_qty NUMERIC(14, 4) NULL,
    unit TEXT NOT NULL DEFAULT 'kg',
    estimated_unit_price NUMERIC(14, 4) NULL,
    items JSONB NOT NULL DEFAULT '[]'::jsonb,
    delivery_end_date TEXT NULL,
    accepted_delivery_date TEXT NULL,
    notes TEXT NOT NULL DEFAULT '',
    review_notes TEXT NULL,
    attachment_name TEXT NULL,
    attachment_data_url TEXT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING',
    requested_by_id TEXT NOT NULL,
    requested_by_name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reviewed_by_id TEXT NULL,
    reviewed_by_name TEXT NULL,
    reviewed_at TIMESTAMPTZ NULL,
    linked_purchase_id TEXT NULL,
    linked_grn_number TEXT NULL,
    purchased_by_id TEXT NULL,
    purchased_by_name TEXT NULL,
    purchased_at TIMESTAMPTZ NULL,
    deleted_at TIMESTAMPTZ NULL
  );

  CREATE TABLE IF NOT EXISTS gm_recipe_productions (
    id TEXT PRIMARY KEY,
    production_code TEXT NOT NULL,
    recipe_id TEXT NOT NULL,
    recipe_name TEXT NOT NULL,
    finished_product_id TEXT NOT NULL,
    finished_product_name TEXT NOT NULL,
    branch_id TEXT NOT NULL,
    batches_produced NUMERIC(14, 4) NOT NULL DEFAULT 0,
    units_produced NUMERIC(14, 4) NOT NULL DEFAULT 0,
    output_unit TEXT NOT NULL DEFAULT 'Cup',
    manual_override BOOLEAN NOT NULL DEFAULT FALSE,
    empty_raw_materials JSONB NOT NULL DEFAULT '[]'::jsonb,
    warning_message TEXT NULL,
    actor_id TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS gm_system_config (
    id TEXT PRIMARY KEY,
    company JSONB NOT NULL,
    smtp JSONB NOT NULL,
    sms JSONB NOT NULL,
    security JSONB NOT NULL,
    theme JSONB NOT NULL,
    notifications JSONB NOT NULL,
    backup JSONB NOT NULL,
    sales JSONB NULL,
    purchases JSONB NULL,
    recipes JSONB NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS gm_app_meta (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  -- Clean indexes for production query speed
  CREATE INDEX IF NOT EXISTS idx_gm_users_username ON gm_users (LOWER(username));
  CREATE INDEX IF NOT EXISTS idx_gm_users_email ON gm_users (LOWER(email));
  CREATE INDEX IF NOT EXISTS idx_gm_users_role_id ON gm_users (role_id);
  CREATE INDEX IF NOT EXISTS idx_gm_products_sku ON gm_products (LOWER(sku));
  CREATE INDEX IF NOT EXISTS idx_gm_products_barcode ON gm_products (LOWER(barcode));
  CREATE INDEX IF NOT EXISTS idx_gm_products_category_id ON gm_products (category_id);
  CREATE INDEX IF NOT EXISTS idx_gm_sales_created_at ON gm_sales (created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_gm_sale_items_sale_id ON gm_sale_items (sale_id);
  CREATE INDEX IF NOT EXISTS idx_gm_purchases_created_at ON gm_purchases (created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_gm_purchase_items_purchase_id ON gm_purchase_items (purchase_id);
  CREATE INDEX IF NOT EXISTS idx_gm_audit_logs_created_at ON gm_audit_logs (created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_gm_audit_logs_module ON gm_audit_logs (module);
  CREATE INDEX IF NOT EXISTS idx_gm_stock_movements_created_at ON gm_stock_movements (created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_gm_stock_requisitions_status ON gm_stock_requisitions (status);
  CREATE INDEX IF NOT EXISTS idx_gm_sales_allocations_sales_person ON gm_sales_allocations (sales_person_id);

  -- Safe additive migrations for existing PostgreSQL databases
  ALTER TABLE gm_users ADD COLUMN IF NOT EXISTS branch_access_mode TEXT NOT NULL DEFAULT 'SINGLE';
  ALTER TABLE gm_users ADD COLUMN IF NOT EXISTS allowed_branch_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
  ALTER TABLE gm_recipes ADD COLUMN IF NOT EXISTS branch_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
  ALTER TABLE gm_purchases ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'RECEIVED';
  ALTER TABLE gm_purchases ADD COLUMN IF NOT EXISTS purchase_date TIMESTAMPTZ NULL;
  ALTER TABLE gm_purchases ADD COLUMN IF NOT EXISTS verified_by_id TEXT NULL;
  ALTER TABLE gm_purchases ADD COLUMN IF NOT EXISTS verified_by TEXT NULL;
  ALTER TABLE gm_purchases ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ NULL;
  ALTER TABLE gm_purchases ADD COLUMN IF NOT EXISTS confirmed_by_id TEXT NULL;
  ALTER TABLE gm_purchases ADD COLUMN IF NOT EXISTS confirmed_by TEXT NULL;
  ALTER TABLE gm_purchases ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ NULL;
  ALTER TABLE gm_purchases ADD COLUMN IF NOT EXISTS rejected_by_id TEXT NULL;
  ALTER TABLE gm_purchases ADD COLUMN IF NOT EXISTS rejected_by TEXT NULL;
  ALTER TABLE gm_purchases ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ NULL;
  ALTER TABLE gm_purchases ADD COLUMN IF NOT EXISTS rejection_reason TEXT NULL;
  ALTER TABLE gm_sales ADD COLUMN IF NOT EXISTS discount_type TEXT NOT NULL DEFAULT 'FIXED';
  ALTER TABLE gm_sales ADD COLUMN IF NOT EXISTS discount_value NUMERIC(14, 2) NOT NULL DEFAULT 0;
  ALTER TABLE gm_sales ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(14, 2) NOT NULL DEFAULT 0;
  ALTER TABLE gm_products ADD COLUMN IF NOT EXISTS allow_direct_sale BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE gm_recipes ADD COLUMN IF NOT EXISTS calculated_unit_cost NUMERIC(14, 4) NULL;
  ALTER TABLE gm_recipes ADD COLUMN IF NOT EXISTS calculated_batch_cost NUMERIC(14, 4) NULL;
  ALTER TABLE gm_recipes ADD COLUMN IF NOT EXISTS selling_price NUMERIC(14, 4) NULL;
  ALTER TABLE gm_purchase_items ALTER COLUMN product_id DROP NOT NULL;
  ALTER TABLE gm_purchase_items DROP CONSTRAINT IF EXISTS gm_purchase_items_product_id_fkey;
  ALTER TABLE gm_purchase_items ADD COLUMN IF NOT EXISTS material_name TEXT NULL;
  ALTER TABLE gm_purchase_items ADD COLUMN IF NOT EXISTS category_id TEXT NULL;
  ALTER TABLE gm_purchase_items ADD COLUMN IF NOT EXISTS category_name TEXT NULL;
  ALTER TABLE gm_purchase_items ADD COLUMN IF NOT EXISTS sku TEXT NULL;
  ALTER TABLE gm_purchase_items ADD COLUMN IF NOT EXISTS barcode TEXT NULL;
  ALTER TABLE gm_purchase_items ADD COLUMN IF NOT EXISTS unit TEXT NULL;
  ALTER TABLE gm_purchase_items ADD COLUMN IF NOT EXISTS variant TEXT NULL;
  ALTER TABLE gm_purchase_items ADD COLUMN IF NOT EXISTS reorder_level NUMERIC(14, 4) NULL;
  ALTER TABLE gm_purchase_items ADD COLUMN IF NOT EXISTS track_expiry BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE gm_purchase_items ADD COLUMN IF NOT EXISTS received_quantity NUMERIC(14, 4) NOT NULL DEFAULT 0;
  ALTER TABLE gm_categories ADD COLUMN IF NOT EXISTS category_type TEXT NOT NULL DEFAULT 'PRODUCT';
  ALTER TABLE gm_purchases ADD COLUMN IF NOT EXISTS purchase_request_id TEXT NULL;
  ALTER TABLE gm_purchases ADD COLUMN IF NOT EXISTS purchase_request_code TEXT NULL;
  ALTER TABLE gm_purchases ADD COLUMN IF NOT EXISTS purchase_request_ordered_by TEXT NULL;
  ALTER TABLE gm_purchase_requests ALTER COLUMN product_id DROP NOT NULL;
  ALTER TABLE gm_purchase_requests ADD COLUMN IF NOT EXISTS accepted_total_qty NUMERIC(14, 4) NULL;
  ALTER TABLE gm_purchase_requests ADD COLUMN IF NOT EXISTS items JSONB NOT NULL DEFAULT '[]'::jsonb;
  ALTER TABLE gm_purchase_requests ADD COLUMN IF NOT EXISTS attachment_name TEXT NULL;
  ALTER TABLE gm_purchase_requests ADD COLUMN IF NOT EXISTS attachment_data_url TEXT NULL;
  ALTER TABLE gm_sales ADD COLUMN IF NOT EXISTS returned_amount NUMERIC(14, 2) NOT NULL DEFAULT 0;
  ALTER TABLE gm_sales ADD COLUMN IF NOT EXISTS returns_history JSONB NOT NULL DEFAULT '[]'::jsonb;
  ALTER TABLE gm_sale_items ADD COLUMN IF NOT EXISTS returned_qty NUMERIC(14, 4) NOT NULL DEFAULT 0;
  ALTER TABLE gm_alerts ADD COLUMN IF NOT EXISTS branch_id TEXT NULL;
  ALTER TABLE gm_alerts ADD COLUMN IF NOT EXISTS batch_id TEXT NULL;
  ALTER TABLE gm_alerts ADD COLUMN IF NOT EXISTS last_notified_at TIMESTAMPTZ NULL;
  ALTER TABLE gm_system_config ADD COLUMN IF NOT EXISTS sales JSONB NULL;
  ALTER TABLE gm_system_config ADD COLUMN IF NOT EXISTS purchases JSONB NULL;
  ALTER TABLE gm_system_config ADD COLUMN IF NOT EXISTS recipes JSONB NULL;
  ALTER TABLE gm_products ADD COLUMN IF NOT EXISTS external_aliases JSONB NOT NULL DEFAULT '[]'::jsonb;
  ALTER TABLE gm_sales ADD COLUMN IF NOT EXISTS import_source TEXT NULL;
  ALTER TABLE gm_sales ADD COLUMN IF NOT EXISTS import_category TEXT NULL;
  ALTER TABLE gm_sales ADD COLUMN IF NOT EXISTS import_report_date TEXT NULL;
  ALTER TABLE gm_sales ADD COLUMN IF NOT EXISTS import_override_count INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE gm_sales ADD COLUMN IF NOT EXISTS import_notes TEXT NULL;
  ALTER TABLE gm_sale_items ADD COLUMN IF NOT EXISTS external_item_name TEXT NULL;
  ALTER TABLE gm_sale_items ADD COLUMN IF NOT EXISTS import_override BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE gm_sale_items ADD COLUMN IF NOT EXISTS import_override_qty NUMERIC(14, 4) NOT NULL DEFAULT 0;
  CREATE INDEX IF NOT EXISTS idx_gm_purchases_status ON gm_purchases (status);
  CREATE INDEX IF NOT EXISTS idx_gm_purchase_requests_status ON gm_purchase_requests (status);
  CREATE INDEX IF NOT EXISTS idx_gm_recipe_productions_created_at ON gm_recipe_productions (created_at DESC);
`;
async function ensureRelationalSchema(pool) {
  await pool.query(POSTGRES_TABLES_DDL);
}

// server/db/pgSync.ts
function toIso(val) {
  if (!val) return (/* @__PURE__ */ new Date()).toISOString();
  if (val instanceof Date) return val.toISOString();
  return String(val);
}
function toNullableIso(val) {
  if (val === null || val === void 0 || val === "") return null;
  if (val instanceof Date) return val.toISOString();
  return String(val);
}
async function isDatabaseInitialized(pool) {
  try {
    const res = await pool.query(
      `SELECT EXISTS(SELECT 1 FROM gm_app_meta WHERE key = 'initialized') AS exists;`
    );
    return Boolean(res.rows[0]?.exists);
  } catch {
    return false;
  }
}
async function markDatabaseInitialized(poolOrClient, source) {
  await poolOrClient.query(
    `
    INSERT INTO gm_app_meta (key, value, updated_at)
    VALUES ('initialized', $1::jsonb, NOW())
    ON CONFLICT (key) DO UPDATE SET
      value = EXCLUDED.value,
      updated_at = NOW();
    `,
    [JSON.stringify({ source, initializedAt: (/* @__PURE__ */ new Date()).toISOString() })]
  );
}
async function hasRelationalData(pool) {
  const res = await pool.query(`
    SELECT (
      EXISTS(SELECT 1 FROM gm_branches LIMIT 1)
      OR EXISTS(SELECT 1 FROM gm_roles LIMIT 1)
      OR EXISTS(SELECT 1 FROM gm_users LIMIT 1)
      OR EXISTS(SELECT 1 FROM gm_categories LIMIT 1)
      OR EXISTS(SELECT 1 FROM gm_products LIMIT 1)
      OR EXISTS(SELECT 1 FROM gm_product_batches LIMIT 1)
      OR EXISTS(SELECT 1 FROM gm_stock_movements LIMIT 1)
      OR EXISTS(SELECT 1 FROM gm_recipes LIMIT 1)
      OR EXISTS(SELECT 1 FROM gm_purchases LIMIT 1)
      OR EXISTS(SELECT 1 FROM gm_sales LIMIT 1)
      OR EXISTS(SELECT 1 FROM gm_stock_transfers LIMIT 1)
      OR EXISTS(SELECT 1 FROM gm_stock_requisitions LIMIT 1)
      OR EXISTS(SELECT 1 FROM gm_sales_allocations LIMIT 1)
      OR EXISTS(SELECT 1 FROM gm_purchase_requests LIMIT 1)
      OR EXISTS(SELECT 1 FROM gm_recipe_productions LIMIT 1)
      OR EXISTS(SELECT 1 FROM gm_audit_logs LIMIT 1)
      OR EXISTS(SELECT 1 FROM gm_alerts LIMIT 1)
      OR EXISTS(SELECT 1 FROM gm_system_config LIMIT 1)
    ) AS has_data;
  `);
  return Boolean(res.rows[0]?.has_data);
}
async function loadLegacyJsonbState(pool) {
  try {
    const check = await pool.query(`
      SELECT EXISTS (
        SELECT 1
        FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'gm_database_state'
      ) AS exists;
    `);
    if (!check.rows[0]?.exists) return null;
    const existing = await pool.query(
      `SELECT payload FROM gm_database_state WHERE id = 'primary' LIMIT 1;`
    );
    return existing.rows[0]?.payload ?? null;
  } catch {
    return null;
  }
}
async function loadDatabaseFromPostgres(pool) {
  const [
    branchesRes,
    rolesRes,
    usersRes,
    sessionsRes,
    categoriesRes,
    productsRes,
    batchesRes,
    movementsRes,
    recipesRes,
    recipeIngsRes,
    purchasesRes,
    purchaseItemsRes,
    salesRes,
    saleItemsRes,
    transfersRes,
    requisitionsRes,
    allocationsRes,
    purchaseRequestsRes,
    recipeProductionsRes,
    auditLogsRes,
    alertsRes,
    configRes
  ] = await Promise.all([
    pool.query("SELECT * FROM gm_branches ORDER BY created_at ASC"),
    pool.query("SELECT * FROM gm_roles ORDER BY created_at ASC"),
    pool.query("SELECT * FROM gm_users ORDER BY created_at DESC"),
    pool.query("SELECT * FROM gm_device_sessions ORDER BY login_at DESC LIMIT 200"),
    pool.query("SELECT * FROM gm_categories ORDER BY created_at DESC"),
    pool.query("SELECT * FROM gm_products ORDER BY created_at DESC"),
    pool.query("SELECT * FROM gm_product_batches ORDER BY received_at DESC"),
    pool.query("SELECT * FROM gm_stock_movements ORDER BY created_at DESC LIMIT 1000"),
    pool.query("SELECT * FROM gm_recipes ORDER BY created_at DESC"),
    pool.query("SELECT * FROM gm_recipe_ingredients ORDER BY recipe_id, line_index ASC"),
    pool.query("SELECT * FROM gm_purchases ORDER BY created_at DESC"),
    pool.query("SELECT * FROM gm_purchase_items ORDER BY purchase_id, line_index ASC"),
    pool.query("SELECT * FROM gm_sales ORDER BY created_at DESC"),
    pool.query("SELECT * FROM gm_sale_items ORDER BY sale_id, line_index ASC"),
    pool.query("SELECT * FROM gm_stock_transfers ORDER BY created_at DESC"),
    pool.query("SELECT * FROM gm_stock_requisitions ORDER BY created_at DESC"),
    pool.query("SELECT * FROM gm_sales_allocations ORDER BY created_at DESC"),
    pool.query("SELECT * FROM gm_purchase_requests ORDER BY created_at DESC"),
    pool.query("SELECT * FROM gm_recipe_productions ORDER BY created_at DESC LIMIT 1000"),
    pool.query("SELECT * FROM gm_audit_logs ORDER BY created_at DESC LIMIT 2000"),
    pool.query("SELECT * FROM gm_alerts ORDER BY created_at DESC LIMIT 300"),
    pool.query(`SELECT * FROM gm_system_config WHERE id = 'primary' LIMIT 1`)
  ]);
  const branches = branchesRes.rows.map((r) => ({
    id: r.id,
    name: r.name,
    code: r.code,
    location: r.location || "",
    phone: r.phone || "",
    isMain: Boolean(r.is_main),
    status: r.status,
    createdAt: toIso(r.created_at),
    deletedAt: toNullableIso(r.deleted_at)
  }));
  const roles = rolesRes.rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description || "",
    isSystem: Boolean(r.is_system),
    otpExpirationMinutes: Number(r.otp_expiration_minutes ?? 5),
    permissions: r.permissions,
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at),
    deletedAt: toNullableIso(r.deleted_at)
  }));
  const users = usersRes.rows.map((r) => ({
    id: r.id,
    fullName: r.full_name,
    username: r.username,
    email: r.email,
    phone: r.phone || "",
    passwordHash: r.password_hash,
    roleId: r.role_id,
    branchId: r.branch_id,
    branchAccessMode: r.branch_access_mode || "SINGLE",
    allowedBranchIds: Array.isArray(r.allowed_branch_ids) ? r.allowed_branch_ids : [],
    otpEnabled: Boolean(r.otp_enabled),
    otpChannel: r.otp_channel || "SMS",
    status: r.status,
    mustChangePassword: Boolean(r.must_change_password),
    failedAttempts: Number(r.failed_attempts ?? 0),
    lockedUntil: toNullableIso(r.locked_until),
    passwordUpdatedAt: toIso(r.password_updated_at),
    lastLogin: toNullableIso(r.last_login),
    createdBy: r.created_by || "system",
    createdAt: toIso(r.created_at),
    deletedAt: toNullableIso(r.deleted_at)
  }));
  const deviceSessions = sessionsRes.rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    username: r.username,
    ipAddress: r.ip_address || "127.0.0.1",
    device: r.device || "Workstation",
    browser: r.browser || "Web Client",
    location: r.location || "Addis Ababa, ET",
    status: r.status,
    loginAt: toIso(r.login_at)
  }));
  const categories = categoriesRes.rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description || "",
    categoryType: r.category_type === "RAW_MATERIAL" ? "RAW_MATERIAL" : "PRODUCT",
    parentId: r.parent_id ?? null,
    status: r.status,
    createdAt: toIso(r.created_at),
    deletedAt: toNullableIso(r.deleted_at)
  }));
  const products = productsRes.rows.map((r) => ({
    id: r.id,
    name: r.name,
    sku: r.sku,
    barcode: r.barcode || "",
    categoryId: r.category_id,
    unit: r.unit || "Piece",
    variant: r.variant || "",
    costPrice: Number(r.cost_price ?? 0),
    sellingPrice: Number(r.selling_price ?? 0),
    reorderLevel: Number(r.reorder_level ?? 0),
    currentQty: Number(r.current_qty ?? 0),
    branchStocks: r.branch_stocks || {},
    imageUrl: r.image_url ?? void 0,
    trackExpiry: Boolean(r.track_expiry),
    isFinishedGood: Boolean(r.is_finished_good),
    allowDirectSale: Boolean(r.allow_direct_sale),
    externalAliases: Array.isArray(r.external_aliases) ? r.external_aliases : [],
    status: r.status,
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at),
    deletedAt: toNullableIso(r.deleted_at)
  }));
  const batches = batchesRes.rows.map((r) => ({
    id: r.id,
    productId: r.product_id,
    branchId: r.branch_id,
    batchNumber: r.batch_number,
    quantity: Number(r.quantity ?? 0),
    unitCost: Number(r.unit_cost ?? 0),
    receivedAt: toIso(r.received_at),
    expiryDate: r.expiry_date ?? null,
    deletedAt: toNullableIso(r.deleted_at)
  }));
  const movements = movementsRes.rows.map((r) => ({
    id: r.id,
    productId: r.product_id,
    branchId: r.branch_id,
    type: r.type,
    reason: r.reason || "",
    quantity: Number(r.quantity ?? 0),
    balanceAfter: Number(r.balance_after ?? 0),
    reference: r.reference || "",
    batchNumber: r.batch_number ?? void 0,
    actorId: r.actor_id,
    actorName: r.actor_name,
    createdAt: toIso(r.created_at)
  }));
  const ingsByRecipe = /* @__PURE__ */ new Map();
  for (const row of recipeIngsRes.rows) {
    const list = ingsByRecipe.get(row.recipe_id) || [];
    list.push({
      ingredientId: row.ingredient_id,
      quantity: Number(row.quantity ?? 0),
      unit: row.unit || "kg"
    });
    ingsByRecipe.set(row.recipe_id, list);
  }
  const recipes = recipesRes.rows.map((r) => ({
    id: r.id,
    name: r.name,
    finishedProductId: r.finished_product_id,
    outputYieldQty: Number(r.output_yield_qty ?? 1),
    outputUnit: r.output_unit || "Cup",
    ingredients: ingsByRecipe.get(r.id) || [],
    calculatedUnitCost: r.calculated_unit_cost !== null && r.calculated_unit_cost !== void 0 ? Number(r.calculated_unit_cost) : void 0,
    calculatedBatchCost: r.calculated_batch_cost !== null && r.calculated_batch_cost !== void 0 ? Number(r.calculated_batch_cost) : void 0,
    sellingPrice: r.selling_price !== null && r.selling_price !== void 0 ? Number(r.selling_price) : void 0,
    branchIds: Array.isArray(r.branch_ids) ? r.branch_ids : [],
    notes: r.notes || "",
    isActive: Boolean(r.is_active),
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at),
    deletedAt: toNullableIso(r.deleted_at)
  }));
  const itemsByPurchase = /* @__PURE__ */ new Map();
  for (const row of purchaseItemsRes.rows) {
    const list = itemsByPurchase.get(row.purchase_id) || [];
    list.push({
      productId: row.product_id ?? void 0,
      materialName: row.material_name ?? void 0,
      categoryId: row.category_id ?? void 0,
      categoryName: row.category_name ?? void 0,
      sku: row.sku ?? void 0,
      barcode: row.barcode ?? void 0,
      unit: row.unit ?? void 0,
      variant: row.variant ?? void 0,
      reorderLevel: row.reorder_level !== null && row.reorder_level !== void 0 ? Number(row.reorder_level) : void 0,
      trackExpiry: Boolean(row.track_expiry),
      quantity: Number(row.quantity ?? 0),
      receivedQuantity: row.received_quantity !== null && row.received_quantity !== void 0 ? Number(row.received_quantity) : void 0,
      unitCost: Number(row.unit_cost ?? 0),
      batchNumber: row.batch_number ?? void 0,
      expiryDate: row.expiry_date ?? null
    });
    itemsByPurchase.set(row.purchase_id, list);
  }
  const purchases = purchasesRes.rows.map((r) => ({
    id: r.id,
    grnNumber: r.grn_number,
    supplierName: r.supplier_name,
    branchId: r.branch_id,
    items: itemsByPurchase.get(r.id) || [],
    totalAmount: Number(r.total_amount ?? 0),
    status: r.status || "RECEIVED",
    purchaseDate: toNullableIso(r.purchase_date) ?? toIso(r.created_at),
    verifiedById: r.verified_by_id ?? void 0,
    verifiedBy: r.verified_by ?? void 0,
    verifiedAt: toNullableIso(r.verified_at) ?? void 0,
    confirmedById: r.confirmed_by_id ?? void 0,
    confirmedBy: r.confirmed_by ?? void 0,
    confirmedAt: toNullableIso(r.confirmed_at) ?? void 0,
    rejectedById: r.rejected_by_id ?? void 0,
    rejectedBy: r.rejected_by ?? void 0,
    rejectedAt: toNullableIso(r.rejected_at) ?? void 0,
    rejectionReason: r.rejection_reason ?? void 0,
    purchaseRequestId: r.purchase_request_id ?? void 0,
    purchaseRequestCode: r.purchase_request_code ?? void 0,
    purchaseRequestOrderedBy: r.purchase_request_ordered_by ?? void 0,
    notes: r.notes || "",
    attachmentName: r.attachment_name ?? void 0,
    attachmentDataUrl: r.attachment_data_url ?? void 0,
    createdBy: r.created_by,
    createdAt: toIso(r.created_at),
    deletedAt: toNullableIso(r.deleted_at)
  }));
  const itemsBySale = /* @__PURE__ */ new Map();
  for (const row of saleItemsRes.rows) {
    const list = itemsBySale.get(row.sale_id) || [];
    list.push({
      productId: row.product_id,
      quantity: Number(row.quantity ?? 0),
      returnedQty: Number(row.returned_qty ?? 0),
      unitPrice: Number(row.unit_price ?? 0),
      unitCost: Number(row.unit_cost ?? 0),
      externalItemName: row.external_item_name ?? void 0,
      importOverride: Boolean(row.import_override),
      importOverrideQty: Number(row.import_override_qty ?? 0),
      recipeUsed: Boolean(row.recipe_used),
      recipeDeductions: row.recipe_deductions ?? void 0
    });
    itemsBySale.set(row.sale_id, list);
  }
  const sales = salesRes.rows.map((r) => {
    const legacyDiscount = Number(r.discount ?? 0);
    const discountAmount = Number(r.discount_amount ?? 0) > 0 ? Number(r.discount_amount) : legacyDiscount;
    const discountType = r.discount_type || "FIXED";
    const discountValue = Number(r.discount_value ?? 0) > 0 ? Number(r.discount_value) : discountType === "FIXED" ? discountAmount : 0;
    return {
      id: r.id,
      invoiceNumber: r.invoice_number,
      customerName: r.customer_name || "Walk-in Guest",
      branchId: r.branch_id,
      paymentMethod: r.payment_method,
      items: itemsBySale.get(r.id) || [],
      subtotal: Number(r.subtotal ?? 0),
      discountType,
      discountValue,
      discountAmount,
      discount: discountAmount,
      tax: Number(r.tax ?? 0),
      totalAmount: Number(r.total_amount ?? 0),
      totalCogs: Number(r.total_cogs ?? 0),
      returnedAmount: Number(r.returned_amount ?? 0),
      returns: Array.isArray(r.returns_history) ? r.returns_history : [],
      manualOverride: Boolean(r.manual_override),
      importSource: r.import_source ?? void 0,
      importCategory: r.import_category ?? void 0,
      importReportDate: r.import_report_date ?? void 0,
      importOverrideCount: Number(r.import_override_count ?? 0) || void 0,
      importNotes: r.import_notes ?? void 0,
      salesPersonId: r.sales_person_id ?? void 0,
      createdBy: r.created_by,
      createdAt: toIso(r.created_at),
      deletedAt: toNullableIso(r.deleted_at)
    };
  });
  const transfers = transfersRes.rows.map((r) => ({
    id: r.id,
    transferCode: r.transfer_code,
    fromBranchId: r.from_branch_id,
    toBranchId: r.to_branch_id,
    productId: r.product_id,
    quantity: Number(r.quantity ?? 0),
    notes: r.notes || "",
    status: r.status || "COMPLETED",
    createdBy: r.created_by,
    createdAt: toIso(r.created_at),
    deletedAt: toNullableIso(r.deleted_at)
  }));
  const requisitions = requisitionsRes.rows.map((r) => ({
    id: r.id,
    requestCode: r.request_code,
    productId: r.product_id,
    branchId: r.branch_id,
    requestedById: r.requested_by_id,
    requestedByName: r.requested_by_name,
    requestedQty: Number(r.requested_qty ?? 0),
    approvedQty: r.approved_qty === null || r.approved_qty === void 0 ? null : Number(r.approved_qty),
    unit: r.unit || "kg",
    status: r.status,
    notes: r.notes || "",
    reviewNotes: r.review_notes ?? void 0,
    reviewedById: r.reviewed_by_id ?? void 0,
    reviewedByName: r.reviewed_by_name ?? void 0,
    reviewedAt: toNullableIso(r.reviewed_at) ?? void 0,
    allocationId: r.allocation_id ?? void 0,
    reversedById: r.reversed_by_id ?? void 0,
    reversedByName: r.reversed_by_name ?? void 0,
    reversedAt: toNullableIso(r.reversed_at) ?? void 0,
    reverseReason: r.reverse_reason ?? void 0,
    editedById: r.edited_by_id ?? void 0,
    editedByName: r.edited_by_name ?? void 0,
    editedAt: toNullableIso(r.edited_at) ?? void 0,
    createdAt: toIso(r.created_at),
    deletedAt: toNullableIso(r.deleted_at)
  }));
  const allocations = allocationsRes.rows.map((r) => ({
    id: r.id,
    allocationCode: r.allocation_code,
    requisitionId: r.requisition_id,
    productId: r.product_id,
    branchId: r.branch_id,
    salesPersonId: r.sales_person_id,
    salesPersonName: r.sales_person_name,
    allocatedQty: Number(r.allocated_qty ?? 0),
    usedQty: Number(r.used_qty ?? 0),
    remainingQty: Number(r.remaining_qty ?? 0),
    returnedQty: Number(r.returned_qty ?? 0),
    actualConsumedQty: Number(r.actual_consumed_qty ?? 0),
    unitCost: Number(r.unit_cost ?? 0),
    varianceStatus: r.variance_status,
    varianceQty: Number(r.variance_qty ?? 0),
    varianceAmount: Number(r.variance_amount ?? 0),
    unit: r.unit || "kg",
    status: r.status,
    usageHistory: Array.isArray(r.usage_history) ? r.usage_history : [],
    approvedById: r.approved_by_id,
    approvedByName: r.approved_by_name,
    reversedById: r.reversed_by_id ?? void 0,
    reversedByName: r.reversed_by_name ?? void 0,
    reversedAt: toNullableIso(r.reversed_at) ?? void 0,
    reverseReason: r.reverse_reason ?? void 0,
    createdAt: toIso(r.created_at),
    closedAt: toNullableIso(r.closed_at),
    notes: r.notes ?? void 0
  }));
  const purchaseRequests = purchaseRequestsRes.rows.map((r) => ({
    id: r.id,
    requestCode: r.request_code,
    productId: r.product_id ?? void 0,
    materialName: r.material_name,
    sku: r.sku || "",
    categoryId: r.category_id || "",
    branchId: r.branch_id,
    requestedQty: Number(r.requested_qty ?? 0),
    acceptedTotalQty: r.accepted_total_qty !== null && r.accepted_total_qty !== void 0 ? Number(r.accepted_total_qty) : void 0,
    unit: r.unit || "kg",
    estimatedUnitPrice: r.estimated_unit_price !== null && r.estimated_unit_price !== void 0 ? Number(r.estimated_unit_price) : void 0,
    items: Array.isArray(r.items) ? r.items : [],
    deliveryEndDate: r.delivery_end_date ?? void 0,
    acceptedDeliveryDate: r.accepted_delivery_date ?? void 0,
    notes: r.notes || "",
    reviewNotes: r.review_notes ?? void 0,
    attachmentName: r.attachment_name ?? void 0,
    attachmentDataUrl: r.attachment_data_url ?? void 0,
    status: r.status,
    requestedById: r.requested_by_id,
    requestedByName: r.requested_by_name,
    createdAt: toIso(r.created_at),
    reviewedById: r.reviewed_by_id ?? void 0,
    reviewedByName: r.reviewed_by_name ?? void 0,
    reviewedAt: toNullableIso(r.reviewed_at) ?? void 0,
    linkedPurchaseId: r.linked_purchase_id ?? void 0,
    linkedGrnNumber: r.linked_grn_number ?? void 0,
    purchasedById: r.purchased_by_id ?? void 0,
    purchasedByName: r.purchased_by_name ?? void 0,
    purchasedAt: toNullableIso(r.purchased_at) ?? void 0,
    deletedAt: toNullableIso(r.deleted_at)
  }));
  const recipeProductions = recipeProductionsRes.rows.map((r) => ({
    id: r.id,
    productionCode: r.production_code,
    recipeId: r.recipe_id,
    recipeName: r.recipe_name,
    finishedProductId: r.finished_product_id,
    finishedProductName: r.finished_product_name,
    branchId: r.branch_id,
    batchesProduced: Number(r.batches_produced ?? 0),
    unitsProduced: Number(r.units_produced ?? 0),
    outputUnit: r.output_unit || "Cup",
    manualOverride: Boolean(r.manual_override),
    emptyRawMaterials: Array.isArray(r.empty_raw_materials) ? r.empty_raw_materials : [],
    warningMessage: r.warning_message ?? void 0,
    actorId: r.actor_id,
    actorName: r.actor_name,
    createdAt: toIso(r.created_at)
  }));
  const auditLogs = auditLogsRes.rows.map((r) => ({
    id: r.id,
    eventId: r.event_id,
    eventName: r.event_name,
    description: r.description,
    actorId: r.actor_id,
    actorName: r.actor_name,
    action: r.action,
    impactedEntity: r.impacted_entity,
    module: r.module,
    ipAddress: r.ip_address || "127.0.0.1",
    deviceInfo: r.device_info || "Workstation",
    browserInfo: r.browser_info || "Web Client",
    location: r.location || "Addis Ababa, ET",
    createdAt: toIso(r.created_at)
  }));
  const alerts = alertsRes.rows.map((r) => ({
    id: r.id,
    type: r.type,
    severity: r.severity,
    title: r.title,
    message: r.message,
    productId: r.product_id ?? void 0,
    branchId: r.branch_id ?? void 0,
    batchId: r.batch_id ?? void 0,
    lastNotifiedAt: toNullableIso(r.last_notified_at) ?? void 0,
    isRead: Boolean(r.is_read),
    createdAt: toIso(r.created_at)
  }));
  const defaultConfig = {
    company: {
      name: "Guansa Ma'ed",
      tagline: "Enterprise Stock & Recipe Management",
      tin: "",
      phone: "",
      email: "",
      address: "",
      currency: "ETB"
    },
    smtp: {
      host: "smtp.gmail.com",
      port: 465,
      user: "",
      pass: "",
      from: "",
      enabled: false
    },
    sms: {
      enabled: false,
      providerName: "Ethiopian SMS Gateway",
      apiUrl: "",
      apiKey: "",
      senderId: "GUANSAMAED"
    },
    security: {
      globalOtpEnabled: false,
      otpExpirationMinutes: 5,
      sessionTimeoutMinutes: 60,
      jwtExpirationHours: 12,
      maxLoginAttempts: 5,
      lockoutMinutes: 15,
      twoFactorEnforced: false,
      auditRetentionDays: 365,
      passwordPolicy: {
        minLength: 8,
        requireUppercase: true,
        requireNumber: true,
        requireSpecial: true,
        expiryDays: 90
      }
    },
    theme: {
      mode: "light",
      primaryColor: "#2563EB",
      backgroundColor: "",
      textColor: "",
      buttonColor: "#2563EB",
      headingColor: ""
    },
    notifications: {
      dashboardAlerts: true,
      emailAlerts: true,
      smsAlerts: true,
      nearExpiryDays: 14,
      autoReorderTrigger: true,
      lowStockAlerts: true,
      outOfStockAlerts: true,
      nearExpiryAlerts: true,
      lossVarianceAlerts: true,
      failedLoginAlerts: true,
      passwordExpiryAlerts: true,
      defaultReorderLevel: 10,
      highStockExpiryAlerts: true,
      highStockExpiryThreshold: 100,
      highStockExpiryIntervalDays: 2
    },
    backup: {
      autoBackupEnabled: false,
      frequency: "DAILY",
      lastBackupAt: ""
    },
    sales: {
      defaultVatRate: 15,
      allowPosDiscount: true,
      maxDiscountPercent: 50,
      allowReturns: true,
      requireReturnReason: true,
      autoPrintReceipt: false
    },
    purchases: {
      requireApprovalForGrn: true,
      defaultLeadTimeDays: 3,
      autoSyncRecipeCostOnGrn: true,
      allowPartialPrApproval: true
    },
    recipes: {
      defaultMarkupPercent: 30,
      autoSuggestSellingPrice: true,
      allowManualOverrideAlert: true,
      defaultYieldUnit: "Portion"
    }
  };
  const cfgRow = configRes.rows[0];
  const config = cfgRow ? {
    company: cfgRow.company || defaultConfig.company,
    smtp: cfgRow.smtp || defaultConfig.smtp,
    sms: cfgRow.sms || defaultConfig.sms,
    security: cfgRow.security || defaultConfig.security,
    theme: cfgRow.theme || defaultConfig.theme,
    notifications: cfgRow.notifications || defaultConfig.notifications,
    backup: cfgRow.backup || defaultConfig.backup,
    ...cfgRow.sales ? { sales: cfgRow.sales } : {},
    ...cfgRow.purchases ? { purchases: cfgRow.purchases } : {},
    ...cfgRow.recipes ? { recipes: cfgRow.recipes } : {}
  } : defaultConfig;
  return {
    branches,
    roles,
    users,
    deviceSessions,
    categories,
    products,
    batches,
    movements,
    recipes,
    purchases,
    sales,
    transfers,
    requisitions,
    allocations,
    purchaseRequests,
    recipeProductions,
    auditLogs,
    alerts,
    config
  };
}
function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== typeof b) return false;
  if (typeof a !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const recA = a;
  const recB = b;
  const keysA = Object.keys(recA).filter((k) => recA[k] !== void 0);
  const keysB = Object.keys(recB).filter((k) => recB[k] !== void 0);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!Object.prototype.hasOwnProperty.call(recB, k) || !deepEqual(recA[k], recB[k])) {
      return false;
    }
  }
  return true;
}
function computeTableDiff(baselineRows, currentRows, fullReplace = false) {
  const current = currentRows || [];
  if (!baselineRows || fullReplace) {
    return { upserts: current, deleteIds: [] };
  }
  const baseById = /* @__PURE__ */ new Map();
  for (const row of baselineRows) {
    baseById.set(row.id, row);
  }
  const curById = /* @__PURE__ */ new Map();
  const upserts = [];
  for (const row of current) {
    curById.set(row.id, row);
    const prev = baseById.get(row.id);
    if (!prev || !deepEqual(prev, row)) {
      upserts.push(row);
    }
  }
  const deleteIds = [];
  for (const id of baseById.keys()) {
    if (!curById.has(id)) {
      deleteIds.push(id);
    }
  }
  return { upserts, deleteIds };
}
async function deleteIdsFromTable(client, table, ids) {
  if (ids.length === 0) return;
  await client.query(`DELETE FROM ${table} WHERE id = ANY($1::text[])`, [ids]);
}
async function pruneMissingIds(client, table, ids) {
  if (ids.length === 0) {
    await client.query(`DELETE FROM ${table}`);
  } else {
    await client.query(`DELETE FROM ${table} WHERE id <> ALL($1::text[])`, [ids]);
  }
}
async function syncDatabaseToPostgres(pool, db, options) {
  const baseline = options?.baseline;
  const fullReplace = Boolean(options?.fullReplace);
  const branchesDiff = computeTableDiff(baseline?.branches, db.branches, fullReplace);
  const rolesDiff = computeTableDiff(baseline?.roles, db.roles, fullReplace);
  const usersDiff = computeTableDiff(baseline?.users, db.users, fullReplace);
  const sessionsDiff = computeTableDiff(
    baseline?.deviceSessions,
    db.deviceSessions?.slice(0, 200),
    fullReplace
  );
  const categoriesDiff = computeTableDiff(baseline?.categories, db.categories, fullReplace);
  const productsDiff = computeTableDiff(baseline?.products, db.products, fullReplace);
  const batchesDiff = computeTableDiff(baseline?.batches, db.batches, fullReplace);
  const movementsDiff = computeTableDiff(
    baseline?.movements,
    db.movements?.slice(0, 1e3),
    fullReplace
  );
  const recipesDiff = computeTableDiff(baseline?.recipes, db.recipes, fullReplace);
  const purchasesDiff = computeTableDiff(baseline?.purchases, db.purchases, fullReplace);
  const salesDiff = computeTableDiff(baseline?.sales, db.sales, fullReplace);
  const transfersDiff = computeTableDiff(baseline?.transfers, db.transfers, fullReplace);
  const requisitionsDiff = computeTableDiff(baseline?.requisitions, db.requisitions, fullReplace);
  const allocationsDiff = computeTableDiff(baseline?.allocations, db.allocations, fullReplace);
  const purchaseRequestsDiff = computeTableDiff(
    baseline?.purchaseRequests,
    db.purchaseRequests,
    fullReplace
  );
  const recipeProductionsDiff = computeTableDiff(
    baseline?.recipeProductions,
    db.recipeProductions?.slice(0, 1e3),
    fullReplace
  );
  const auditLogsDiff = computeTableDiff(
    baseline?.auditLogs,
    db.auditLogs?.slice(0, 2e3),
    fullReplace
  );
  const alertsDiff = computeTableDiff(baseline?.alerts, db.alerts?.slice(0, 300), fullReplace);
  const configChanged = Boolean(db.config) && (!baseline?.config || fullReplace || !deepEqual(baseline.config, db.config));
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(749283104)");
    for (const b of branchesDiff.upserts) {
      await client.query(
        `
        INSERT INTO gm_branches (id, name, code, location, phone, is_main, status, created_at, deleted_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          code = EXCLUDED.code,
          location = EXCLUDED.location,
          phone = EXCLUDED.phone,
          is_main = EXCLUDED.is_main,
          status = EXCLUDED.status,
          deleted_at = EXCLUDED.deleted_at;
        `,
        [b.id, b.name, b.code, b.location || "", b.phone || "", b.isMain, b.status, b.createdAt, b.deletedAt]
      );
    }
    for (const r of rolesDiff.upserts) {
      await client.query(
        `
        INSERT INTO gm_roles (id, name, description, is_system, otp_expiration_minutes, permissions, created_at, updated_at, deleted_at)
        VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          is_system = EXCLUDED.is_system,
          otp_expiration_minutes = EXCLUDED.otp_expiration_minutes,
          permissions = EXCLUDED.permissions,
          updated_at = EXCLUDED.updated_at,
          deleted_at = EXCLUDED.deleted_at;
        `,
        [
          r.id,
          r.name,
          r.description || "",
          r.isSystem,
          r.otpExpirationMinutes ?? 5,
          JSON.stringify(r.permissions),
          r.createdAt,
          r.updatedAt,
          r.deletedAt
        ]
      );
    }
    for (const u of usersDiff.upserts) {
      await client.query(
        `
        INSERT INTO gm_users (
          id, full_name, username, email, phone, password_hash, role_id, branch_id,
          branch_access_mode, allowed_branch_ids,
          otp_enabled, otp_channel, status, must_change_password, failed_attempts,
          locked_until, password_updated_at, last_login, created_by, created_at, deleted_at
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
        ON CONFLICT (id) DO UPDATE SET
          full_name = EXCLUDED.full_name,
          username = EXCLUDED.username,
          email = EXCLUDED.email,
          phone = EXCLUDED.phone,
          password_hash = EXCLUDED.password_hash,
          role_id = EXCLUDED.role_id,
          branch_id = EXCLUDED.branch_id,
          branch_access_mode = EXCLUDED.branch_access_mode,
          allowed_branch_ids = EXCLUDED.allowed_branch_ids,
          otp_enabled = EXCLUDED.otp_enabled,
          otp_channel = EXCLUDED.otp_channel,
          status = EXCLUDED.status,
          must_change_password = EXCLUDED.must_change_password,
          failed_attempts = EXCLUDED.failed_attempts,
          locked_until = EXCLUDED.locked_until,
          password_updated_at = EXCLUDED.password_updated_at,
          last_login = EXCLUDED.last_login,
          deleted_at = EXCLUDED.deleted_at;
        `,
        [
          u.id,
          u.fullName,
          u.username,
          u.email,
          u.phone || "",
          u.passwordHash || "",
          u.roleId,
          u.branchId,
          u.branchAccessMode || "SINGLE",
          JSON.stringify(u.allowedBranchIds || (u.branchId ? [u.branchId] : [])),
          u.otpEnabled,
          u.otpChannel || "SMS",
          u.status,
          u.mustChangePassword,
          u.failedAttempts ?? 0,
          u.lockedUntil,
          u.passwordUpdatedAt,
          u.lastLogin,
          u.createdBy || "system",
          u.createdAt,
          u.deletedAt
        ]
      );
    }
    for (const s of sessionsDiff.upserts) {
      await client.query(
        `
        INSERT INTO gm_device_sessions (id, user_id, username, ip_address, device, browser, location, status, login_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT (id) DO UPDATE SET
          status = EXCLUDED.status,
          login_at = EXCLUDED.login_at;
        `,
        [s.id, s.userId, s.username, s.ipAddress, s.device, s.browser, s.location, s.status, s.loginAt]
      );
    }
    for (const c of categoriesDiff.upserts) {
      await client.query(
        `
        INSERT INTO gm_categories (id, name, description, category_type, parent_id, status, created_at, deleted_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          category_type = EXCLUDED.category_type,
          parent_id = EXCLUDED.parent_id,
          status = EXCLUDED.status,
          deleted_at = EXCLUDED.deleted_at;
        `,
        [
          c.id,
          c.name,
          c.description || "",
          c.categoryType === "RAW_MATERIAL" ? "RAW_MATERIAL" : "PRODUCT",
          c.parentId ?? null,
          c.status,
          c.createdAt,
          c.deletedAt
        ]
      );
    }
    for (const p of productsDiff.upserts) {
      await client.query(
        `
        INSERT INTO gm_products (
          id, name, sku, barcode, category_id, unit, variant, cost_price, selling_price,
          reorder_level, current_qty, branch_stocks, image_url, track_expiry, is_finished_good,
          allow_direct_sale, external_aliases, status, created_at, updated_at, deleted_at
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,$17::jsonb,$18,$19,$20,$21)
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          sku = EXCLUDED.sku,
          barcode = EXCLUDED.barcode,
          category_id = EXCLUDED.category_id,
          unit = EXCLUDED.unit,
          variant = EXCLUDED.variant,
          cost_price = EXCLUDED.cost_price,
          selling_price = EXCLUDED.selling_price,
          reorder_level = EXCLUDED.reorder_level,
          current_qty = EXCLUDED.current_qty,
          branch_stocks = EXCLUDED.branch_stocks,
          image_url = EXCLUDED.image_url,
          track_expiry = EXCLUDED.track_expiry,
          is_finished_good = EXCLUDED.is_finished_good,
          allow_direct_sale = EXCLUDED.allow_direct_sale,
          external_aliases = EXCLUDED.external_aliases,
          status = EXCLUDED.status,
          updated_at = EXCLUDED.updated_at,
          deleted_at = EXCLUDED.deleted_at;
        `,
        [
          p.id,
          p.name,
          p.sku,
          p.barcode || "",
          p.categoryId,
          p.unit,
          p.variant || "",
          p.costPrice,
          p.sellingPrice,
          p.reorderLevel,
          p.currentQty,
          JSON.stringify(p.branchStocks || {}),
          p.imageUrl ?? null,
          p.trackExpiry,
          p.isFinishedGood,
          Boolean(p.allowDirectSale),
          JSON.stringify(p.externalAliases || []),
          p.status,
          p.createdAt,
          p.updatedAt,
          p.deletedAt
        ]
      );
    }
    for (const b of batchesDiff.upserts) {
      await client.query(
        `
        INSERT INTO gm_product_batches (id, product_id, branch_id, batch_number, quantity, unit_cost, received_at, expiry_date, deleted_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT (id) DO UPDATE SET
          product_id = EXCLUDED.product_id,
          branch_id = EXCLUDED.branch_id,
          batch_number = EXCLUDED.batch_number,
          quantity = EXCLUDED.quantity,
          unit_cost = EXCLUDED.unit_cost,
          expiry_date = EXCLUDED.expiry_date,
          deleted_at = EXCLUDED.deleted_at;
        `,
        [b.id, b.productId, b.branchId, b.batchNumber, b.quantity, b.unitCost, b.receivedAt, b.expiryDate ?? null, b.deletedAt]
      );
    }
    for (const m of movementsDiff.upserts) {
      await client.query(
        `
        INSERT INTO gm_stock_movements (id, product_id, branch_id, type, reason, quantity, balance_after, reference, batch_number, actor_id, actor_name, created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        ON CONFLICT (id) DO NOTHING;
        `,
        [
          m.id,
          m.productId,
          m.branchId,
          m.type,
          m.reason,
          m.quantity,
          m.balanceAfter,
          m.reference,
          m.batchNumber ?? null,
          m.actorId,
          m.actorName,
          m.createdAt
        ]
      );
    }
    for (const rec of recipesDiff.upserts) {
      await client.query(
        `
        INSERT INTO gm_recipes (
          id, name, finished_product_id, output_yield_qty, output_unit,
          calculated_unit_cost, calculated_batch_cost, selling_price,
          branch_ids, notes, is_active, created_at, updated_at, deleted_at
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14)
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          finished_product_id = EXCLUDED.finished_product_id,
          output_yield_qty = EXCLUDED.output_yield_qty,
          output_unit = EXCLUDED.output_unit,
          calculated_unit_cost = EXCLUDED.calculated_unit_cost,
          calculated_batch_cost = EXCLUDED.calculated_batch_cost,
          selling_price = EXCLUDED.selling_price,
          branch_ids = EXCLUDED.branch_ids,
          notes = EXCLUDED.notes,
          is_active = EXCLUDED.is_active,
          updated_at = EXCLUDED.updated_at,
          deleted_at = EXCLUDED.deleted_at;
        `,
        [
          rec.id,
          rec.name,
          rec.finishedProductId,
          rec.outputYieldQty,
          rec.outputUnit,
          rec.calculatedUnitCost ?? null,
          rec.calculatedBatchCost ?? null,
          rec.sellingPrice ?? null,
          JSON.stringify(rec.branchIds || []),
          rec.notes || "",
          rec.isActive,
          rec.createdAt,
          rec.updatedAt,
          rec.deletedAt
        ]
      );
      await client.query("DELETE FROM gm_recipe_ingredients WHERE recipe_id = $1", [rec.id]);
      for (let idx = 0; idx < rec.ingredients.length; idx++) {
        const ing = rec.ingredients[idx];
        await client.query(
          `
          INSERT INTO gm_recipe_ingredients (id, recipe_id, line_index, ingredient_id, quantity, unit)
          VALUES ($1,$2,$3,$4,$5,$6);
          `,
          [`${rec.id}-ing-${idx}`, rec.id, idx, ing.ingredientId, ing.quantity, ing.unit]
        );
      }
    }
    for (const pur of purchasesDiff.upserts) {
      await client.query(
        `
        INSERT INTO gm_purchases (
          id, grn_number, supplier_name, branch_id, total_amount, status, purchase_date,
          verified_by_id, verified_by, verified_at, confirmed_by_id, confirmed_by, confirmed_at,
          rejected_by_id, rejected_by, rejected_at, rejection_reason,
          purchase_request_id, purchase_request_code, purchase_request_ordered_by,
          notes, attachment_name, attachment_data_url, created_by, created_at, deleted_at
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)
        ON CONFLICT (id) DO UPDATE SET
          supplier_name = EXCLUDED.supplier_name,
          branch_id = EXCLUDED.branch_id,
          total_amount = EXCLUDED.total_amount,
          status = EXCLUDED.status,
          purchase_date = EXCLUDED.purchase_date,
          verified_by_id = EXCLUDED.verified_by_id,
          verified_by = EXCLUDED.verified_by,
          verified_at = EXCLUDED.verified_at,
          confirmed_by_id = EXCLUDED.confirmed_by_id,
          confirmed_by = EXCLUDED.confirmed_by,
          confirmed_at = EXCLUDED.confirmed_at,
          rejected_by_id = EXCLUDED.rejected_by_id,
          rejected_by = EXCLUDED.rejected_by,
          rejected_at = EXCLUDED.rejected_at,
          rejection_reason = EXCLUDED.rejection_reason,
          purchase_request_id = EXCLUDED.purchase_request_id,
          purchase_request_code = EXCLUDED.purchase_request_code,
          purchase_request_ordered_by = EXCLUDED.purchase_request_ordered_by,
          notes = EXCLUDED.notes,
          attachment_name = EXCLUDED.attachment_name,
          attachment_data_url = EXCLUDED.attachment_data_url,
          deleted_at = EXCLUDED.deleted_at;
        `,
        [
          pur.id,
          pur.grnNumber,
          pur.supplierName,
          pur.branchId,
          pur.totalAmount,
          pur.status || "RECEIVED",
          pur.purchaseDate ?? pur.createdAt,
          pur.verifiedById ?? null,
          pur.verifiedBy ?? null,
          pur.verifiedAt ?? null,
          pur.confirmedById ?? null,
          pur.confirmedBy ?? null,
          pur.confirmedAt ?? null,
          pur.rejectedById ?? null,
          pur.rejectedBy ?? null,
          pur.rejectedAt ?? null,
          pur.rejectionReason ?? null,
          pur.purchaseRequestId ?? null,
          pur.purchaseRequestCode ?? null,
          pur.purchaseRequestOrderedBy ?? null,
          pur.notes || "",
          pur.attachmentName ?? null,
          pur.attachmentDataUrl ?? null,
          pur.createdBy,
          pur.createdAt,
          pur.deletedAt
        ]
      );
      await client.query("DELETE FROM gm_purchase_items WHERE purchase_id = $1", [pur.id]);
      for (let idx = 0; idx < pur.items.length; idx++) {
        const item = pur.items[idx];
        await client.query(
          `
          INSERT INTO gm_purchase_items (
            id, purchase_id, line_index, product_id, material_name, category_id, category_name,
            sku, barcode, unit, variant, reorder_level, track_expiry,
            quantity, received_quantity, unit_cost, batch_number, expiry_date
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18);
          `,
          [
            `${pur.id}-item-${idx}`,
            pur.id,
            idx,
            item.productId ?? null,
            item.materialName ?? null,
            item.categoryId ?? null,
            item.categoryName ?? null,
            item.sku ?? null,
            item.barcode ?? null,
            item.unit ?? null,
            item.variant ?? null,
            item.reorderLevel ?? null,
            Boolean(item.trackExpiry),
            item.quantity,
            item.receivedQuantity ?? 0,
            item.unitCost,
            item.batchNumber ?? null,
            item.expiryDate ?? null
          ]
        );
      }
    }
    for (const s of salesDiff.upserts) {
      const resolvedDiscountAmount = s.discountAmount ?? s.discount ?? 0;
      const resolvedDiscountType = s.discountType || "FIXED";
      const resolvedDiscountValue = s.discountValue ?? resolvedDiscountAmount;
      await client.query(
        `
        INSERT INTO gm_sales (
          id, invoice_number, customer_name, branch_id, payment_method, subtotal,
          discount_type, discount_value, discount_amount, discount,
          tax, total_amount, total_cogs, returned_amount, returns_history,
          manual_override, import_source, import_category, import_report_date, import_override_count, import_notes,
          sales_person_id, created_by, created_at, deleted_at
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)
        ON CONFLICT (id) DO UPDATE SET
          customer_name = EXCLUDED.customer_name,
          branch_id = EXCLUDED.branch_id,
          payment_method = EXCLUDED.payment_method,
          subtotal = EXCLUDED.subtotal,
          discount_type = EXCLUDED.discount_type,
          discount_value = EXCLUDED.discount_value,
          discount_amount = EXCLUDED.discount_amount,
          discount = EXCLUDED.discount,
          tax = EXCLUDED.tax,
          total_amount = EXCLUDED.total_amount,
          total_cogs = EXCLUDED.total_cogs,
          returned_amount = EXCLUDED.returned_amount,
          returns_history = EXCLUDED.returns_history,
          manual_override = EXCLUDED.manual_override,
          import_source = EXCLUDED.import_source,
          import_category = EXCLUDED.import_category,
          import_report_date = EXCLUDED.import_report_date,
          import_override_count = EXCLUDED.import_override_count,
          import_notes = EXCLUDED.import_notes,
          sales_person_id = EXCLUDED.sales_person_id,
          deleted_at = EXCLUDED.deleted_at;
        `,
        [
          s.id,
          s.invoiceNumber,
          s.customerName,
          s.branchId,
          s.paymentMethod,
          s.subtotal,
          resolvedDiscountType,
          resolvedDiscountValue,
          resolvedDiscountAmount,
          resolvedDiscountAmount,
          s.tax,
          s.totalAmount,
          s.totalCogs,
          s.returnedAmount ?? 0,
          JSON.stringify(s.returns || []),
          s.manualOverride,
          s.importSource ?? null,
          s.importCategory ?? null,
          s.importReportDate ?? null,
          s.importOverrideCount ?? 0,
          s.importNotes ?? null,
          s.salesPersonId ?? null,
          s.createdBy,
          s.createdAt,
          s.deletedAt
        ]
      );
      await client.query("DELETE FROM gm_sale_items WHERE sale_id = $1", [s.id]);
      for (let idx = 0; idx < s.items.length; idx++) {
        const item = s.items[idx];
        await client.query(
          `
          INSERT INTO gm_sale_items (
            id, sale_id, line_index, product_id, quantity, returned_qty, unit_price, unit_cost,
            external_item_name, import_override, import_override_qty, recipe_used, recipe_deductions
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb);
          `,
          [
            `${s.id}-item-${idx}`,
            s.id,
            idx,
            item.productId,
            item.quantity,
            item.returnedQty ?? 0,
            item.unitPrice,
            item.unitCost,
            item.externalItemName ?? null,
            Boolean(item.importOverride),
            item.importOverrideQty ?? 0,
            Boolean(item.recipeUsed),
            item.recipeDeductions ? JSON.stringify(item.recipeDeductions) : null
          ]
        );
      }
    }
    for (const t of transfersDiff.upserts) {
      await client.query(
        `
        INSERT INTO gm_stock_transfers (id, transfer_code, from_branch_id, to_branch_id, product_id, quantity, notes, status, created_by, created_at, deleted_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        ON CONFLICT (id) DO UPDATE SET
          status = EXCLUDED.status,
          deleted_at = EXCLUDED.deleted_at;
        `,
        [t.id, t.transferCode, t.fromBranchId, t.toBranchId, t.productId, t.quantity, t.notes || "", t.status, t.createdBy, t.createdAt, t.deletedAt]
      );
    }
    for (const req of requisitionsDiff.upserts) {
      await client.query(
        `
        INSERT INTO gm_stock_requisitions (
          id, request_code, product_id, branch_id, requested_by_id, requested_by_name,
          requested_qty, approved_qty, unit, status, notes, review_notes,
          reviewed_by_id, reviewed_by_name, reviewed_at, allocation_id,
          reversed_by_id, reversed_by_name, reversed_at, reverse_reason,
          edited_by_id, edited_by_name, edited_at, created_at, deleted_at
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)
        ON CONFLICT (id) DO UPDATE SET
          product_id = EXCLUDED.product_id,
          branch_id = EXCLUDED.branch_id,
          requested_qty = EXCLUDED.requested_qty,
          approved_qty = EXCLUDED.approved_qty,
          unit = EXCLUDED.unit,
          status = EXCLUDED.status,
          notes = EXCLUDED.notes,
          review_notes = EXCLUDED.review_notes,
          reviewed_by_id = EXCLUDED.reviewed_by_id,
          reviewed_by_name = EXCLUDED.reviewed_by_name,
          reviewed_at = EXCLUDED.reviewed_at,
          allocation_id = EXCLUDED.allocation_id,
          reversed_by_id = EXCLUDED.reversed_by_id,
          reversed_by_name = EXCLUDED.reversed_by_name,
          reversed_at = EXCLUDED.reversed_at,
          reverse_reason = EXCLUDED.reverse_reason,
          edited_by_id = EXCLUDED.edited_by_id,
          edited_by_name = EXCLUDED.edited_by_name,
          edited_at = EXCLUDED.edited_at,
          deleted_at = EXCLUDED.deleted_at;
        `,
        [
          req.id,
          req.requestCode,
          req.productId,
          req.branchId,
          req.requestedById,
          req.requestedByName,
          req.requestedQty,
          req.approvedQty ?? null,
          req.unit,
          req.status,
          req.notes || "",
          req.reviewNotes ?? null,
          req.reviewedById ?? null,
          req.reviewedByName ?? null,
          req.reviewedAt ?? null,
          req.allocationId ?? null,
          req.reversedById ?? null,
          req.reversedByName ?? null,
          req.reversedAt ?? null,
          req.reverseReason ?? null,
          req.editedById ?? null,
          req.editedByName ?? null,
          req.editedAt ?? null,
          req.createdAt,
          req.deletedAt
        ]
      );
    }
    for (const a of allocationsDiff.upserts) {
      await client.query(
        `
        INSERT INTO gm_sales_allocations (
          id, allocation_code, requisition_id, product_id, branch_id, sales_person_id, sales_person_name,
          allocated_qty, used_qty, remaining_qty, returned_qty, actual_consumed_qty, unit_cost,
          variance_status, variance_qty, variance_amount, unit, status, usage_history,
          approved_by_id, approved_by_name, reversed_by_id, reversed_by_name, reversed_at, reverse_reason,
          created_at, closed_at, notes
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,$20,$21,$22,$23,$24,$25,$26,$27,$28)
        ON CONFLICT (id) DO UPDATE SET
          product_id = EXCLUDED.product_id,
          branch_id = EXCLUDED.branch_id,
          allocated_qty = EXCLUDED.allocated_qty,
          used_qty = EXCLUDED.used_qty,
          remaining_qty = EXCLUDED.remaining_qty,
          returned_qty = EXCLUDED.returned_qty,
          actual_consumed_qty = EXCLUDED.actual_consumed_qty,
          unit_cost = EXCLUDED.unit_cost,
          variance_status = EXCLUDED.variance_status,
          variance_qty = EXCLUDED.variance_qty,
          variance_amount = EXCLUDED.variance_amount,
          unit = EXCLUDED.unit,
          status = EXCLUDED.status,
          usage_history = EXCLUDED.usage_history,
          reversed_by_id = EXCLUDED.reversed_by_id,
          reversed_by_name = EXCLUDED.reversed_by_name,
          reversed_at = EXCLUDED.reversed_at,
          reverse_reason = EXCLUDED.reverse_reason,
          closed_at = EXCLUDED.closed_at,
          notes = EXCLUDED.notes;
        `,
        [
          a.id,
          a.allocationCode,
          a.requisitionId,
          a.productId,
          a.branchId,
          a.salesPersonId,
          a.salesPersonName,
          a.allocatedQty,
          a.usedQty,
          a.remainingQty,
          a.returnedQty,
          a.actualConsumedQty,
          a.unitCost,
          a.varianceStatus,
          a.varianceQty,
          a.varianceAmount,
          a.unit,
          a.status,
          JSON.stringify(a.usageHistory || []),
          a.approvedById,
          a.approvedByName,
          a.reversedById ?? null,
          a.reversedByName ?? null,
          a.reversedAt ?? null,
          a.reverseReason ?? null,
          a.createdAt,
          a.closedAt ?? null,
          a.notes ?? null
        ]
      );
    }
    for (const pr of purchaseRequestsDiff.upserts) {
      await client.query(
        `
        INSERT INTO gm_purchase_requests (
          id, request_code, product_id, material_name, sku, category_id, branch_id,
          requested_qty, accepted_total_qty, unit, estimated_unit_price, items,
          delivery_end_date, accepted_delivery_date,
          notes, review_notes, attachment_name, attachment_data_url,
          status, requested_by_id, requested_by_name, created_at,
          reviewed_by_id, reviewed_by_name, reviewed_at, linked_purchase_id, linked_grn_number,
          purchased_by_id, purchased_by_name, purchased_at, deleted_at
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31)
        ON CONFLICT (id) DO UPDATE SET
          product_id = EXCLUDED.product_id,
          material_name = EXCLUDED.material_name,
          sku = EXCLUDED.sku,
          category_id = EXCLUDED.category_id,
          branch_id = EXCLUDED.branch_id,
          requested_qty = EXCLUDED.requested_qty,
          accepted_total_qty = EXCLUDED.accepted_total_qty,
          unit = EXCLUDED.unit,
          estimated_unit_price = EXCLUDED.estimated_unit_price,
          items = EXCLUDED.items,
          delivery_end_date = EXCLUDED.delivery_end_date,
          accepted_delivery_date = EXCLUDED.accepted_delivery_date,
          notes = EXCLUDED.notes,
          review_notes = EXCLUDED.review_notes,
          attachment_name = EXCLUDED.attachment_name,
          attachment_data_url = EXCLUDED.attachment_data_url,
          status = EXCLUDED.status,
          reviewed_by_id = EXCLUDED.reviewed_by_id,
          reviewed_by_name = EXCLUDED.reviewed_by_name,
          reviewed_at = EXCLUDED.reviewed_at,
          linked_purchase_id = EXCLUDED.linked_purchase_id,
          linked_grn_number = EXCLUDED.linked_grn_number,
          purchased_by_id = EXCLUDED.purchased_by_id,
          purchased_by_name = EXCLUDED.purchased_by_name,
          purchased_at = EXCLUDED.purchased_at,
          deleted_at = EXCLUDED.deleted_at;
        `,
        [
          pr.id,
          pr.requestCode,
          pr.productId ?? null,
          pr.materialName,
          pr.sku || "",
          pr.categoryId || "",
          pr.branchId,
          pr.requestedQty,
          pr.acceptedTotalQty ?? null,
          pr.unit,
          pr.estimatedUnitPrice ?? null,
          JSON.stringify(pr.items || []),
          pr.deliveryEndDate ?? null,
          pr.acceptedDeliveryDate ?? null,
          pr.notes || "",
          pr.reviewNotes ?? null,
          pr.attachmentName ?? null,
          pr.attachmentDataUrl ?? null,
          pr.status,
          pr.requestedById,
          pr.requestedByName,
          pr.createdAt,
          pr.reviewedById ?? null,
          pr.reviewedByName ?? null,
          pr.reviewedAt ?? null,
          pr.linkedPurchaseId ?? null,
          pr.linkedGrnNumber ?? null,
          pr.purchasedById ?? null,
          pr.purchasedByName ?? null,
          pr.purchasedAt ?? null,
          pr.deletedAt
        ]
      );
    }
    for (const rp of recipeProductionsDiff.upserts) {
      await client.query(
        `
        INSERT INTO gm_recipe_productions (
          id, production_code, recipe_id, recipe_name, finished_product_id, finished_product_name,
          branch_id, batches_produced, units_produced, output_unit, manual_override,
          empty_raw_materials, warning_message, actor_id, actor_name, created_at
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16)
        ON CONFLICT (id) DO NOTHING;
        `,
        [
          rp.id,
          rp.productionCode,
          rp.recipeId,
          rp.recipeName,
          rp.finishedProductId,
          rp.finishedProductName,
          rp.branchId,
          rp.batchesProduced,
          rp.unitsProduced,
          rp.outputUnit,
          rp.manualOverride,
          JSON.stringify(rp.emptyRawMaterials || []),
          rp.warningMessage ?? null,
          rp.actorId,
          rp.actorName,
          rp.createdAt
        ]
      );
    }
    for (const log of auditLogsDiff.upserts) {
      await client.query(
        `
        INSERT INTO gm_audit_logs (
          id, event_id, event_name, description, actor_id, actor_name,
          action, impacted_entity, module, ip_address, device_info, browser_info, location, created_at
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
        ON CONFLICT (id) DO NOTHING;
        `,
        [
          log.id,
          log.eventId,
          log.eventName,
          log.description,
          log.actorId,
          log.actorName,
          log.action,
          log.impactedEntity,
          log.module,
          log.ipAddress,
          log.deviceInfo,
          log.browserInfo,
          log.location,
          log.createdAt
        ]
      );
    }
    for (const alt of alertsDiff.upserts) {
      await client.query(
        `
        INSERT INTO gm_alerts (id, type, severity, title, message, product_id, branch_id, batch_id, last_notified_at, is_read, created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        ON CONFLICT (id) DO UPDATE SET
          is_read = EXCLUDED.is_read,
          message = EXCLUDED.message,
          title = EXCLUDED.title,
          last_notified_at = EXCLUDED.last_notified_at;
        `,
        [
          alt.id,
          alt.type,
          alt.severity,
          alt.title,
          alt.message,
          alt.productId ?? null,
          alt.branchId ?? null,
          alt.batchId ?? null,
          alt.lastNotifiedAt ?? null,
          alt.isRead,
          alt.createdAt
        ]
      );
    }
    if (configChanged && db.config) {
      await client.query(
        `
        INSERT INTO gm_system_config (id, company, smtp, sms, security, theme, notifications, backup, sales, purchases, recipes, updated_at)
        VALUES ('primary', $1::jsonb, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb, $9::jsonb, $10::jsonb, NOW())
        ON CONFLICT (id) DO UPDATE SET
          company = EXCLUDED.company,
          smtp = EXCLUDED.smtp,
          sms = EXCLUDED.sms,
          security = EXCLUDED.security,
          theme = EXCLUDED.theme,
          notifications = EXCLUDED.notifications,
          backup = EXCLUDED.backup,
          sales = EXCLUDED.sales,
          purchases = EXCLUDED.purchases,
          recipes = EXCLUDED.recipes,
          updated_at = NOW();
        `,
        [
          JSON.stringify(db.config.company),
          JSON.stringify(db.config.smtp),
          JSON.stringify(db.config.sms),
          JSON.stringify(db.config.security),
          JSON.stringify(db.config.theme),
          JSON.stringify(db.config.notifications),
          JSON.stringify(db.config.backup),
          JSON.stringify(db.config.sales || null),
          JSON.stringify(db.config.purchases || null),
          JSON.stringify(db.config.recipes || null)
        ]
      );
    }
    if (fullReplace) {
      await pruneMissingIds(client, "gm_alerts", (db.alerts || []).map((a) => a.id));
      await pruneMissingIds(client, "gm_audit_logs", (db.auditLogs || []).map((l) => l.id));
      await pruneMissingIds(
        client,
        "gm_recipe_productions",
        (db.recipeProductions || []).map((rp) => rp.id)
      );
      await pruneMissingIds(
        client,
        "gm_purchase_requests",
        (db.purchaseRequests || []).map((pr) => pr.id)
      );
      await pruneMissingIds(
        client,
        "gm_sales_allocations",
        (db.allocations || []).map((a) => a.id)
      );
      await pruneMissingIds(
        client,
        "gm_stock_requisitions",
        (db.requisitions || []).map((r) => r.id)
      );
      await pruneMissingIds(client, "gm_stock_transfers", (db.transfers || []).map((t) => t.id));
      await pruneMissingIds(client, "gm_sales", (db.sales || []).map((s) => s.id));
      await pruneMissingIds(client, "gm_purchases", (db.purchases || []).map((p) => p.id));
      await pruneMissingIds(client, "gm_recipes", (db.recipes || []).map((r) => r.id));
      await pruneMissingIds(client, "gm_stock_movements", (db.movements || []).map((m) => m.id));
      await pruneMissingIds(client, "gm_product_batches", (db.batches || []).map((b) => b.id));
      await pruneMissingIds(client, "gm_products", (db.products || []).map((p) => p.id));
      await pruneMissingIds(client, "gm_categories", (db.categories || []).map((c) => c.id));
      await pruneMissingIds(
        client,
        "gm_device_sessions",
        (db.deviceSessions || []).map((s) => s.id)
      );
      await pruneMissingIds(client, "gm_users", (db.users || []).map((u) => u.id));
      await pruneMissingIds(client, "gm_roles", (db.roles || []).map((r) => r.id));
      await pruneMissingIds(client, "gm_branches", (db.branches || []).map((b) => b.id));
    } else if (baseline) {
      await deleteIdsFromTable(client, "gm_alerts", alertsDiff.deleteIds);
      await deleteIdsFromTable(client, "gm_audit_logs", auditLogsDiff.deleteIds);
      await deleteIdsFromTable(client, "gm_recipe_productions", recipeProductionsDiff.deleteIds);
      await deleteIdsFromTable(client, "gm_purchase_requests", purchaseRequestsDiff.deleteIds);
      await deleteIdsFromTable(client, "gm_sales_allocations", allocationsDiff.deleteIds);
      await deleteIdsFromTable(client, "gm_stock_requisitions", requisitionsDiff.deleteIds);
      await deleteIdsFromTable(client, "gm_stock_transfers", transfersDiff.deleteIds);
      await deleteIdsFromTable(client, "gm_sales", salesDiff.deleteIds);
      await deleteIdsFromTable(client, "gm_purchases", purchasesDiff.deleteIds);
      await deleteIdsFromTable(client, "gm_recipes", recipesDiff.deleteIds);
      await deleteIdsFromTable(client, "gm_stock_movements", movementsDiff.deleteIds);
      await deleteIdsFromTable(client, "gm_product_batches", batchesDiff.deleteIds);
      await deleteIdsFromTable(client, "gm_products", productsDiff.deleteIds);
      await deleteIdsFromTable(client, "gm_categories", categoriesDiff.deleteIds);
      await deleteIdsFromTable(client, "gm_device_sessions", sessionsDiff.deleteIds);
      await deleteIdsFromTable(client, "gm_users", usersDiff.deleteIds);
      await deleteIdsFromTable(client, "gm_roles", rolesDiff.deleteIds);
      await deleteIdsFromTable(client, "gm_branches", branchesDiff.deleteIds);
    }
    if (options?.auditPruneCutoff) {
      await client.query(`DELETE FROM gm_audit_logs WHERE created_at < $1`, [
        options.auditPruneCutoff
      ]);
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// server/db/seedData.ts
import bcrypt from "bcryptjs";
var ALL_MODULES = [
  "dashboard",
  "products",
  "categories",
  "inventory",
  "requisitions",
  "recipes",
  "purchases",
  "sales",
  "reports",
  "alerts",
  "roles",
  "users",
  "auditLogs",
  "settings"
];
function makePerms(overrides, special = {}, defaultPerms = {
  view: false,
  create: false,
  update: false,
  delete: false,
  export: false
}) {
  const modules = {};
  for (const mod of ALL_MODULES) {
    modules[mod] = {
      ...defaultPerms,
      ...overrides[mod] || {}
    };
  }
  return {
    modules,
    special: {
      resetPassword: false,
      manageUsers: false,
      manualRecipeOverride: false,
      viewAllStockAllocations: false,
      manageApprovedRequisitions: false,
      ...special
    }
  };
}
var fullModule = {
  view: true,
  create: true,
  update: true,
  delete: true,
  export: true
};
var readOnlyModule = {
  view: true,
  create: false,
  update: false,
  delete: false,
  export: true
};
function createSeedDatabase() {
  const now = /* @__PURE__ */ new Date();
  const iso = (daysAgo, hoursOffset = 0) => {
    const d = new Date(now.getTime() - daysAgo * 864e5 + hoursOffset * 36e5);
    return d.toISOString();
  };
  const futureDate = (daysAhead) => {
    const d = new Date(now.getTime() + daysAhead * 864e5);
    return d.toISOString().slice(0, 10);
  };
  const passwordHash = bcrypt.hashSync("Admin@123", 10);
  const roles = [
    {
      id: "role-super-admin",
      name: "Super Admin",
      description: "Full unrestricted control across all branches, security, RBAC, and system settings.",
      isSystem: true,
      otpExpirationMinutes: 5,
      permissions: makePerms(
        Object.fromEntries(ALL_MODULES.map((m) => [m, fullModule])),
        {
          resetPassword: true,
          manageUsers: true,
          manualRecipeOverride: true,
          viewAllStockAllocations: true,
          manageApprovedRequisitions: true
        }
      ),
      createdAt: iso(60),
      updatedAt: iso(60),
      deletedAt: null
    },
    {
      id: "role-admin",
      name: "Admin",
      description: "Administrative oversight of operations, users, inventory, and financial reporting.",
      isSystem: true,
      permissions: makePerms(
        {
          dashboard: fullModule,
          products: fullModule,
          categories: fullModule,
          inventory: fullModule,
          requisitions: fullModule,
          recipes: fullModule,
          purchases: fullModule,
          sales: fullModule,
          reports: fullModule,
          alerts: fullModule,
          roles: readOnlyModule,
          users: { view: true, create: true, update: true, delete: false, export: true },
          auditLogs: readOnlyModule,
          settings: { view: true, create: false, update: true, delete: false, export: true }
        },
        {
          resetPassword: true,
          manageUsers: true,
          manualRecipeOverride: true,
          viewAllStockAllocations: true
        }
      ),
      createdAt: iso(60),
      updatedAt: iso(60),
      deletedAt: null
    },
    {
      id: "role-store-manager",
      name: "Store Manager",
      description: "Manages branch stock, GRN receiving, transfers, recipes, and daily sales.",
      isSystem: true,
      permissions: makePerms(
        {
          dashboard: readOnlyModule,
          products: fullModule,
          categories: fullModule,
          inventory: fullModule,
          requisitions: fullModule,
          recipes: fullModule,
          purchases: fullModule,
          sales: fullModule,
          reports: readOnlyModule,
          alerts: fullModule,
          auditLogs: readOnlyModule
        },
        { manualRecipeOverride: true, viewAllStockAllocations: true }
      ),
      createdAt: iso(60),
      updatedAt: iso(60),
      deletedAt: null
    },
    {
      id: "role-inventory-officer",
      name: "Inventory Officer",
      description: "Stock Controller handling catalog, GRN receiving, raw material approvals, adjustments, and transfers.",
      isSystem: true,
      permissions: makePerms(
        {
          dashboard: readOnlyModule,
          products: fullModule,
          categories: { view: true, create: true, update: true, delete: false, export: true },
          inventory: fullModule,
          requisitions: { view: true, create: true, update: true, delete: false, export: true },
          recipes: readOnlyModule,
          purchases: readOnlyModule,
          alerts: { view: true, create: false, update: true, delete: false, export: false },
          reports: { view: true, create: false, update: false, delete: false, export: true }
        },
        { viewAllStockAllocations: true }
      ),
      createdAt: iso(60),
      updatedAt: iso(60),
      deletedAt: null
    },
    {
      id: "role-sales-manager",
      name: "Sales Manager",
      description: "Oversees POS operations, sales reports, staff raw material allocations, margins, and variance.",
      isSystem: true,
      permissions: makePerms(
        {
          dashboard: readOnlyModule,
          products: readOnlyModule,
          categories: readOnlyModule,
          requisitions: { view: true, create: true, update: false, delete: false, export: true },
          recipes: { view: true, create: false, update: true, delete: false, export: true },
          sales: fullModule,
          reports: readOnlyModule,
          alerts: readOnlyModule
        },
        { manualRecipeOverride: true, viewAllStockAllocations: true }
      ),
      createdAt: iso(60),
      updatedAt: iso(60),
      deletedAt: null
    },
    {
      id: "role-sales-person",
      name: "Sales Person",
      description: "Requests raw materials from Stock Controller and processes POS sales with automatic allocation deduction.",
      isSystem: true,
      permissions: makePerms({
        dashboard: { view: true, create: false, update: false, delete: false, export: false },
        products: { view: true, create: false, update: false, delete: false, export: false },
        requisitions: { view: true, create: true, update: false, delete: false, export: true },
        recipes: { view: true, create: false, update: false, delete: false, export: false },
        sales: { view: true, create: true, update: false, delete: false, export: true },
        alerts: { view: true, create: false, update: false, delete: false, export: false }
      }),
      createdAt: iso(60),
      updatedAt: iso(60),
      deletedAt: null
    },
    {
      id: "role-purchasing-officer",
      name: "Purchasing Officer",
      description: "Records supplier purchases, raw material intake, and purchase reports.",
      isSystem: true,
      permissions: makePerms({
        dashboard: readOnlyModule,
        products: { view: true, create: true, update: true, delete: false, export: true },
        categories: readOnlyModule,
        inventory: readOnlyModule,
        purchases: fullModule,
        reports: readOnlyModule,
        alerts: readOnlyModule
      }),
      createdAt: iso(60),
      updatedAt: iso(60),
      deletedAt: null
    },
    {
      id: "role-cashier",
      name: "Cashier",
      description: "Point-of-Sale checkout, raw material requests, and daily receipt printing.",
      isSystem: true,
      permissions: makePerms({
        dashboard: { view: true, create: false, update: false, delete: false, export: false },
        products: { view: true, create: false, update: false, delete: false, export: false },
        requisitions: { view: true, create: true, update: false, delete: false, export: false },
        sales: { view: true, create: true, update: false, delete: false, export: true }
      }),
      createdAt: iso(60),
      updatedAt: iso(60),
      deletedAt: null
    },
    {
      id: "role-auditor",
      name: "Auditor",
      description: "Read-only compliance access across inventory, allocations, variance, P&L reports, and audit logs.",
      isSystem: true,
      permissions: makePerms(
        {
          dashboard: readOnlyModule,
          products: readOnlyModule,
          categories: readOnlyModule,
          inventory: readOnlyModule,
          requisitions: readOnlyModule,
          recipes: readOnlyModule,
          purchases: readOnlyModule,
          sales: readOnlyModule,
          reports: readOnlyModule,
          alerts: readOnlyModule,
          auditLogs: readOnlyModule
        },
        { viewAllStockAllocations: true }
      ),
      createdAt: iso(60),
      updatedAt: iso(60),
      deletedAt: null
    },
    {
      id: "role-viewer",
      name: "Viewer",
      description: "Read-only access to dashboard KPIs and product stock levels.",
      isSystem: true,
      permissions: makePerms({
        dashboard: { view: true, create: false, update: false, delete: false, export: false },
        products: { view: true, create: false, update: false, delete: false, export: false },
        inventory: { view: true, create: false, update: false, delete: false, export: false }
      }),
      createdAt: iso(60),
      updatedAt: iso(60),
      deletedAt: null
    }
  ];
  const branches = [
    {
      id: "branch-bole",
      name: "Main Warehouse - Bole",
      code: "GM-BOLE",
      location: "Bole Medhanialem, Addis Ababa",
      phone: "+251 11 667 4410",
      isMain: true,
      status: "ACTIVE",
      createdAt: iso(60),
      deletedAt: null
    },
    {
      id: "branch-piassa",
      name: "Piassa Kitchen & Caf\xE9",
      code: "GM-PIAS",
      location: "Churchill Ave, Piassa, Addis Ababa",
      phone: "+251 11 156 8820",
      isMain: false,
      status: "ACTIVE",
      createdAt: iso(55),
      deletedAt: null
    },
    {
      id: "branch-kazanchis",
      name: "Kazanchis Outlet",
      code: "GM-KAZN",
      location: "Kazanchis Business District, Addis Ababa",
      phone: "+251 11 552 9104",
      isMain: false,
      status: "ACTIVE",
      createdAt: iso(45),
      deletedAt: null
    }
  ];
  const users = [
    {
      id: "user-superadmin",
      fullName: "Enyew Mekete",
      username: "superadmin",
      email: "enyewmekete65@gmail.com",
      phone: "+251911245678",
      passwordHash,
      roleId: "role-super-admin",
      branchId: "branch-bole",
      branchAccessMode: "ALL",
      allowedBranchIds: ["branch-bole", "branch-piassa", "branch-kazanchis"],
      otpEnabled: false,
      otpChannel: "EMAIL",
      status: "ACTIVE",
      mustChangePassword: false,
      failedAttempts: 0,
      lockedUntil: null,
      passwordUpdatedAt: iso(10),
      lastLogin: iso(0, -1),
      createdBy: "system",
      createdAt: iso(60),
      deletedAt: null
    },
    {
      id: "user-manager",
      fullName: "Selamawit Tadesse",
      username: "manager",
      email: "selam.tadesse@guansamaed.et",
      phone: "+251912334455",
      passwordHash,
      roleId: "role-store-manager",
      branchId: "branch-piassa",
      branchAccessMode: "SINGLE",
      allowedBranchIds: ["branch-piassa"],
      otpEnabled: true,
      otpChannel: "SMS",
      status: "ACTIVE",
      mustChangePassword: false,
      failedAttempts: 0,
      lockedUntil: null,
      passwordUpdatedAt: iso(15),
      lastLogin: iso(1),
      createdBy: "superadmin",
      createdAt: iso(50),
      deletedAt: null
    },
    {
      id: "user-sales",
      fullName: "Dawit Bekele",
      username: "sales",
      email: "dawit.bekele@guansamaed.et",
      phone: "+251913987654",
      passwordHash,
      roleId: "role-sales-person",
      branchId: "branch-piassa",
      branchAccessMode: "SINGLE",
      allowedBranchIds: ["branch-piassa"],
      otpEnabled: false,
      otpChannel: "SMS",
      status: "ACTIVE",
      mustChangePassword: false,
      failedAttempts: 0,
      lockedUntil: null,
      passwordUpdatedAt: iso(20),
      lastLogin: iso(0, -3),
      createdBy: "superadmin",
      createdAt: iso(45),
      deletedAt: null
    },
    {
      id: "user-inventory",
      fullName: "Hanna Girma",
      username: "inventory",
      email: "hanna.girma@guansamaed.et",
      phone: "+251914556677",
      passwordHash,
      roleId: "role-inventory-officer",
      branchId: "branch-bole",
      branchAccessMode: "SINGLE",
      allowedBranchIds: ["branch-bole"],
      otpEnabled: false,
      otpChannel: "EMAIL",
      status: "ACTIVE",
      mustChangePassword: false,
      failedAttempts: 0,
      lockedUntil: null,
      passwordUpdatedAt: iso(25),
      lastLogin: iso(2),
      createdBy: "superadmin",
      createdAt: iso(40),
      deletedAt: null
    },
    {
      id: "user-auditor",
      fullName: "Yohannes Alemu",
      username: "auditor",
      email: "yohannes.alemu@guansamaed.et",
      phone: "+251915223344",
      passwordHash,
      roleId: "role-auditor",
      branchId: "branch-bole",
      branchAccessMode: "ALL",
      allowedBranchIds: ["branch-bole", "branch-piassa", "branch-kazanchis"],
      otpEnabled: false,
      otpChannel: "EMAIL",
      status: "ACTIVE",
      mustChangePassword: false,
      failedAttempts: 0,
      lockedUntil: null,
      passwordUpdatedAt: iso(30),
      lastLogin: iso(3),
      createdBy: "superadmin",
      createdAt: iso(35),
      deletedAt: null
    }
  ];
  const categories = [
    {
      id: "cat-raw",
      name: "Raw Materials",
      description: "Base culinary ingredients, dry goods, and production inputs.",
      categoryType: "RAW_MATERIAL",
      parentId: null,
      status: "ACTIVE",
      createdAt: iso(50),
      deletedAt: null
    },
    {
      id: "cat-vegetables",
      name: "Vegetables",
      description: "Fresh farm produce, greens, and aromatics.",
      categoryType: "RAW_MATERIAL",
      parentId: null,
      status: "ACTIVE",
      createdAt: iso(50),
      deletedAt: null
    },
    {
      id: "cat-meat",
      name: "Meat Products",
      description: "Chilled beef, poultry, and specialty cuts.",
      categoryType: "RAW_MATERIAL",
      parentId: null,
      status: "ACTIVE",
      createdAt: iso(50),
      deletedAt: null
    },
    {
      id: "cat-dry-sweeteners",
      name: "Sweeteners & Spices",
      description: "Sugar, honey, berbere, and aromatic spice blends.",
      categoryType: "RAW_MATERIAL",
      parentId: "cat-raw",
      status: "ACTIVE",
      createdAt: iso(48),
      deletedAt: null
    },
    {
      id: "cat-food",
      name: "Food",
      description: "Prepared meals, dishes, platters, and culinary menu items.",
      categoryType: "PRODUCT",
      parentId: null,
      status: "ACTIVE",
      createdAt: iso(50),
      deletedAt: null
    },
    {
      id: "cat-beverages",
      name: "Beverages",
      description: "Prepared juices, espresso drinks, bottled water, and refreshments.",
      categoryType: "PRODUCT",
      parentId: null,
      status: "ACTIVE",
      createdAt: iso(50),
      deletedAt: null
    },
    {
      id: "cat-soft-drink",
      name: "Soft Drink",
      description: "Carbonated sodas, tonic waters, and bottled soft drinks.",
      categoryType: "PRODUCT",
      parentId: "cat-beverages",
      status: "ACTIVE",
      createdAt: iso(49),
      deletedAt: null
    },
    {
      id: "cat-cold-drink",
      name: "Cold Drink",
      description: "Iced coffees, smoothies, cold infusions, and chilled drinks.",
      categoryType: "PRODUCT",
      parentId: "cat-beverages",
      status: "ACTIVE",
      createdAt: iso(49),
      deletedAt: null
    },
    {
      id: "cat-pizza",
      name: "Pizza",
      description: "Artisanal baked pizzas and flatbread specialties.",
      categoryType: "PRODUCT",
      parentId: "cat-food",
      status: "ACTIVE",
      createdAt: iso(49),
      deletedAt: null
    },
    {
      id: "cat-burger",
      name: "Burger",
      description: "Grilled burgers, sandwiches, and combos.",
      categoryType: "PRODUCT",
      parentId: "cat-food",
      status: "ACTIVE",
      createdAt: iso(49),
      deletedAt: null
    },
    {
      id: "cat-bakery",
      name: "Bakery Items",
      description: "Freshly baked breads, pastries, and flour products.",
      categoryType: "PRODUCT",
      parentId: null,
      status: "ACTIVE",
      createdAt: iso(50),
      deletedAt: null
    },
    {
      id: "cat-fresh-juice",
      name: "Fresh Juices",
      description: "Made-to-order cold-pressed and blended fruit cups.",
      categoryType: "PRODUCT",
      parentId: "cat-beverages",
      status: "ACTIVE",
      createdAt: iso(48),
      deletedAt: null
    }
  ];
  const products = [
    {
      id: "prod-sugar",
      name: "Refined Cane Sugar",
      sku: "RAW-SUG-001",
      barcode: "2001000010018",
      categoryId: "cat-dry-sweeteners",
      unit: "KG",
      variant: "Fine Granulated",
      costPrice: 110,
      sellingPrice: 145,
      reorderLevel: 15,
      currentQty: 42.6,
      branchStocks: {
        "branch-bole": 25,
        "branch-piassa": 11.6,
        "branch-kazanchis": 6
      },
      trackExpiry: false,
      isFinishedGood: false,
      status: "ACTIVE",
      createdAt: iso(45),
      updatedAt: iso(0, -2),
      deletedAt: null
    },
    {
      id: "prod-mango-pulp",
      name: "Fresh Mango Concentrate",
      sku: "RAW-MNG-002",
      barcode: "2001000010025",
      categoryId: "cat-raw",
      unit: "KG",
      variant: "Arba Minch Grade A",
      costPrice: 165,
      sellingPrice: 210,
      reorderLevel: 20,
      currentQty: 28.5,
      branchStocks: {
        "branch-bole": 15,
        "branch-piassa": 8.5,
        "branch-kazanchis": 5
      },
      trackExpiry: true,
      isFinishedGood: false,
      status: "ACTIVE",
      createdAt: iso(45),
      updatedAt: iso(1),
      deletedAt: null
    },
    {
      id: "prod-coffee",
      name: "Yirgacheffe Roasted Coffee",
      sku: "RAW-COF-003",
      barcode: "2001000010032",
      categoryId: "cat-raw",
      unit: "KG",
      variant: "Medium Roast Whole Bean",
      costPrice: 680,
      sellingPrice: 920,
      reorderLevel: 10,
      currentQty: 18.4,
      branchStocks: {
        "branch-bole": 10,
        "branch-piassa": 5.4,
        "branch-kazanchis": 3
      },
      trackExpiry: true,
      isFinishedGood: false,
      status: "ACTIVE",
      createdAt: iso(42),
      updatedAt: iso(1),
      deletedAt: null
    },
    {
      id: "prod-milk",
      name: "Pasteurized Whole Milk",
      sku: "RAW-MLK-004",
      barcode: "2001000010049",
      categoryId: "cat-raw",
      unit: "Liter",
      variant: "1L Pack",
      costPrice: 78,
      sellingPrice: 98,
      reorderLevel: 25,
      currentQty: 14,
      branchStocks: {
        "branch-bole": 6,
        "branch-piassa": 5,
        "branch-kazanchis": 3
      },
      trackExpiry: true,
      isFinishedGood: false,
      status: "ACTIVE",
      createdAt: iso(30),
      updatedAt: iso(0, -4),
      deletedAt: null
    },
    {
      id: "prod-teff",
      name: "Magna White Teff Flour",
      sku: "RAW-TEF-005",
      barcode: "2001000010056",
      categoryId: "cat-bakery",
      unit: "KG",
      variant: "Sifted 50kg Bag",
      costPrice: 135,
      sellingPrice: 175,
      reorderLevel: 40,
      currentQty: 120,
      branchStocks: {
        "branch-bole": 80,
        "branch-piassa": 25,
        "branch-kazanchis": 15
      },
      trackExpiry: false,
      isFinishedGood: false,
      status: "ACTIVE",
      createdAt: iso(40),
      updatedAt: iso(2),
      deletedAt: null
    },
    {
      id: "prod-beef",
      name: "Prime Beef Tenderloin",
      sku: "MET-BEF-006",
      barcode: "2001000010063",
      categoryId: "cat-meat",
      unit: "KG",
      variant: "Chilled Cut",
      costPrice: 820,
      sellingPrice: 1120,
      reorderLevel: 12,
      currentQty: 9.5,
      branchStocks: {
        "branch-bole": 4.5,
        "branch-piassa": 3,
        "branch-kazanchis": 2
      },
      trackExpiry: true,
      isFinishedGood: false,
      status: "ACTIVE",
      createdAt: iso(25),
      updatedAt: iso(0, -5),
      deletedAt: null
    },
    {
      id: "prod-onion",
      name: "Red Shallots (Key Shinkurt)",
      sku: "VEG-ONI-007",
      barcode: "2001000010070",
      categoryId: "cat-vegetables",
      unit: "KG",
      variant: "Fresh Crate",
      costPrice: 68,
      sellingPrice: 95,
      reorderLevel: 20,
      currentQty: 34,
      branchStocks: {
        "branch-bole": 20,
        "branch-piassa": 10,
        "branch-kazanchis": 4
      },
      trackExpiry: true,
      isFinishedGood: false,
      status: "ACTIVE",
      createdAt: iso(20),
      updatedAt: iso(1),
      deletedAt: null
    },
    {
      id: "prod-water",
      name: "Highland Spring Water",
      sku: "BEV-WAT-008",
      barcode: "2001000010087",
      categoryId: "cat-beverages",
      unit: "Bottle",
      variant: "500ml",
      costPrice: 18,
      sellingPrice: 35,
      reorderLevel: 60,
      currentQty: 240,
      branchStocks: {
        "branch-bole": 140,
        "branch-piassa": 60,
        "branch-kazanchis": 40
      },
      trackExpiry: true,
      isFinishedGood: true,
      allowDirectSale: true,
      status: "ACTIVE",
      createdAt: iso(50),
      updatedAt: iso(0, -1),
      deletedAt: null
    },
    {
      id: "prod-juice-cup",
      name: "Fresh Mango Juice",
      sku: "FIN-JUC-009",
      barcode: "2001000010094",
      categoryId: "cat-fresh-juice",
      unit: "Cup",
      variant: "350ml Chilled Cup",
      costPrice: 36,
      sellingPrice: 120,
      reorderLevel: 10,
      currentQty: 85,
      branchStocks: {
        "branch-bole": 35,
        "branch-piassa": 30,
        "branch-kazanchis": 20
      },
      trackExpiry: false,
      isFinishedGood: true,
      status: "ACTIVE",
      createdAt: iso(45),
      updatedAt: iso(0, -2),
      deletedAt: null
    },
    {
      id: "prod-macchiato",
      name: "Guansa Spiced Macchiato",
      sku: "FIN-MAC-010",
      barcode: "2001000010100",
      categoryId: "cat-beverages",
      unit: "Cup",
      variant: "Double Shot",
      costPrice: 28,
      sellingPrice: 95,
      reorderLevel: 15,
      currentQty: 120,
      branchStocks: {
        "branch-bole": 40,
        "branch-piassa": 50,
        "branch-kazanchis": 30
      },
      trackExpiry: false,
      isFinishedGood: true,
      status: "ACTIVE",
      createdAt: iso(45),
      updatedAt: iso(0, -2),
      deletedAt: null
    },
    {
      id: "prod-croissant",
      name: "Artisan Butter Croissant",
      sku: "BAK-CRO-011",
      barcode: "2001000010117",
      categoryId: "cat-bakery",
      unit: "Piece",
      variant: "Golden Flaky",
      costPrice: 45,
      sellingPrice: 110,
      reorderLevel: 12,
      currentQty: 42,
      branchStocks: {
        "branch-bole": 18,
        "branch-piassa": 14,
        "branch-kazanchis": 10
      },
      trackExpiry: true,
      isFinishedGood: true,
      allowDirectSale: true,
      status: "ACTIVE",
      createdAt: iso(35),
      updatedAt: iso(0, -3),
      deletedAt: null
    },
    {
      id: "prod-olive-oil",
      name: "Extra Virgin Olive Oil (Reserve)",
      sku: "RAW-OIL-012",
      barcode: "2001000010124",
      categoryId: "cat-raw",
      unit: "Bottle",
      variant: "1L Imported",
      costPrice: 1450,
      sellingPrice: 1850,
      reorderLevel: 5,
      currentQty: 0,
      branchStocks: {
        "branch-bole": 0,
        "branch-piassa": 0,
        "branch-kazanchis": 0
      },
      trackExpiry: true,
      isFinishedGood: false,
      status: "ACTIVE",
      createdAt: iso(58),
      updatedAt: iso(42),
      deletedAt: null
    },
    {
      id: "prod-tea-cup",
      name: "Spiced Ethiopian Tea (Shai)",
      sku: "FIN-TEA-013",
      barcode: "2001000010131",
      categoryId: "cat-beverages",
      unit: "Cup",
      variant: "Hot Cup",
      costPrice: 12,
      sellingPrice: 45,
      reorderLevel: 10,
      currentQty: 100,
      branchStocks: {
        "branch-bole": 40,
        "branch-piassa": 40,
        "branch-kazanchis": 20
      },
      trackExpiry: false,
      isFinishedGood: true,
      status: "ACTIVE",
      createdAt: iso(30),
      updatedAt: iso(1),
      deletedAt: null
    },
    {
      id: "prod-coffee-cup",
      name: "Traditional Buna Coffee",
      sku: "FIN-BNA-014",
      barcode: "2001000010148",
      categoryId: "cat-beverages",
      unit: "Cup",
      variant: "Single Finjal",
      costPrice: 18,
      sellingPrice: 60,
      reorderLevel: 10,
      currentQty: 100,
      branchStocks: {
        "branch-bole": 40,
        "branch-piassa": 40,
        "branch-kazanchis": 20
      },
      trackExpiry: false,
      isFinishedGood: true,
      status: "ACTIVE",
      createdAt: iso(30),
      updatedAt: iso(1),
      deletedAt: null
    }
  ];
  const batches = [
    {
      id: "batch-1",
      productId: "prod-mango-pulp",
      branchId: "branch-piassa",
      batchNumber: "MNG-2611-A",
      quantity: 8.5,
      unitCost: 165,
      receivedAt: iso(5),
      expiryDate: futureDate(6),
      deletedAt: null
    },
    {
      id: "batch-2",
      productId: "prod-milk",
      branchId: "branch-piassa",
      batchNumber: "MLK-2611-04",
      quantity: 5,
      unitCost: 78,
      receivedAt: iso(2),
      expiryDate: futureDate(4),
      deletedAt: null
    },
    {
      id: "batch-3",
      productId: "prod-beef",
      branchId: "branch-bole",
      batchNumber: "BEF-2611-09",
      quantity: 4.5,
      unitCost: 820,
      receivedAt: iso(1),
      expiryDate: futureDate(5),
      deletedAt: null
    },
    {
      id: "batch-4",
      productId: "prod-coffee",
      branchId: "branch-bole",
      batchNumber: "COF-2610-12",
      quantity: 10,
      unitCost: 680,
      receivedAt: iso(12),
      expiryDate: futureDate(180),
      deletedAt: null
    },
    {
      id: "batch-5",
      productId: "prod-water",
      branchId: "branch-bole",
      batchNumber: "WAT-2611-01",
      quantity: 140,
      unitCost: 18,
      receivedAt: iso(8),
      expiryDate: futureDate(320),
      deletedAt: null
    }
  ];
  const recipes = [
    {
      id: "rec-mango-juice",
      name: "Fresh Mango Juice Standard Batch (10 Cups)",
      finishedProductId: "prod-juice-cup",
      outputYieldQty: 10,
      outputUnit: "Cup",
      ingredients: [
        { ingredientId: "prod-sugar", quantity: 1, unit: "KG" },
        { ingredientId: "prod-mango-pulp", quantity: 1.5, unit: "KG" }
      ],
      calculatedBatchCost: 357.5,
      calculatedUnitCost: 35.75,
      sellingPrice: 120,
      branchIds: [],
      notes: "1 KG Sugar + 1.5 KG Mango Concentrate yields 10 Cups (0.1 KG Sugar & 0.15 KG Pulp per cup).",
      isActive: true,
      createdAt: iso(40),
      updatedAt: iso(10),
      deletedAt: null
    },
    {
      id: "rec-macchiato",
      name: "Guansa Spiced Macchiato (10 Cups)",
      finishedProductId: "prod-macchiato",
      outputYieldQty: 10,
      outputUnit: "Cup",
      ingredients: [
        { ingredientId: "prod-coffee", quantity: 0.2, unit: "KG" },
        { ingredientId: "prod-milk", quantity: 1.2, unit: "Liter" },
        { ingredientId: "prod-sugar", quantity: 0.15, unit: "KG" }
      ],
      calculatedBatchCost: 246.1,
      calculatedUnitCost: 24.61,
      sellingPrice: 95,
      branchIds: [],
      notes: "Standard barista ratio: 20g Yirgacheffe coffee, 120ml steamed milk, 15g sugar per cup.",
      isActive: true,
      createdAt: iso(40),
      updatedAt: iso(12),
      deletedAt: null
    },
    {
      id: "rec-tea-cup",
      name: "Spiced Tea Standard Yield (10 Cups = 0.5 KG Sugar)",
      finishedProductId: "prod-tea-cup",
      outputYieldQty: 10,
      outputUnit: "Cup",
      ingredients: [
        { ingredientId: "prod-sugar", quantity: 0.5, unit: "KG" }
      ],
      calculatedBatchCost: 55,
      calculatedUnitCost: 5.5,
      sellingPrice: 45,
      branchIds: [],
      notes: "10 cups tea use 0.5 KG sugar (0.05 KG/cup). Combined with 10 cups coffee = 1 KG sugar total.",
      isActive: true,
      createdAt: iso(30),
      updatedAt: iso(5),
      deletedAt: null
    },
    {
      id: "rec-buna-coffee",
      name: "Traditional Buna Coffee Yield (10 Cups = 0.5 KG Sugar)",
      finishedProductId: "prod-coffee-cup",
      outputYieldQty: 10,
      outputUnit: "Cup",
      ingredients: [
        { ingredientId: "prod-sugar", quantity: 0.5, unit: "KG" },
        { ingredientId: "prod-coffee", quantity: 0.15, unit: "KG" }
      ],
      calculatedBatchCost: 157,
      calculatedUnitCost: 15.7,
      sellingPrice: 60,
      branchIds: [],
      notes: "10 cups coffee use 0.5 KG sugar (0.05 KG/cup). Combined with 10 cups tea = 1 KG sugar total.",
      isActive: true,
      createdAt: iso(30),
      updatedAt: iso(5),
      deletedAt: null
    }
  ];
  const purchases = [
    {
      id: "pur-1001",
      grnNumber: "GRN-2026-1001",
      supplierName: "Wonji Sugar Estate Distribution",
      branchId: "branch-bole",
      items: [
        {
          productId: "prod-sugar",
          materialName: "Refined Cane Sugar",
          categoryId: "cat-dry-sweeteners",
          categoryName: "Sweeteners & Spices",
          sku: "RAW-SUG-001",
          barcode: "2001000010018",
          unit: "KG",
          variant: "Fine Granulated",
          reorderLevel: 15,
          trackExpiry: false,
          quantity: 50,
          unitCost: 110,
          batchNumber: "SUG-2611-A"
        }
      ],
      totalAmount: 5500,
      status: "RECEIVED",
      purchaseDate: iso(6),
      verifiedById: "user-inventory",
      verifiedBy: "Hanna Girma",
      verifiedAt: iso(6),
      confirmedById: "user-inventory",
      confirmedBy: "Hanna Girma",
      confirmedAt: iso(6),
      notes: "Monthly sweetener stock replenishment",
      createdBy: "Hanna Girma",
      createdAt: iso(6),
      deletedAt: null
    },
    {
      id: "pur-1002",
      grnNumber: "GRN-2026-1002",
      supplierName: "Arba Minch Fruit Agro Co.",
      branchId: "branch-piassa",
      items: [
        {
          productId: "prod-mango-pulp",
          materialName: "Fresh Mango Concentrate",
          categoryId: "cat-raw",
          categoryName: "Raw Materials",
          sku: "RAW-MNG-002",
          barcode: "2001000010025",
          unit: "KG",
          variant: "Arba Minch Grade A",
          reorderLevel: 20,
          trackExpiry: true,
          quantity: 20,
          unitCost: 165,
          batchNumber: "MNG-2611-A",
          expiryDate: futureDate(6)
        }
      ],
      totalAmount: 3300,
      status: "RECEIVED",
      purchaseDate: iso(5),
      verifiedById: "user-manager",
      verifiedBy: "Selamawit Tadesse",
      verifiedAt: iso(5),
      confirmedById: "user-manager",
      confirmedBy: "Selamawit Tadesse",
      confirmedAt: iso(5),
      notes: "Chilled pulp delivery for Piassa Juice Bar",
      createdBy: "Selamawit Tadesse",
      createdAt: iso(5),
      deletedAt: null
    },
    {
      id: "pur-1003",
      grnNumber: "GRN-2026-1003",
      supplierName: "Yirgacheffe Roasters Guild",
      branchId: "branch-bole",
      items: [
        {
          productId: "prod-coffee",
          materialName: "Yirgacheffe Roasted Coffee",
          categoryId: "cat-raw",
          categoryName: "Raw Materials",
          sku: "RAW-COF-003",
          barcode: "2001000010032",
          unit: "KG",
          variant: "Medium Roast Whole Bean",
          reorderLevel: 10,
          trackExpiry: true,
          quantity: 15,
          unitCost: 680,
          batchNumber: "COF-2610-12",
          expiryDate: futureDate(180)
        }
      ],
      totalAmount: 10200,
      status: "RECEIVED",
      purchaseDate: iso(3),
      verifiedById: "user-inventory",
      verifiedBy: "Hanna Girma",
      verifiedAt: iso(3),
      confirmedById: "user-inventory",
      confirmedBy: "Hanna Girma",
      confirmedAt: iso(3),
      notes: "Fresh roast batch for caf\xE9 outlets",
      createdBy: "Hanna Girma",
      createdAt: iso(3),
      deletedAt: null
    },
    {
      id: "pur-1004",
      grnNumber: "GRN-2026-1004",
      supplierName: "Shola Dairy Cooperative",
      branchId: "branch-piassa",
      items: [
        {
          productId: "prod-milk",
          materialName: "Pasteurized Whole Milk",
          categoryId: "cat-raw",
          categoryName: "Raw Materials",
          sku: "RAW-MLK-004",
          barcode: "2001000010049",
          unit: "Liter",
          variant: "1L Pack",
          reorderLevel: 25,
          trackExpiry: true,
          quantity: 30,
          unitCost: 78,
          batchNumber: "MLK-2611-18",
          expiryDate: futureDate(8)
        }
      ],
      totalAmount: 2340,
      status: "PENDING_VERIFICATION",
      purchaseDate: iso(0, -3),
      notes: "Awaiting Inventory Officer physical inspection & count verification before adding to Piassa stock",
      createdBy: "Enyew Mekete",
      createdAt: iso(0, -3),
      deletedAt: null
    }
  ];
  const sales = [
    {
      id: "sale-2001",
      invoiceNumber: "INV-2026-2001",
      customerName: "Walk-in Guest",
      branchId: "branch-piassa",
      paymentMethod: "TELEBIRR",
      items: [
        {
          productId: "prod-juice-cup",
          quantity: 14,
          unitPrice: 120,
          unitCost: 35.75,
          recipeUsed: true,
          recipeDeductions: [
            { ingredientId: "prod-sugar", ingredientName: "Refined Cane Sugar", deductedQty: 1.4, unit: "KG" },
            { ingredientId: "prod-mango-pulp", ingredientName: "Fresh Mango Concentrate", deductedQty: 2.1, unit: "KG" }
          ]
        },
        {
          productId: "prod-croissant",
          quantity: 10,
          unitPrice: 110,
          unitCost: 45,
          recipeUsed: false
        }
      ],
      subtotal: 2780,
      discountType: "FIXED",
      discountValue: 0,
      discountAmount: 0,
      discount: 0,
      tax: 417,
      totalAmount: 3197,
      totalCogs: 950.5,
      manualOverride: false,
      createdBy: "Dawit Bekele",
      createdAt: iso(5),
      deletedAt: null
    },
    {
      id: "sale-2002",
      invoiceNumber: "INV-2026-2002",
      customerName: "Addis Tech Hub Catering",
      branchId: "branch-piassa",
      paymentMethod: "BANK_TRANSFER",
      items: [
        {
          productId: "prod-macchiato",
          quantity: 30,
          unitPrice: 95,
          unitCost: 24.6,
          recipeUsed: true,
          recipeDeductions: [
            { ingredientId: "prod-coffee", ingredientName: "Yirgacheffe Roasted Coffee", deductedQty: 0.6, unit: "KG" },
            { ingredientId: "prod-milk", ingredientName: "Pasteurized Whole Milk", deductedQty: 3.6, unit: "Liter" },
            { ingredientId: "prod-sugar", ingredientName: "Refined Cane Sugar", deductedQty: 0.45, unit: "KG" }
          ]
        },
        {
          productId: "prod-water",
          quantity: 30,
          unitPrice: 35,
          unitCost: 18,
          recipeUsed: false
        }
      ],
      subtotal: 3900,
      discountType: "FIXED",
      discountValue: 100,
      discountAmount: 100,
      discount: 100,
      tax: 570,
      totalAmount: 4370,
      totalCogs: 1278,
      manualOverride: false,
      createdBy: "Dawit Bekele",
      createdAt: iso(3),
      deletedAt: null
    },
    {
      id: "sale-2003",
      invoiceNumber: "INV-2026-2003",
      customerName: "Kazanchis Corporate Lounge",
      branchId: "branch-kazanchis",
      paymentMethod: "CASH",
      items: [
        {
          productId: "prod-juice-cup",
          quantity: 20,
          unitPrice: 120,
          unitCost: 35.75,
          recipeUsed: true,
          recipeDeductions: [
            { ingredientId: "prod-sugar", ingredientName: "Refined Cane Sugar", deductedQty: 2, unit: "KG" },
            { ingredientId: "prod-mango-pulp", ingredientName: "Fresh Mango Concentrate", deductedQty: 3, unit: "KG" }
          ]
        }
      ],
      subtotal: 2400,
      discountType: "FIXED",
      discountValue: 0,
      discountAmount: 0,
      discount: 0,
      tax: 360,
      totalAmount: 2760,
      totalCogs: 715,
      manualOverride: false,
      createdBy: "Selamawit Tadesse",
      createdAt: iso(1),
      deletedAt: null
    },
    {
      id: "sale-2004",
      invoiceNumber: "INV-2026-2004",
      customerName: "Morning Caf\xE9 Counter",
      branchId: "branch-piassa",
      paymentMethod: "TELEBIRR",
      items: [
        {
          productId: "prod-juice-cup",
          quantity: 4,
          unitPrice: 120,
          unitCost: 35.75,
          recipeUsed: true,
          recipeDeductions: [
            { ingredientId: "prod-sugar", ingredientName: "Refined Cane Sugar", deductedQty: 0.4, unit: "KG" },
            { ingredientId: "prod-mango-pulp", ingredientName: "Fresh Mango Concentrate", deductedQty: 0.6, unit: "KG" }
          ]
        },
        {
          productId: "prod-macchiato",
          quantity: 12,
          unitPrice: 95,
          unitCost: 24.6,
          recipeUsed: true,
          recipeDeductions: [
            { ingredientId: "prod-coffee", ingredientName: "Yirgacheffe Roasted Coffee", deductedQty: 0.24, unit: "KG" },
            { ingredientId: "prod-milk", ingredientName: "Pasteurized Whole Milk", deductedQty: 1.44, unit: "Liter" },
            { ingredientId: "prod-sugar", ingredientName: "Refined Cane Sugar", deductedQty: 0.18, unit: "KG" }
          ]
        }
      ],
      subtotal: 1620,
      discountType: "FIXED",
      discountValue: 0,
      discountAmount: 0,
      discount: 0,
      tax: 243,
      totalAmount: 1863,
      totalCogs: 438.2,
      manualOverride: false,
      createdBy: "Dawit Bekele",
      createdAt: iso(0, -2),
      deletedAt: null
    }
  ];
  const movements = [
    {
      id: "mov-1",
      productId: "prod-sugar",
      branchId: "branch-bole",
      type: "GRN_RECEIVE",
      reason: "GRN Purchase from Wonji Sugar Estate",
      quantity: 50,
      balanceAfter: 44.4,
      reference: "GRN-2026-1001",
      batchNumber: "SUG-2611-A",
      actorId: "user-inventory",
      actorName: "Hanna Girma",
      createdAt: iso(6)
    },
    {
      id: "mov-2",
      productId: "prod-sugar",
      branchId: "branch-piassa",
      type: "RECIPE_CONSUMPTION",
      reason: "Recipe deduction for 4 Cups Fresh Mango Juice",
      quantity: -0.4,
      balanceAfter: 42.6,
      reference: "INV-2026-2004",
      actorId: "user-sales",
      actorName: "Dawit Bekele",
      createdAt: iso(0, -2)
    },
    {
      id: "mov-3",
      productId: "prod-mango-pulp",
      branchId: "branch-piassa",
      type: "RECIPE_CONSUMPTION",
      reason: "Recipe deduction for 4 Cups Fresh Mango Juice",
      quantity: -0.6,
      balanceAfter: 28.5,
      reference: "INV-2026-2004",
      actorId: "user-sales",
      actorName: "Dawit Bekele",
      createdAt: iso(0, -2)
    }
  ];
  const transfers = [
    {
      id: "trf-1",
      transferCode: "TRF-2026-001",
      fromBranchId: "branch-bole",
      toBranchId: "branch-piassa",
      productId: "prod-sugar",
      quantity: 10,
      notes: "Weekly Piassa Caf\xE9 stock allocation",
      status: "COMPLETED",
      createdBy: "Hanna Girma",
      createdAt: iso(4),
      deletedAt: null
    }
  ];
  const deviceSessions = [
    {
      id: "dev-1",
      userId: "user-superadmin",
      username: "superadmin",
      ipAddress: "196.188.42.18",
      device: "Desktop Workstation",
      browser: "Chrome 131 / Linux",
      location: "Addis Ababa, ET",
      status: "SUCCESS",
      loginAt: iso(0, -1)
    },
    {
      id: "dev-2",
      userId: "user-sales",
      username: "sales",
      ipAddress: "196.188.42.54",
      device: "POS Terminal 02",
      browser: "Edge 130 / Windows",
      location: "Piassa, Addis Ababa, ET",
      status: "SUCCESS",
      loginAt: iso(0, -3)
    }
  ];
  const auditLogs = [
    {
      id: "aud-1",
      eventId: "EVT-1001",
      eventName: "System Initialized",
      description: "Guansa Ma'ed enterprise database seeded with default RBAC roles and branch catalog.",
      actorId: "user-superadmin",
      actorName: "Enyew Mekete",
      action: "SYSTEM_INIT",
      impactedEntity: "SystemConfig",
      module: "Settings",
      ipAddress: "196.188.42.18",
      deviceInfo: "Desktop Workstation",
      browserInfo: "Chrome 131",
      location: "Addis Ababa, ET",
      createdAt: iso(6)
    },
    {
      id: "aud-2",
      eventId: "EVT-1002",
      eventName: "Stock Received",
      description: "Received 50 KG Refined Cane Sugar via GRN-2026-1001 at Main Warehouse - Bole.",
      actorId: "user-inventory",
      actorName: "Hanna Girma",
      action: "STOCK_RECEIVED",
      impactedEntity: "Refined Cane Sugar",
      module: "Purchases",
      ipAddress: "196.188.42.22",
      deviceInfo: "Warehouse Laptop",
      browserInfo: "Firefox 132",
      location: "Bole, Addis Ababa, ET",
      createdAt: iso(6)
    },
    {
      id: "aud-3",
      eventId: "EVT-1003",
      eventName: "Recipe Sale Consumption",
      description: "INV-2026-2004 sold 4 Cups Fresh Mango Juice; auto-deducted 0.4 KG Sugar & 0.6 KG Mango Concentrate.",
      actorId: "user-sales",
      actorName: "Dawit Bekele",
      action: "SALE_RECIPE_DEDUCT",
      impactedEntity: "Fresh Mango Juice",
      module: "Sales",
      ipAddress: "196.188.42.54",
      deviceInfo: "POS Terminal 02",
      browserInfo: "Edge 130",
      location: "Piassa, Addis Ababa, ET",
      createdAt: iso(0, -2)
    }
  ];
  const alerts = [
    {
      id: "alt-1",
      type: "LOW_STOCK",
      severity: "WARNING",
      title: "Low Stock Alert: Pasteurized Whole Milk",
      message: "Current quantity (14 Liter) is below reorder level (25 Liter). Auto-reorder recommendation triggered.",
      productId: "prod-milk",
      isRead: false,
      createdAt: iso(0, -4)
    },
    {
      id: "alt-2",
      type: "LOW_STOCK",
      severity: "WARNING",
      title: "Low Stock Alert: Prime Beef Tenderloin",
      message: "Current quantity (9.5 KG) is below reorder level (12 KG).",
      productId: "prod-beef",
      isRead: false,
      createdAt: iso(0, -5)
    },
    {
      id: "alt-3",
      type: "OUT_OF_STOCK",
      severity: "CRITICAL",
      title: "Out of Stock: Extra Virgin Olive Oil (Reserve)",
      message: "Available quantity reached 0 Bottle across all branches. Immediate purchase required.",
      productId: "prod-olive-oil",
      isRead: false,
      createdAt: iso(1)
    },
    {
      id: "alt-4",
      type: "NEAR_EXPIRY",
      severity: "WARNING",
      title: "Near Expiry Batch: MLK-2611-04",
      message: "5 Liter of Pasteurized Whole Milk at Piassa Kitchen & Caf\xE9 expires in 4 days.",
      productId: "prod-milk",
      isRead: false,
      createdAt: iso(0, -2)
    }
  ];
  const config = {
    company: {
      name: "Guansa Ma'ed",
      tagline: "Enterprise Culinary & Inventory Control",
      address: "Bole Medhanialem, Addis Ababa, Ethiopia",
      phone: "+251 11 667 4410",
      email: "enyewmekete65@gmail.com",
      tin: "ET-0048291044",
      currency: "ETB"
    },
    smtp: {
      host: process.env.SMTP_HOST || "smtp.gmail.com",
      port: Number(process.env.SMTP_PORT || 465),
      user: process.env.SMTP_USER || "guansamad@gmail.com",
      pass: process.env.SMTP_PASS || "",
      from: process.env.SMTP_FROM || "Guansa Ma'ed <guansamad@gmail.com>",
      enabled: Boolean(process.env.SMTP_USER && process.env.SMTP_PASS)
    },
    sms: {
      providerName: "EthioTelecom / AfroMessage Gateway",
      apiUrl: "https://api.afromessage.com/api/send",
      senderId: "GUANSAMAED",
      apiKey: "",
      enabled: true
    },
    security: {
      globalOtpEnabled: false,
      otpExpirationMinutes: 5,
      sessionTimeoutMinutes: 60,
      maxLoginAttempts: 5,
      lockoutMinutes: 15,
      jwtExpirationHours: 12,
      twoFactorEnforced: false,
      passwordPolicy: {
        minLength: 8,
        requireUppercase: true,
        requireNumber: true,
        requireSpecial: true,
        expiryDays: 90
      },
      auditRetentionDays: 365
    },
    theme: {
      mode: "light",
      primaryColor: "#2563EB",
      backgroundColor: "",
      textColor: "",
      buttonColor: "",
      sidebarBgColor: "",
      sidebarTextColor: ""
    },
    notifications: {
      dashboardAlerts: true,
      emailAlerts: true,
      smsAlerts: true,
      nearExpiryDays: 14,
      autoReorderTrigger: true,
      lowStockAlerts: true,
      outOfStockAlerts: true,
      nearExpiryAlerts: true,
      lossVarianceAlerts: true,
      failedLoginAlerts: true,
      passwordExpiryAlerts: true,
      defaultReorderLevel: 10,
      highStockExpiryAlerts: true,
      highStockExpiryThreshold: 100,
      highStockExpiryIntervalDays: 2
    },
    backup: {
      autoBackupEnabled: true,
      frequency: "DAILY",
      lastBackupAt: iso(1)
    },
    sales: {
      defaultVatRate: 15,
      allowPosDiscount: true,
      maxDiscountPercent: 50,
      allowReturns: true,
      requireReturnReason: true,
      autoPrintReceipt: false
    },
    purchases: {
      requireApprovalForGrn: true,
      defaultLeadTimeDays: 3,
      autoSyncRecipeCostOnGrn: true,
      allowPartialPrApproval: true
    },
    recipes: {
      defaultMarkupPercent: 30,
      autoSuggestSellingPrice: true,
      allowManualOverrideAlert: true,
      defaultYieldUnit: "Portion"
    }
  };
  return {
    branches,
    roles,
    users,
    deviceSessions,
    categories,
    products,
    batches,
    movements,
    recipes,
    purchases,
    sales,
    transfers,
    requisitions: [],
    allocations: [],
    purchaseRequests: [],
    recipeProductions: [],
    auditLogs,
    alerts,
    config
  };
}

// server/services/inventoryService.ts
function pushAlert(alert) {
  const db = getDb();
  if (db.config?.notifications?.dashboardAlerts === false) return;
  const duplicate = db.alerts.find(
    (a) => !a.isRead && a.type === alert.type && a.productId === alert.productId && (a.branchId || "") === (alert.branchId || "") && (a.batchId || "") === (alert.batchId || "") && a.title === alert.title
  );
  if (duplicate) return;
  db.alerts.unshift({
    ...alert,
    id: uid("alt"),
    isRead: false,
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  });
}
function evaluateExpiryAndOverstockAlerts(now = /* @__PURE__ */ new Date()) {
  const db = getDb();
  const notif = db.config?.notifications || {};
  if (notif.dashboardAlerts === false) return false;
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const nearExpiryDays = Math.max(1, Number(notif.nearExpiryDays ?? 14));
  const highQtyThreshold = Math.max(1, Number(notif.highStockExpiryThreshold ?? 100));
  const intervalDays = Math.max(1, Number(notif.highStockExpiryIntervalDays ?? 2));
  const intervalMs = intervalDays * 864e5;
  let changed = false;
  const futureGroupMap = /* @__PURE__ */ new Map();
  for (const batch of db.batches || []) {
    if (batch.deletedAt || batch.quantity <= 0 || !batch.expiryDate) continue;
    const product = db.products.find((p) => p.id === batch.productId && !p.deletedAt);
    if (!product) continue;
    const expiryMs = new Date(batch.expiryDate).getTime();
    if (!Number.isFinite(expiryMs) || expiryMs <= nowMs) continue;
    const branchName = db.branches.find((b) => b.id === batch.branchId && !b.deletedAt)?.name || batch.branchId;
    const daysLeft = Math.max(1, Math.ceil((expiryMs - nowMs) / 864e5));
    if (notif.nearExpiryAlerts !== false && daysLeft <= nearExpiryDays) {
      const existingNearExpiry = db.alerts.find(
        (a) => a.type === "NEAR_EXPIRY" && a.productId === product.id && (a.branchId || "") === batch.branchId && (a.batchId || "") === batch.id
      );
      if (!existingNearExpiry) {
        const beforeLen = db.alerts.length;
        pushAlert({
          type: "NEAR_EXPIRY",
          severity: daysLeft <= 3 ? "CRITICAL" : "WARNING",
          title: `Near Expiry Batch (${branchName}): ${batch.batchNumber}`,
          message: `${batch.quantity} ${product.unit} of ${product.name} at ${branchName} expires in ${daysLeft} day(s) (${new Date(batch.expiryDate).toLocaleDateString()}).`,
          productId: product.id,
          branchId: batch.branchId,
          batchId: batch.id,
          lastNotifiedAt: nowIso
        });
        if (db.alerts.length !== beforeLen) changed = true;
      }
    }
    const key = `${product.id}::${batch.branchId}`;
    const existingGroup = futureGroupMap.get(key);
    if (!existingGroup) {
      futureGroupMap.set(key, {
        product,
        branchId: batch.branchId,
        branchName,
        batchQtySum: batch.quantity,
        earliestExpiryMs: expiryMs,
        earliestBatchId: batch.id,
        earliestBatchNumber: batch.batchNumber
      });
    } else {
      existingGroup.batchQtySum = Number((existingGroup.batchQtySum + batch.quantity).toFixed(4));
      if (expiryMs < existingGroup.earliestExpiryMs) {
        existingGroup.earliestExpiryMs = expiryMs;
        existingGroup.earliestBatchId = batch.id;
        existingGroup.earliestBatchNumber = batch.batchNumber;
      }
    }
  }
  if (notif.highStockExpiryAlerts !== false) {
    for (const grp of futureGroupMap.values()) {
      const branchStock = grp.product.branchStocks?.[grp.branchId];
      const monitoredQty = branchStock !== void 0 ? Math.min(grp.batchQtySum, Math.max(0, branchStock)) : grp.batchQtySum;
      if (monitoredQty <= highQtyThreshold) continue;
      const latestAlert = db.alerts.find(
        (a) => a.type === "HIGH_STOCK_EXPIRY_WARNING" && a.productId === grp.product.id && (a.branchId || "") === grp.branchId
      );
      const lastMs = latestAlert ? new Date(latestAlert.lastNotifiedAt || latestAlert.createdAt).getTime() : 0;
      const shouldNotify = !latestAlert || nowMs - lastMs >= intervalMs;
      if (!shouldNotify) continue;
      const daysToExpiry = Math.max(1, Math.ceil((grp.earliestExpiryMs - nowMs) / 864e5));
      db.alerts.unshift({
        id: uid("alt"),
        type: "HIGH_STOCK_EXPIRY_WARNING",
        severity: "WARNING",
        title: `High-Qty Pre-Expiry Alert (${grp.branchName}): ${grp.product.name}`,
        message: `${Number(monitoredQty.toFixed(3))} ${grp.product.unit} at ${grp.branchName} exceeds ${highQtyThreshold} ${grp.product.unit} before expiry (${new Date(grp.earliestExpiryMs).toLocaleDateString()}, ${daysToExpiry} day(s) left \xB7 Batch ${grp.earliestBatchNumber}).`,
        productId: grp.product.id,
        branchId: grp.branchId,
        batchId: grp.earliestBatchId,
        lastNotifiedAt: nowIso,
        isRead: false,
        createdAt: nowIso
      });
      changed = true;
    }
  }
  return changed;
}
function evaluateProductAlerts(product, targetBranchId) {
  const db = getDb();
  if (product.deletedAt) return;
  const notif = db.config?.notifications || {};
  const branchIds = targetBranchId ? [targetBranchId] : Object.keys(product.branchStocks || {});
  for (const bid of branchIds) {
    if (!targetBranchId && !Object.prototype.hasOwnProperty.call(product.branchStocks || {}, bid)) {
      continue;
    }
    const qty = product.branchStocks?.[bid] ?? 0;
    const brName = db.branches.find((b) => b.id === bid && !b.deletedAt)?.name || bid;
    if (qty <= 0) {
      if (notif.outOfStockAlerts !== false) {
        pushAlert({
          type: "OUT_OF_STOCK",
          severity: "CRITICAL",
          title: `Out of Stock (${brName}): ${product.name}`,
          message: `${product.name} (${product.sku}) has reached 0 ${product.unit} at ${brName}.${notif.autoReorderTrigger !== false ? " Auto-reorder trigger activated." : ""}`,
          productId: product.id,
          branchId: bid
        });
      }
    } else if (qty <= product.reorderLevel) {
      if (notif.lowStockAlerts !== false) {
        pushAlert({
          type: notif.autoReorderTrigger !== false ? "REORDER_TRIGGER" : "LOW_STOCK",
          severity: "WARNING",
          title: `Low Stock Alert (${brName}): ${product.name}`,
          message: `Branch quantity at ${brName} (${Number(qty.toFixed(3))} ${product.unit}) is at or below reorder threshold (${product.reorderLevel} ${product.unit}).`,
          productId: product.id,
          branchId: bid
        });
      }
    }
  }
}
function adjustProductStock(params) {
  const db = getDb();
  const { product, branchId, delta } = params;
  const currentBranchQty = product.branchStocks[branchId] ?? 0;
  product.branchStocks[branchId] = Number((currentBranchQty + delta).toFixed(4));
  const totalBranchSum = Object.values(product.branchStocks).reduce((acc, v) => acc + v, 0);
  product.currentQty = Number(totalBranchSum.toFixed(4));
  product.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  db.movements.unshift({
    id: uid("mov"),
    productId: product.id,
    branchId,
    type: params.type,
    reason: params.reason,
    quantity: Number(delta.toFixed(4)),
    balanceAfter: product.currentQty,
    reference: params.reference,
    batchNumber: params.batchNumber,
    actorId: params.actorId,
    actorName: params.actorName,
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  });
  evaluateProductAlerts(product, branchId);
  evaluateExpiryAndOverstockAlerts();
}

// server/services/requisitionService.ts
function recomputeAllocationVariance(alloc) {
  alloc.usedQty = Number(Math.max(0, alloc.usedQty).toFixed(4));
  if (alloc.status === "ACTIVE") {
    if (alloc.usedQty > alloc.allocatedQty) {
      alloc.usedQty = Number(alloc.allocatedQty.toFixed(4));
    }
    alloc.remainingQty = Math.max(0, Number((alloc.allocatedQty - alloc.usedQty).toFixed(4)));
    alloc.actualConsumedQty = Number(Math.min(alloc.allocatedQty, alloc.usedQty).toFixed(4));
    alloc.varianceStatus = "NORMAL";
    alloc.varianceQty = 0;
    alloc.varianceAmount = 0;
  } else if (alloc.status === "REVERSED") {
    alloc.remainingQty = 0;
    alloc.actualConsumedQty = Math.max(
      0,
      Number((alloc.allocatedQty - alloc.returnedQty).toFixed(4))
    );
    alloc.varianceStatus = "NORMAL";
    alloc.varianceQty = 0;
    alloc.varianceAmount = 0;
  } else {
    alloc.remainingQty = 0;
    alloc.actualConsumedQty = Math.max(
      0,
      Number((alloc.allocatedQty - alloc.returnedQty).toFixed(4))
    );
    const diff = Number((alloc.usedQty - alloc.actualConsumedQty).toFixed(4));
    if (diff < -1e-4) {
      alloc.varianceStatus = "LOSS";
      alloc.varianceQty = Number(Math.abs(diff).toFixed(4));
      alloc.varianceAmount = Number((alloc.varianceQty * alloc.unitCost).toFixed(2));
    } else if (diff > 1e-4) {
      alloc.varianceStatus = "MORE";
      alloc.varianceQty = Number(diff.toFixed(4));
      alloc.varianceAmount = Number((alloc.varianceQty * alloc.unitCost).toFixed(2));
    } else {
      alloc.varianceStatus = "NORMAL";
      alloc.varianceQty = 0;
      alloc.varianceAmount = 0;
    }
  }
}
function consolidateActiveAllocations(db) {
  if (!Array.isArray(db.allocations)) return;
  const activeByKey = /* @__PURE__ */ new Map();
  const duplicateIds = /* @__PURE__ */ new Set();
  const sorted = [...db.allocations].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );
  for (const alloc of sorted) {
    if (alloc.status !== "ACTIVE") {
      recomputeAllocationVariance(alloc);
      continue;
    }
    const key = `${alloc.salesPersonId}::${alloc.productId}::${alloc.branchId}`;
    const existing = activeByKey.get(key);
    if (!existing) {
      recomputeAllocationVariance(alloc);
      activeByKey.set(key, alloc);
      continue;
    }
    existing.allocatedQty = Number((existing.allocatedQty + alloc.allocatedQty).toFixed(4));
    existing.usedQty = Number((existing.usedQty + alloc.usedQty).toFixed(4));
    existing.unitCost = alloc.unitCost || existing.unitCost;
    if (Array.isArray(alloc.usageHistory) && alloc.usageHistory.length > 0) {
      existing.usageHistory = [...alloc.usageHistory, ...existing.usageHistory || []];
    }
    if (alloc.notes && !existing.notes?.includes(alloc.notes)) {
      existing.notes = [existing.notes, alloc.notes].filter(Boolean).join(" \xB7 ");
    }
    recomputeAllocationVariance(existing);
    duplicateIds.add(alloc.id);
    for (const req of db.requisitions || []) {
      if (req.allocationId === alloc.id) {
        req.allocationId = existing.id;
      }
    }
  }
  if (duplicateIds.size > 0) {
    db.allocations = db.allocations.filter((a) => !duplicateIds.has(a.id));
  }
}
function getActiveAllocationsForIngredient(salesPersonId, productId, branchId) {
  const db = getDb();
  const matches = db.allocations.filter(
    (a) => a.salesPersonId === salesPersonId && a.productId === productId && a.branchId === branchId && a.status === "ACTIVE"
  );
  return matches.sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );
}
function createStockRequisition(params) {
  const db = getDb();
  const product = db.products.find((p) => p.id === params.productId && !p.deletedAt);
  if (!product) throw new Error("Requested product not found");
  const branch = db.branches.find((b) => b.id === params.branchId && !b.deletedAt);
  if (!branch) throw new Error("Selected branch not found");
  const qty = Number(params.requestedQty);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error("Requested quantity must be a positive number");
  }
  const year = (/* @__PURE__ */ new Date()).getFullYear();
  const existingCodes = new Set((db.requisitions || []).map((r) => r.requestCode));
  let seqNum = Number(Date.now().toString().slice(-4));
  let candidateCode = `REQ-${year}-${String(seqNum).padStart(4, "0")}`;
  while (existingCodes.has(candidateCode)) {
    seqNum += 1;
    candidateCode = `REQ-${year}-${String(seqNum).padStart(4, "0")}`;
  }
  const reqRecord = {
    id: uid("req"),
    requestCode: candidateCode,
    productId: product.id,
    branchId: branch.id,
    requestedById: params.actorId,
    requestedByName: params.actorName,
    requestedQty: Number(qty.toFixed(4)),
    approvedQty: null,
    unit: product.unit,
    status: "PENDING",
    notes: String(params.notes || "").trim(),
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    deletedAt: null
  };
  db.requisitions.unshift(reqRecord);
  persist();
  return reqRecord;
}
function reviewStockRequisition(params) {
  const db = getDb();
  const reqRecord = db.requisitions.find((r) => r.id === params.requisitionId && !r.deletedAt);
  if (!reqRecord) throw new Error("Raw material requisition not found");
  if (reqRecord.status !== "PENDING") {
    throw new Error(`Requisition ${reqRecord.requestCode} has already been ${reqRecord.status.toLowerCase()}`);
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  if (params.decision === "REJECTED") {
    reqRecord.status = "REJECTED";
    reqRecord.approvedQty = 0;
    reqRecord.reviewNotes = String(params.reviewNotes || "").trim();
    reqRecord.reviewedById = params.actorId;
    reqRecord.reviewedByName = params.actorName;
    reqRecord.reviewedAt = nowIso;
    persist();
    return { requisition: reqRecord, allocation: null };
  }
  const product = db.products.find((p) => p.id === reqRecord.productId && !p.deletedAt);
  if (!product) throw new Error("Raw material product no longer exists");
  const issueQty = Number(params.approvedQty ?? reqRecord.requestedQty);
  if (!Number.isFinite(issueQty) || issueQty <= 0) {
    throw new Error("Approved quantity must be greater than zero");
  }
  const branchAvail = product.branchStocks[reqRecord.branchId] ?? 0;
  if (branchAvail < issueQty) {
    throw new Error(
      `Insufficient ${product.name} in branch stock: available ${branchAvail} ${product.unit}, requested ${issueQty} ${product.unit}`
    );
  }
  adjustProductStock({
    product,
    branchId: reqRecord.branchId,
    delta: -issueQty,
    type: "ALLOCATION_OUT",
    reason: `Issued raw material to ${reqRecord.requestedByName} (${reqRecord.requestCode})`,
    reference: reqRecord.requestCode,
    actorId: params.actorId,
    actorName: params.actorName
  });
  const existingActive = db.allocations.find(
    (a) => a.salesPersonId === reqRecord.requestedById && a.productId === product.id && a.branchId === reqRecord.branchId && a.status === "ACTIVE"
  );
  let allocation;
  if (existingActive) {
    const prevRemaining = existingActive.remainingQty;
    existingActive.allocatedQty = Number((existingActive.allocatedQty + issueQty).toFixed(4));
    existingActive.unitCost = product.costPrice;
    existingActive.approvedById = params.actorId;
    existingActive.approvedByName = params.actorName;
    const additionNote = `+${issueQty} ${product.unit} (${reqRecord.requestCode}; prev left: ${prevRemaining} \u2192 ${Number((prevRemaining + issueQty).toFixed(4))} ${product.unit})`;
    const extraNote = String(params.reviewNotes || reqRecord.notes || "").trim();
    existingActive.notes = [existingActive.notes, additionNote, extraNote].filter(Boolean).join(" \xB7 ");
    recomputeAllocationVariance(existingActive);
    allocation = existingActive;
  } else {
    allocation = {
      id: uid("alc"),
      allocationCode: `ALC-${(/* @__PURE__ */ new Date()).getFullYear()}-${Date.now().toString().slice(-4)}`,
      requisitionId: reqRecord.id,
      productId: product.id,
      branchId: reqRecord.branchId,
      salesPersonId: reqRecord.requestedById,
      salesPersonName: reqRecord.requestedByName,
      allocatedQty: Number(issueQty.toFixed(4)),
      usedQty: 0,
      remainingQty: Number(issueQty.toFixed(4)),
      returnedQty: 0,
      actualConsumedQty: 0,
      unitCost: product.costPrice,
      varianceStatus: "NORMAL",
      varianceQty: 0,
      varianceAmount: 0,
      unit: product.unit,
      status: "ACTIVE",
      usageHistory: [],
      approvedById: params.actorId,
      approvedByName: params.actorName,
      createdAt: nowIso,
      closedAt: null,
      notes: params.reviewNotes || reqRecord.notes || ""
    };
    db.allocations.unshift(allocation);
  }
  reqRecord.status = "APPROVED";
  reqRecord.approvedQty = Number(issueQty.toFixed(4));
  reqRecord.reviewNotes = String(params.reviewNotes || "").trim();
  reqRecord.reviewedById = params.actorId;
  reqRecord.reviewedByName = params.actorName;
  reqRecord.reviewedAt = nowIso;
  reqRecord.allocationId = allocation.id;
  persist();
  return { requisition: reqRecord, allocation };
}
function reverseApprovedStockRequisition(params) {
  const db = getDb();
  const reqRecord = db.requisitions.find((r) => r.id === params.requisitionId && !r.deletedAt);
  if (!reqRecord) throw new Error("Raw material requisition not found");
  if (reqRecord.status === "REVERSED") {
    throw new Error(`Requisition ${reqRecord.requestCode} has already been reversed`);
  }
  if (reqRecord.status !== "APPROVED") {
    throw new Error(`Only APPROVED requisitions can be reversed (current status: ${reqRecord.status})`);
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const reasonText = String(params.reason || "Reversed approved stock issuance").trim();
  const alloc = db.allocations.find(
    (a) => a.id === reqRecord.allocationId || a.requisitionId === reqRecord.id
  ) || null;
  const product = db.products.find((p) => p.id === reqRecord.productId && !p.deletedAt);
  const branch = db.branches.find((b) => b.id === reqRecord.branchId && !b.deletedAt);
  const thisReqQty = Number((reqRecord.approvedQty ?? reqRecord.requestedQty).toFixed(4));
  const siblingApproved = alloc ? (db.requisitions || []).filter(
    (r) => !r.deletedAt && r.status === "APPROVED" && r.id !== reqRecord.id && (r.allocationId === alloc.id || alloc.requisitionId === r.id)
  ) : [];
  let returnQty = 0;
  if (alloc && siblingApproved.length > 0 && alloc.status === "ACTIVE") {
    if (alloc.remainingQty + 1e-4 < thisReqQty) {
      throw new Error(
        `Cannot reverse ${reqRecord.requestCode} (${thisReqQty} ${reqRecord.unit}): only ${alloc.remainingQty} ${alloc.unit} remains unconsumed on ${alloc.allocationCode}.`
      );
    }
    returnQty = thisReqQty;
    alloc.allocatedQty = Number(Math.max(alloc.usedQty, alloc.allocatedQty - thisReqQty).toFixed(4));
    if (alloc.requisitionId === reqRecord.id) {
      alloc.requisitionId = siblingApproved[0].id;
    }
    recomputeAllocationVariance(alloc);
  } else if (alloc) {
    if (alloc.status === "ACTIVE") {
      returnQty = Number(Math.max(0, alloc.allocatedQty - alloc.usedQty).toFixed(4));
      alloc.returnedQty = returnQty;
    } else {
      returnQty = 0;
    }
    alloc.status = "REVERSED";
    alloc.reversedById = params.actorId;
    alloc.reversedByName = params.actorName;
    alloc.reversedAt = nowIso;
    alloc.reverseReason = reasonText;
    alloc.closedAt = alloc.closedAt || nowIso;
    recomputeAllocationVariance(alloc);
  } else {
    returnQty = thisReqQty;
  }
  if (returnQty > 0 && product) {
    adjustProductStock({
      product,
      branchId: reqRecord.branchId,
      delta: returnQty,
      type: "ALLOCATION_REVERSAL",
      reason: `Reversed approved request ${reqRecord.requestCode} (${reasonText})`,
      reference: reqRecord.requestCode,
      actorId: params.actorId,
      actorName: params.actorName
    });
  }
  reqRecord.status = "REVERSED";
  reqRecord.reversedById = params.actorId;
  reqRecord.reversedByName = params.actorName;
  reqRecord.reversedAt = nowIso;
  reqRecord.reverseReason = reasonText;
  persist();
  return {
    requisition: reqRecord,
    allocation: alloc,
    returnedToStockQty: returnQty,
    productName: product?.name || reqRecord.productId,
    branchName: branch?.name || reqRecord.branchId
  };
}
function editApprovedStockRequisition(params) {
  const db = getDb();
  const reqRecord = db.requisitions.find((r) => r.id === params.requisitionId && !r.deletedAt);
  if (!reqRecord) throw new Error("Raw material requisition not found");
  if (reqRecord.status !== "APPROVED") {
    throw new Error(`Only APPROVED requisitions can be edited with privilege (current status: ${reqRecord.status})`);
  }
  const alloc = db.allocations.find(
    (a) => a.id === reqRecord.allocationId || a.requisitionId === reqRecord.id
  ) || null;
  if (alloc && alloc.status !== "ACTIVE") {
    throw new Error(`Cannot edit allocation ${alloc.allocationCode} because it is already ${alloc.status.toLowerCase()}`);
  }
  const oldProductId = reqRecord.productId;
  const oldBranchId = reqRecord.branchId;
  const oldQty = Number((reqRecord.approvedQty ?? reqRecord.requestedQty).toFixed(4));
  const oldNotes = reqRecord.reviewNotes || "";
  const targetProductId = params.productId ? String(params.productId) : oldProductId;
  const targetBranchId = params.branchId ? String(params.branchId) : oldBranchId;
  const newQty = Number((params.approvedQty ?? oldQty).toFixed(4));
  if (!Number.isFinite(newQty) || newQty <= 0) {
    throw new Error("Approved quantity must be greater than zero");
  }
  const oldProduct = db.products.find((p) => p.id === oldProductId && !p.deletedAt);
  const newProduct = db.products.find((p) => p.id === targetProductId && !p.deletedAt);
  if (!newProduct) throw new Error("Selected raw material product not found");
  const oldBranch = db.branches.find((b) => b.id === oldBranchId && !b.deletedAt);
  const newBranch = db.branches.find((b) => b.id === targetBranchId && !b.deletedAt);
  if (!newBranch) throw new Error("Selected branch not found");
  const siblingApproved = alloc ? (db.requisitions || []).filter(
    (r) => !r.deletedAt && r.status === "APPROVED" && r.id !== reqRecord.id && (r.allocationId === alloc.id || alloc.requisitionId === r.id)
  ) : [];
  const usedQty = alloc?.usedQty ?? 0;
  const itemOrBranchChanged = targetProductId !== oldProductId || targetBranchId !== oldBranchId;
  if (itemOrBranchChanged && siblingApproved.length > 0) {
    throw new Error(
      `Cannot change product or branch because ${alloc?.allocationCode} combines multiple approved requisitions. Reverse this request and submit a new one instead.`
    );
  }
  if (itemOrBranchChanged && usedQty > 0) {
    throw new Error(
      `Cannot change raw material or branch after POS sales have consumed ${usedQty} ${reqRecord.unit} from this allocation`
    );
  }
  const deltaIssue = Number((newQty - oldQty).toFixed(4));
  const projectedAllocTotal = alloc ? Number((alloc.allocatedQty + deltaIssue).toFixed(4)) : newQty;
  if (projectedAllocTotal < usedQty) {
    throw new Error(
      `Updated allocation total (${projectedAllocTotal} ${newProduct.unit}) cannot be lower than quantity already consumed by POS sales (${usedQty} ${newProduct.unit})`
    );
  }
  if (itemOrBranchChanged) {
    const branchAvail = newProduct.branchStocks[targetBranchId] ?? 0;
    if (branchAvail < newQty) {
      throw new Error(
        `Insufficient ${newProduct.name} in ${newBranch.name}: available ${branchAvail} ${newProduct.unit}, requested ${newQty} ${newProduct.unit}`
      );
    }
    if (oldProduct && oldQty > 0) {
      adjustProductStock({
        product: oldProduct,
        branchId: oldBranchId,
        delta: oldQty,
        type: "ALLOCATION_RETURN",
        reason: `Returned for edited approved request ${reqRecord.requestCode}`,
        reference: reqRecord.requestCode,
        actorId: params.actorId,
        actorName: params.actorName
      });
    }
    adjustProductStock({
      product: newProduct,
      branchId: targetBranchId,
      delta: -newQty,
      type: "ALLOCATION_OUT",
      reason: `Re-issued via approved request edit ${reqRecord.requestCode} to ${reqRecord.requestedByName}`,
      reference: reqRecord.requestCode,
      actorId: params.actorId,
      actorName: params.actorName
    });
  } else {
    if (deltaIssue > 0) {
      const branchAvail = newProduct.branchStocks[targetBranchId] ?? 0;
      if (branchAvail < deltaIssue) {
        throw new Error(
          `Insufficient additional ${newProduct.name} in ${newBranch.name}: available ${branchAvail} ${newProduct.unit}, need +${deltaIssue} ${newProduct.unit}`
        );
      }
      adjustProductStock({
        product: newProduct,
        branchId: targetBranchId,
        delta: -deltaIssue,
        type: "ALLOCATION_OUT",
        reason: `Increased approved issuance ${reqRecord.requestCode} (${oldQty} \u2192 ${newQty} ${newProduct.unit})`,
        reference: reqRecord.requestCode,
        actorId: params.actorId,
        actorName: params.actorName
      });
    } else if (deltaIssue < 0) {
      const returnDelta = Number(Math.abs(deltaIssue).toFixed(4));
      adjustProductStock({
        product: newProduct,
        branchId: targetBranchId,
        delta: returnDelta,
        type: "ALLOCATION_RETURN",
        reason: `Reduced approved issuance ${reqRecord.requestCode} (${oldQty} \u2192 ${newQty} ${newProduct.unit})`,
        reference: reqRecord.requestCode,
        actorId: params.actorId,
        actorName: params.actorName
      });
    }
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const nextNotes = params.reviewNotes !== void 0 ? String(params.reviewNotes).trim() : oldNotes;
  reqRecord.productId = newProduct.id;
  reqRecord.branchId = newBranch.id;
  reqRecord.unit = newProduct.unit;
  reqRecord.approvedQty = newQty;
  reqRecord.reviewNotes = nextNotes;
  reqRecord.editedById = params.actorId;
  reqRecord.editedByName = params.actorName;
  reqRecord.editedAt = nowIso;
  if (alloc) {
    alloc.productId = newProduct.id;
    alloc.branchId = newBranch.id;
    alloc.unit = newProduct.unit;
    alloc.unitCost = newProduct.costPrice;
    alloc.allocatedQty = itemOrBranchChanged ? newQty : projectedAllocTotal;
    if (nextNotes) {
      alloc.notes = nextNotes;
    }
    recomputeAllocationVariance(alloc);
  }
  persist();
  return {
    requisition: reqRecord,
    allocation: alloc,
    prev: {
      approvedQty: oldQty,
      productId: oldProductId,
      productName: oldProduct?.name || oldProductId,
      branchId: oldBranchId,
      branchName: oldBranch?.name || oldBranchId,
      unit: oldProduct?.unit || reqRecord.unit,
      reviewNotes: oldNotes
    },
    next: {
      approvedQty: newQty,
      productId: newProduct.id,
      productName: newProduct.name,
      branchId: newBranch.id,
      branchName: newBranch.name,
      unit: newProduct.unit,
      reviewNotes: nextNotes
    }
  };
}
function closeSalesAllocation(params) {
  const db = getDb();
  const alloc = db.allocations.find((a) => a.id === params.allocationId);
  if (!alloc) throw new Error("Sales raw material allocation not found");
  if (alloc.status === "CLOSED" || alloc.status === "REVERSED") {
    throw new Error(`Allocation ${alloc.allocationCode} is already ${alloc.status.toLowerCase()}`);
  }
  const returnQty = Number(params.actualRemainingQty ?? 0);
  if (!Number.isFinite(returnQty) || returnQty < 0 || returnQty > alloc.allocatedQty) {
    throw new Error(
      `Actual remaining / returned quantity must be between 0 and ${alloc.allocatedQty} ${alloc.unit}`
    );
  }
  if (returnQty > 0) {
    const product = db.products.find((p) => p.id === alloc.productId && !p.deletedAt);
    if (product) {
      adjustProductStock({
        product,
        branchId: alloc.branchId,
        delta: returnQty,
        type: "ALLOCATION_RETURN",
        reason: `Returned unused ${product.name} from ${alloc.salesPersonName} (${alloc.allocationCode})`,
        reference: alloc.allocationCode,
        actorId: params.actorId,
        actorName: params.actorName
      });
    }
  }
  alloc.returnedQty = Number(returnQty.toFixed(4));
  alloc.status = "CLOSED";
  alloc.closedAt = (/* @__PURE__ */ new Date()).toISOString();
  if (params.notes !== void 0 && String(params.notes).trim()) {
    alloc.notes = String(params.notes).trim();
  }
  recomputeAllocationVariance(alloc);
  persist();
  return alloc;
}
function produceRecipeBatch(params) {
  const db = getDb();
  const recipe = db.recipes.find((r) => r.id === params.recipeId && !r.deletedAt);
  if (!recipe) throw new Error("Recipe not found");
  if (!recipe.isActive) throw new Error(`Recipe "${recipe.name}" is inactive`);
  const count = Number(params.batchesCount);
  if (!Number.isFinite(count) || count <= 0) {
    throw new Error("Production batch count must be positive");
  }
  const targetBranch = params.branchId;
  if (Array.isArray(recipe.branchIds) && recipe.branchIds.length > 0 && !recipe.branchIds.includes(targetBranch)) {
    throw new Error("Recipe is not enabled for the selected branch");
  }
  const finished = db.products.find(
    (p) => p.id === recipe.finishedProductId && !p.deletedAt
  );
  if (!finished) {
    throw new Error("Finished product linked to this recipe was not found");
  }
  const getAllocPool = (ingId) => {
    const actorOwn = getActiveAllocationsForIngredient(
      params.actorId,
      ingId,
      targetBranch
    );
    if (!params.canUseBranchAllocations) return actorOwn;
    const ownIds = new Set(actorOwn.map((a) => a.id));
    const branchOthers = db.allocations.filter(
      (a) => a.status === "ACTIVE" && a.productId === ingId && a.branchId === targetBranch && !ownIds.has(a.id)
    ).sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );
    return [...actorOwn, ...branchOthers];
  };
  let hasAnyAvailableGap = false;
  for (const ing of recipe.ingredients) {
    const ingProd = db.products.find((p) => p.id === ing.ingredientId && !p.deletedAt);
    if (!ingProd) {
      hasAnyAvailableGap = true;
      continue;
    }
    const needed = Number((ing.quantity * count).toFixed(4));
    const allocPool = getAllocPool(ingProd.id);
    const allocAvail = Number(
      allocPool.reduce((s, a) => s + a.remainingQty, 0).toFixed(4)
    );
    if (allocPool.length === 0 || allocAvail <= 0 || allocAvail + 1e-4 < needed) {
      hasAnyAvailableGap = true;
      if (!params.manualOverride) {
        throw new Error(
          `Insufficient Available Raw Material for ${ingProd.name}: needs ${needed} ${ingProd.unit}, Available Raw Material ${allocAvail} ${ingProd.unit}. Request stock via Raw Materials or enable Manual Override.`
        );
      }
    }
  }
  const effectiveManualOverride = Boolean(params.manualOverride) && hasAnyAvailableGap;
  const ref = `PRD-${Date.now().toString().slice(-6)}`;
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const producedUnits = Number((recipe.outputYieldQty * count).toFixed(3));
  const deductions = [];
  const emptyRawMaterials = [];
  for (const ing of recipe.ingredients) {
    const ingProd = db.products.find((p) => p.id === ing.ingredientId && !p.deletedAt);
    if (!ingProd) continue;
    const categoryName = db.categories.find((c) => c.id === ingProd.categoryId)?.name || "Raw Material";
    const needed = Number((ing.quantity * count).toFixed(4));
    const allocPool = getAllocPool(ingProd.id);
    let remainingToCharge = needed;
    let deductedFromAlloc = 0;
    let primaryAlloc;
    for (let i = 0; i < allocPool.length && remainingToCharge > 0; i++) {
      const alloc = allocPool[i];
      const take = Math.min(alloc.remainingQty, remainingToCharge);
      if (take <= 0) continue;
      if (!primaryAlloc) primaryAlloc = alloc;
      alloc.usedQty = Number((alloc.usedQty + take).toFixed(4));
      alloc.usageHistory.unshift({
        saleId: ref,
        invoiceNumber: ref,
        finishedProductId: finished.id,
        finishedProductName: `${finished.name} (Prepared${effectiveManualOverride ? " \xB7 Manual Override" : ""})`,
        finishedQty: producedUnits,
        ingredientUsedQty: Number(take.toFixed(4)),
        createdAt: nowIso
      });
      recomputeAllocationVariance(alloc);
      deductedFromAlloc = Number((deductedFromAlloc + take).toFixed(4));
      remainingToCharge = Number((remainingToCharge - take).toFixed(4));
    }
    if (remainingToCharge > 1e-4) {
      emptyRawMaterials.push({
        ingredientId: ingProd.id,
        ingredientName: ingProd.name,
        neededQty: needed,
        availableQty: deductedFromAlloc,
        shortageQty: remainingToCharge,
        unit: ingProd.unit
      });
    }
    const totalApproved = Number(
      allocPool.reduce((s, a) => s + a.allocatedQty, 0).toFixed(4)
    );
    const totalUsed = Number(
      allocPool.reduce((s, a) => s + a.usedQty, 0).toFixed(4)
    );
    const totalRemaining = Number(
      allocPool.reduce((s, a) => s + a.remainingQty, 0).toFixed(4)
    );
    deductions.push({
      ingredientId: ingProd.id,
      ingredientName: ingProd.name,
      sku: ingProd.sku,
      barcode: ingProd.barcode,
      category: categoryName,
      allocationId: primaryAlloc?.id,
      allocationCode: primaryAlloc?.allocationCode,
      approvedQty: totalApproved,
      usedQty: totalUsed,
      remainingQty: totalRemaining,
      deductedFromAlloc,
      deductedFromBranch: 0,
      unit: ingProd.unit
    });
  }
  adjustProductStock({
    product: finished,
    branchId: targetBranch,
    delta: producedUnits,
    type: "PRODUCTION_IN",
    reason: effectiveManualOverride ? `Prepared ${producedUnits} ${recipe.outputUnit} from recipe ${recipe.name} (Manual Override)` : `Prepared ${producedUnits} ${recipe.outputUnit} from recipe ${recipe.name}`,
    reference: ref,
    actorId: params.actorId,
    actorName: params.actorName
  });
  const emptyIngredientNames = emptyRawMaterials.map((e) => e.ingredientName);
  const emptyListText = emptyIngredientNames.join(", ");
  const overrideWarning = effectiveManualOverride ? emptyListText ? `You prepared/produced ${finished.name} with empty Raw Material(s): ${emptyListText}` : `You prepared/produced ${finished.name} using Manual Override from empty Raw Materials` : void 0;
  const productionRecord = {
    id: uid("prd"),
    productionCode: ref,
    recipeId: recipe.id,
    recipeName: recipe.name,
    finishedProductId: finished.id,
    finishedProductName: finished.name,
    branchId: targetBranch,
    batchesProduced: Number(count.toFixed(4)),
    unitsProduced: producedUnits,
    outputUnit: recipe.outputUnit,
    manualOverride: effectiveManualOverride,
    emptyRawMaterials,
    warningMessage: overrideWarning,
    actorId: params.actorId,
    actorName: params.actorName,
    createdAt: nowIso
  };
  if (!Array.isArray(db.recipeProductions)) db.recipeProductions = [];
  db.recipeProductions.unshift(productionRecord);
  if (effectiveManualOverride && db.config?.notifications?.dashboardAlerts !== false) {
    const branchName = db.branches.find((b) => b.id === targetBranch && !b.deletedAt)?.name || targetBranch;
    const emptyDetailList = emptyRawMaterials.length > 0 ? ` (${emptyRawMaterials.map((e) => `${e.ingredientName}: avail ${e.availableQty}/${e.neededQty} ${e.unit}`).join(", ")})` : "";
    db.alerts.unshift({
      id: uid("alt"),
      type: "MANUAL_OVERRIDE_PRODUCTION",
      severity: "WARNING",
      title: `Manual Override Production: ${finished.name}${emptyListText ? ` (${emptyListText})` : ""}`,
      message: `You prepared/produced ${producedUnits} ${recipe.outputUnit} of ${finished.name} at ${branchName} (${ref}) using empty/short raw material(s): ${emptyListText || "Available Raw Material"}${emptyDetailList}. Main store stock was NOT deducted.`,
      productId: finished.id,
      branchId: targetBranch,
      isRead: false,
      createdAt: nowIso
    });
  }
  persist();
  return {
    reference: ref,
    producedUnits,
    overrideWarning,
    productionRecord,
    finishedProduct: {
      id: finished.id,
      name: finished.name,
      sku: finished.sku,
      barcode: finished.barcode,
      unit: finished.unit,
      branchStockAfter: finished.branchStocks?.[targetBranch] ?? 0
    },
    deductions
  };
}

// server/db/migrate.ts
function getDbFilePath() {
  return process.env.LOCAL_DB_FILE ? path.resolve(process.env.LOCAL_DB_FILE) : path.resolve(process.cwd(), "server", "data", "guansa_db.json");
}
function loadLocalJsonSnapshot() {
  const dbFile = getDbFilePath();
  if (!fs.existsSync(dbFile)) return null;
  try {
    return JSON.parse(fs.readFileSync(dbFile, "utf-8"));
  } catch {
    return null;
  }
}
async function runPostgresMigration(pool, optionsOrHydrate) {
  const options = typeof optionsOrHydrate === "function" ? { hydrateFn: optionsOrHydrate } : optionsOrHydrate || {};
  const hydrateFn = options.hydrateFn;
  await ensureRelationalSchema(pool);
  const [initialized2, alreadyPopulated] = await Promise.all([
    isDatabaseInitialized(pool),
    hasRelationalData(pool)
  ]);
  if (initialized2 || alreadyPopulated) {
    if (!initialized2) {
      await markDatabaseInitialized(pool, "existing-relational-tables");
    }
    const loaded = await loadDatabaseFromPostgres(pool);
    const hydrated = hydrateFn ? hydrateFn(loaded) : loaded;
    return { migrated: false, source: "relational-tables", db: hydrated };
  }
  if (options.allowLegacyJsonbMigration !== false) {
    const legacyState = await loadLegacyJsonbState(pool);
    if (legacyState) {
      const hydrated = hydrateFn ? hydrateFn(legacyState) : legacyState;
      consolidateActiveAllocations(hydrated);
      await syncDatabaseToPostgres(pool, hydrated, { fullReplace: false });
      await markDatabaseInitialized(pool, "legacy-jsonb");
      return { migrated: true, source: "legacy-jsonb", db: hydrated };
    }
  }
  if (options.allowLocalJsonMigration === true) {
    const localSnapshot = loadLocalJsonSnapshot();
    if (localSnapshot) {
      const hydrated = hydrateFn ? hydrateFn(localSnapshot) : localSnapshot;
      consolidateActiveAllocations(hydrated);
      await syncDatabaseToPostgres(pool, hydrated, { fullReplace: false });
      await markDatabaseInitialized(pool, "local-json");
      return { migrated: true, source: "local-json", db: hydrated };
    }
  }
  if (options.allowAutoSeed === true) {
    const seed = createSeedDatabase();
    const hydrated = hydrateFn ? hydrateFn(seed) : seed;
    await syncDatabaseToPostgres(pool, hydrated, { fullReplace: false });
    await markDatabaseInitialized(pool, "seed");
    return { migrated: true, source: "seed", db: hydrated };
  }
  const emptyLoaded = await loadDatabaseFromPostgres(pool);
  return { migrated: false, source: "empty-postgres", db: emptyLoaded };
}
async function runCli() {
  const dbUrl = getDatabaseUrl();
  if (!dbUrl || isPlaceholderDatabaseUrl(dbUrl)) {
    console.error("[Migrate] Valid DATABASE_URL is required in .env to run PostgreSQL migration.");
    process.exit(1);
  }
  const args = new Set(process.argv.slice(2));
  const allowLocalJsonMigration = args.has("--from-json") || isJsonMigrationAllowed();
  const allowAutoSeed = !args.has("--no-seed") && (args.has("--seed") || isAutoSeedAllowed() || true);
  const useSsl = dbUrl.includes("sslmode=") || dbUrl.includes("neon.tech") || process.env.PGSSLMODE === "require";
  const pool = new Pool({
    connectionString: dbUrl,
    ssl: useSsl ? { rejectUnauthorized: false } : void 0,
    max: 5,
    connectionTimeoutMillis: 1e4
  });
  try {
    console.log(`[Migrate] Connecting to ${sanitizePgTarget(dbUrl)}...`);
    await pool.query("SELECT 1");
    const result = await runPostgresMigration(pool, {
      allowLegacyJsonbMigration: true,
      allowLocalJsonMigration,
      allowAutoSeed
    });
    console.log(
      `[Migrate] Complete (source=${result.source}, migrated=${result.migrated}). Tables ready: ${result.db.users.length} users, ${result.db.roles.length} roles, ${result.db.categories.length} categories, ${result.db.products.length} products, ${result.db.purchases.length} purchases, ${result.db.sales.length} sales, ${result.db.auditLogs.length} audit logs.`
    );
  } finally {
    await pool.end();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli().catch((err) => {
    console.error("[Migrate] Failed:", err);
    process.exit(1);
  });
}

// server/db/store.ts
function getDataDir() {
  return path2.dirname(getDbFilePath2());
}
function getDbFilePath2() {
  return process.env.LOCAL_DB_FILE ? path2.resolve(process.env.LOCAL_DB_FILE) : path2.resolve(process.cwd(), "server", "data", "guansa_db.json");
}
var DatabaseUnavailableError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "DatabaseUnavailableError";
  }
};
var dbContextStorage = new AsyncLocalStorage();
var memoryDb = null;
var pgPool = null;
var activeBackend = isProductionEnv() || hasValidPostgresConfig() ? "postgres" : "local-json";
var postgresTarget = null;
var lastPostgresError = null;
var initialized = false;
var initPromise = null;
var writeQueue = Promise.resolve();
var writeLockChain = Promise.resolve();
async function acquireWriteLock() {
  let release;
  const next = new Promise((resolve) => {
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
function loadLocalJson() {
  const dbFile = getDbFilePath2();
  if (!fs2.existsSync(dbFile)) return null;
  try {
    const raw = fs2.readFileSync(dbFile, "utf-8");
    return JSON.parse(raw);
  } catch (err) {
    console.error("Failed to parse local JSON DB file:", err);
    return null;
  }
}
function writeLocalJson(db) {
  if (process.env.VERCEL || activeBackend !== "local-json") return;
  try {
    const dataDir = getDataDir();
    const dbFile = getDbFilePath2();
    if (!fs2.existsSync(dataDir)) {
      fs2.mkdirSync(dataDir, { recursive: true });
    }
    const tmpFile = `${dbFile}.tmp`;
    fs2.writeFileSync(tmpFile, JSON.stringify(db, null, 2), "utf-8");
    fs2.renameSync(tmpFile, dbFile);
  } catch (err) {
    console.warn("[DB] Could not write local JSON store:", err instanceof Error ? err.message : err);
  }
}
function enqueueOutsideRequestPostgresWrite(snapshot, options) {
  if (!pgPool || activeBackend !== "postgres") return;
  const poolRef = pgPool;
  const cloned = structuredClone(snapshot);
  const clonedBaseline = options?.baseline ? structuredClone(options.baseline) : void 0;
  writeQueue = writeQueue.then(async () => {
    const release = await acquireWriteLock();
    try {
      await syncDatabaseToPostgres(poolRef, cloned, {
        baseline: clonedBaseline,
        fullReplace: options?.fullReplace,
        auditPruneCutoff: options?.auditPruneCutoff
      });
      lastPostgresError = null;
    } finally {
      release();
    }
  }).catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    lastPostgresError = msg;
    console.error("[DB] PostgreSQL relational sync error:", msg);
  });
}
async function flushPostgresWrites() {
  const ctx = dbContextStorage.getStore();
  if (ctx && ctx.dirty && !ctx.committed) {
    await commitRequestContext(ctx);
  }
  await writeQueue;
}
function getStorageStatus() {
  const dbUrl = getDatabaseUrl();
  return {
    backend: activeBackend,
    postgresConfigured: Boolean(dbUrl) && !isPlaceholderDatabaseUrl(dbUrl),
    postgresConnected: activeBackend === "postgres" && Boolean(pgPool),
    postgresTarget,
    postgresError: lastPostgresError
  };
}
function hydrateDatabaseDefaults(db) {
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
    const mods = role.permissions.modules;
    if (!mods.requisitions) {
      if (role.id === "role-super-admin" || role.id === "role-admin" || role.id === "role-store-manager") {
        mods.requisitions = { view: true, create: true, update: true, delete: true, export: true };
      } else if (role.id === "role-inventory-officer") {
        mods.requisitions = { view: true, create: true, update: true, delete: false, export: true };
      } else if (role.id === "role-sales-manager" || role.id === "role-sales-person") {
        mods.requisitions = { view: true, create: true, update: false, delete: false, export: true };
      } else if (role.id === "role-cashier") {
        mods.requisitions = { view: true, create: true, update: false, delete: false, export: false };
      } else if (role.id === "role-auditor") {
        mods.requisitions = { view: true, create: false, update: false, delete: false, export: true };
      } else {
        const canSell = Boolean(mods.sales?.create);
        const canStock = Boolean(mods.inventory?.update);
        const canReport = Boolean(mods.reports?.view);
        mods.requisitions = {
          view: canSell || canStock || canReport,
          create: canSell || canStock,
          update: canStock,
          delete: false,
          export: canStock || canReport
        };
      }
    }
    if (role.permissions.special && role.permissions.special.viewAllStockAllocations === void 0) {
      role.permissions.special.viewAllStockAllocations = role.id === "role-super-admin" || role.id === "role-admin" || role.id === "role-store-manager" || role.id === "role-inventory-officer" || role.id === "role-sales-manager" || role.id === "role-auditor" || Boolean(mods.inventory?.update || mods.reports?.view);
    }
    if (role.permissions.special && role.permissions.special.manageApprovedRequisitions === void 0) {
      role.permissions.special.manageApprovedRequisitions = role.id === "role-super-admin" || role.name.toLowerCase() === "super admin";
    }
  }
  for (const user of db.users) {
    const userRole = db.roles.find((r) => r.id === user.roleId);
    const isSuper = user.roleId === "role-super-admin" || (userRole?.name || "").trim().toLowerCase() === "super admin";
    if (!user.branchAccessMode) {
      user.branchAccessMode = isSuper ? "ALL" : "SINGLE";
    }
    if (!Array.isArray(user.allowedBranchIds)) {
      user.allowedBranchIds = user.branchId ? [user.branchId] : [];
    }
  }
  if (db.config?.notifications) {
    const n = db.config.notifications;
    if (n.lowStockAlerts === void 0) n.lowStockAlerts = true;
    if (n.outOfStockAlerts === void 0) n.outOfStockAlerts = true;
    if (n.nearExpiryAlerts === void 0) n.nearExpiryAlerts = true;
    if (n.lossVarianceAlerts === void 0) n.lossVarianceAlerts = true;
    if (n.failedLoginAlerts === void 0) n.failedLoginAlerts = true;
    if (n.passwordExpiryAlerts === void 0) n.passwordExpiryAlerts = true;
    if (n.defaultReorderLevel === void 0) n.defaultReorderLevel = 10;
    if (n.highStockExpiryAlerts === void 0) n.highStockExpiryAlerts = true;
    if (n.highStockExpiryThreshold === void 0) n.highStockExpiryThreshold = 100;
    if (n.highStockExpiryIntervalDays === void 0) n.highStockExpiryIntervalDays = 2;
  }
  if (db.config?.theme && db.config.theme.primaryColor?.toUpperCase() === "#0787F5") {
    db.config.theme.primaryColor = "#2563EB";
  }
  if (db.config) {
    if (!db.config.sales) {
      db.config.sales = {
        defaultVatRate: 15,
        allowPosDiscount: true,
        maxDiscountPercent: 50,
        allowReturns: true,
        requireReturnReason: true,
        autoPrintReceipt: false
      };
    }
    if (!db.config.purchases) {
      db.config.purchases = {
        requireApprovalForGrn: true,
        defaultLeadTimeDays: 3,
        autoSyncRecipeCostOnGrn: true,
        allowPartialPrApproval: true
      };
    }
    if (!db.config.recipes) {
      db.config.recipes = {
        defaultMarkupPercent: 30,
        autoSuggestSellingPrice: true,
        allowManualOverrideAlert: true,
        defaultYieldUnit: "Portion"
      };
    }
  }
  const rawCatIds = /* @__PURE__ */ new Set(["cat-raw", "cat-vegetables", "cat-meat", "cat-dry-sweeteners"]);
  for (const cat of db.categories) {
    if (!cat.categoryType) {
      const isRaw = rawCatIds.has(cat.id) || /\b(raw|vegetable|meat|spice|sweetener|grain|flour|oil)\b/i.test(cat.name);
      cat.categoryType = isRaw ? "RAW_MATERIAL" : "PRODUCT";
    }
  }
  const recipeFinishedProductIds = new Set(
    db.recipes.filter((r) => !r.deletedAt).map((r) => r.finishedProductId)
  );
  for (const prod of db.products) {
    if (prod.allowDirectSale === void 0) {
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
          if (item.reorderLevel === void 0) item.reorderLevel = linked.reorderLevel;
          if (item.trackExpiry === void 0) item.trackExpiry = linked.trackExpiry;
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
          productId: pr.productId || void 0,
          materialName: pr.materialName,
          sku: pr.sku || void 0,
          categoryId: pr.categoryId || "",
          categoryName: cat?.name,
          unit: pr.unit || "kg",
          requestedQty: Number(pr.requestedQty ?? 0),
          accepted: pr.status === "ACCEPTED" || pr.status === "PURCHASED" ? true : void 0,
          acceptedQty: pr.status === "ACCEPTED" || pr.status === "PURCHASED" ? Number(pr.requestedQty ?? 0) : void 0,
          estimatedUnitPrice: pr.estimatedUnitPrice
        }
      ];
    } else {
      pr.items = pr.items.map((it, idx) => {
        const cat = db.categories.find((c) => c.id === it.categoryId);
        return {
          ...it,
          id: it.id || `${pr.id}-item-${idx}`,
          categoryName: it.categoryName || cat?.name
        };
      });
    }
    if (pr.acceptedTotalQty === void 0 && (pr.status === "ACCEPTED" || pr.status === "PURCHASED")) {
      pr.acceptedTotalQty = pr.items.filter((it) => it.accepted !== false).reduce((sum, it) => sum + Number(it.acceptedQty ?? it.requestedQty ?? 0), 0);
    }
  }
  for (const rec of db.recipes) {
    const batchCost = (rec.ingredients || []).reduce((sum, ing) => {
      const ingProd = db.products.find((p) => p.id === ing.ingredientId);
      return sum + (Number(ing.quantity) || 0) * (Number(ingProd?.costPrice) || 0);
    }, 0);
    const unitCost = rec.outputYieldQty > 0 ? batchCost / rec.outputYieldQty : 0;
    if (rec.calculatedBatchCost === void 0) {
      rec.calculatedBatchCost = Number(batchCost.toFixed(2));
    }
    if (rec.calculatedUnitCost === void 0) {
      rec.calculatedUnitCost = Number(unitCost.toFixed(2));
    }
    if (rec.sellingPrice === void 0) {
      const finished = db.products.find((p) => p.id === rec.finishedProductId);
      rec.sellingPrice = finished ? Number(finished.sellingPrice) : Number(unitCost.toFixed(2));
    }
  }
  return db;
}
async function initDb() {
  const dbUrl = getDatabaseUrl();
  const requirePostgres = isProductionEnv() || process.env.REQUIRE_POSTGRES === "true" || hasValidPostgresConfig() && process.env.FALLBACK_LOCAL_JSON !== "true";
  if (dbUrl) {
    postgresTarget = sanitizePgTarget(dbUrl);
    if (isPlaceholderDatabaseUrl(dbUrl)) {
      lastPostgresError = "DATABASE_URL in .env still uses a placeholder password. Replace it with your actual Neon PostgreSQL password.";
      console.warn(`[DB] ${lastPostgresError}`);
      if (isProductionEnv() || process.env.REQUIRE_POSTGRES === "true") {
        pgPool = null;
        activeBackend = "postgres";
        memoryDb = null;
        initialized = true;
        return { backend: "postgres", error: lastPostgresError };
      }
    } else {
      try {
        const useSsl = dbUrl.includes("sslmode=") || dbUrl.includes("neon.tech") || process.env.PGSSLMODE === "require";
        const pool = new Pool2({
          connectionString: dbUrl,
          ssl: useSsl ? { rejectUnauthorized: false } : void 0,
          max: 10,
          idleTimeoutMillis: 3e4,
          connectionTimeoutMillis: 8e3
        });
        await pool.query("SELECT 1");
        const migrationResult = await runPostgresMigration(pool, {
          hydrateFn: hydrateDatabaseDefaults,
          allowLegacyJsonbMigration: true,
          allowLocalJsonMigration: isJsonMigrationAllowed(),
          allowAutoSeed: isAutoSeedAllowed()
        });
        if (pgPool && pgPool !== pool) {
          await pgPool.end().catch(() => void 0);
        }
        pgPool = pool;
        activeBackend = "postgres";
        lastPostgresError = null;
        memoryDb = migrationResult.db;
        initialized = true;
        console.log(
          `[DB] Connected to PostgreSQL (${postgresTarget}) using normalized gm_* tables (source: ${migrationResult.source}, migrated: ${migrationResult.migrated}).`
        );
        return { backend: "postgres" };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lastPostgresError = msg;
        console.error(`[DB] Failed to connect to PostgreSQL (${postgresTarget}): ${msg}`);
        if (requirePostgres) {
          pgPool = null;
          activeBackend = "postgres";
          memoryDb = null;
          initialized = true;
          return { backend: "postgres", error: msg };
        }
      }
    }
  } else if (isProductionEnv() || process.env.REQUIRE_POSTGRES === "true") {
    lastPostgresError = "DATABASE_URL is not configured in production environment.";
    pgPool = null;
    activeBackend = "postgres";
    memoryDb = null;
    initialized = true;
    return { backend: "postgres", error: lastPostgresError };
  }
  activeBackend = "local-json";
  const existingLocal = loadLocalJson();
  if (existingLocal) {
    memoryDb = hydrateDatabaseDefaults(existingLocal);
  } else {
    memoryDb = hydrateDatabaseDefaults(createSeedDatabase());
    writeLocalJson(memoryDb);
  }
  initialized = true;
  return {
    backend: "local-json",
    error: lastPostgresError || void 0
  };
}
async function ensureDbInitialized() {
  if (initialized && (activeBackend === "local-json" || pgPool !== null)) {
    return { backend: activeBackend, error: lastPostgresError || void 0 };
  }
  if (!initPromise) {
    initPromise = initDb().finally(() => {
      initPromise = null;
    });
  }
  return initPromise;
}
async function commitRequestContext(ctx) {
  if (!ctx.dirty || ctx.committed) return;
  const doCommit = async () => {
    if (ctx.mode === "postgres" || activeBackend === "postgres" && pgPool) {
      if (!pgPool) {
        throw new DatabaseUnavailableError(
          lastPostgresError || "PostgreSQL connection is not available"
        );
      }
      await syncDatabaseToPostgres(pgPool, ctx.db, {
        baseline: ctx.baseline,
        fullReplace: ctx.fullReplace,
        auditPruneCutoff: ctx.auditPruneCutoff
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
    ctx.auditPruneCutoff = void 0;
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
async function runWithDbRequest(options, fn) {
  await ensureDbInitialized();
  let releaseLock = null;
  if (options.writable) {
    releaseLock = await acquireWriteLock();
  }
  try {
    let db;
    let mode;
    if (activeBackend === "postgres") {
      if (!pgPool) {
        throw new DatabaseUnavailableError(
          lastPostgresError || "PostgreSQL connection is not available"
        );
      }
      const loaded = await loadDatabaseFromPostgres(pgPool);
      db = hydrateDatabaseDefaults(loaded);
      memoryDb = db;
      mode = "postgres";
    } else {
      db = ensureLocalLoaded();
      mode = "local-json";
    }
    const ctx = {
      db,
      baseline: structuredClone(db),
      dirty: false,
      fullReplace: false,
      committed: false,
      mode,
      holdsWriteLock: Boolean(releaseLock)
    };
    return await dbContextStorage.run(ctx, () => fn(ctx));
  } finally {
    releaseLock?.();
  }
}
async function syncRequestContextAfterReconnect() {
  const ctx = dbContextStorage.getStore();
  if (!ctx) return;
  if (activeBackend === "postgres" && pgPool) {
    const loaded = await loadDatabaseFromPostgres(pgPool);
    const hydrated = hydrateDatabaseDefaults(loaded);
    ctx.db = hydrated;
    ctx.baseline = structuredClone(hydrated);
    ctx.mode = "postgres";
    ctx.dirty = false;
    ctx.committed = false;
    ctx.fullReplace = false;
    memoryDb = hydrated;
  }
}
function setAuditPruneCutoff(cutoffIso) {
  const ctx = dbContextStorage.getStore();
  if (ctx) {
    ctx.auditPruneCutoff = cutoffIso;
  }
}
function ensureLocalLoaded() {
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
function getDb() {
  const ctx = dbContextStorage.getStore();
  if (ctx) return ctx.db;
  if (activeBackend === "postgres") {
    if (!memoryDb) {
      throw new DatabaseUnavailableError(
        lastPostgresError || "PostgreSQL snapshot is unavailable outside request context"
      );
    }
    return memoryDb;
  }
  return ensureLocalLoaded();
}
function replaceDb(next) {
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
  enqueueOutsideRequestPostgresWrite(memoryDb, { fullReplace: true });
}
function persist() {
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
function uid(prefix) {
  return `${prefix}-${crypto2.randomUUID().slice(0, 8)}`;
}
function addAuditLog(params) {
  const db = getDb();
  const nextSeq = 1001 + db.auditLogs.length;
  const log = {
    id: uid("aud"),
    eventId: `EVT-${nextSeq}`,
    eventName: params.eventName,
    description: params.description,
    actorId: params.actorId,
    actorName: params.actorName,
    action: params.action,
    impactedEntity: params.impactedEntity,
    module: params.module,
    ipAddress: params.ipAddress || "127.0.0.1",
    deviceInfo: params.deviceInfo || "Workstation",
    browserInfo: params.browserInfo || "Web Client",
    location: params.location || "Addis Ababa, ET",
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  db.auditLogs.unshift(log);
  persist();
  return log;
}

// server/middleware/dbContext.ts
var MUTATING_METHODS = /* @__PURE__ */ new Set(["POST", "PUT", "PATCH", "DELETE"]);
function dbContextMiddleware(req, res, next) {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.setHeader("Surrogate-Control", "no-store");
  if (req.path === "/health") {
    void ensureDbInitialized().catch(() => void 0).finally(() => next());
    return;
  }
  const writable = MUTATING_METHODS.has(req.method.toUpperCase());
  void runWithDbRequest({ writable }, (ctx) => {
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      res.once("finish", done);
      res.once("close", done);
      res.once("error", done);
      const origJson = res.json.bind(res);
      const origSend = res.send.bind(res);
      let responseStarted = false;
      res.json = ((body) => {
        if (responseStarted) {
          return origJson(body);
        }
        responseStarted = true;
        if (!ctx.dirty || ctx.committed || res.statusCode >= 500) {
          return origJson(body);
        }
        commitRequestContext(ctx).then(() => {
          if (!res.headersSent) {
            origJson(body);
          } else {
            done();
          }
        }).catch((err) => {
          console.error("[DB] Commit failed before JSON response:", err);
          if (!res.headersSent) {
            res.status(500);
            origJson({ error: "Database persistence failed. Please retry." });
          } else {
            done();
          }
        });
        return res;
      });
      res.send = ((body) => {
        if (responseStarted) {
          return origSend(body);
        }
        responseStarted = true;
        if (!ctx.dirty || ctx.committed || res.statusCode >= 500) {
          return origSend(body);
        }
        commitRequestContext(ctx).then(() => {
          if (!res.headersSent) {
            origSend(body);
          } else {
            done();
          }
        }).catch((err) => {
          console.error("[DB] Commit failed before response send:", err);
          if (!res.headersSent) {
            res.status(500);
            origJson({ error: "Database persistence failed. Please retry." });
          } else {
            done();
          }
        });
        return res;
      });
      next();
    });
  }).catch((err) => {
    if (res.headersSent) return;
    if (err instanceof DatabaseUnavailableError) {
      res.status(503).json({ error: err.message });
      return;
    }
    console.error("[API] Database request initialization error:", err);
    res.status(500).json({ error: "Database connection error" });
  });
}

// server/routes/index.ts
import { Router as Router10 } from "express";

// server/routes/admin.routes.ts
import dotenv from "dotenv";
import { Router as Router2 } from "express";
import fs3 from "fs";
import nodemailer from "nodemailer";
import path3 from "path";

// src/lib/alertAccess.ts
function isAlertVisibleForPermissions(alertType, perms) {
  if (!perms) return false;
  const mods = perms.modules;
  const special = perms.special;
  switch (alertType) {
    case "FAILED_LOGIN":
    case "PASSWORD_EXPIRY":
      return Boolean(
        mods?.users?.view || special?.manageUsers || special?.resetPassword
      );
    case "VARIANCE_LOSS":
      return Boolean(
        mods?.requisitions?.view || mods?.reports?.view || special?.viewAllStockAllocations
      );
    case "MANUAL_OVERRIDE_PRODUCTION":
      return Boolean(
        mods?.recipes?.view || mods?.inventory?.view || mods?.alerts?.update
      );
    case "LOW_STOCK":
    case "OUT_OF_STOCK":
    case "REORDER_TRIGGER":
    case "NEAR_EXPIRY":
    case "HIGH_STOCK_EXPIRY_WARNING":
      return Boolean(
        mods?.inventory?.view || mods?.products?.view || mods?.purchases?.view || mods?.alerts?.update
      );
    default:
      return true;
  }
}

// server/middleware/auth.ts
import jwt from "jsonwebtoken";
function signJwt(payload, expiresInHours = 12) {
  return jwt.sign(payload, getJwtSecret(), {
    expiresIn: `${expiresInHours}h`
  });
}
function verifyJwt(token) {
  return jwt.verify(token, getJwtSecret());
}
function parseClientMeta(req) {
  const fwd = req.headers["x-forwarded-for"];
  const ipAddress = typeof fwd === "string" ? fwd.split(",")[0].trim() : req.socket.remoteAddress || "127.0.0.1";
  const ua = req.headers["user-agent"] || "Unknown Browser";
  let browserInfo = "Web Client";
  if (ua.includes("Edg/")) browserInfo = "Microsoft Edge";
  else if (ua.includes("Chrome/")) browserInfo = "Google Chrome";
  else if (ua.includes("Firefox/")) browserInfo = "Mozilla Firefox";
  else if (ua.includes("Safari/") && !ua.includes("Chrome/"))
    browserInfo = "Apple Safari";
  let deviceInfo = "Desktop Workstation";
  if (/Mobile|Android|iPhone/i.test(ua)) deviceInfo = "Mobile Device";
  else if (/iPad|Tablet/i.test(ua)) deviceInfo = "Tablet Device";
  return {
    ipAddress,
    browserInfo,
    deviceInfo,
    location: "Addis Ababa, ET"
  };
}
function requireAuth(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  const token = header.slice(7);
  try {
    const decoded = verifyJwt(token);
    if (decoded.type !== "session") {
      res.status(401).json({ error: "OTP verification required" });
      return;
    }
    const db = getDb();
    const user = db.users.find((u) => u.id === decoded.userId && !u.deletedAt);
    if (!user) {
      res.status(401).json({ error: "User account not found" });
      return;
    }
    if (user.status !== "ACTIVE") {
      res.status(403).json({ error: `Account is ${user.status.toLowerCase()}` });
      return;
    }
    const role = db.roles.find((r) => r.id === user.roleId && !r.deletedAt);
    if (!role) {
      res.status(403).json({ error: "Assigned role is unavailable" });
      return;
    }
    const branch = db.branches.find((b) => b.id === user.branchId && !b.deletedAt);
    const isSuper = user.roleId === "role-super-admin" || role.name.trim().toLowerCase() === "super admin";
    const effectiveMode = isSuper ? "ALL" : user.branchAccessMode || "SINGLE";
    const { passwordHash: _hidden, ...safeUser } = user;
    const enriched = {
      ...safeUser,
      branchAccessMode: effectiveMode,
      roleName: role.name,
      branchName: branch?.name || "All Branches",
      permissions: role.permissions
    };
    enriched.allowedBranchIds = getUserAllowedBranchIds(enriched, db);
    req.authUser = enriched;
    req.authPermissions = role.permissions;
    next();
  } catch {
    res.status(401).json({ error: "Session expired or invalid token" });
  }
}
function requirePermission(moduleKey, action) {
  return (req, res, next) => {
    const perms = req.authPermissions;
    if (!perms || !perms.modules[moduleKey]?.[action]) {
      res.status(403).json({
        error: `Access denied: missing ${moduleKey}.${action} permission`
      });
      return;
    }
    next();
  };
}
function isSuperAdminUser(req) {
  const user = req.authUser;
  if (!user) return false;
  return user.roleId === "role-super-admin" || (user.roleName || "").trim().toLowerCase() === "super admin";
}
function hasApprovedRequisitionPrivilege(req) {
  return isSuperAdminUser(req) || Boolean(req.authPermissions?.special?.manageApprovedRequisitions);
}
function requireApprovedRequisitionPrivilege(req, res, next) {
  if (!hasApprovedRequisitionPrivilege(req)) {
    res.status(403).json({
      error: 'Access denied: Super Admin or "Reverse & Edit Approved Stock Requests" privilege required'
    });
    return;
  }
  next();
}
function hasAllBranchAccess(user, db) {
  const roleName = user.roleName || db?.roles.find((r) => r.id === user.roleId && !r.deletedAt)?.name || "";
  const isSuper = user.roleId === "role-super-admin" || roleName.trim().toLowerCase() === "super admin";
  return isSuper || user.branchAccessMode === "ALL";
}
function getUserAllowedBranchIds(user, db) {
  const activeBranchIds = db.branches.filter((b) => !b.deletedAt).map((b) => b.id);
  if (hasAllBranchAccess(user, db)) {
    return activeBranchIds;
  }
  if (user.branchAccessMode === "SELECTED") {
    const allowed = /* @__PURE__ */ new Set();
    if (user.branchId && activeBranchIds.includes(user.branchId)) {
      allowed.add(user.branchId);
    }
    for (const id of user.allowedBranchIds || []) {
      if (activeBranchIds.includes(id)) {
        allowed.add(id);
      }
    }
    if (allowed.size > 0) {
      return Array.from(allowed);
    }
  }
  if (user.branchId && activeBranchIds.includes(user.branchId)) {
    return [user.branchId];
  }
  return activeBranchIds.slice(0, 1);
}
function hasBranchAccess(req, branchId) {
  const user = req.authUser;
  if (!user) return false;
  const db = getDb();
  if (hasAllBranchAccess(user, db)) return true;
  return getUserAllowedBranchIds(user, db).includes(branchId);
}
function assertBranchAccess(req, res, branchId) {
  if (hasBranchAccess(req, branchId)) return true;
  res.status(403).json({
    error: "Access denied: you are restricted to your assigned branch(es) and cannot operate on another branch."
  });
  return false;
}

// server/routes/system.routes.ts
import { Router } from "express";

// src/lib/productCodeUtils.ts
function normalizeSku(value) {
  return String(value ?? "").trim().toUpperCase();
}
function normalizeBarcode(value) {
  return String(value ?? "").trim().toUpperCase();
}
function computeEan13CheckDigit(digits12) {
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = Number(digits12[i] || 0);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  return String((10 - sum % 10) % 10);
}
function findDuplicateProductBySku(products, sku, excludeProductId) {
  const normalized = normalizeSku(sku);
  if (!normalized) return void 0;
  return products.find(
    (p) => !p.deletedAt && p.id !== excludeProductId && normalizeSku(p.sku) === normalized
  );
}
function findDuplicateProductByBarcode(products, barcode, excludeProductId) {
  const normalized = normalizeBarcode(barcode);
  if (!normalized) return void 0;
  return products.find(
    (p) => !p.deletedAt && p.id !== excludeProductId && normalizeBarcode(p.barcode) === normalized
  );
}
function suggestNextUniqueSku(products, extraUsedSkus, excludeProductId) {
  const used = /* @__PURE__ */ new Set();
  let maxSeq = 0;
  const inspectSku = (raw) => {
    const norm = normalizeSku(raw);
    if (!norm) return;
    used.add(norm);
    const match = norm.match(/^(?:GM-|.*-)(\d+)$/);
    if (match) {
      const seq = Number.parseInt(match[1], 10);
      if (Number.isFinite(seq) && seq > maxSeq && seq < 1e6) {
        maxSeq = seq;
      }
    }
  };
  for (const p of products) {
    if (p.deletedAt || p.id === excludeProductId) continue;
    inspectSku(p.sku);
  }
  if (extraUsedSkus) {
    for (const s of extraUsedSkus) {
      inspectSku(s);
    }
  }
  let nextNum = maxSeq + 1;
  while (true) {
    const candidate = `GM-${String(nextNum).padStart(4, "0")}`;
    if (!used.has(candidate)) {
      return candidate;
    }
    nextNum++;
  }
}
function suggestNextUniqueBarcode(products, extraUsedBarcodes, excludeProductId) {
  const used = /* @__PURE__ */ new Set();
  let maxSeq = 1e3;
  const inspectBarcode = (raw) => {
    const norm = normalizeBarcode(raw);
    if (!norm) return;
    used.add(norm);
    const eanMatch = norm.match(/^2001(\d{8})\d?$/);
    if (eanMatch) {
      const seq = Number.parseInt(eanMatch[1], 10);
      if (Number.isFinite(seq) && seq > maxSeq && seq < 99999999) {
        maxSeq = seq;
      }
    }
  };
  for (const p of products) {
    if (p.deletedAt || p.id === excludeProductId) continue;
    inspectBarcode(p.barcode);
  }
  if (extraUsedBarcodes) {
    for (const b of extraUsedBarcodes) {
      inspectBarcode(b);
    }
  }
  let nextNum = maxSeq + 1;
  while (true) {
    const base12 = `2001${String(nextNum).padStart(8, "0")}`;
    const candidate = `${base12}${computeEan13CheckDigit(base12)}`;
    if (!used.has(candidate) && !used.has(base12)) {
      return candidate;
    }
    nextNum++;
  }
}

// server/services/transactionService.ts
var SAFE_ATTACHMENT_RE = /^data:(image\/(png|jpeg|jpg|gif|webp)|application\/pdf|text\/plain|text\/csv|application\/msword|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document|application\/vnd\.ms-excel|application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet);base64,[A-Za-z0-9+/=]+$/i;
function validateAttachmentDataUrl(dataUrl) {
  if (!dataUrl) return void 0;
  const trimmed = String(dataUrl).trim();
  if (!trimmed) return void 0;
  if (trimmed.length > 36e5) {
    throw new Error("Attached document is too large (max ~2.5 MB)");
  }
  if (!SAFE_ATTACHMENT_RE.test(trimmed)) {
    throw new Error(
      "Unsupported attachment type. Allowed: PDF, Word (.doc/.docx), Excel (.xls/.xlsx), CSV, TXT, PNG, JPG, GIF, or WEBP."
    );
  }
  return trimmed;
}
function findActiveRecipeForBranch(productId, branchId) {
  const db = getDb();
  const candidates = db.recipes.filter(
    (r) => r.finishedProductId === productId && r.isActive && !r.deletedAt
  );
  const branchSpecific = candidates.find(
    (r) => Array.isArray(r.branchIds) && r.branchIds.length > 0 && r.branchIds.includes(branchId)
  );
  if (branchSpecific) return branchSpecific;
  return candidates.find((r) => !r.branchIds || r.branchIds.length === 0);
}
function normalizeAndValidatePurchaseItem(item) {
  const db = getDb();
  const linkedProd = item.productId ? db.products.find((p) => p.id === item.productId && !p.deletedAt) : void 0;
  const materialName = String(item.materialName || linkedProd?.name || "").trim();
  if (!materialName) {
    throw new Error("Purchase Material Name is required for every line item");
  }
  const categoryId = String(item.categoryId || linkedProd?.categoryId || "").trim();
  const category = db.categories.find((c) => c.id === categoryId && !c.deletedAt);
  if (!category) {
    throw new Error(`Valid category is required for "${materialName}"`);
  }
  const qty = Number(item.quantity);
  const cost = Number(item.unitCost);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error(`Purchase quantity must be greater than 0 for "${materialName}"`);
  }
  if (!Number.isFinite(cost) || cost < 0) {
    throw new Error(`Unit cost cannot be negative for "${materialName}"`);
  }
  const unit = String(item.unit || linkedProd?.unit || "KG").trim() || "KG";
  const cleanSku = item.sku ? normalizeSku(item.sku) : linkedProd?.sku || void 0;
  const cleanBarcode = item.barcode ? normalizeBarcode(item.barcode) : linkedProd?.barcode || void 0;
  const defaultReorder = db.config?.notifications?.defaultReorderLevel ?? 10;
  const reorderLevel = item.reorderLevel !== void 0 && item.reorderLevel !== null && Number.isFinite(Number(item.reorderLevel)) ? Math.max(0, Number(item.reorderLevel)) : linkedProd?.reorderLevel ?? defaultReorder;
  return {
    productId: linkedProd?.id || void 0,
    materialName,
    categoryId: category.id,
    categoryName: category.name,
    sku: cleanSku || void 0,
    barcode: cleanBarcode || void 0,
    unit,
    variant: String(item.variant ?? linkedProd?.variant ?? "").trim(),
    reorderLevel,
    trackExpiry: Boolean(item.trackExpiry ?? linkedProd?.trackExpiry ?? Boolean(item.expiryDate)),
    quantity: Number(qty.toFixed(4)),
    receivedQuantity: item.receivedQuantity !== void 0 && item.receivedQuantity !== null && Number.isFinite(Number(item.receivedQuantity)) ? Math.max(0, Number(Number(item.receivedQuantity).toFixed(4))) : 0,
    unitCost: Number(cost.toFixed(2)),
    batchNumber: item.batchNumber ? String(item.batchNumber).trim() : void 0,
    expiryDate: item.expiryDate || null
  };
}
function resolveOrCreateProductForPurchaseItem(item, nowIso) {
  const db = getDb();
  let product = item.productId ? db.products.find((p) => p.id === item.productId && !p.deletedAt) : void 0;
  const targetName = String(item.materialName || "").trim();
  const normalizedTargetName = targetName.toLowerCase();
  if (!product && item.sku) {
    const bySku = findDuplicateProductBySku(db.products, item.sku);
    if (bySku && (!targetName || bySku.name.trim().toLowerCase() === normalizedTargetName)) {
      product = bySku;
    }
  }
  if (!product && targetName) {
    product = db.products.find(
      (p) => !p.deletedAt && p.name.trim().toLowerCase() === normalizedTargetName && (!item.categoryId || p.categoryId === item.categoryId) && !p.isFinishedGood
    );
  }
  if (!product) {
    const requestedSku = item.sku ? normalizeSku(item.sku) : "";
    const assignedSku = requestedSku && !findDuplicateProductBySku(db.products, requestedSku) ? requestedSku : suggestNextUniqueSku(db.products);
    const requestedBarcode = item.barcode ? normalizeBarcode(item.barcode) : "";
    const assignedBarcode = requestedBarcode && !findDuplicateProductByBarcode(db.products, requestedBarcode) ? requestedBarcode : suggestNextUniqueBarcode(db.products);
    const categoryId = item.categoryId || db.categories.find((c) => !c.deletedAt)?.id || "cat-raw";
    product = {
      id: uid("prod"),
      name: targetName || "Purchased Raw Material",
      sku: assignedSku,
      barcode: assignedBarcode,
      categoryId,
      unit: item.unit || "KG",
      variant: item.variant || "",
      costPrice: Number(item.unitCost || 0),
      sellingPrice: Number(item.unitCost || 0),
      reorderLevel: item.reorderLevel ?? db.config?.notifications?.defaultReorderLevel ?? 10,
      currentQty: 0,
      branchStocks: {},
      trackExpiry: Boolean(item.trackExpiry || item.expiryDate),
      isFinishedGood: false,
      allowDirectSale: false,
      status: "ACTIVE",
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null
    };
    db.products.unshift(product);
  } else {
    product.costPrice = Number(item.unitCost || 0);
    if (item.categoryId && !product.categoryId) product.categoryId = item.categoryId;
    if (item.unit && !product.unit) product.unit = item.unit;
    if (item.trackExpiry) product.trackExpiry = true;
    product.updatedAt = nowIso;
  }
  item.productId = product.id;
  item.sku = product.sku;
  item.barcode = product.barcode;
  item.materialName = item.materialName || product.name;
  item.categoryId = item.categoryId || product.categoryId;
  item.categoryName = db.categories.find((c) => c.id === item.categoryId)?.name || item.categoryName;
  item.unit = item.unit || product.unit;
  return product;
}
function syncRecipesUsingIngredients(ingredientIds, nowIso) {
  if (ingredientIds.size === 0) return;
  const db = getDb();
  for (const rec of db.recipes) {
    if (rec.deletedAt) continue;
    const usesChanged = rec.ingredients.some((ing) => ingredientIds.has(ing.ingredientId));
    if (!usesChanged) continue;
    const batchCost = rec.ingredients.reduce((sum, ing) => {
      const ingProd = db.products.find((p) => p.id === ing.ingredientId && !p.deletedAt);
      return sum + (Number(ing.quantity) || 0) * (Number(ingProd?.costPrice) || 0);
    }, 0);
    const unitCost = rec.outputYieldQty > 0 ? batchCost / rec.outputYieldQty : 0;
    rec.calculatedBatchCost = Number(batchCost.toFixed(2));
    rec.calculatedUnitCost = Number(unitCost.toFixed(2));
    rec.updatedAt = nowIso;
    const finished = db.products.find((p) => p.id === rec.finishedProductId && !p.deletedAt);
    if (finished) {
      finished.costPrice = Number(unitCost.toFixed(2));
      finished.updatedAt = nowIso;
    }
  }
}
function computeSaleTotals(params) {
  const subtotal = Number(params.subtotal.toFixed(2));
  const discountType = params.discountType === "PERCENTAGE" || params.discountType === "FIXED" ? params.discountType : "FIXED";
  const rawVal = params.discountValue !== void 0 && params.discountValue !== null ? Number(params.discountValue) : Number(params.legacyDiscount || 0);
  if (!Number.isFinite(rawVal) || rawVal < 0) {
    throw new Error("Discount value cannot be negative");
  }
  let discountAmount = 0;
  if (discountType === "PERCENTAGE") {
    if (rawVal > 100) {
      throw new Error("Percentage discount cannot exceed 100%");
    }
    discountAmount = Number((subtotal * (rawVal / 100)).toFixed(2));
  } else {
    if (rawVal > subtotal) {
      throw new Error(
        `Fixed discount (${rawVal.toLocaleString()} ETB) cannot exceed order subtotal (${subtotal.toLocaleString()} ETB)`
      );
    }
    discountAmount = Number(rawVal.toFixed(2));
  }
  const netSubtotal = Math.max(0, Number((subtotal - discountAmount).toFixed(2)));
  const tax = Number((netSubtotal * (params.taxRate ?? 0.15)).toFixed(2));
  const totalAmount = Number((netSubtotal + tax).toFixed(2));
  return {
    discountType,
    discountValue: Number(rawVal.toFixed(2)),
    discountAmount,
    netSubtotal,
    tax,
    totalAmount
  };
}
function createPurchaseRecord(params) {
  const db = getDb();
  const normalizedItems = params.items.map(normalizeAndValidatePurchaseItem);
  const safeAttachmentUrl = validateAttachmentDataUrl(params.attachmentDataUrl);
  const totalAmount = normalizedItems.reduce(
    (sum, item) => sum + Number(item.quantity) * Number(item.unitCost),
    0
  );
  const linkedPr = params.purchaseRequestId ? (db.purchaseRequests || []).find(
    (r) => r.id === params.purchaseRequestId && !r.deletedAt
  ) : void 0;
  if (params.purchaseRequestId && !linkedPr) {
    throw new Error("Linked Purchase Request was not found");
  }
  if (linkedPr && linkedPr.status !== "ACCEPTED") {
    throw new Error(
      `Purchase Request ${linkedPr.requestCode} must be ACCEPTED before recording a purchase (current status: ${linkedPr.status})`
    );
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const purchase = {
    id: uid("pur"),
    grnNumber: params.grnNumber,
    supplierName: params.supplierName,
    branchId: params.branchId,
    items: normalizedItems,
    totalAmount: Number(totalAmount.toFixed(2)),
    status: params.asDraft ? "DRAFT" : "PENDING_VERIFICATION",
    purchaseDate: params.purchaseDate || nowIso,
    purchaseRequestId: linkedPr?.id,
    purchaseRequestCode: linkedPr?.requestCode,
    purchaseRequestOrderedBy: linkedPr?.requestedByName || params.purchaseRequestOrderedBy,
    notes: params.notes,
    attachmentName: params.attachmentName,
    attachmentDataUrl: safeAttachmentUrl,
    createdBy: params.actorName,
    createdAt: nowIso,
    deletedAt: null
  };
  if (linkedPr) {
    linkedPr.status = "PURCHASED";
    linkedPr.linkedPurchaseId = purchase.id;
    linkedPr.linkedGrnNumber = purchase.grnNumber;
    linkedPr.purchasedById = params.actorId;
    linkedPr.purchasedByName = params.actorName;
    linkedPr.purchasedAt = nowIso;
  }
  db.purchases.unshift(purchase);
  persist();
  return purchase;
}
function submitDraftPurchase(purchaseId) {
  const db = getDb();
  const pur = db.purchases.find((p) => p.id === purchaseId && !p.deletedAt);
  if (!pur) throw new Error("Purchase record not found");
  if (pur.status !== "DRAFT" && pur.status !== "REJECTED") {
    throw new Error(`Cannot submit purchase in ${pur.status} status`);
  }
  pur.status = "PENDING_VERIFICATION";
  pur.rejectedBy = void 0;
  pur.rejectedById = void 0;
  pur.rejectedAt = void 0;
  pur.rejectionReason = void 0;
  persist();
  return pur;
}
function verifyPurchaseRecord(params) {
  const db = getDb();
  const pur = db.purchases.find((p) => p.id === params.purchaseId && !p.deletedAt);
  if (!pur) throw new Error("Purchase record not found");
  if (pur.status !== "PENDING_VERIFICATION") {
    throw new Error(`Only Pending Verification purchases can be verified (current: ${pur.status})`);
  }
  pur.status = "VERIFIED";
  pur.verifiedById = params.actorId;
  pur.verifiedBy = params.actorName;
  pur.verifiedAt = (/* @__PURE__ */ new Date()).toISOString();
  persist();
  return pur;
}
function rejectPurchaseRecord(params) {
  const db = getDb();
  const pur = db.purchases.find((p) => p.id === params.purchaseId && !p.deletedAt);
  if (!pur) throw new Error("Purchase record not found");
  if (pur.status !== "PENDING_VERIFICATION" && pur.status !== "VERIFIED") {
    throw new Error(`Cannot reject purchase in ${pur.status} status`);
  }
  const cleanReason = String(params.reason || "").trim();
  if (!cleanReason) {
    throw new Error("Rejection reason is required");
  }
  pur.status = "REJECTED";
  pur.rejectedById = params.actorId;
  pur.rejectedBy = params.actorName;
  pur.rejectedAt = (/* @__PURE__ */ new Date()).toISOString();
  pur.rejectionReason = cleanReason;
  persist();
  return pur;
}
function confirmPurchaseReceipt(params) {
  const db = getDb();
  const pur = db.purchases.find((p) => p.id === params.purchaseId && !p.deletedAt);
  if (!pur) throw new Error("Purchase record not found");
  if (pur.status === "RECEIVED") {
    throw new Error("This purchase receipt has already been fully received into inventory");
  }
  if (pur.status === "REJECTED" || pur.status === "DRAFT") {
    throw new Error(`Cannot confirm stock receipt from ${pur.status} status`);
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const touchedIngredientIds = /* @__PURE__ */ new Set();
  const hasExplicitSelection = Array.isArray(params.acceptedItems) && params.acceptedItems.length > 0;
  let receivedLinesCount = 0;
  for (let idx = 0; idx < pur.items.length; idx++) {
    const item = pur.items[idx];
    const orderedQty = Number(item.quantity || 0);
    const prevReceived = Number(item.receivedQuantity ?? 0);
    const remainingQty = Math.max(0, Number((orderedQty - prevReceived).toFixed(4)));
    if (remainingQty <= 0) continue;
    let acceptNow = 0;
    if (!hasExplicitSelection) {
      acceptNow = remainingQty;
    } else {
      const match = params.acceptedItems.find((c) => c.index === idx) || params.acceptedItems.find(
        (c) => c.productId && item.productId && c.productId === item.productId || c.materialName && item.materialName && c.materialName.trim().toLowerCase() === item.materialName.trim().toLowerCase()
      );
      if (match && match.accepted !== false) {
        const rawQty = match.receiveQty !== void 0 && match.receiveQty !== null ? Number(match.receiveQty) : remainingQty;
        if (!Number.isFinite(rawQty) || rawQty < 0) {
          throw new Error(
            `Invalid accepted quantity for "${item.materialName || item.productId || "material"}"`
          );
        }
        if (rawQty > remainingQty + 1e-4) {
          throw new Error(
            `Accepted quantity (${rawQty}) for "${item.materialName || item.productId || "material"}" exceeds remaining unreceived quantity (${remainingQty})`
          );
        }
        acceptNow = Number(Math.min(remainingQty, rawQty).toFixed(4));
      }
    }
    if (acceptNow <= 0) continue;
    receivedLinesCount += 1;
    const product = resolveOrCreateProductForPurchaseItem(item, nowIso);
    touchedIngredientIds.add(product.id);
    adjustProductStock({
      product,
      branchId: pur.branchId,
      delta: acceptNow,
      type: "PURCHASE_RECEIVE",
      reason: acceptNow < orderedQty ? `Partially received (${acceptNow}/${orderedQty}) purchase from ${pur.supplierName}` : `Verified & received purchase from ${pur.supplierName}`,
      reference: pur.grnNumber,
      batchNumber: item.batchNumber,
      actorId: params.actorId,
      actorName: params.actorName
    });
    if (item.batchNumber || item.expiryDate) {
      db.batches.unshift({
        id: uid("batch"),
        productId: product.id,
        branchId: pur.branchId,
        batchNumber: item.batchNumber || `BCH-${Date.now().toString().slice(-6)}`,
        quantity: acceptNow,
        unitCost: item.unitCost,
        receivedAt: nowIso,
        expiryDate: item.expiryDate || null,
        deletedAt: null
      });
    }
    item.receivedQuantity = Number((prevReceived + acceptNow).toFixed(4));
  }
  if (receivedLinesCount === 0) {
    throw new Error("Select at least one material line with a positive quantity to receive into stock");
  }
  syncRecipesUsingIngredients(touchedIngredientIds, nowIso);
  evaluateExpiryAndOverstockAlerts();
  if (!pur.verifiedBy) {
    pur.verifiedById = params.actorId;
    pur.verifiedBy = params.actorName;
    pur.verifiedAt = nowIso;
  }
  const allCompleted = pur.items.every(
    (it) => Number(it.receivedQuantity ?? 0) + 1e-4 >= Number(it.quantity || 0)
  );
  pur.status = allCompleted ? "RECEIVED" : "PARTIALLY_RECEIVED";
  pur.confirmedById = params.actorId;
  pur.confirmedBy = params.actorName;
  pur.confirmedAt = nowIso;
  persist();
  return pur;
}
function updatePurchaseReceipt(params) {
  const db = getDb();
  const pur = db.purchases.find((p) => p.id === params.purchaseId && !p.deletedAt);
  if (!pur) throw new Error("Purchase record not found");
  const safeAttachmentUrl = params.attachmentDataUrl !== void 0 ? validateAttachmentDataUrl(params.attachmentDataUrl) : void 0;
  const normalizedItems = params.items.map(normalizeAndValidatePurchaseItem);
  const prev = {
    supplierName: pur.supplierName,
    branchId: pur.branchId,
    totalAmount: pur.totalAmount,
    notes: pur.notes,
    itemsCount: pur.items.length,
    status: pur.status
  };
  let totalAmount = 0;
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const touchedIngredientIds = /* @__PURE__ */ new Set();
  if (pur.status === "RECEIVED" || pur.status === "PARTIALLY_RECEIVED") {
    const wasFullyReceived = pur.status === "RECEIVED";
    for (const oldItem of pur.items) {
      const prevRecQty = wasFullyReceived ? Number(oldItem.receivedQuantity ?? oldItem.quantity) : Number(oldItem.receivedQuantity ?? 0);
      if (prevRecQty <= 0) continue;
      const product = db.products.find((p) => p.id === oldItem.productId && !p.deletedAt);
      if (!product) continue;
      adjustProductStock({
        product,
        branchId: pur.branchId,
        delta: -prevRecQty,
        type: "ADJUSTMENT",
        reason: `Reversal for purchase edit (${pur.grnNumber})`,
        reference: pur.grnNumber,
        batchNumber: oldItem.batchNumber,
        actorId: params.actorId,
        actorName: params.actorName
      });
      if (oldItem.batchNumber) {
        const existingBatch = db.batches.find(
          (b) => !b.deletedAt && b.productId === oldItem.productId && b.branchId === pur.branchId && b.batchNumber === oldItem.batchNumber
        );
        if (existingBatch) {
          existingBatch.quantity = Math.max(
            0,
            Number((existingBatch.quantity - prevRecQty).toFixed(4))
          );
        }
      }
    }
    if (wasFullyReceived) {
      for (const item of normalizedItems) {
        const product = resolveOrCreateProductForPurchaseItem(item, nowIso);
        touchedIngredientIds.add(product.id);
        totalAmount += item.quantity * item.unitCost;
        item.receivedQuantity = item.quantity;
        adjustProductStock({
          product,
          branchId: params.branchId,
          delta: item.quantity,
          type: "PURCHASE_RECEIVE",
          reason: `Edited purchase from ${params.supplierName} (${pur.grnNumber})`,
          reference: pur.grnNumber,
          batchNumber: item.batchNumber,
          actorId: params.actorId,
          actorName: params.actorName
        });
        if (item.batchNumber || item.expiryDate) {
          const existingBatch = item.batchNumber ? db.batches.find(
            (b) => !b.deletedAt && b.productId === product.id && b.branchId === params.branchId && b.batchNumber === item.batchNumber
          ) : void 0;
          if (existingBatch) {
            existingBatch.quantity = Number((existingBatch.quantity + item.quantity).toFixed(4));
            existingBatch.unitCost = item.unitCost;
            if (item.expiryDate !== void 0) {
              existingBatch.expiryDate = item.expiryDate || null;
            }
          } else {
            db.batches.unshift({
              id: uid("batch"),
              productId: product.id,
              branchId: params.branchId,
              batchNumber: item.batchNumber || `BCH-${Date.now().toString().slice(-6)}`,
              quantity: item.quantity,
              unitCost: item.unitCost,
              receivedAt: nowIso,
              expiryDate: item.expiryDate || null,
              deletedAt: null
            });
          }
        }
      }
    } else {
      for (const item of normalizedItems) {
        totalAmount += Number(item.quantity) * Number(item.unitCost);
        item.receivedQuantity = 0;
      }
      pur.status = "PENDING_VERIFICATION";
      pur.verifiedBy = void 0;
      pur.verifiedById = void 0;
      pur.verifiedAt = void 0;
      pur.confirmedBy = void 0;
      pur.confirmedById = void 0;
      pur.confirmedAt = void 0;
    }
    syncRecipesUsingIngredients(touchedIngredientIds, nowIso);
  } else {
    for (const item of normalizedItems) {
      totalAmount += Number(item.quantity) * Number(item.unitCost);
    }
    if (pur.status === "VERIFIED" || pur.status === "REJECTED") {
      pur.status = "PENDING_VERIFICATION";
      pur.verifiedBy = void 0;
      pur.verifiedById = void 0;
      pur.verifiedAt = void 0;
      pur.rejectedBy = void 0;
      pur.rejectedById = void 0;
      pur.rejectedAt = void 0;
      pur.rejectionReason = void 0;
    }
  }
  pur.supplierName = params.supplierName;
  pur.branchId = params.branchId;
  pur.items = normalizedItems;
  pur.totalAmount = Number(totalAmount.toFixed(2));
  pur.notes = params.notes;
  if (params.purchaseDate) {
    pur.purchaseDate = params.purchaseDate;
  }
  if (params.attachmentName !== void 0) {
    pur.attachmentName = params.attachmentName || void 0;
  }
  if (params.attachmentDataUrl !== void 0) {
    pur.attachmentDataUrl = safeAttachmentUrl;
  }
  persist();
  return { purchase: pur, prev };
}
function softDeletePurchaseRecord(params) {
  const db = getDb();
  const pur = db.purchases.find((p) => p.id === params.purchaseId && !p.deletedAt);
  if (!pur) throw new Error("Purchase record not found");
  if (pur.status === "RECEIVED" || pur.status === "PARTIALLY_RECEIVED") {
    const wasFullyReceived = pur.status === "RECEIVED";
    for (const oldItem of pur.items) {
      const prevRecQty = wasFullyReceived ? Number(oldItem.receivedQuantity ?? oldItem.quantity) : Number(oldItem.receivedQuantity ?? 0);
      if (prevRecQty <= 0) continue;
      const product = db.products.find((p) => p.id === oldItem.productId && !p.deletedAt);
      if (!product) continue;
      adjustProductStock({
        product,
        branchId: pur.branchId,
        delta: -prevRecQty,
        type: "ADJUSTMENT",
        reason: `Reversed stock from archived purchase (${pur.grnNumber})`,
        reference: pur.grnNumber,
        batchNumber: oldItem.batchNumber,
        actorId: params.actorId,
        actorName: params.actorName
      });
      if (oldItem.batchNumber) {
        const existingBatch = db.batches.find(
          (b) => !b.deletedAt && b.productId === oldItem.productId && b.branchId === pur.branchId && b.batchNumber === oldItem.batchNumber
        );
        if (existingBatch) {
          existingBatch.quantity = Math.max(
            0,
            Number((existingBatch.quantity - prevRecQty).toFixed(4))
          );
        }
      }
    }
  }
  pur.deletedAt = (/* @__PURE__ */ new Date()).toISOString();
  persist();
  return pur;
}
function reverseSaleDeductions(params) {
  const db = getDb();
  const { sale } = params;
  for (const oldItem of sale.items) {
    if (oldItem.recipeUsed && oldItem.recipeDeductions?.length) {
      for (const ded of oldItem.recipeDeductions) {
        if (ded.allocationId && ded.allocationDeductedQty && ded.allocationDeductedQty > 0) {
          const alloc = db.allocations.find((a) => a.id === ded.allocationId);
          if (alloc) {
            alloc.usedQty = Math.max(
              0,
              Number((alloc.usedQty - ded.allocationDeductedQty).toFixed(4))
            );
            alloc.usageHistory = alloc.usageHistory.filter((u) => u.saleId !== sale.id);
            recomputeAllocationVariance(alloc);
          }
        }
        const warehouseQty = ded.warehouseDeductedQty !== void 0 ? ded.warehouseDeductedQty : ded.allocationId ? 0 : ded.deductedQty;
        if (warehouseQty > 0) {
          const ingProd = db.products.find((p) => p.id === ded.ingredientId && !p.deletedAt);
          if (ingProd) {
            adjustProductStock({
              product: ingProd,
              branchId: sale.branchId,
              delta: warehouseQty,
              type: "ADJUSTMENT",
              reason: `${params.reasonPrefix} ${sale.invoiceNumber}`,
              reference: sale.invoiceNumber,
              actorId: params.actorId,
              actorName: params.actorName
            });
          }
        }
      }
    } else {
      const prod = db.products.find((p) => p.id === oldItem.productId && !p.deletedAt);
      const restoreQty = oldItem.importOverride ? Math.max(0, Number((oldItem.quantity - (oldItem.importOverrideQty || 0)).toFixed(4))) : oldItem.quantity;
      if (prod && restoreQty > 0) {
        adjustProductStock({
          product: prod,
          branchId: sale.branchId,
          delta: restoreQty,
          type: "ADJUSTMENT",
          reason: `${params.reasonPrefix} ${sale.invoiceNumber}`,
          reference: sale.invoiceNumber,
          actorId: params.actorId,
          actorName: params.actorName
        });
      }
    }
  }
}
function processSaleTransaction(params) {
  const db = getDb();
  const sellerId = params.salesPersonId || params.actorId;
  const saleId = uid("sale");
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  let previewSubtotal = 0;
  const totalQtyByProd = /* @__PURE__ */ new Map();
  for (const line of params.items) {
    previewSubtotal += Number(line.quantity) * Number(line.unitPrice);
    const product = db.products.find((p) => p.id === line.productId && !p.deletedAt);
    if (!product) throw new Error(`Product ${line.productId} not found`);
    const recipe = findActiveRecipeForBranch(product.id, params.branchId);
    if (!recipe && !product.allowDirectSale) {
      throw new Error(
        `"${product.name}" cannot be sold until it is configured by an active recipe for this branch (or marked as a Direct Sale product).`
      );
    }
    if (!recipe && product.allowDirectSale && !params.manualOverride) {
      const availableBranch = Number((product.branchStocks[params.branchId] ?? 0).toFixed(4));
      if (availableBranch <= 0) {
        throw new Error(
          `"${product.name}" is a direct-sale product with 0 branch stock. Inventory Officer must receive stock into this branch before selling.`
        );
      }
    }
    totalQtyByProd.set(
      product.id,
      Number(((totalQtyByProd.get(product.id) || 0) + Number(line.quantity)).toFixed(4))
    );
  }
  if (!params.manualOverride) {
    for (const [prodId, totalQty] of totalQtyByProd.entries()) {
      const product = db.products.find((p) => p.id === prodId && !p.deletedAt);
      if (!product) continue;
      const availableBranch = Number((product.branchStocks[params.branchId] ?? 0).toFixed(4));
      if (availableBranch + 1e-4 < totalQty) {
        const recipe = findActiveRecipeForBranch(product.id, params.branchId);
        throw new Error(
          recipe ? `Insufficient prepared stock for ${product.name}: requested ${totalQty} ${product.unit}, available in Products ${availableBranch} ${product.unit}. Prepare more via Recipes -> Produce first.` : `Insufficient stock for ${product.name}: requested ${totalQty} ${product.unit}, available in branch stock ${availableBranch} ${product.unit}. Receive stock via Inventory first.`
        );
      }
    }
  }
  const totals = computeSaleTotals({
    subtotal: previewSubtotal,
    discountType: params.discountType,
    discountValue: params.discountValue,
    legacyDiscount: params.discount,
    taxRate: params.taxRate
  });
  let subtotal = 0;
  let totalCogs = 0;
  const processedItems = [];
  for (const line of params.items) {
    const product = db.products.find((p) => p.id === line.productId && !p.deletedAt);
    const recipe = findActiveRecipeForBranch(product.id, params.branchId);
    const lineRevenue = line.quantity * line.unitPrice;
    subtotal += lineRevenue;
    let computedUnitCost = 0;
    if (recipe) {
      for (const ing of recipe.ingredients) {
        const ingProd = db.products.find((p) => p.id === ing.ingredientId && !p.deletedAt);
        if (!ingProd) continue;
        computedUnitCost += ing.quantity / recipe.outputYieldQty * ingProd.costPrice;
      }
    }
    adjustProductStock({
      product,
      branchId: params.branchId,
      delta: -line.quantity,
      type: "SALE_OUT",
      reason: params.manualOverride ? `Sale (Manual Override) to ${params.customerName}` : recipe ? `Sale of recipe-prepared product to ${params.customerName}` : `Direct POS sale of stocked product to ${params.customerName}`,
      reference: params.invoiceNumber,
      actorId: params.actorId,
      actorName: params.actorName
    });
    const unitCost = recipe ? Number(computedUnitCost.toFixed(2)) || product.costPrice : product.costPrice;
    totalCogs += unitCost * line.quantity;
    processedItems.push({
      productId: product.id,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      unitCost,
      recipeUsed: Boolean(recipe),
      recipeDeductions: []
    });
  }
  const sale = {
    id: saleId,
    invoiceNumber: params.invoiceNumber,
    customerName: params.customerName || "Walk-in Guest",
    branchId: params.branchId,
    paymentMethod: params.paymentMethod,
    items: processedItems,
    subtotal: Number(subtotal.toFixed(2)),
    discountType: totals.discountType,
    discountValue: totals.discountValue,
    discountAmount: totals.discountAmount,
    discount: totals.discountAmount,
    tax: totals.tax,
    totalAmount: totals.totalAmount,
    totalCogs: Number(totalCogs.toFixed(2)),
    manualOverride: Boolean(params.manualOverride),
    salesPersonId: sellerId,
    createdBy: params.actorName,
    createdAt: nowIso,
    deletedAt: null
  };
  db.sales.unshift(sale);
  persist();
  return sale;
}
function updateSaleTransaction(params) {
  const db = getDb();
  const sale = db.sales.find((s) => s.id === params.saleId && !s.deletedAt);
  if (!sale) throw new Error("Sale order not found");
  const sellerId = params.salesPersonId || sale.salesPersonId || params.actorId;
  const prev = {
    customerName: sale.customerName,
    branchId: sale.branchId,
    paymentMethod: sale.paymentMethod,
    discountType: sale.discountType || "FIXED",
    discountValue: sale.discountValue ?? sale.discount,
    discount: sale.discount,
    totalAmount: sale.totalAmount,
    manualOverride: sale.manualOverride,
    itemsCount: sale.items.length
  };
  const restoredWarehouseByProduct = /* @__PURE__ */ new Map();
  const restoredAllocById = /* @__PURE__ */ new Map();
  for (const oldItem of sale.items) {
    if (oldItem.recipeUsed && oldItem.recipeDeductions?.length) {
      for (const ded of oldItem.recipeDeductions) {
        if (ded.allocationId && ded.allocationDeductedQty && ded.allocationDeductedQty > 0) {
          restoredAllocById.set(
            ded.allocationId,
            (restoredAllocById.get(ded.allocationId) || 0) + ded.allocationDeductedQty
          );
        }
        const wQty = ded.warehouseDeductedQty !== void 0 ? ded.warehouseDeductedQty : ded.allocationId ? 0 : ded.deductedQty;
        if (wQty > 0) {
          restoredWarehouseByProduct.set(
            ded.ingredientId,
            (restoredWarehouseByProduct.get(ded.ingredientId) || 0) + wQty
          );
        }
      }
    } else {
      const restoreQty = oldItem.importOverride ? Math.max(0, Number((oldItem.quantity - (oldItem.importOverrideQty || 0)).toFixed(4))) : oldItem.quantity;
      restoredWarehouseByProduct.set(
        oldItem.productId,
        (restoredWarehouseByProduct.get(oldItem.productId) || 0) + restoreQty
      );
    }
  }
  const existingProdIds = new Set(sale.items.map((i) => i.productId));
  let previewSubtotal = 0;
  const totalQtyByProd = /* @__PURE__ */ new Map();
  for (const line of params.items) {
    previewSubtotal += Number(line.quantity) * Number(line.unitPrice);
    const product = db.products.find((p) => p.id === line.productId && !p.deletedAt);
    if (!product) throw new Error(`Product ${line.productId} not found`);
    const recipe = findActiveRecipeForBranch(product.id, params.branchId);
    if (!recipe && !product.allowDirectSale && !existingProdIds.has(product.id)) {
      throw new Error(
        `"${product.name}" cannot be sold until it is configured by an active recipe for this branch (or marked as a Direct Sale product).`
      );
    }
    totalQtyByProd.set(
      product.id,
      Number(((totalQtyByProd.get(product.id) || 0) + Number(line.quantity)).toFixed(4))
    );
  }
  if (!params.manualOverride) {
    for (const [prodId, totalQty] of totalQtyByProd.entries()) {
      const product = db.products.find((p) => p.id === prodId && !p.deletedAt);
      if (!product) continue;
      const branchRestored = sale.branchId === params.branchId ? restoredWarehouseByProduct.get(product.id) || 0 : 0;
      const effectiveAvailable = (product.branchStocks[params.branchId] ?? 0) + branchRestored;
      if (effectiveAvailable + 1e-4 < totalQty) {
        const recipe = findActiveRecipeForBranch(product.id, params.branchId);
        throw new Error(
          recipe ? `Insufficient prepared stock for ${product.name}: requested ${totalQty} ${product.unit}, available in Products ${Number(
            effectiveAvailable.toFixed(3)
          )}. Prepare more via Recipes -> Produce first.` : `Insufficient stock for ${product.name}: requested ${totalQty} ${product.unit}, available in branch stock ${Number(
            effectiveAvailable.toFixed(3)
          )}.`
        );
      }
    }
  }
  const totals = computeSaleTotals({
    subtotal: previewSubtotal,
    discountType: params.discountType,
    discountValue: params.discountValue,
    legacyDiscount: params.discount,
    taxRate: params.taxRate
  });
  reverseSaleDeductions({
    sale,
    reasonPrefix: "Reversal for edited sale",
    actorId: params.actorId,
    actorName: params.actorName
  });
  let subtotal = 0;
  let totalCogs = 0;
  const processedItems = [];
  for (const line of params.items) {
    const product = db.products.find((p) => p.id === line.productId && !p.deletedAt);
    const recipe = findActiveRecipeForBranch(product.id, params.branchId);
    subtotal += line.quantity * line.unitPrice;
    let computedUnitCost = 0;
    if (recipe) {
      for (const ing of recipe.ingredients) {
        const ingProd = db.products.find((p) => p.id === ing.ingredientId && !p.deletedAt);
        if (!ingProd) continue;
        computedUnitCost += ing.quantity / recipe.outputYieldQty * ingProd.costPrice;
      }
    }
    adjustProductStock({
      product,
      branchId: params.branchId,
      delta: -line.quantity,
      type: "SALE_OUT",
      reason: params.manualOverride ? `Edited sale (Manual Override) to ${params.customerName}` : `Edited sale to ${params.customerName}`,
      reference: sale.invoiceNumber,
      actorId: params.actorId,
      actorName: params.actorName
    });
    const unitCost = Number(computedUnitCost.toFixed(2)) || product.costPrice;
    totalCogs += unitCost * line.quantity;
    processedItems.push({
      productId: product.id,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      unitCost,
      recipeUsed: Boolean(recipe),
      recipeDeductions: []
    });
  }
  sale.customerName = params.customerName || "Walk-in Guest";
  sale.branchId = params.branchId;
  sale.paymentMethod = params.paymentMethod;
  sale.items = processedItems;
  sale.subtotal = Number(subtotal.toFixed(2));
  sale.discountType = totals.discountType;
  sale.discountValue = totals.discountValue;
  sale.discountAmount = totals.discountAmount;
  sale.discount = totals.discountAmount;
  sale.tax = totals.tax;
  sale.totalAmount = totals.totalAmount;
  sale.totalCogs = Number(totalCogs.toFixed(2));
  sale.manualOverride = Boolean(params.manualOverride);
  sale.salesPersonId = sellerId;
  persist();
  return { sale, prev };
}
function softDeleteSaleTransaction(params) {
  const db = getDb();
  const sale = db.sales.find((s) => s.id === params.saleId && !s.deletedAt);
  if (!sale) throw new Error("Sale not found");
  reverseSaleDeductions({
    sale,
    reasonPrefix: "Restored stock from archived sale",
    actorId: params.actorId,
    actorName: params.actorName
  });
  sale.deletedAt = (/* @__PURE__ */ new Date()).toISOString();
  persist();
  return sale;
}
function processSaleReturn(params) {
  const db = getDb();
  const sale = db.sales.find((s) => s.id === params.saleId && !s.deletedAt);
  if (!sale) throw new Error("Sale record not found");
  if (!Array.isArray(params.items) || params.items.length === 0) {
    throw new Error("At least one return item and quantity is required");
  }
  const returnCode = `RET-${(/* @__PURE__ */ new Date()).getFullYear()}-${Date.now().toString().slice(-4)}`;
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const cleanReason = String(params.reason || "Customer product return").trim();
  const prevNetSubtotal = Math.max(
    0,
    sale.subtotal - (sale.discountAmount ?? sale.discount ?? 0)
  );
  const effectiveDiscountRatio = sale.subtotal > 0 ? Math.min(1, (sale.discountAmount ?? sale.discount ?? 0) / sale.subtotal) : 0;
  const effectiveTaxRate = prevNetSubtotal > 0 ? sale.tax / prevNetSubtotal : 0.15;
  const pendingReturnAdjustments = [];
  const requestedByProduct = /* @__PURE__ */ new Map();
  for (const line of params.items) {
    const qty = Number(line.quantity);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    requestedByProduct.set(
      line.productId,
      Number(((requestedByProduct.get(line.productId) || 0) + qty).toFixed(4))
    );
  }
  if (requestedByProduct.size === 0) {
    throw new Error("Please enter a positive return quantity for at least one product");
  }
  for (const [productId, reqQty] of requestedByProduct.entries()) {
    const matchingLines = sale.items.filter((i) => i.productId === productId);
    if (matchingLines.length === 0) {
      throw new Error(`Product ${productId} was not part of invoice ${sale.invoiceNumber}`);
    }
    const nonRecipeLines = matchingLines.filter((i) => !i.recipeUsed);
    if (nonRecipeLines.length === 0) {
      const prodName = db.products.find((p) => p.id === productId)?.name || productId;
      throw new Error(
        `"${prodName}" is a recipe-prepared item and cannot be returned via non-recipe bar/direct return.`
      );
    }
    const product = db.products.find((p) => p.id === productId && !p.deletedAt);
    if (!product) {
      throw new Error(`Product ${productId} no longer exists`);
    }
    const totalReturnable = Number(
      nonRecipeLines.reduce((s, it) => s + Math.max(0, it.quantity - (it.returnedQty || 0)), 0).toFixed(4)
    );
    if (reqQty > totalReturnable + 1e-4) {
      throw new Error(
        `Cannot return ${reqQty} ${product.unit} of "${product.name}": only ${totalReturnable} ${product.unit} remaining returnable.`
      );
    }
    let leftToAllocate = reqQty;
    for (const saleItem of nonRecipeLines) {
      if (leftToAllocate <= 0) break;
      const lineAvail = Math.max(0, Number((saleItem.quantity - (saleItem.returnedQty || 0)).toFixed(4)));
      if (lineAvail <= 0) continue;
      const take = Math.min(lineAvail, leftToAllocate);
      const lineGross = Number((take * saleItem.unitPrice).toFixed(2));
      const lineDisc = Number((lineGross * effectiveDiscountRatio).toFixed(2));
      const lineNet = Math.max(0, Number((lineGross - lineDisc).toFixed(2)));
      const lineTax = Number((lineNet * effectiveTaxRate).toFixed(2));
      const lineRefund = Number((lineNet + lineTax).toFixed(2));
      const lineCogs = Number((take * saleItem.unitCost).toFixed(2));
      pendingReturnAdjustments.push({
        saleItem,
        product,
        qty: take,
        lineGross,
        lineDisc,
        lineTax,
        lineRefund,
        lineCogs
      });
      leftToAllocate = Number((leftToAllocate - take).toFixed(4));
    }
  }
  let totalRefundGross = 0;
  let totalRefundDisc = 0;
  let totalRefundTax = 0;
  let totalRefundAmount = 0;
  let totalRefundCogs = 0;
  const recordItems = [];
  for (const adj of pendingReturnAdjustments) {
    adj.saleItem.returnedQty = Number(((adj.saleItem.returnedQty || 0) + adj.qty).toFixed(4));
    adjustProductStock({
      product: adj.product,
      branchId: sale.branchId,
      delta: adj.qty,
      type: "SALE_RETURN",
      reason: `Sale Return (${sale.invoiceNumber}): ${cleanReason}`,
      reference: returnCode,
      actorId: params.actorId,
      actorName: params.actorName
    });
    totalRefundGross += adj.lineGross;
    totalRefundDisc += adj.lineDisc;
    totalRefundTax += adj.lineTax;
    totalRefundAmount += adj.lineRefund;
    totalRefundCogs += adj.lineCogs;
    recordItems.push({
      productId: adj.product.id,
      productName: adj.product.name,
      quantity: adj.qty,
      unitPrice: adj.saleItem.unitPrice,
      unitCost: adj.saleItem.unitCost,
      refundAmount: adj.lineRefund
    });
  }
  const returnRecord = {
    id: uid("ret"),
    returnCode,
    items: recordItems,
    refundSubtotal: Number(Math.max(0, totalRefundGross - totalRefundDisc).toFixed(2)),
    refundTax: Number(totalRefundTax.toFixed(2)),
    refundAmount: Number(totalRefundAmount.toFixed(2)),
    refundCogs: Number(totalRefundCogs.toFixed(2)),
    reason: cleanReason,
    returnedById: params.actorId,
    returnedByName: params.actorName,
    returnedAt: nowIso
  };
  sale.subtotal = Math.max(0, Number((sale.subtotal - totalRefundGross).toFixed(2)));
  sale.discountAmount = Math.max(
    0,
    Number(((sale.discountAmount ?? sale.discount ?? 0) - totalRefundDisc).toFixed(2))
  );
  sale.discount = sale.discountAmount;
  sale.tax = Math.max(0, Number((sale.tax - totalRefundTax).toFixed(2)));
  sale.totalAmount = Math.max(0, Number((sale.totalAmount - totalRefundAmount).toFixed(2)));
  sale.totalCogs = Math.max(0, Number((sale.totalCogs - totalRefundCogs).toFixed(2)));
  sale.returnedAmount = Number(((sale.returnedAmount || 0) + totalRefundAmount).toFixed(2));
  if (!Array.isArray(sale.returns)) sale.returns = [];
  sale.returns.unshift(returnRecord);
  persist();
  return { sale, returnRecord };
}
function findProductForPosImportRow(products, row) {
  if (row.productId) {
    const byId = products.find((p) => p.id === row.productId && !p.deletedAt);
    if (byId) return byId;
  }
  const skuClean = String(row.sku || "").trim().toLowerCase();
  const extClean = String(row.externalItemName || row.productName || "").trim().toLowerCase();
  if (skuClean) {
    const bySkuOrBarcode = products.find(
      (p) => !p.deletedAt && (p.sku.toLowerCase() === skuClean || p.barcode.toLowerCase() === skuClean)
    );
    if (bySkuOrBarcode) return bySkuOrBarcode;
  }
  if (extClean) {
    const byAlias = products.find(
      (p) => !p.deletedAt && Array.isArray(p.externalAliases) && p.externalAliases.some((a) => a.trim().toLowerCase() === extClean)
    );
    if (byAlias) return byAlias;
    const byName = products.find(
      (p) => !p.deletedAt && p.name.trim().toLowerCase() === extClean
    );
    if (byName) return byName;
  }
  return void 0;
}
function processPosImportTransactions(params) {
  const db = getDb();
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const importSource = String(params.importSource || "PEDSPOS CR V1.0.0").trim();
  const groupingMode = params.groupingMode || "PER_CATEGORY";
  const defaultPayment = params.paymentMethod || "CASH";
  const saveAliases = params.saveAliases !== false;
  const matchedEntries = [];
  const skippedRows = [];
  let aliasesAdded = 0;
  for (const row of params.rows) {
    const qty = Number(row.quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      skippedRows.push({
        name: String(row.externalItemName || row.productName || row.sku || "Unknown"),
        reason: "Quantity must be greater than 0"
      });
      continue;
    }
    const product = findProductForPosImportRow(db.products, row);
    if (!product) {
      skippedRows.push({
        name: String(row.externalItemName || row.productName || row.sku || "Unknown"),
        reason: "Unmapped product (not matched in Product Catalog)"
      });
      continue;
    }
    const externalName = String(row.externalItemName || row.productName || product.name).trim();
    if (saveAliases && row.saveAlias !== false && externalName && externalName.toLowerCase() !== product.name.trim().toLowerCase()) {
      const existingAliases = Array.isArray(product.externalAliases) ? product.externalAliases : [];
      const alreadyHas = existingAliases.some(
        (a) => a.trim().toLowerCase() === externalName.toLowerCase()
      );
      if (!alreadyHas) {
        product.externalAliases = [...existingAliases, externalName];
        product.updatedAt = nowIso;
        aliasesAdded += 1;
      }
    }
    const catName = String(row.category || "").trim() || db.categories.find((c) => c.id === product.categoryId)?.name || "POS Import";
    matchedEntries.push({
      row,
      product,
      categoryLabel: catName,
      externalName
    });
  }
  if (matchedEntries.length === 0) {
    throw new Error(
      skippedRows.length > 0 ? `No valid mapped rows to import (${skippedRows[0].name}: ${skippedRows[0].reason})` : "No valid POS rows to import"
    );
  }
  const groups = /* @__PURE__ */ new Map();
  for (let i = 0; i < matchedEntries.length; i++) {
    const entry = matchedEntries[i];
    const key = groupingMode === "SINGLE_INVOICE" ? "ALL_CATEGORIES" : groupingMode === "PER_ROW" ? `ROW_${i}` : entry.categoryLabel;
    const list = groups.get(key) || [];
    list.push(entry);
    groups.set(key, list);
  }
  const createdSales = [];
  let totalImportedLines = 0;
  let totalOverrideLines = 0;
  const dateStamp = nowIso.slice(2, 10).replace(/-/g, "");
  let groupSeq = 0;
  for (const [groupKey, entries] of groups.entries()) {
    groupSeq += 1;
    const categoryLabel = groupingMode === "SINGLE_INVOICE" ? Array.from(new Set(entries.map((e) => e.categoryLabel))).join(", ") : entries[0].categoryLabel;
    const explicitInvoice = entries.length === 1 && entries[0].row.invoiceNumber ? String(entries[0].row.invoiceNumber).trim() : "";
    const slug = categoryLabel.replace(/[^a-zA-Z0-9]+/g, "").slice(0, 6).toUpperCase() || "CAT";
    const baseInvoice = explicitInvoice || `POS-${dateStamp}-${slug}-${Date.now().toString().slice(-4)}${groupSeq}`;
    const invoiceNumber = db.sales.some((s) => s.invoiceNumber === baseInvoice) ? `${baseInvoice}-${Math.floor(10 + Math.random() * 89)}` : baseInvoice;
    let groupSubtotal = 0;
    let groupDiscount = 0;
    let groupTax = 0;
    let groupGrandTotal = 0;
    let groupCogs = 0;
    let groupOverrideCount = 0;
    const processedItems = [];
    for (const entry of entries) {
      const { row, product, externalName } = entry;
      const qty = Number(Number(row.quantity).toFixed(4));
      const unitPrice = Number(
        (row.unitPrice !== void 0 && Number.isFinite(Number(row.unitPrice)) ? Number(row.unitPrice) : product.sellingPrice || 0).toFixed(4)
      );
      const lineBeforeTax = row.totalBeforeTax !== void 0 && Number(row.totalBeforeTax) > 0 ? Number(row.totalBeforeTax) : Number((qty * unitPrice).toFixed(2));
      const lineAdds = Number(row.adds || 0);
      const lineSubtotalWithAdds = Number((lineBeforeTax + lineAdds).toFixed(2));
      const lineDiscount = row.discount !== void 0 ? Number(row.discount) : row.discountType === "PERCENTAGE" && row.discountValue ? Number((lineSubtotalWithAdds * (Number(row.discountValue) / 100)).toFixed(2)) : Number(row.discountValue || 0);
      const lineNet = Math.max(0, Number((lineSubtotalWithAdds - lineDiscount).toFixed(2)));
      const lineTax = row.tax !== void 0 && Number.isFinite(Number(row.tax)) ? Number(Number(row.tax).toFixed(2)) : Number((lineNet * 0.15).toFixed(2));
      const lineGrand = row.grandTotal !== void 0 && Number(row.grandTotal) > 0 ? Number(Number(row.grandTotal).toFixed(2)) : Number((lineNet + lineTax).toFixed(2));
      const currentBranchStock = Math.max(
        0,
        Number((product.branchStocks?.[params.branchId] ?? 0).toFixed(4))
      );
      const deductQty = Number(Math.min(currentBranchStock, qty).toFixed(4));
      const overrideQty = Number(Math.max(0, qty - deductQty).toFixed(4));
      const isOverride = overrideQty > 1e-4;
      if (deductQty > 0) {
        adjustProductStock({
          product,
          branchId: params.branchId,
          delta: -deductQty,
          type: "SALE_OUT",
          reason: isOverride ? `POS Import (${importSource} \xB7 ${categoryLabel}): deducted ${deductQty} ${product.unit} + Safe Import Override (${overrideQty} ${product.unit})` : `POS Import (${importSource} \xB7 ${categoryLabel})`,
          reference: invoiceNumber,
          actorId: params.actorId,
          actorName: params.actorName
        });
      } else {
        evaluateProductAlerts(product, params.branchId);
      }
      if (isOverride) {
        groupOverrideCount += 1;
        totalOverrideLines += 1;
      }
      const recipe = findActiveRecipeForBranch(product.id, params.branchId);
      let computedUnitCost = 0;
      if (recipe) {
        for (const ing of recipe.ingredients) {
          const ingProd = db.products.find((p) => p.id === ing.ingredientId && !p.deletedAt);
          if (!ingProd) continue;
          computedUnitCost += ing.quantity / recipe.outputYieldQty * ingProd.costPrice;
        }
      }
      const unitCost = (recipe ? Number(computedUnitCost.toFixed(2)) : 0) || Number(product.costPrice || 0);
      groupSubtotal += lineSubtotalWithAdds;
      groupDiscount += lineDiscount;
      groupTax += lineTax;
      groupGrandTotal += lineGrand;
      groupCogs += unitCost * qty;
      totalImportedLines += 1;
      processedItems.push({
        productId: product.id,
        quantity: qty,
        unitPrice: Number(unitPrice.toFixed(2)),
        unitCost,
        externalItemName: externalName,
        importOverride: isOverride,
        importOverrideQty: overrideQty,
        recipeUsed: false,
        recipeDeductions: []
      });
    }
    const baseCustomer = entries.length === 1 && entries[0].row.customerName || params.customerName || importSource;
    const customerLabel = groupingMode === "PER_CATEGORY" ? `${baseCustomer} \u2014 ${categoryLabel}` : baseCustomer;
    const sale = {
      id: uid("sale"),
      invoiceNumber,
      customerName: customerLabel,
      branchId: params.branchId,
      paymentMethod: entries[0]?.row.paymentMethod || defaultPayment,
      items: processedItems,
      subtotal: Number(groupSubtotal.toFixed(2)),
      discountType: "FIXED",
      discountValue: Number(groupDiscount.toFixed(2)),
      discountAmount: Number(groupDiscount.toFixed(2)),
      discount: Number(groupDiscount.toFixed(2)),
      tax: Number(groupTax.toFixed(2)),
      totalAmount: Number(groupGrandTotal.toFixed(2)),
      totalCogs: Number(groupCogs.toFixed(2)),
      manualOverride: groupOverrideCount > 0,
      importSource,
      importCategory: categoryLabel,
      importReportDate: params.reportDate || void 0,
      importOverrideCount: groupOverrideCount,
      importNotes: groupOverrideCount > 0 ? `Imported from ${importSource} (${categoryLabel}). Safe POS Import Override applied on ${groupOverrideCount} line(s) with 0/insufficient branch Product stock (Raw Materials untouched).` : `Imported from ${importSource} (${categoryLabel}). All quantities deducted from branch Product stock (Raw Materials untouched).`,
      salesPersonId: params.actorId,
      createdBy: params.actorName,
      createdAt: nowIso,
      deletedAt: null
    };
    db.sales.unshift(sale);
    createdSales.push(sale);
  }
  evaluateExpiryAndOverstockAlerts();
  persist();
  return {
    importedInvoices: createdSales.length,
    importedLines: totalImportedLines,
    skippedCount: skippedRows.length,
    overrideLinesCount: totalOverrideLines,
    aliasesAdded,
    sales: createdSales,
    skippedRows
  };
}

// server/routes/shared.ts
function sanitizeUser(user) {
  const db = getDb();
  const role = db.roles.find((r) => r.id === user.roleId && !r.deletedAt);
  const branch = db.branches.find((b) => b.id === user.branchId && !b.deletedAt);
  const { passwordHash: _pw, ...rest } = user;
  const effectiveMode = hasAllBranchAccess(
    { roleId: user.roleId, roleName: role?.name, branchAccessMode: user.branchAccessMode },
    db
  ) ? "ALL" : user.branchAccessMode || "SINGLE";
  const sanitized = {
    ...rest,
    branchAccessMode: effectiveMode,
    roleName: role?.name || "Unknown",
    branchName: branch?.name || "All Branches",
    permissions: role?.permissions
  };
  sanitized.allowedBranchIds = getUserAllowedBranchIds(sanitized, db);
  return sanitized;
}

// server/routes/system.routes.ts
function extractMentionedBranchIds(text, branches) {
  const hay = text.toLowerCase();
  return branches.filter(
    (b) => hay.includes(b.name.toLowerCase()) || b.code.length >= 2 && new RegExp(
      `\\b${b.code.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`
    ).test(hay) || hay.includes(b.id.toLowerCase())
  ).map((b) => b.id);
}
function isAuditLogInBranchScope(log, branches, usersById, allowedSet) {
  const mentioned = extractMentionedBranchIds(
    `${log.description} ${log.impactedEntity} ${log.eventName}`,
    branches
  );
  if (mentioned.length > 0) {
    return mentioned.some((id) => allowedSet.has(id));
  }
  const actor = usersById.get(log.actorId);
  if (!actor) return false;
  return allowedSet.has(actor.branchId) || actor.branchAccessMode === "SELECTED" && Array.isArray(actor.allowedBranchIds) && actor.allowedBranchIds.some((id) => allowedSet.has(id));
}
function isAlertInBranchScope(alert, branches, productsById, users, allowedSet) {
  if (alert.branchId) {
    return allowedSet.has(alert.branchId);
  }
  const mentioned = extractMentionedBranchIds(
    `${alert.title} ${alert.message}`,
    branches
  );
  if (mentioned.length > 0) {
    return mentioned.some((id) => allowedSet.has(id));
  }
  if (alert.productId) {
    const prod = productsById.get(alert.productId);
    if (!prod) return false;
    return Array.from(allowedSet).some(
      (bid) => prod.branchStocks && Object.prototype.hasOwnProperty.call(prod.branchStocks, bid)
    );
  }
  const hay = `${alert.title} ${alert.message}`.toLowerCase();
  const matchedUser = users.find(
    (u) => hay.includes(u.username.toLowerCase()) || hay.includes(u.fullName.toLowerCase())
  );
  if (matchedUser) {
    return allowedSet.has(matchedUser.branchId) || matchedUser.branchAccessMode === "SELECTED" && Array.isArray(matchedUser.allowedBranchIds) && matchedUser.allowedBranchIds.some((id) => allowedSet.has(id));
  }
  return false;
}
var systemRouter = Router();
systemRouter.get("/health", (_req, res) => {
  const storage = getStorageStatus();
  res.json({
    status: "ok",
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    database: storage.backend,
    postgresConfigured: storage.postgresConfigured,
    postgresConnected: storage.postgresConnected,
    postgresTarget: storage.postgresTarget,
    postgresError: storage.postgresError
  });
});
systemRouter.get("/public-config", (_req, res) => {
  const db = getDb();
  res.json({
    company: db.config.company,
    theme: db.config.theme,
    security: {
      globalOtpEnabled: db.config.security.globalOtpEnabled,
      otpExpirationMinutes: db.config.security.otpExpirationMinutes || 5,
      sessionTimeoutMinutes: db.config.security.sessionTimeoutMinutes
    }
  });
});
systemRouter.get("/bootstrap", requireAuth, (req, res) => {
  const db = getDb();
  if (evaluateExpiryAndOverstockAlerts()) {
    persist();
  }
  const perms = req.authPermissions;
  const actor = req.authUser;
  const allowedIds = getUserAllowedBranchIds(actor, db);
  const allowedSet = new Set(allowedIds);
  const allBranchesAllowed = hasAllBranchAccess(actor, db);
  const hasFullDashboard = Boolean(
    perms.modules.dashboard?.view && perms.modules.dashboard?.create && perms.modules.dashboard?.update && perms.modules.dashboard?.delete && perms.modules.dashboard?.export
  );
  const canSeeAllAllocations = Boolean(
    hasFullDashboard || perms.special?.viewAllStockAllocations || perms.modules.requisitions?.update || perms.modules.inventory?.update || perms.modules.reports?.view
  );
  const allBranches = db.branches.filter((b) => !b.deletedAt);
  const canManageAllBranchRefs = Boolean(
    allBranchesAllowed || perms.modules.users?.view || perms.modules.settings?.view
  );
  const allReqs = (db.requisitions || []).filter(
    (r) => !r.deletedAt && (allBranchesAllowed || allowedSet.has(r.branchId))
  );
  const activeUsers = db.users.filter((u) => !u.deletedAt);
  const usersById = new Map(activeUsers.map((u) => [u.id, u]));
  const productsById = new Map(
    db.products.filter((p) => !p.deletedAt).map((p) => [p.id, p])
  );
  const allAllocs = (db.allocations || []).filter((a) => {
    if (!allBranchesAllowed && !allowedSet.has(a.branchId)) return false;
    const prod = productsById.get(a.productId);
    if (!prod) return false;
    return Boolean(
      prod.branchStocks && Object.prototype.hasOwnProperty.call(prod.branchStocks, a.branchId)
    );
  });
  res.json({
    user: actor,
    branches: canManageAllBranchRefs ? allBranches : allBranches.filter((b) => allowedSet.has(b.id)),
    roles: hasFullDashboard || perms.modules.roles.view || perms.modules.users.view || perms.modules.settings.view ? db.roles.filter((r) => !r.deletedAt) : [],
    users: hasFullDashboard || perms.modules.users.view || perms.modules.reports.view || canSeeAllAllocations ? activeUsers.filter(
      (u) => allBranchesAllowed || allowedSet.has(u.branchId) || u.branchAccessMode === "SELECTED" && Array.isArray(u.allowedBranchIds) && u.allowedBranchIds.some((id) => allowedSet.has(id))
    ).map(sanitizeUser) : [],
    deviceSessions: hasFullDashboard || perms.modules.settings.view ? db.deviceSessions.slice(0, 100) : [],
    categories: db.categories.filter((c) => !c.deletedAt),
    products: db.products.filter((p) => !p.deletedAt),
    batches: db.batches.filter((b) => !b.deletedAt && (allBranchesAllowed || allowedSet.has(b.branchId))),
    movements: db.movements.filter((m) => allBranchesAllowed || allowedSet.has(m.branchId)).slice(0, 400),
    recipes: db.recipes.filter(
      (r) => !r.deletedAt && (allBranchesAllowed || !r.branchIds || r.branchIds.length === 0 || r.branchIds.some((bid) => allowedSet.has(bid)))
    ),
    purchases: db.purchases.filter(
      (p) => !p.deletedAt && (allBranchesAllowed || allowedSet.has(p.branchId))
    ),
    sales: db.sales.filter(
      (s) => !s.deletedAt && (allBranchesAllowed || allowedSet.has(s.branchId))
    ),
    transfers: db.transfers.filter(
      (t) => !t.deletedAt && (allBranchesAllowed || allowedSet.has(t.fromBranchId) || allowedSet.has(t.toBranchId))
    ),
    requisitions: hasFullDashboard || perms.modules.requisitions?.view || perms.modules.inventory?.view || perms.modules.inventory?.update ? canSeeAllAllocations || perms.modules.inventory?.view ? allReqs : allReqs.filter((r) => r.requestedById === actor.id) : [],
    allocations: hasFullDashboard || perms.modules.requisitions?.view || perms.modules.sales?.create || perms.modules.recipes?.view || canSeeAllAllocations ? canSeeAllAllocations ? allAllocs : allAllocs.filter((a) => a.salesPersonId === actor.id) : [],
    purchaseRequests: hasFullDashboard || perms.modules.inventory?.view || perms.modules.purchases?.view || perms.modules.alerts?.view ? (db.purchaseRequests || []).filter(
      (pr) => !pr.deletedAt && (allBranchesAllowed || allowedSet.has(pr.branchId))
    ) : [],
    recipeProductions: hasFullDashboard || perms.modules.recipes?.view || perms.modules.products?.view ? (db.recipeProductions || []).filter((rp) => allBranchesAllowed || allowedSet.has(rp.branchId)).slice(0, 500) : [],
    auditLogs: hasFullDashboard || perms.modules.auditLogs.view || perms.modules.reports.view ? (allBranchesAllowed ? db.auditLogs : db.auditLogs.filter(
      (l) => isAuditLogInBranchScope(l, allBranches, usersById, allowedSet)
    )).slice(0, 500) : [],
    alerts: db.alerts.filter(
      (a) => (hasFullDashboard || isAlertVisibleForPermissions(a.type, perms)) && (allBranchesAllowed || isAlertInBranchScope(a, allBranches, productsById, activeUsers, allowedSet))
    ).slice(0, 100),
    config: db.config
  });
});
systemRouter.post("/sync", requireAuth, (req, res) => {
  const { mutations } = req.body;
  if (!Array.isArray(mutations)) {
    res.status(400).json({ error: "mutations array required" });
    return;
  }
  const db = getDb();
  const actor = req.authUser;
  const meta = parseClientMeta(req);
  const results = [];
  for (const m of mutations) {
    try {
      const p = m.payload;
      switch (m.type) {
        case "CREATE_PRODUCT": {
          const prodId = p.id || uid("prod");
          if (db.products.some((x) => x.id === prodId && !x.deletedAt)) {
            break;
          }
          const normalizedSku = normalizeSku(p.sku);
          if (!normalizedSku) {
            throw new Error("SKU is required for synced product");
          }
          const dupSku = findDuplicateProductBySku(db.products, normalizedSku);
          if (dupSku) {
            throw new Error(
              `SKU "${normalizedSku}" already exists on "${dupSku.name}" across branches`
            );
          }
          const requestedBarcode = normalizeBarcode(p.barcode);
          if (requestedBarcode) {
            const dupBarcode = findDuplicateProductByBarcode(
              db.products,
              requestedBarcode
            );
            if (dupBarcode) {
              throw new Error(
                `Barcode "${requestedBarcode}" already exists on "${dupBarcode.name}" across branches`
              );
            }
          }
          const newProd = {
            id: prodId,
            name: String(p.name || "").trim(),
            sku: normalizedSku,
            barcode: requestedBarcode || suggestNextUniqueBarcode(db.products),
            categoryId: String(p.categoryId),
            unit: String(p.unit || "Piece"),
            variant: String(p.variant || ""),
            costPrice: Number(p.costPrice || 0),
            sellingPrice: Number(p.sellingPrice || 0),
            reorderLevel: Number(p.reorderLevel || 5),
            currentQty: Number(p.currentQty || 0),
            branchStocks: p.branchStocks || { [actor.branchId || "branch-bole"]: Number(p.currentQty || 0) },
            imageUrl: p.imageUrl,
            trackExpiry: Boolean(p.trackExpiry),
            isFinishedGood: Boolean(p.isFinishedGood),
            allowDirectSale: Boolean(p.allowDirectSale),
            status: "ACTIVE",
            createdAt: m.createdAt,
            updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
            deletedAt: null
          };
          db.products.unshift(newProd);
          evaluateProductAlerts(newProd, Object.keys(newProd.branchStocks || {})[0]);
          break;
        }
        case "CREATE_SALE": {
          const targetBranch = p.branchId || actor.branchId || "branch-bole";
          if (!hasBranchAccess(req, targetBranch)) {
            throw new Error("Branch access denied for queued sale");
          }
          if (!db.sales.some((s) => s.invoiceNumber === p.invoiceNumber)) {
            processSaleTransaction({
              invoiceNumber: p.invoiceNumber,
              customerName: p.customerName || "Walk-in Guest",
              branchId: targetBranch,
              paymentMethod: p.paymentMethod || "CASH",
              items: p.items || [],
              discountType: p.discountType === "PERCENTAGE" ? "PERCENTAGE" : "FIXED",
              discountValue: Number(p.discountValue ?? p.discount ?? 0),
              manualOverride: Boolean(p.manualOverride),
              actorId: actor.id,
              actorName: `${actor.fullName} (Offline Sync)`
            });
          }
          break;
        }
        case "CREATE_PURCHASE": {
          const targetBranch = p.branchId || actor.branchId || "branch-bole";
          if (!hasBranchAccess(req, targetBranch)) {
            throw new Error("Branch access denied for queued purchase");
          }
          if (!db.purchases.some((x) => x.grnNumber === p.grnNumber)) {
            createPurchaseRecord({
              grnNumber: p.grnNumber,
              supplierName: p.supplierName || "Local Supplier",
              branchId: targetBranch,
              items: p.items || [],
              notes: p.notes || "Offline synchronized purchase",
              purchaseDate: p.purchaseDate,
              asDraft: Boolean(p.asDraft),
              actorId: actor.id,
              actorName: `${actor.fullName} (Offline Sync)`
            });
          }
          break;
        }
        case "STOCK_RECEIVE":
        case "STOCK_OUT": {
          const targetBranch = p.branchId || actor.branchId || "branch-bole";
          if (!hasBranchAccess(req, targetBranch)) {
            throw new Error("Branch access denied for queued stock adjustment");
          }
          const syncLines = Array.isArray(p.items) && p.items.length > 0 ? p.items : [{ productId: p.productId, quantity: p.quantity }];
          for (const line of syncLines) {
            const prod = db.products.find((x) => x.id === line.productId && !x.deletedAt);
            if (prod) {
              adjustProductStock({
                product: prod,
                branchId: targetBranch,
                delta: m.type === "STOCK_RECEIVE" ? Math.abs(Number(line.quantity)) : -Math.abs(Number(line.quantity)),
                type: p.movementType || (m.type === "STOCK_RECEIVE" ? "GRN_RECEIVE" : "ADJUSTMENT"),
                reason: p.reason || "Offline synchronized stock update",
                reference: p.reference || `SYNC-${m.id}`,
                batchNumber: p.batchNumber,
                actorId: actor.id,
                actorName: `${actor.fullName} (Offline Sync)`
              });
            }
          }
          break;
        }
        default:
          break;
      }
      results.push({ id: m.id, status: "ok" });
    } catch (err) {
      results.push({ id: m.id, status: "error", error: err?.message || "Sync error" });
    }
  }
  addAuditLog({
    eventName: "Offline Queue Synchronized",
    description: `Synchronized ${results.filter((r) => r.status === "ok").length}/${mutations.length} offline queued operations.`,
    actorId: actor.id,
    actorName: actor.fullName,
    action: "OFFLINE_SYNC",
    impactedEntity: "SystemSync",
    module: "Inventory",
    ...meta
  });
  persist();
  res.json({ results });
});
systemRouter.get("/search", requireAuth, (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  if (!q) {
    res.json({ results: [] });
    return;
  }
  const db = getDb();
  const perms = req.authPermissions;
  const results = [];
  const allowedSet = new Set(getUserAllowedBranchIds(req.authUser, db));
  const allBranchesAllowed = hasAllBranchAccess(req.authUser, db);
  const allBranches = db.branches.filter((b) => !b.deletedAt);
  const activeUsers = db.users.filter((u) => !u.deletedAt);
  const usersById = new Map(activeUsers.map((u) => [u.id, u]));
  if (perms.modules.products.view) {
    for (const p of db.products.filter(
      (x) => !x.deletedAt && (x.isFinishedGood || Boolean(x.allowDirectSale)) && (allBranchesAllowed || Object.keys(x.branchStocks || {}).some((bid) => allowedSet.has(bid)))
    )) {
      if (p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || p.barcode.toLowerCase().includes(q)) {
        const scopedQty = allBranchesAllowed ? p.currentQty : Object.entries(p.branchStocks || {}).reduce(
          (sum, [bid, qty]) => sum + (allowedSet.has(bid) ? qty : 0),
          0
        );
        results.push({
          id: p.id,
          entityType: "Product",
          title: p.name,
          subtitle: `${p.sku} \xB7 ${scopedQty} ${p.unit} \xB7 ${p.sellingPrice} ETB`,
          route: "/products"
        });
      }
    }
  }
  if (perms.modules.categories.view) {
    for (const c of db.categories.filter((x) => !x.deletedAt)) {
      if (c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q)) {
        results.push({
          id: c.id,
          entityType: "Category",
          title: c.name,
          subtitle: c.description || "Product Category",
          route: "/categories"
        });
      }
    }
  }
  if (perms.modules.recipes.view) {
    for (const r of db.recipes.filter(
      (x) => !x.deletedAt && (allBranchesAllowed || !x.branchIds || x.branchIds.length === 0 || x.branchIds.some((bid) => allowedSet.has(bid)))
    )) {
      if (r.name.toLowerCase().includes(q) || r.notes.toLowerCase().includes(q)) {
        results.push({
          id: r.id,
          entityType: "Recipe",
          title: r.name,
          subtitle: `Yield: ${r.outputYieldQty} ${r.outputUnit}`,
          route: "/recipes"
        });
      }
    }
  }
  if (perms.modules.purchases.view) {
    for (const pur of db.purchases.filter(
      (x) => !x.deletedAt && (allBranchesAllowed || allowedSet.has(x.branchId))
    )) {
      if (pur.grnNumber.toLowerCase().includes(q) || pur.supplierName.toLowerCase().includes(q)) {
        results.push({
          id: pur.id,
          entityType: pur.supplierName.toLowerCase().includes(q) ? "Supplier / Purchase" : "Purchase Order",
          title: `${pur.grnNumber} \u2014 ${pur.supplierName}`,
          subtitle: `${pur.totalAmount.toLocaleString()} ETB \xB7 ${new Date(pur.createdAt).toLocaleDateString()}`,
          route: "/purchases"
        });
      }
    }
  }
  if (perms.modules.sales.view) {
    for (const s of db.sales.filter(
      (x) => !x.deletedAt && (allBranchesAllowed || allowedSet.has(x.branchId))
    )) {
      if (s.invoiceNumber.toLowerCase().includes(q) || s.customerName.toLowerCase().includes(q)) {
        results.push({
          id: s.id,
          entityType: s.customerName.toLowerCase().includes(q) ? "Customer / Sale" : "Sales Order",
          title: `${s.invoiceNumber} \u2014 ${s.customerName}`,
          subtitle: `${s.totalAmount.toLocaleString()} ETB \xB7 ${s.paymentMethod}`,
          route: "/sales"
        });
      }
    }
  }
  if (perms.modules.inventory.view || perms.modules.purchases.view) {
    for (const pr of (db.purchaseRequests || []).filter(
      (x) => !x.deletedAt && (allBranchesAllowed || allowedSet.has(x.branchId))
    )) {
      const itemsMatch = (pr.items || []).some(
        (it) => it.materialName.toLowerCase().includes(q) || (it.sku || "").toLowerCase().includes(q)
      );
      if (pr.requestCode.toLowerCase().includes(q) || pr.materialName.toLowerCase().includes(q) || (pr.requestedByName || "").toLowerCase().includes(q) || itemsMatch) {
        results.push({
          id: pr.id,
          entityType: "Purchase Request",
          title: `${pr.requestCode} \u2014 ${pr.materialName}`,
          subtitle: `${pr.requestedQty} ${pr.unit} \xB7 ${pr.requestedByName} \xB7 ${pr.status}`,
          route: "/inventory?tab=purchaseRequests"
        });
      }
    }
  }
  if (perms.modules.inventory.view) {
    for (const m of db.movements.filter((x) => allBranchesAllowed || allowedSet.has(x.branchId)).slice(0, 150)) {
      if (m.reference.toLowerCase().includes(q) || m.reason.toLowerCase().includes(q)) {
        results.push({
          id: m.id,
          entityType: "Inventory Transaction",
          title: `${m.type} (${m.reference})`,
          subtitle: m.reason,
          route: "/inventory"
        });
      }
    }
  }
  if (perms.modules.users.view) {
    for (const u of activeUsers.filter(
      (x) => allBranchesAllowed || allowedSet.has(x.branchId) || x.branchAccessMode === "SELECTED" && Array.isArray(x.allowedBranchIds) && x.allowedBranchIds.some((id) => allowedSet.has(id))
    )) {
      if (u.fullName.toLowerCase().includes(q) || u.username.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)) {
        results.push({
          id: u.id,
          entityType: "User",
          title: u.fullName,
          subtitle: `@${u.username} \xB7 ${u.email}`,
          route: "/users"
        });
      }
    }
  }
  if (perms.modules.auditLogs.view) {
    for (const a of (allBranchesAllowed ? db.auditLogs : db.auditLogs.filter(
      (l) => isAuditLogInBranchScope(l, allBranches, usersById, allowedSet)
    )).slice(0, 150)) {
      if (a.eventName.toLowerCase().includes(q) || a.description.toLowerCase().includes(q) || a.eventId.toLowerCase().includes(q)) {
        results.push({
          id: a.id,
          entityType: "Audit Log",
          title: `${a.eventId}: ${a.eventName}`,
          subtitle: a.description,
          route: "/audit-logs"
        });
      }
    }
  }
  res.json({ results: results.slice(0, 20) });
});

// server/routes/admin.routes.ts
var adminRouter = Router2();
adminRouter.post("/branches", requireAuth, requirePermission("settings", "update"), (req, res) => {
  const { name, code, location, phone, isMain } = req.body;
  if (!name || !code) {
    res.status(400).json({ error: "Branch name and code are required" });
    return;
  }
  const db = getDb();
  const branch = {
    id: uid("branch"),
    name: String(name).trim(),
    code: String(code).trim().toUpperCase(),
    location: String(location || ""),
    phone: String(phone || ""),
    isMain: Boolean(isMain),
    status: "ACTIVE",
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    deletedAt: null
  };
  db.branches.push(branch);
  addAuditLog({
    eventName: "Branch Created",
    description: `Added store branch "${branch.name}" (${branch.code}) at ${branch.location || "N/A"}.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Branch Created",
    impactedEntity: branch.name,
    module: "Settings",
    ...parseClientMeta(req)
  });
  persist();
  res.status(201).json(branch);
});
adminRouter.put("/branches/:id", requireAuth, requirePermission("settings", "update"), (req, res) => {
  const db = getDb();
  const branch = db.branches.find((b) => b.id === req.params.id && !b.deletedAt);
  if (!branch) {
    res.status(404).json({ error: "Branch not found" });
    return;
  }
  const { name, code, location, phone, status } = req.body;
  if (name !== void 0 && !String(name).trim()) {
    res.status(400).json({ error: "Branch name cannot be empty" });
    return;
  }
  if (code !== void 0 && !String(code).trim()) {
    res.status(400).json({ error: "Branch code cannot be empty" });
    return;
  }
  const nextCode = code ? String(code).trim().toUpperCase() : branch.code;
  if (nextCode !== branch.code && db.branches.some((b) => b.id !== branch.id && !b.deletedAt && b.code === nextCode)) {
    res.status(409).json({ error: `Branch code "${nextCode}" is already in use` });
    return;
  }
  const changes = [];
  if (name && String(name).trim() !== branch.name) {
    changes.push(`Name: "${branch.name}" \u2192 "${String(name).trim()}"`);
    branch.name = String(name).trim();
  }
  if (nextCode !== branch.code) {
    changes.push(`Code: "${branch.code}" \u2192 "${nextCode}"`);
    branch.code = nextCode;
  }
  if (location !== void 0 && String(location) !== branch.location) {
    changes.push(`Location: "${branch.location}" \u2192 "${String(location)}"`);
    branch.location = String(location);
  }
  if (phone !== void 0 && String(phone) !== branch.phone) {
    changes.push(`Phone: "${branch.phone}" \u2192 "${String(phone)}"`);
    branch.phone = String(phone);
  }
  if (status && status !== branch.status) {
    changes.push(`Status: ${branch.status} \u2192 ${status}`);
    branch.status = status;
  }
  addAuditLog({
    eventName: "Branch Updated",
    description: changes.length > 0 ? `Updated branch "${branch.name}" (${branch.code}): ${changes.join("; ")}.` : `Saved branch "${branch.name}" (${branch.code}) with no field changes.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Branch Store Updated",
    impactedEntity: branch.name,
    module: "Settings",
    ...parseClientMeta(req)
  });
  persist();
  res.json(branch);
});
adminRouter.delete("/branches/:id", requireAuth, requirePermission("settings", "update"), (req, res) => {
  const db = getDb();
  const branch = db.branches.find((b) => b.id === req.params.id && !b.deletedAt);
  if (!branch) {
    res.status(404).json({ error: "Branch not found" });
    return;
  }
  if (branch.isMain) {
    res.status(400).json({ error: "Main warehouse branch cannot be deleted" });
    return;
  }
  branch.deletedAt = (/* @__PURE__ */ new Date()).toISOString();
  addAuditLog({
    eventName: "Branch Deleted",
    description: `Archived branch "${branch.name}" (${branch.code}).`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Branch Archived",
    impactedEntity: branch.name,
    module: "Settings",
    ...parseClientMeta(req)
  });
  persist();
  res.json({ success: true });
});
adminRouter.patch("/alerts/:id/read", requireAuth, (req, res) => {
  const db = getDb();
  const alert = db.alerts.find((a) => a.id === req.params.id);
  if (alert) {
    const perms = req.authPermissions;
    const hasFullDashboard = Boolean(
      perms?.modules?.dashboard?.view && perms?.modules?.dashboard?.create && perms?.modules?.dashboard?.update && perms?.modules?.dashboard?.delete && perms?.modules?.dashboard?.export
    );
    if (!hasFullDashboard && !isAlertVisibleForPermissions(alert.type, perms)) {
      res.status(403).json({ error: "Permission denied for this alert type" });
      return;
    }
    const actor = req.authUser;
    const allBranchesAllowed = hasAllBranchAccess(actor, db);
    if (!allBranchesAllowed) {
      const allowedSet = new Set(getUserAllowedBranchIds(actor, db));
      const allBranches = db.branches.filter((b) => !b.deletedAt);
      const productsById = new Map(db.products.filter((p) => !p.deletedAt).map((p) => [p.id, p]));
      const activeUsers = db.users.filter((u) => !u.deletedAt);
      if (!isAlertInBranchScope(alert, allBranches, productsById, activeUsers, allowedSet)) {
        res.status(403).json({ error: "Branch access denied for this alert" });
        return;
      }
    }
    alert.isRead = true;
    addAuditLog({
      eventName: "Alert Dismissed",
      description: `Marked alert "${alert.title}" (${alert.type}) as read.`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      action: "Alert Marked Read",
      impactedEntity: alert.title,
      module: "Alerts",
      ...parseClientMeta(req)
    });
  }
  persist();
  res.json({ success: true });
});
adminRouter.post("/alerts/read-all", requireAuth, (req, res) => {
  const db = getDb();
  const perms = req.authPermissions;
  const hasFullDashboard = Boolean(
    perms?.modules?.dashboard?.view && perms?.modules?.dashboard?.create && perms?.modules?.dashboard?.update && perms?.modules?.dashboard?.delete && perms?.modules?.dashboard?.export
  );
  const actor = req.authUser;
  const allBranchesAllowed = hasAllBranchAccess(actor, db);
  const allowedSet = new Set(getUserAllowedBranchIds(actor, db));
  const allBranches = db.branches.filter((b) => !b.deletedAt);
  const productsById = new Map(db.products.filter((p) => !p.deletedAt).map((p) => [p.id, p]));
  const activeUsers = db.users.filter((u) => !u.deletedAt);
  const visibleUnread = db.alerts.filter(
    (a) => !a.isRead && (hasFullDashboard || isAlertVisibleForPermissions(a.type, perms)) && (allBranchesAllowed || isAlertInBranchScope(a, allBranches, productsById, activeUsers, allowedSet))
  );
  visibleUnread.forEach((a) => {
    a.isRead = true;
  });
  addAuditLog({
    eventName: "All Alerts Dismissed",
    description: `Marked ${visibleUnread.length} unread alert(s) as read.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "All Alerts Marked Read",
    impactedEntity: "Alerts",
    module: "Alerts",
    ...parseClientMeta(req)
  });
  persist();
  res.json({ success: true, markedCount: visibleUnread.length });
});
adminRouter.post("/audit-logs/prune", requireAuth, requirePermission("auditLogs", "delete"), (req, res) => {
  const db = getDb();
  const retentionDays = Number(req.body.retentionDays || db.config.security.auditRetentionDays || 365);
  const cutoff = Date.now() - retentionDays * 864e5;
  const before = db.auditLogs.length;
  db.auditLogs = db.auditLogs.filter((a) => new Date(a.createdAt).getTime() >= cutoff);
  const removed = before - db.auditLogs.length;
  setAuditPruneCutoff(new Date(cutoff).toISOString());
  addAuditLog({
    eventName: "Audit Retention Applied",
    description: `Pruned ${removed} audit log entries older than ${retentionDays} days.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Audit Logs Pruned",
    impactedEntity: "AuditLogs",
    module: "AuditLogs",
    ...parseClientMeta(req)
  });
  persist();
  res.json({ removed });
});
adminRouter.put("/settings", requireAuth, requirePermission("settings", "update"), (req, res) => {
  const db = getDb();
  const prev = JSON.parse(JSON.stringify(db.config));
  const next = req.body;
  db.config = {
    ...db.config,
    ...next,
    company: { ...db.config.company, ...next.company || {} },
    smtp: { ...db.config.smtp, ...next.smtp || {} },
    sms: { ...db.config.sms, ...next.sms || {} },
    security: {
      ...db.config.security,
      ...next.security || {},
      passwordPolicy: {
        ...db.config.security.passwordPolicy,
        ...next.security?.passwordPolicy || {}
      }
    },
    theme: { ...db.config.theme, ...next.theme || {} },
    notifications: { ...db.config.notifications, ...next.notifications || {} },
    backup: { ...db.config.backup, ...next.backup || {} },
    sales: { ...db.config.sales || {}, ...next.sales || {} },
    purchases: { ...db.config.purchases || {}, ...next.purchases || {} },
    recipes: { ...db.config.recipes || {}, ...next.recipes || {} }
  };
  const changes = [];
  if (prev.company.name !== db.config.company.name) {
    changes.push(`Company Name: "${prev.company.name}" \u2192 "${db.config.company.name}"`);
  }
  if (prev.company.tagline !== db.config.company.tagline) {
    changes.push(`Tagline: "${prev.company.tagline}" \u2192 "${db.config.company.tagline}"`);
  }
  if (prev.company.currency !== db.config.company.currency) {
    changes.push(`Currency: "${prev.company.currency}" \u2192 "${db.config.company.currency}"`);
  }
  if (prev.security.globalOtpEnabled !== db.config.security.globalOtpEnabled) {
    changes.push(`Global OTP: ${prev.security.globalOtpEnabled ? "ON" : "OFF"} \u2192 ${db.config.security.globalOtpEnabled ? "ON" : "OFF"}`);
  }
  if ((prev.security.otpExpirationMinutes ?? 5) !== (db.config.security.otpExpirationMinutes ?? 5)) {
    changes.push(`Default OTP Expiry: ${prev.security.otpExpirationMinutes ?? 5}m \u2192 ${db.config.security.otpExpirationMinutes ?? 5}m`);
  }
  if (prev.security.sessionTimeoutMinutes !== db.config.security.sessionTimeoutMinutes) {
    changes.push(`Session Timeout: ${prev.security.sessionTimeoutMinutes}m \u2192 ${db.config.security.sessionTimeoutMinutes}m`);
  }
  if (prev.security.jwtExpirationHours !== db.config.security.jwtExpirationHours) {
    changes.push(`JWT Expiration: ${prev.security.jwtExpirationHours}h \u2192 ${db.config.security.jwtExpirationHours}h`);
  }
  if (prev.security.maxLoginAttempts !== db.config.security.maxLoginAttempts) {
    changes.push(`Login Attempts: ${prev.security.maxLoginAttempts} \u2192 ${db.config.security.maxLoginAttempts}`);
  }
  if (prev.security.lockoutMinutes !== db.config.security.lockoutMinutes) {
    changes.push(`Lockout: ${prev.security.lockoutMinutes}m \u2192 ${db.config.security.lockoutMinutes}m`);
  }
  if (prev.theme.mode !== db.config.theme.mode) {
    changes.push(`Theme Mode: ${prev.theme.mode} \u2192 ${db.config.theme.mode}`);
  }
  if (prev.theme.primaryColor !== db.config.theme.primaryColor) {
    changes.push(`Primary Color: ${prev.theme.primaryColor} \u2192 ${db.config.theme.primaryColor}`);
  }
  if ((prev.theme.buttonColor || "") !== (db.config.theme.buttonColor || "")) {
    changes.push(`Button Color: ${prev.theme.buttonColor || "Default"} \u2192 ${db.config.theme.buttonColor || "Default"}`);
  }
  if ((prev.theme.headingColor || "") !== (db.config.theme.headingColor || "")) {
    changes.push(`Heading & Breadcrumb Color: ${prev.theme.headingColor || "Inherit Primary"} \u2192 ${db.config.theme.headingColor || "Inherit Primary"}`);
  }
  if ((prev.theme.cardBorderColor || "") !== (db.config.theme.cardBorderColor || "")) {
    changes.push(`Card Border Color: ${prev.theme.cardBorderColor || "Default"} \u2192 ${db.config.theme.cardBorderColor || "Default"}`);
  }
  if ((prev.theme.cardBorderDisplay || "hairline") !== (db.config.theme.cardBorderDisplay || "hairline")) {
    changes.push(`Card Display Method: ${prev.theme.cardBorderDisplay || "hairline"} \u2192 ${db.config.theme.cardBorderDisplay || "hairline"}`);
  }
  if ((prev.theme.cardBgColor || "") !== (db.config.theme.cardBgColor || "")) {
    changes.push(`Card Surface Color: ${prev.theme.cardBgColor || "Default"} \u2192 ${db.config.theme.cardBgColor || "Default"}`);
  }
  if ((prev.theme.tableBorderColor || "") !== (db.config.theme.tableBorderColor || "")) {
    changes.push(`Table Border Color: ${prev.theme.tableBorderColor || "Default"} \u2192 ${db.config.theme.tableBorderColor || "Default"}`);
  }
  if ((prev.theme.tableHeaderTextColor || "") !== (db.config.theme.tableHeaderTextColor || "")) {
    changes.push(`Table Header Color: ${prev.theme.tableHeaderTextColor || "Default"} \u2192 ${db.config.theme.tableHeaderTextColor || "Default"}`);
  }
  if ((prev.theme.backgroundColor || "") !== (db.config.theme.backgroundColor || "")) {
    changes.push(`Background Color: ${prev.theme.backgroundColor || "Default"} \u2192 ${db.config.theme.backgroundColor || "Default"}`);
  }
  if ((prev.theme.textColor || "") !== (db.config.theme.textColor || "")) {
    changes.push(`Text Color: ${prev.theme.textColor || "Default"} \u2192 ${db.config.theme.textColor || "Default"}`);
  }
  if ((prev.theme.sidebarBgColor || "") !== (db.config.theme.sidebarBgColor || "")) {
    changes.push(`Sidebar Background: ${prev.theme.sidebarBgColor || "Default"} \u2192 ${db.config.theme.sidebarBgColor || "Default"}`);
  }
  if ((prev.theme.sidebarTextColor || "") !== (db.config.theme.sidebarTextColor || "")) {
    changes.push(`Sidebar Text: ${prev.theme.sidebarTextColor || "Default"} \u2192 ${db.config.theme.sidebarTextColor || "Default"}`);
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
    eventName: "System Configuration Changes",
    description: changes.length > 0 ? `Updated system configuration: ${changes.join("; ")}.` : `Saved system configuration settings.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "System Configuration Updated",
    impactedEntity: "SystemConfig",
    module: "Settings",
    ...parseClientMeta(req)
  });
  persist();
  res.json({ config: db.config });
});
adminRouter.post("/settings/test-smtp", requireAuth, requirePermission("settings", "update"), async (req, res) => {
  const smtp = req.body.smtp || getDb().config.smtp;
  if (!smtp.host || !smtp.user || !smtp.pass) {
    res.status(400).json({
      error: "Please enter SMTP Host, User, and App Password to test live SMTP delivery."
    });
    return;
  }
  try {
    const transporter = nodemailer.createTransport({
      host: smtp.host,
      port: Number(smtp.port || 465),
      secure: Number(smtp.port || 465) === 465,
      auth: { user: smtp.user, pass: smtp.pass }
    });
    await transporter.verify();
    addAuditLog({
      eventName: "SMTP Connection Verified",
      description: `Verified SMTP connection to ${smtp.host}:${smtp.port || 465} for ${smtp.user}.`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      action: "SMTP Test Passed",
      impactedEntity: String(smtp.host),
      module: "Settings",
      ...parseClientMeta(req)
    });
    res.json({ success: true, message: `SMTP connection to ${smtp.host} verified successfully.` });
  } catch (err) {
    addAuditLog({
      eventName: "SMTP Connection Test Failed",
      description: `SMTP test to ${smtp.host} failed: ${err.message}`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      action: "SMTP Test Failed",
      impactedEntity: String(smtp.host),
      module: "Settings",
      ...parseClientMeta(req)
    });
    res.status(400).json({ error: `SMTP verification failed: ${err.message}` });
  }
});
adminRouter.get("/backup/export", requireAuth, requirePermission("settings", "export"), (req, res) => {
  const db = getDb();
  db.config.backup.lastBackupAt = (/* @__PURE__ */ new Date()).toISOString();
  addAuditLog({
    eventName: "System Backup Exported",
    description: `Downloaded full database backup snapshot.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Backup Exported",
    impactedEntity: "Database",
    module: "Settings",
    ...parseClientMeta(req)
  });
  persist();
  res.json(db);
});
adminRouter.post("/backup/restore", requireAuth, requirePermission("settings", "update"), async (req, res) => {
  const snapshot = req.body;
  if (!snapshot || !Array.isArray(snapshot.users) || !Array.isArray(snapshot.products)) {
    res.status(400).json({ error: "Invalid backup snapshot format" });
    return;
  }
  replaceDb(snapshot);
  await flushPostgresWrites();
  addAuditLog({
    eventName: "System Backup Restored",
    description: `Restored system state from backup snapshot.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Backup Restored",
    impactedEntity: "Database",
    module: "Settings",
    ...parseClientMeta(req)
  });
  res.json({ success: true });
});
adminRouter.post("/database/reconnect", requireAuth, requirePermission("settings", "update"), async (req, res) => {
  const envPath = path3.resolve(process.cwd(), ".env");
  if (fs3.existsSync(envPath)) {
    dotenv.config({ path: envPath, override: true });
  }
  const result = await initDb();
  await syncRequestContextAfterReconnect();
  const status = getStorageStatus();
  addAuditLog({
    eventName: "Database Reconnect Tested",
    description: `Executed database reconnect check (active backend: ${result.backend}).`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Database Reconnect",
    impactedEntity: "Database",
    module: "Settings",
    ...parseClientMeta(req)
  });
  res.json({
    ...status,
    reconnected: result.backend === "postgres"
  });
});

// server/routes/auth.routes.ts
import bcrypt2 from "bcryptjs";
import { Router as Router3 } from "express";

// server/utils/otp.ts
import nodemailer2 from "nodemailer";
var otpStore = /* @__PURE__ */ new Map();
function isValidEthiopianPhone(phone) {
  const cleaned = phone.replace(/[\s-]/g, "");
  return /^(\+251|251|0)(9|7)\d{8}$/.test(cleaned);
}
function normalizeEthiopianPhone(phone) {
  const cleaned = phone.replace(/[\s-]/g, "");
  if (cleaned.startsWith("0")) return `+251${cleaned.slice(1)}`;
  if (cleaned.startsWith("251")) return `+${cleaned}`;
  return cleaned;
}
function maskEmail(email) {
  const parts = email.split("@");
  if (parts.length !== 2) return email;
  const [local, domain] = parts;
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${"*".repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}
function maskPhone(phone) {
  const normalized = normalizeEthiopianPhone(phone);
  if (normalized.length < 7) return normalized;
  return `${normalized.slice(0, 6)}****${normalized.slice(-2)}`;
}
function validatePasswordAgainstPolicy(password) {
  const policy = getDb().config.security.passwordPolicy;
  if (password.length < policy.minLength) {
    return `Password must be at least ${policy.minLength} characters long.`;
  }
  if (policy.requireUppercase && !/[A-Z]/.test(password)) {
    return "Password must contain at least one uppercase letter.";
  }
  if (policy.requireNumber && !/\d/.test(password)) {
    return "Password must contain at least one number.";
  }
  if (policy.requireSpecial && !/[^A-Za-z0-9]/.test(password)) {
    return "Password must contain at least one special character.";
  }
  return null;
}
async function issueOtp(params) {
  const code = String(Math.floor(1e5 + Math.random() * 9e5));
  const normalizedPhone = normalizeEthiopianPhone(params.phone);
  const config = getDb().config;
  const expiryMinutes = Math.max(
    1,
    Math.min(120, Number(params.expiryMinutes || config.security.otpExpirationMinutes || 5))
  );
  otpStore.set(params.userId, {
    code,
    userId: params.userId,
    expiresAt: Date.now() + expiryMinutes * 60 * 1e3,
    expiryMinutes
  });
  const deliveredChannels = [];
  const smtpHost = process.env.SMTP_HOST || config.smtp.host || "smtp.gmail.com";
  const smtpPort = Number(process.env.SMTP_PORT || config.smtp.port || 465);
  const smtpUser = process.env.SMTP_USER || config.smtp.user || "";
  const smtpPass = process.env.SMTP_PASS || config.smtp.pass || "";
  const smtpFrom = process.env.SMTP_FROM || config.smtp.from || smtpUser;
  const emailPromise = (async () => {
    if (smtpUser && smtpPass && params.email) {
      try {
        const transporter = nodemailer2.createTransport({
          host: smtpHost,
          port: smtpPort,
          secure: smtpPort === 465,
          auth: {
            user: smtpUser,
            pass: smtpPass
          }
        });
        await transporter.sendMail({
          from: smtpFrom,
          to: params.email,
          subject: "Guansa Ma'ed Security Verification Code",
          text: `Hello ${params.fullName},

Your Guansa Ma'ed verification code is: ${code}
This code expires in ${expiryMinutes} minute(s).

If you did not request this sign-in, please contact your administrator immediately.`
        });
        deliveredChannels.push("Email (SMTP)");
      } catch (err) {
        console.warn("[OTP] Email SMTP delivery error:", err);
      }
    } else {
      console.log(
        `[OTP EMAIL] To: ${params.email} | Code: ${code} | Expires in ${expiryMinutes}m`
      );
      deliveredChannels.push("Email");
    }
  })();
  const smsPromise = (async () => {
    const smsMessage = `Guansa Ma'ed OTP: ${code}. Valid for ${expiryMinutes} min.`;
    if (config.sms.enabled && config.sms.apiUrl && config.sms.apiKey && normalizedPhone) {
      try {
        await fetch(config.sms.apiUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${config.sms.apiKey}`
          },
          body: JSON.stringify({
            to: normalizedPhone,
            from: config.sms.senderId || "GUANSAMAED",
            message: smsMessage
          })
        });
        deliveredChannels.push(`SMS (${config.sms.senderId || "Gateway"})`);
      } catch (err) {
        console.warn("[OTP] SMS gateway delivery error:", err);
      }
    } else {
      console.log(
        `[OTP SMS] To: ${normalizedPhone} | Sender: ${config.sms.senderId || "GUANSAMAED"} | Message: ${smsMessage}`
      );
      deliveredChannels.push(`SMS (${config.sms.senderId || "GUANSAMAED"})`);
    }
  })();
  await Promise.allSettled([emailPromise, smsPromise]);
  return {
    emailDestination: maskEmail(params.email),
    phoneDestination: maskPhone(normalizedPhone),
    deliveredChannels: deliveredChannels.length > 0 ? deliveredChannels : ["Email", "SMS"],
    expiresInMinutes: expiryMinutes
  };
}
function verifyOtpCode(userId, code) {
  const rec = otpStore.get(userId);
  if (!rec) return false;
  if (Date.now() > rec.expiresAt) {
    otpStore.delete(userId);
    return false;
  }
  if (rec.code !== code.trim()) return false;
  otpStore.delete(userId);
  return true;
}

// server/routes/auth.routes.ts
var authRouter = Router3();
authRouter.post("/login", async (req, res) => {
  const { identifier, password } = req.body;
  if (!identifier || !password) {
    res.status(400).json({ error: "Username/Email and password are required" });
    return;
  }
  const db = getDb();
  const meta = parseClientMeta(req);
  const normalized = identifier.trim().toLowerCase();
  const user = db.users.find(
    (u) => !u.deletedAt && (u.username.toLowerCase() === normalized || u.email.toLowerCase() === normalized)
  );
  if (!user) {
    addAuditLog({
      eventName: "Failed Login Attempt",
      description: `Unknown account login attempt for "${identifier}".`,
      actorId: "anonymous",
      actorName: identifier,
      action: "Login Failed",
      impactedEntity: identifier,
      module: "Auth",
      ...meta
    });
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }
  if (user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now()) {
    addAuditLog({
      eventName: "Blocked Login (Account Locked)",
      description: `Blocked login attempt for locked user ${user.fullName} (@${user.username}).`,
      actorId: user.id,
      actorName: user.fullName,
      action: "Login Blocked (Locked)",
      impactedEntity: user.username,
      module: "Auth",
      ...meta
    });
    res.status(423).json({
      error: `Account temporarily locked due to repeated failed attempts. Try again after ${new Date(user.lockedUntil).toLocaleTimeString()}.`
    });
    return;
  }
  if (user.status === "DISABLED") {
    addAuditLog({
      eventName: "Blocked Login (Account Disabled)",
      description: `Blocked login attempt for disabled user ${user.fullName} (@${user.username}).`,
      actorId: user.id,
      actorName: user.fullName,
      action: "Login Blocked (Disabled)",
      impactedEntity: user.username,
      module: "Auth",
      ...meta
    });
    res.status(403).json({ error: "This user account has been disabled by an administrator." });
    return;
  }
  const match = bcrypt2.compareSync(password, user.passwordHash || "");
  if (!match) {
    user.failedAttempts = (user.failedAttempts || 0) + 1;
    const maxAttempts = db.config.security.maxLoginAttempts || 5;
    if (user.failedAttempts >= maxAttempts) {
      user.status = "LOCKED";
      user.lockedUntil = new Date(
        Date.now() + (db.config.security.lockoutMinutes || 15) * 6e4
      ).toISOString();
    }
    db.deviceSessions.unshift({
      id: uid("dev"),
      userId: user.id,
      username: user.username,
      ipAddress: meta.ipAddress,
      device: meta.deviceInfo,
      browser: meta.browserInfo,
      location: meta.location,
      status: "FAILED",
      loginAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    if (db.config.notifications?.failedLoginAlerts !== false) {
      pushAlert({
        type: "FAILED_LOGIN",
        severity: user.failedAttempts >= maxAttempts ? "CRITICAL" : "WARNING",
        title: `Failed Login Alert: ${user.username}`,
        message: `${user.failedAttempts} consecutive failed login attempt(s) from ${meta.ipAddress} (${meta.browserInfo}).`,
        branchId: user.branchId
      });
    }
    addAuditLog({
      eventName: "Failed Login Attempt",
      description: `Invalid password entered for user ${user.username} (Attempt #${user.failedAttempts}).`,
      actorId: user.id,
      actorName: user.fullName,
      action: "Login Failed",
      impactedEntity: user.username,
      module: "Auth",
      ...meta
    });
    persist();
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }
  user.failedAttempts = 0;
  user.lockedUntil = null;
  if (user.status === "LOCKED") user.status = "ACTIVE";
  const expiryDays = db.config.security.passwordPolicy.expiryDays || 90;
  const ageDays = (Date.now() - new Date(user.passwordUpdatedAt).getTime()) / 864e5;
  if (ageDays > expiryDays && db.config.notifications?.passwordExpiryAlerts !== false) {
    pushAlert({
      type: "PASSWORD_EXPIRY",
      severity: "WARNING",
      title: `Password Expiry Alert: ${user.fullName}`,
      message: `Password is ${Math.floor(ageDays)} days old (policy: ${expiryDays} days). Please update password.`,
      branchId: user.branchId
    });
  }
  const requiresOtp = db.config.security.globalOtpEnabled || db.config.security.twoFactorEnforced || user.otpEnabled;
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
      expiryMinutes
    });
    const otpToken = signJwt(
      {
        userId: user.id,
        username: user.username,
        roleId: user.roleId,
        type: "otp_pending"
      },
      Math.max(1, Math.ceil(expiryMinutes / 60))
    );
    db.deviceSessions.unshift({
      id: uid("dev"),
      userId: user.id,
      username: user.username,
      ipAddress: meta.ipAddress,
      device: meta.deviceInfo,
      browser: meta.browserInfo,
      location: meta.location,
      status: "OTP_PENDING",
      loginAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    addAuditLog({
      eventName: "Login OTP Issued",
      description: `Issued 2FA login OTP for ${user.fullName} (@${user.username}) via ${otpInfo.deliveredChannels.join(" + ") || "configured channels"}.`,
      actorId: user.id,
      actorName: user.fullName,
      action: "OTP Dispatched",
      impactedEntity: user.username,
      module: "Auth",
      ...meta
    });
    persist();
    res.json({
      otpRequired: true,
      otpToken,
      emailDestination: otpInfo.emailDestination,
      phoneDestination: otpInfo.phoneDestination,
      deliveredChannels: otpInfo.deliveredChannels,
      expiresInMinutes: otpInfo.expiresInMinutes
    });
    return;
  }
  user.lastLogin = (/* @__PURE__ */ new Date()).toISOString();
  db.deviceSessions.unshift({
    id: uid("dev"),
    userId: user.id,
    username: user.username,
    ipAddress: meta.ipAddress,
    device: meta.deviceInfo,
    browser: meta.browserInfo,
    location: meta.location,
    status: "SUCCESS",
    loginAt: user.lastLogin
  });
  addAuditLog({
    eventName: "User Login",
    description: `${user.fullName} (@${user.username}) signed in successfully.`,
    actorId: user.id,
    actorName: user.fullName,
    action: "User Sign-In",
    impactedEntity: user.username,
    module: "Auth",
    ...meta
  });
  persist();
  const token = signJwt(
    {
      userId: user.id,
      username: user.username,
      roleId: user.roleId,
      type: "session"
    },
    db.config.security.jwtExpirationHours || 12
  );
  res.json({
    otpRequired: false,
    token,
    user: sanitizeUser(user)
  });
});
authRouter.post("/verify-otp", (req, res) => {
  const { otpToken, code } = req.body;
  if (!otpToken || !code) {
    res.status(400).json({ error: "OTP token and verification code are required" });
    return;
  }
  try {
    const decoded = verifyJwt(otpToken);
    if (decoded.type !== "otp_pending") {
      res.status(400).json({ error: "Invalid OTP session token" });
      return;
    }
    const db = getDb();
    const meta = parseClientMeta(req);
    const user = db.users.find((u) => u.id === decoded.userId && !u.deletedAt);
    const valid = verifyOtpCode(decoded.userId, code);
    if (!valid) {
      addAuditLog({
        eventName: "Failed OTP Verification",
        description: `Invalid or expired OTP code entered for ${user?.fullName || decoded.username} (@${decoded.username}).`,
        actorId: user?.id || decoded.userId,
        actorName: user?.fullName || decoded.username,
        action: "OTP Verification Failed",
        impactedEntity: decoded.username,
        module: "Auth",
        ...meta
      });
      res.status(401).json({ error: "Invalid or expired OTP verification code" });
      return;
    }
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    user.lastLogin = (/* @__PURE__ */ new Date()).toISOString();
    db.deviceSessions.unshift({
      id: uid("dev"),
      userId: user.id,
      username: user.username,
      ipAddress: meta.ipAddress,
      device: meta.deviceInfo,
      browser: meta.browserInfo,
      location: meta.location,
      status: "SUCCESS",
      loginAt: user.lastLogin
    });
    addAuditLog({
      eventName: "User Login (OTP Verified)",
      description: `${user.fullName} (@${user.username}) verified OTP code and signed in.`,
      actorId: user.id,
      actorName: user.fullName,
      action: "OTP Login Verified",
      impactedEntity: user.username,
      module: "Auth",
      ...meta
    });
    persist();
    const token = signJwt(
      {
        userId: user.id,
        username: user.username,
        roleId: user.roleId,
        type: "session"
      },
      db.config.security.jwtExpirationHours || 12
    );
    res.json({ token, user: sanitizeUser(user) });
  } catch {
    addAuditLog({
      eventName: "Expired OTP Session",
      description: "Attempted OTP verification using an invalid or expired OTP session token.",
      actorId: "anonymous",
      actorName: "Unverified Session",
      action: "OTP Session Expired",
      impactedEntity: "OTP Session",
      module: "Auth",
      ...parseClientMeta(req)
    });
    res.status(401).json({ error: "OTP verification session expired" });
  }
});
authRouter.post("/resend-otp", async (req, res) => {
  const { otpToken } = req.body;
  if (!otpToken) {
    res.status(400).json({ error: "OTP token required" });
    return;
  }
  try {
    const decoded = verifyJwt(otpToken);
    const db = getDb();
    const user = db.users.find((u) => u.id === decoded.userId && !u.deletedAt);
    if (!user) {
      res.status(404).json({ error: "User not found" });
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
      expiryMinutes
    });
    addAuditLog({
      eventName: "Login OTP Resent",
      description: `Resent login OTP code for ${user.fullName} (@${user.username}) via ${otpInfo.deliveredChannels.join(" + ") || "configured channels"}.`,
      actorId: user.id,
      actorName: user.fullName,
      action: "OTP Resent",
      impactedEntity: user.username,
      module: "Auth",
      ...parseClientMeta(req)
    });
    res.json({
      emailDestination: otpInfo.emailDestination,
      phoneDestination: otpInfo.phoneDestination,
      deliveredChannels: otpInfo.deliveredChannels,
      expiresInMinutes: otpInfo.expiresInMinutes
    });
  } catch {
    res.status(401).json({ error: "OTP token expired" });
  }
});
authRouter.get("/me", requireAuth, (req, res) => {
  res.json({ user: req.authUser });
});
authRouter.post("/logout", requireAuth, (req, res) => {
  const meta = parseClientMeta(req);
  addAuditLog({
    eventName: "User Logout",
    description: `${req.authUser.fullName} (@${req.authUser.username}) signed out.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "User Sign-Out",
    impactedEntity: req.authUser.username,
    module: "Auth",
    ...meta
  });
  res.json({ success: true });
});
authRouter.post("/change-password", requireAuth, (req, res) => {
  const { oldPassword, newPassword, confirmPassword } = req.body;
  if (!newPassword || !confirmPassword) {
    res.status(400).json({ error: "New password and confirmation are required" });
    return;
  }
  if (newPassword !== confirmPassword) {
    res.status(400).json({ error: "New password and confirm password do not match" });
    return;
  }
  const policyError = validatePasswordAgainstPolicy(newPassword);
  if (policyError) {
    res.status(400).json({ error: policyError });
    return;
  }
  const db = getDb();
  const user = db.users.find((u) => u.id === req.authUser.id && !u.deletedAt);
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  if (!user.mustChangePassword) {
    if (!oldPassword || !bcrypt2.compareSync(oldPassword, user.passwordHash || "")) {
      res.status(400).json({ error: "Current password is incorrect" });
      return;
    }
  }
  user.passwordHash = bcrypt2.hashSync(newPassword, 10);
  user.mustChangePassword = false;
  user.passwordUpdatedAt = (/* @__PURE__ */ new Date()).toISOString();
  const meta = parseClientMeta(req);
  addAuditLog({
    eventName: "Password Changed",
    description: `${user.fullName} (@${user.username}) changed their account password.`,
    actorId: user.id,
    actorName: user.fullName,
    action: "Self Password Change",
    impactedEntity: user.username,
    module: "Auth",
    ...meta
  });
  persist();
  res.json({ success: true, user: sanitizeUser(user) });
});

// server/routes/catalog.routes.ts
import { Router as Router4 } from "express";
var catalogRouter = Router4();
catalogRouter.post("/categories", requireAuth, requirePermission("categories", "create"), (req, res) => {
  const { name, description, categoryType, parentId, status } = req.body;
  if (!name) {
    res.status(400).json({ error: "Category name is required" });
    return;
  }
  const resolvedType = categoryType === "RAW_MATERIAL" ? "RAW_MATERIAL" : "PRODUCT";
  const db = getDb();
  const category = {
    id: uid("cat"),
    name: String(name).trim(),
    description: String(description || ""),
    categoryType: resolvedType,
    parentId: parentId || null,
    status: status || "ACTIVE",
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    deletedAt: null
  };
  db.categories.unshift(category);
  addAuditLog({
    eventName: "Category Created",
    description: `Created ${resolvedType === "RAW_MATERIAL" ? "Raw Material" : "Product"} category "${category.name}" (Status: ${category.status}).`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Category Created",
    impactedEntity: category.name,
    module: "Categories",
    ...parseClientMeta(req)
  });
  persist();
  res.status(201).json(category);
});
catalogRouter.put("/categories/:id", requireAuth, requirePermission("categories", "update"), (req, res) => {
  const db = getDb();
  const cat = db.categories.find((c) => c.id === req.params.id && !c.deletedAt);
  if (!cat) {
    res.status(404).json({ error: "Category not found" });
    return;
  }
  const { name, description, categoryType, parentId, status } = req.body;
  const changes = [];
  if (name && String(name).trim() !== cat.name) {
    changes.push(`Name: "${cat.name}" \u2192 "${String(name).trim()}"`);
    cat.name = String(name).trim();
  }
  if (description !== void 0 && String(description) !== cat.description) {
    changes.push(`Description updated`);
    cat.description = String(description);
  }
  if (categoryType === "RAW_MATERIAL" || categoryType === "PRODUCT") {
    if (categoryType !== cat.categoryType) {
      changes.push(`Type: ${cat.categoryType || "PRODUCT"} \u2192 ${categoryType}`);
      cat.categoryType = categoryType;
    }
  }
  if (parentId !== void 0 && (parentId || null) !== cat.parentId) {
    const prevParent = db.categories.find((c) => c.id === cat.parentId)?.name || "Root";
    const nextParent = db.categories.find((c) => c.id === parentId)?.name || "Root";
    changes.push(`Parent: "${prevParent}" \u2192 "${nextParent}"`);
    cat.parentId = parentId || null;
  }
  if (status && status !== cat.status) {
    changes.push(`Status: ${cat.status} \u2192 ${status}`);
    cat.status = status;
  }
  addAuditLog({
    eventName: "Category Updated",
    description: changes.length > 0 ? `Updated category "${cat.name}": ${changes.join("; ")}.` : `Saved category "${cat.name}" with no field changes.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Category Updated",
    impactedEntity: cat.name,
    module: "Categories",
    ...parseClientMeta(req)
  });
  persist();
  res.json(cat);
});
catalogRouter.delete("/categories/:id", requireAuth, requirePermission("categories", "delete"), (req, res) => {
  const db = getDb();
  const cat = db.categories.find((c) => c.id === req.params.id && !c.deletedAt);
  if (!cat) {
    res.status(404).json({ error: "Category not found" });
    return;
  }
  cat.deletedAt = (/* @__PURE__ */ new Date()).toISOString();
  addAuditLog({
    eventName: "Category Deleted",
    description: `Archived category "${cat.name}".`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Category Archived",
    impactedEntity: cat.name,
    module: "Categories",
    ...parseClientMeta(req)
  });
  persist();
  res.json({ success: true });
});
catalogRouter.get("/products/next-codes", requireAuth, (req, res) => {
  const mods = req.authPermissions?.modules;
  if (!mods?.products?.view && !mods?.products?.create && !mods?.products?.update) {
    res.status(403).json({ error: "Permission denied" });
    return;
  }
  const db = getDb();
  res.json({
    sku: suggestNextUniqueSku(db.products),
    barcode: suggestNextUniqueBarcode(db.products)
  });
});
catalogRouter.post("/products", requireAuth, requirePermission("products", "create"), (req, res) => {
  const body = req.body;
  const db = getDb();
  const sourceMaterial = body.sourceMaterialId ? db.products.find((p) => p.id === String(body.sourceMaterialId) && !p.deletedAt) : void 0;
  const trimmedName = String(body.name || sourceMaterial?.name || "").trim();
  const normalizedSku = normalizeSku(body.sku || suggestNextUniqueSku(db.products));
  if (!trimmedName || !normalizedSku || !body.categoryId) {
    res.status(400).json({ error: "Product name (from Available Raw Materials), SKU, and category are required" });
    return;
  }
  const dupSku = findDuplicateProductBySku(db.products, normalizedSku);
  if (dupSku) {
    res.status(409).json({
      error: `SKU "${normalizedSku}" is already in use by "${dupSku.name}" across branches`
    });
    return;
  }
  const requestedBarcode = normalizeBarcode(body.barcode);
  if (requestedBarcode) {
    const dupBarcode = findDuplicateProductByBarcode(db.products, requestedBarcode);
    if (dupBarcode) {
      res.status(409).json({
        error: `Barcode "${requestedBarcode}" is already in use by "${dupBarcode.name}" (${dupBarcode.sku}) across branches`
      });
      return;
    }
  }
  const assignedBarcode = requestedBarcode || suggestNextUniqueBarcode(db.products);
  const initialQty = Number(body.currentQty || 0);
  const targetBranch = body.branchId || req.authUser.branchId || "branch-bole";
  if (!assertBranchAccess(req, res, targetBranch)) return;
  const branchStocks = { [targetBranch]: initialQty };
  const resolvedCostPrice = sourceMaterial ? Number(sourceMaterial.costPrice || 0) : Number(body.costPrice || 0);
  const resolvedUnit = String(body.unit || sourceMaterial?.unit || "Piece");
  const product = {
    id: uid("prod"),
    name: trimmedName,
    sku: normalizedSku,
    barcode: assignedBarcode,
    categoryId: String(body.categoryId),
    unit: resolvedUnit,
    variant: String(body.variant || ""),
    costPrice: resolvedCostPrice,
    sellingPrice: Number(body.sellingPrice || 0),
    reorderLevel: Number(body.reorderLevel || 5),
    currentQty: initialQty,
    branchStocks,
    imageUrl: body.imageUrl || void 0,
    trackExpiry: Boolean(body.trackExpiry),
    isFinishedGood: body.isFinishedGood !== void 0 ? Boolean(body.isFinishedGood) : true,
    allowDirectSale: body.allowDirectSale !== void 0 ? Boolean(body.allowDirectSale) : true,
    externalAliases: Array.isArray(body.externalAliases) ? body.externalAliases.map((s) => String(s).trim()).filter(Boolean) : [],
    status: "ACTIVE",
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    deletedAt: null
  };
  db.products.unshift(product);
  if (initialQty > 0) {
    db.movements.unshift({
      id: uid("mov"),
      productId: product.id,
      branchId: targetBranch,
      type: "GRN_RECEIVE",
      reason: "Opening stock balance",
      quantity: initialQty,
      balanceAfter: initialQty,
      reference: `INIT-${product.sku}`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    });
  }
  evaluateProductAlerts(product, targetBranch);
  addAuditLog({
    eventName: "Product Added",
    description: `Registered product "${product.name}" (SKU: ${product.sku}, Barcode: ${product.barcode}, Cost: ${product.costPrice} ETB, Selling: ${product.sellingPrice} ETB, Opening Qty: ${initialQty} ${product.unit}, Direct POS Sale: ${product.allowDirectSale ? "Yes" : "Recipe Required"}).`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Product Registered",
    impactedEntity: product.name,
    module: "Products",
    ...parseClientMeta(req)
  });
  persist();
  res.status(201).json(product);
});
catalogRouter.post("/products/import", requireAuth, requirePermission("products", "create"), (req, res) => {
  const { items, branchId } = req.body;
  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: "No products found to import" });
    return;
  }
  const db = getDb();
  const targetBranch = branchId || req.authUser.branchId || "branch-bole";
  if (!assertBranchAccess(req, res, targetBranch)) return;
  let imported = 0;
  let skippedDuplicates = 0;
  const usedSkus = /* @__PURE__ */ new Set();
  const usedBarcodes = /* @__PURE__ */ new Set();
  for (const row of items) {
    if (!row.name || !row.sku) continue;
    const sku = normalizeSku(row.sku);
    if (!sku || findDuplicateProductBySku(db.products, sku) || usedSkus.has(sku)) {
      skippedDuplicates++;
      continue;
    }
    const rawBarcode = normalizeBarcode(row.barcode);
    let barcode = rawBarcode;
    if (barcode) {
      if (findDuplicateProductByBarcode(db.products, barcode) || usedBarcodes.has(barcode)) {
        skippedDuplicates++;
        continue;
      }
    } else {
      barcode = suggestNextUniqueBarcode(db.products, usedBarcodes);
    }
    const cat = db.categories.find(
      (c) => !c.deletedAt && c.name.toLowerCase() === String(row.category || "").toLowerCase()
    ) || db.categories.find((c) => !c.deletedAt);
    const qty = Number(row.currentQty || 0);
    const prod = {
      id: uid("prod"),
      name: String(row.name).trim(),
      sku,
      barcode,
      categoryId: cat?.id || "cat-raw",
      unit: String(row.unit || "Piece"),
      variant: String(row.variant || ""),
      costPrice: Number(row.costPrice || 0),
      sellingPrice: Number(row.sellingPrice || 0),
      reorderLevel: Number(row.reorderLevel || 5),
      currentQty: qty,
      branchStocks: { [targetBranch]: qty },
      trackExpiry: Boolean(row.trackExpiry),
      isFinishedGood: Boolean(row.isFinishedGood),
      allowDirectSale: row.allowDirectSale !== void 0 ? Boolean(row.allowDirectSale) : Boolean(row.isFinishedGood),
      status: "ACTIVE",
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      deletedAt: null
    };
    db.products.unshift(prod);
    usedSkus.add(sku);
    usedBarcodes.add(barcode);
    evaluateProductAlerts(prod, targetBranch);
    imported++;
  }
  addAuditLog({
    eventName: "Products Bulk Imported",
    description: `Imported ${imported} products from Excel/CSV sheet into branch "${db.branches.find((b) => b.id === targetBranch)?.name || targetBranch}"${skippedDuplicates > 0 ? ` (${skippedDuplicates} duplicate SKU/barcode rows skipped)` : ""}.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Products Bulk Imported",
    impactedEntity: `${imported} Products`,
    module: "Products",
    ...parseClientMeta(req)
  });
  persist();
  res.json({ imported, skippedDuplicates });
});
catalogRouter.put("/products/:id", requireAuth, requirePermission("products", "update"), (req, res) => {
  const db = getDb();
  const product = db.products.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!product) {
    res.status(404).json({ error: "Product not found" });
    return;
  }
  const body = req.body;
  if (body.sku !== void 0) {
    const nextSku = normalizeSku(body.sku);
    if (!nextSku) {
      res.status(400).json({ error: "SKU cannot be empty" });
      return;
    }
    const dupSku = findDuplicateProductBySku(db.products, nextSku, product.id);
    if (dupSku) {
      res.status(409).json({
        error: `SKU "${nextSku}" is already in use by "${dupSku.name}" across branches`
      });
      return;
    }
  }
  if (body.barcode !== void 0) {
    const nextBarcode = normalizeBarcode(body.barcode);
    if (!nextBarcode) {
      res.status(400).json({ error: "Barcode cannot be empty" });
      return;
    }
    const dupBarcode = findDuplicateProductByBarcode(
      db.products,
      nextBarcode,
      product.id
    );
    if (dupBarcode) {
      res.status(409).json({
        error: `Barcode "${nextBarcode}" is already in use by "${dupBarcode.name}" (${dupBarcode.sku}) across branches`
      });
      return;
    }
  }
  const changes = [];
  if (body.name && String(body.name).trim() !== product.name) {
    changes.push(`Name: "${product.name}" \u2192 "${String(body.name).trim()}"`);
    product.name = String(body.name).trim();
  }
  if (body.sku !== void 0) {
    const nextSku = normalizeSku(body.sku);
    if (nextSku !== product.sku) {
      changes.push(`SKU: "${product.sku}" \u2192 "${nextSku}"`);
      product.sku = nextSku;
    }
  }
  if (body.barcode !== void 0) {
    const nextBarcode = normalizeBarcode(body.barcode);
    if (nextBarcode !== product.barcode) {
      changes.push(`Barcode: "${product.barcode}" \u2192 "${nextBarcode}"`);
      product.barcode = nextBarcode;
    }
  }
  if (body.categoryId && String(body.categoryId) !== product.categoryId) {
    const prevCat = db.categories.find((c) => c.id === product.categoryId)?.name || product.categoryId;
    const nextCat = db.categories.find((c) => c.id === body.categoryId)?.name || body.categoryId;
    changes.push(`Category: "${prevCat}" \u2192 "${nextCat}"`);
    product.categoryId = String(body.categoryId);
  }
  if (body.unit && String(body.unit) !== product.unit) {
    changes.push(`Unit: "${product.unit}" \u2192 "${String(body.unit)}"`);
    product.unit = String(body.unit);
  }
  if (body.variant !== void 0 && String(body.variant) !== product.variant) {
    changes.push(`Variant: "${product.variant || "\u2014"}" \u2192 "${String(body.variant) || "\u2014"}"`);
    product.variant = String(body.variant);
  }
  if (body.costPrice !== void 0 && Number(body.costPrice) !== product.costPrice) {
    changes.push(`Cost Price: ${product.costPrice} \u2192 ${Number(body.costPrice)} ETB`);
    product.costPrice = Number(body.costPrice);
  }
  if (body.sellingPrice !== void 0 && Number(body.sellingPrice) !== product.sellingPrice) {
    changes.push(`Selling Price: ${product.sellingPrice} \u2192 ${Number(body.sellingPrice)} ETB`);
    product.sellingPrice = Number(body.sellingPrice);
  }
  if (body.reorderLevel !== void 0 && Number(body.reorderLevel) !== product.reorderLevel) {
    changes.push(`Reorder Level: ${product.reorderLevel} \u2192 ${Number(body.reorderLevel)}`);
    product.reorderLevel = Number(body.reorderLevel);
  }
  if (body.imageUrl !== void 0 && (body.imageUrl || void 0) !== product.imageUrl) {
    changes.push(`Product image updated`);
    product.imageUrl = body.imageUrl || void 0;
  }
  if (body.trackExpiry !== void 0 && Boolean(body.trackExpiry) !== product.trackExpiry) {
    changes.push(`Track Expiry: ${product.trackExpiry ? "Yes" : "No"} \u2192 ${Boolean(body.trackExpiry) ? "Yes" : "No"}`);
    product.trackExpiry = Boolean(body.trackExpiry);
  }
  if (body.isFinishedGood !== void 0 && Boolean(body.isFinishedGood) !== product.isFinishedGood) {
    changes.push(`Finished Good: ${product.isFinishedGood ? "Yes" : "No"} \u2192 ${Boolean(body.isFinishedGood) ? "Yes" : "No"}`);
    product.isFinishedGood = Boolean(body.isFinishedGood);
  }
  if (body.allowDirectSale !== void 0 && Boolean(body.allowDirectSale) !== Boolean(product.allowDirectSale)) {
    changes.push(`Direct POS Sale: ${product.allowDirectSale ? "Yes" : "No"} \u2192 ${Boolean(body.allowDirectSale) ? "Yes" : "No"}`);
    product.allowDirectSale = Boolean(body.allowDirectSale);
  }
  if (Array.isArray(body.externalAliases)) {
    const cleanAliases = Array.from(
      new Set(body.externalAliases.map((s) => String(s).trim()).filter(Boolean))
    );
    const prevAliases = (product.externalAliases || []).join(", ");
    const nextAliases = cleanAliases.join(", ");
    if (prevAliases !== nextAliases) {
      changes.push(`POS Aliases: [${prevAliases || "\u2014"}] \u2192 [${nextAliases || "\u2014"}]`);
      product.externalAliases = cleanAliases;
    }
  }
  if (body.status && body.status !== product.status) {
    changes.push(`Status: ${product.status} \u2192 ${body.status}`);
    product.status = body.status;
  }
  product.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  evaluateProductAlerts(product);
  addAuditLog({
    eventName: "Product Edited",
    description: changes.length > 0 ? `Updated product "${product.name}" (SKU: ${product.sku}): ${changes.join("; ")}.` : `Saved product "${product.name}" (SKU: ${product.sku}) with no field changes.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Product Catalog Updated",
    impactedEntity: product.name,
    module: "Products",
    ...parseClientMeta(req)
  });
  persist();
  res.json(product);
});
catalogRouter.delete("/products/:id", requireAuth, requirePermission("products", "delete"), (req, res) => {
  const db = getDb();
  const product = db.products.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!product) {
    res.status(404).json({ error: "Product not found" });
    return;
  }
  product.deletedAt = (/* @__PURE__ */ new Date()).toISOString();
  addAuditLog({
    eventName: "Product Deleted",
    description: `Archived product "${product.name}" (SKU: ${product.sku}).`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Product Archived",
    impactedEntity: product.name,
    module: "Products",
    ...parseClientMeta(req)
  });
  persist();
  res.json({ success: true });
});

// server/routes/inventory.routes.ts
import { Router as Router5 } from "express";
var inventoryRouter = Router5();
inventoryRouter.post("/inventory/receive", requireAuth, requirePermission("inventory", "create"), (req, res) => {
  const { productId, branchId, quantity, unitCost, receiveType, reference, batchNumber, expiryDate, reason } = req.body;
  if (!productId || !branchId || !quantity || Number(quantity) <= 0) {
    res.status(400).json({ error: "Raw material, branch, and positive quantity are required" });
    return;
  }
  if (!assertBranchAccess(req, res, String(branchId))) return;
  const db = getDb();
  const product = db.products.find((p) => p.id === productId && !p.deletedAt);
  if (!product) {
    res.status(404).json({ error: "Raw material not found" });
    return;
  }
  if (product.isFinishedGood) {
    res.status(400).json({ error: "Only raw materials can be received in Inventory. Manage finished products in Products or Recipes." });
    return;
  }
  const qty = Number(quantity);
  if (unitCost !== void 0 && Number(unitCost) > 0) {
    product.costPrice = Number(unitCost);
  }
  const ref = reference || `GRN-${Date.now().toString().slice(-6)}`;
  const movType = receiveType || "GRN_RECEIVE";
  adjustProductStock({
    product,
    branchId,
    delta: qty,
    type: movType,
    reason: reason || `Stock received (${movType})`,
    reference: ref,
    batchNumber,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName
  });
  if (batchNumber || expiryDate) {
    db.batches.unshift({
      id: uid("batch"),
      productId: product.id,
      branchId,
      batchNumber: batchNumber || `BCH-${Date.now().toString().slice(-6)}`,
      quantity: qty,
      unitCost: product.costPrice,
      receivedAt: (/* @__PURE__ */ new Date()).toISOString(),
      expiryDate: expiryDate || null,
      deletedAt: null
    });
    evaluateExpiryAndOverstockAlerts();
  }
  const branchName = db.branches.find((b) => b.id === branchId)?.name || branchId;
  addAuditLog({
    eventName: "Stock Received",
    description: `Received ${qty} ${product.unit} of "${product.name}" at "${branchName}" (Ref: ${ref}, Type: ${movType}).`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Stock Received (GRN)",
    impactedEntity: product.name,
    module: "Inventory",
    ...parseClientMeta(req)
  });
  persist();
  res.json({ product });
});
inventoryRouter.post("/inventory/out", requireAuth, requirePermission("inventory", "update"), (req, res) => {
  const { productId, branchId, quantity, outType, reason, reference, items } = req.body;
  if (!branchId) {
    res.status(400).json({ error: "Branch is required" });
    return;
  }
  if (!assertBranchAccess(req, res, String(branchId))) return;
  const rawItems = Array.isArray(items) && items.length > 0 ? items : [{ productId, quantity, outType, reason }];
  if (rawItems.length === 0) {
    res.status(400).json({ error: "At least one raw material line item is required" });
    return;
  }
  const db = getDb();
  const baseOutType = outType || "INTERNAL_CONSUMPTION";
  const baseReason = String(reason || "").trim();
  const cumulativeByProduct = /* @__PURE__ */ new Map();
  const resolvedLines = [];
  for (let idx = 0; idx < rawItems.length; idx += 1) {
    const line = rawItems[idx];
    const pid = line?.productId ? String(line.productId) : "";
    const qty = Number(line?.quantity);
    if (!pid || !Number.isFinite(qty) || qty <= 0) {
      res.status(400).json({
        error: `Line #${idx + 1}: Raw material and positive quantity are required`
      });
      return;
    }
    const product = db.products.find((p) => p.id === pid && !p.deletedAt);
    if (!product) {
      res.status(404).json({ error: `Line #${idx + 1}: Raw material not found` });
      return;
    }
    if (product.isFinishedGood) {
      res.status(400).json({
        error: `Line #${idx + 1}: Only raw materials can be adjusted in Inventory. Manage finished products in Products or Recipes.`
      });
      return;
    }
    const movType = line?.outType || baseOutType || "INTERNAL_CONSUMPTION";
    const prevAccum = cumulativeByProduct.get(product.id) ?? 0;
    const nextAccum = Number((prevAccum + qty).toFixed(4));
    const available = product.branchStocks[branchId] ?? 0;
    if (available < nextAccum && movType !== "ADJUSTMENT") {
      res.status(400).json({
        error: `Line #${idx + 1}: Insufficient "${product.name}" stock at selected branch (available: ${available} ${product.unit}, requested total: ${nextAccum} ${product.unit})`
      });
      return;
    }
    cumulativeByProduct.set(product.id, nextAccum);
    const lineReason = String(line?.reason || baseReason || "").trim() || `Stock issued (${movType})`;
    resolvedLines.push({
      product,
      qty: Number(qty.toFixed(4)),
      movType,
      lineReason
    });
  }
  const ref = String(reference || "").trim() || `OUT-${Date.now().toString().slice(-6)}`;
  for (const line of resolvedLines) {
    adjustProductStock({
      product: line.product,
      branchId: String(branchId),
      delta: -line.qty,
      type: line.movType,
      reason: line.lineReason,
      reference: ref,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName
    });
  }
  const branchName = db.branches.find((b) => b.id === branchId)?.name || branchId;
  const itemsSummary = resolvedLines.map((l) => `${l.qty} ${l.product.unit} "${l.product.name}"`).join(", ");
  addAuditLog({
    eventName: "Stock Issued",
    description: `Issued ${itemsSummary} from "${branchName}" (${baseOutType} \xB7 Ref: ${ref}${baseReason ? ` \xB7 ${baseReason}` : ""}).`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Stock Issued / Adjusted",
    impactedEntity: resolvedLines.length === 1 ? resolvedLines[0].product.name : `${resolvedLines.length} Raw Materials (${ref})`,
    module: "Inventory",
    ...parseClientMeta(req)
  });
  persist();
  const affectedProducts = Array.from(new Set(resolvedLines.map((l) => l.product)));
  res.json({
    product: affectedProducts[0],
    products: affectedProducts,
    reference: ref,
    count: resolvedLines.length
  });
});
inventoryRouter.post("/inventory/transfer", requireAuth, requirePermission("inventory", "update"), (req, res) => {
  const { fromBranchId, toBranchId, productId, quantity, notes, items } = req.body;
  if (!fromBranchId || !toBranchId) {
    res.status(400).json({ error: "Source branch and target branch are required" });
    return;
  }
  if (fromBranchId === toBranchId) {
    res.status(400).json({ error: "Source and destination branches must be different" });
    return;
  }
  if (!assertBranchAccess(req, res, String(fromBranchId)) || !assertBranchAccess(req, res, String(toBranchId))) {
    return;
  }
  const rawItems = Array.isArray(items) && items.length > 0 ? items : [{ productId, quantity }];
  if (rawItems.length === 0) {
    res.status(400).json({ error: "At least one raw material line item is required" });
    return;
  }
  const db = getDb();
  const cumulativeByProduct = /* @__PURE__ */ new Map();
  const resolvedLines = [];
  for (let idx = 0; idx < rawItems.length; idx += 1) {
    const line = rawItems[idx];
    const pid = line?.productId ? String(line.productId) : "";
    const qty = Number(line?.quantity);
    if (!pid || !Number.isFinite(qty) || qty <= 0) {
      res.status(400).json({
        error: `Line #${idx + 1}: Raw material and positive quantity are required`
      });
      return;
    }
    const product = db.products.find((p) => p.id === pid && !p.deletedAt);
    if (!product) {
      res.status(404).json({ error: `Line #${idx + 1}: Raw material not found` });
      return;
    }
    if (product.isFinishedGood) {
      res.status(400).json({
        error: `Line #${idx + 1}: Only raw materials currently available in stock can be transferred between stores.`
      });
      return;
    }
    const prevAccum = cumulativeByProduct.get(product.id) ?? 0;
    const nextAccum = Number((prevAccum + qty).toFixed(4));
    const avail = product.branchStocks[fromBranchId] ?? 0;
    if (avail < nextAccum) {
      res.status(400).json({
        error: `Line #${idx + 1}: Insufficient "${product.name}" stock in source branch (available: ${avail} ${product.unit}, requested total: ${nextAccum} ${product.unit})`
      });
      return;
    }
    cumulativeByProduct.set(product.id, nextAccum);
    resolvedLines.push({
      product,
      qty: Number(qty.toFixed(4))
    });
  }
  const code = `TRF-${Date.now().toString().slice(-6)}`;
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const createdTransfers = [];
  for (const line of resolvedLines) {
    adjustProductStock({
      product: line.product,
      branchId: String(fromBranchId),
      delta: -line.qty,
      type: "TRANSFER_OUT",
      reason: notes || `Transfer to ${toBranchId}`,
      reference: code,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName
    });
    adjustProductStock({
      product: line.product,
      branchId: String(toBranchId),
      delta: line.qty,
      type: "TRANSFER_IN",
      reason: notes || `Transfer from ${fromBranchId}`,
      reference: code,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName
    });
    const transfer = {
      id: uid("trf"),
      transferCode: code,
      fromBranchId: String(fromBranchId),
      toBranchId: String(toBranchId),
      productId: line.product.id,
      quantity: line.qty,
      notes: String(notes || ""),
      status: "COMPLETED",
      createdBy: req.authUser.fullName,
      createdAt: nowIso,
      deletedAt: null
    };
    db.transfers.unshift(transfer);
    createdTransfers.push(transfer);
  }
  const fromName = db.branches.find((b) => b.id === fromBranchId)?.name || fromBranchId;
  const toName = db.branches.find((b) => b.id === toBranchId)?.name || toBranchId;
  const itemsSummary = resolvedLines.map((l) => `${l.qty} ${l.product.unit} "${l.product.name}"`).join(", ");
  addAuditLog({
    eventName: "Stock Transfer Completed",
    description: `Transferred ${itemsSummary} from "${fromName}" \u2192 "${toName}" (${code}).`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Branch Stock Transfer",
    impactedEntity: resolvedLines.length === 1 ? resolvedLines[0].product.name : `${resolvedLines.length} Raw Materials (${code})`,
    module: "Inventory",
    ...parseClientMeta(req)
  });
  persist();
  const affectedProducts = Array.from(new Set(resolvedLines.map((l) => l.product)));
  res.status(201).json({
    transfer: createdTransfers[0],
    transfers: createdTransfers,
    transferCode: code,
    product: affectedProducts[0],
    products: affectedProducts
  });
});
inventoryRouter.get("/purchase-requests", requireAuth, (req, res) => {
  const perms = req.authPermissions;
  if (!perms.modules.inventory?.view && !perms.modules.purchases?.view && !perms.modules.alerts?.view) {
    res.status(403).json({ error: "Permission denied to view purchase requests" });
    return;
  }
  const db = getDb();
  const actor = req.authUser;
  const allBranchesAllowed = hasAllBranchAccess(actor, db);
  const allowedSet = new Set(getUserAllowedBranchIds(actor, db));
  const list = (db.purchaseRequests || []).filter(
    (r) => !r.deletedAt && (allBranchesAllowed || allowedSet.has(r.branchId))
  );
  res.json({ purchaseRequests: list });
});
function generateNextRfqCode(existing) {
  let maxNum = 0;
  for (const r of existing || []) {
    const match = String(r.requestCode || "").trim().match(/^RFQ(\d+)$/i);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `RFQ${String(maxNum + 1).padStart(5, "0")}`;
}
inventoryRouter.post("/purchase-requests", requireAuth, (req, res) => {
  const perms = req.authPermissions;
  if (!perms.modules.inventory?.create && !perms.modules.inventory?.update) {
    res.status(403).json({ error: "Permission denied: inventory purchase request privilege required" });
    return;
  }
  const body = req.body;
  const branchId = body.branchId ? String(body.branchId) : "";
  if (!branchId) {
    res.status(400).json({ error: "Target branch is required" });
    return;
  }
  if (!assertBranchAccess(req, res, branchId)) return;
  const db = getDb();
  const branch = db.branches.find((b) => b.id === branchId && !b.deletedAt);
  if (!branch) {
    res.status(404).json({ error: "Branch not found" });
    return;
  }
  let safeAttachmentDataUrl;
  try {
    safeAttachmentDataUrl = validateAttachmentDataUrl(body.attachmentDataUrl);
  } catch (err) {
    res.status(400).json({ error: err.message || "Invalid attachment file" });
    return;
  }
  const cleanAttachmentName = safeAttachmentDataUrl && body.attachmentName ? String(body.attachmentName).trim() : void 0;
  const rawItems = Array.isArray(body.items) && body.items.length > 0 ? body.items : [
    {
      isNewMaterial: !body.productId,
      productId: body.productId,
      materialName: body.materialName,
      sku: body.sku,
      categoryId: body.categoryId,
      unit: body.unit,
      requestedQty: body.requestedQty,
      estimatedUnitPrice: body.estimatedUnitPrice
    }
  ];
  const normalizedItems = [];
  for (let idx = 0; idx < rawItems.length; idx += 1) {
    const line = rawItems[idx];
    const isNew = Boolean(line.isNewMaterial) || !line.productId;
    const qtyVal = Number(line.requestedQty);
    if (!Number.isFinite(qtyVal) || qtyVal <= 0) {
      res.status(400).json({ error: `Line #${idx + 1}: Requested quantity must be greater than 0` });
      return;
    }
    let parsedPrice;
    if (line.estimatedUnitPrice !== void 0 && line.estimatedUnitPrice !== null && String(line.estimatedUnitPrice).trim() !== "") {
      const pVal = Number(line.estimatedUnitPrice);
      if (!Number.isFinite(pVal) || pVal < 0) {
        res.status(400).json({ error: `Line #${idx + 1}: Optional estimated price must be 0 or greater` });
        return;
      }
      parsedPrice = Number(pVal.toFixed(2));
    }
    if (!isNew) {
      const prod = db.products.find((p) => p.id === String(line.productId) && !p.deletedAt);
      if (!prod) {
        res.status(404).json({ error: `Line #${idx + 1}: Selected raw material was not found` });
        return;
      }
      const cat = db.categories.find((c) => c.id === prod.categoryId && !c.deletedAt);
      normalizedItems.push({
        id: uid("pritm"),
        isNewMaterial: false,
        productId: prod.id,
        materialName: prod.name,
        sku: prod.sku,
        categoryId: prod.categoryId,
        categoryName: cat?.name,
        unit: String(line.unit || prod.unit || "KG").trim() || prod.unit,
        requestedQty: Number(qtyVal.toFixed(4)),
        estimatedUnitPrice: parsedPrice,
        notes: line.notes ? String(line.notes).trim() : void 0
      });
    } else {
      const cleanName = String(line.materialName || "").trim();
      if (!cleanName) {
        res.status(400).json({ error: `Line #${idx + 1}: New raw material name is required` });
        return;
      }
      const fallbackRawCat = db.categories.find((c) => !c.deletedAt && c.categoryType === "RAW_MATERIAL") || db.categories.find((c) => !c.deletedAt);
      const catId = String(line.categoryId || fallbackRawCat?.id || "").trim();
      const cat = db.categories.find((c) => c.id === catId && !c.deletedAt);
      if (!cat) {
        res.status(400).json({ error: `Line #${idx + 1}: Valid category is required for "${cleanName}"` });
        return;
      }
      const cleanUnit = String(line.unit || "KG").trim() || "KG";
      normalizedItems.push({
        id: uid("pritm"),
        isNewMaterial: true,
        productId: void 0,
        materialName: cleanName,
        sku: line.sku ? String(line.sku).trim().toUpperCase() : void 0,
        categoryId: cat.id,
        categoryName: cat.name,
        unit: cleanUnit,
        requestedQty: Number(qtyVal.toFixed(4)),
        estimatedUnitPrice: parsedPrice,
        notes: line.notes ? String(line.notes).trim() : void 0
      });
    }
  }
  const cleanDeliveryEnd = body.deliveryEndDate && String(body.deliveryEndDate).trim() ? String(body.deliveryEndDate).trim() : void 0;
  if (!Array.isArray(db.purchaseRequests)) db.purchaseRequests = [];
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const requestCode = generateNextRfqCode(db.purchaseRequests);
  const firstItem = normalizedItems[0];
  const uniqueUnits = Array.from(new Set(normalizedItems.map((i) => i.unit)));
  const totalRequestedQty = Number(
    normalizedItems.reduce((sum, i) => sum + i.requestedQty, 0).toFixed(4)
  );
  const materialSummary = normalizedItems.map((i) => i.materialName).join(", ");
  const pr = {
    id: uid("preq"),
    requestCode,
    productId: normalizedItems.length === 1 ? firstItem.productId : void 0,
    materialName: materialSummary,
    sku: normalizedItems.map((i) => i.sku).filter(Boolean).join(", "),
    categoryId: firstItem.categoryId,
    branchId: branch.id,
    requestedQty: totalRequestedQty,
    unit: uniqueUnits.length === 1 ? uniqueUnits[0] : "items",
    estimatedUnitPrice: normalizedItems.length === 1 ? firstItem.estimatedUnitPrice : void 0,
    items: normalizedItems,
    deliveryEndDate: cleanDeliveryEnd,
    notes: String(body.notes || "").trim(),
    attachmentName: cleanAttachmentName,
    attachmentDataUrl: safeAttachmentDataUrl,
    status: "PENDING",
    requestedById: req.authUser.id,
    requestedByName: req.authUser.fullName,
    createdAt: nowIso,
    deletedAt: null
  };
  db.purchaseRequests.unshift(pr);
  const itemsText = normalizedItems.map(
    (it) => `${it.materialName}${it.isNewMaterial ? " [New]" : ""} (${it.requestedQty} ${it.unit}${it.estimatedUnitPrice !== void 0 ? ` @ ${it.estimatedUnitPrice.toLocaleString()} ETB` : ""})`
  ).join(", ");
  pushAlert({
    type: "REORDER_TRIGGER",
    severity: "WARNING",
    title: `Purchase Request ${pr.requestCode} (${branch.name}): ${normalizedItems.length === 1 ? firstItem.materialName : `${normalizedItems.length} Materials`}`,
    message: `${req.authUser.fullName} requested ${itemsText} for ${branch.name}${cleanDeliveryEnd ? ` \xB7 Needed by ${cleanDeliveryEnd}` : ""}.`,
    productId: firstItem.productId,
    branchId: branch.id
  });
  addAuditLog({
    eventName: "Purchase Request Created",
    description: `Created Purchase Request ${pr.requestCode} for "${branch.name}": ${itemsText}${cleanDeliveryEnd ? `, Delivery End Date: ${cleanDeliveryEnd}` : ""}${cleanAttachmentName ? ` [Attachment: ${cleanAttachmentName}]` : ""}.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Purchase Request Created",
    impactedEntity: pr.requestCode,
    module: "Inventory",
    ...parseClientMeta(req)
  });
  persist();
  res.status(201).json(pr);
});
inventoryRouter.put("/purchase-requests/:id/review", requireAuth, (req, res) => {
  const perms = req.authPermissions;
  if (!perms.modules.purchases?.update && !perms.modules.purchases?.create) {
    res.status(403).json({ error: "Permission denied: Purchasing Officer privilege required to review purchase requests" });
    return;
  }
  const db = getDb();
  const pr = (db.purchaseRequests || []).find((r) => r.id === req.params.id && !r.deletedAt);
  if (!pr) {
    res.status(404).json({ error: "Purchase request not found" });
    return;
  }
  if (!assertBranchAccess(req, res, pr.branchId)) return;
  if (pr.status !== "PENDING") {
    res.status(400).json({ error: `Purchase request ${pr.requestCode} is already ${pr.status}` });
    return;
  }
  const { decision, acceptedDeliveryDate, reviewNotes, itemReviews } = req.body;
  if (decision !== "ACCEPTED" && decision !== "REJECTED") {
    res.status(400).json({ error: "decision must be ACCEPTED or REJECTED" });
    return;
  }
  if (!Array.isArray(pr.items) || pr.items.length === 0) {
    pr.items = [
      {
        id: `${pr.id}-item-0`,
        isNewMaterial: !pr.productId,
        productId: pr.productId,
        materialName: pr.materialName,
        sku: pr.sku,
        categoryId: pr.categoryId,
        unit: pr.unit,
        requestedQty: pr.requestedQty,
        estimatedUnitPrice: pr.estimatedUnitPrice
      }
    ];
  }
  if (decision === "ACCEPTED") {
    if (Array.isArray(itemReviews) && itemReviews.length > 0) {
      for (let i = 0; i < pr.items.length; i += 1) {
        const it = pr.items[i];
        const match = itemReviews.find((rv) => rv.id && rv.id === it.id) || itemReviews.find((rv) => rv.index === i);
        if (match) {
          const isAcc = Boolean(match.accepted);
          if (isAcc) {
            const q = Number(match.acceptedQty ?? it.requestedQty);
            if (!Number.isFinite(q) || q <= 0) {
              res.status(400).json({
                error: `Accepted quantity must be greater than 0 for "${it.materialName}"`
              });
              return;
            }
            it.accepted = true;
            it.acceptedQty = Number(q.toFixed(4));
          } else {
            it.accepted = false;
            it.acceptedQty = 0;
          }
        } else {
          it.accepted = false;
          it.acceptedQty = 0;
        }
      }
    } else {
      for (const it of pr.items) {
        it.accepted = true;
        it.acceptedQty = it.requestedQty;
      }
    }
    const acceptedItems = pr.items.filter((it) => it.accepted && (it.acceptedQty ?? 0) > 0);
    if (acceptedItems.length === 0) {
      res.status(400).json({
        error: "Select at least one material with a positive accepted quantity to accept this request"
      });
      return;
    }
    pr.acceptedTotalQty = Number(
      acceptedItems.reduce((sum, it) => sum + Number(it.acceptedQty ?? 0), 0).toFixed(4)
    );
  } else {
    for (const it of pr.items) {
      it.accepted = false;
      it.acceptedQty = 0;
    }
    pr.acceptedTotalQty = 0;
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  pr.status = decision;
  pr.reviewedById = req.authUser.id;
  pr.reviewedByName = req.authUser.fullName;
  pr.reviewedAt = nowIso;
  if (acceptedDeliveryDate !== void 0 && String(acceptedDeliveryDate).trim()) {
    pr.acceptedDeliveryDate = String(acceptedDeliveryDate).trim();
  }
  if (reviewNotes !== void 0) {
    pr.reviewNotes = String(reviewNotes).trim();
  }
  const acceptedSummary = decision === "ACCEPTED" ? pr.items.filter((it) => it.accepted).map((it) => `${it.materialName}: ${it.acceptedQty} ${it.unit}`).join(", ") : `${pr.materialName} (${pr.requestedQty} ${pr.unit})`;
  addAuditLog({
    eventName: `Purchase Request ${decision === "ACCEPTED" ? "Accepted" : "Rejected"}`,
    description: `Purchasing Officer ${req.authUser.fullName} ${decision.toLowerCase()} Purchase Request ${pr.requestCode} (${acceptedSummary})${pr.acceptedDeliveryDate ? ` \xB7 Delivery Date: ${pr.acceptedDeliveryDate}` : ""}${pr.reviewNotes ? ` \xB7 ${pr.reviewNotes}` : ""}.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: decision === "ACCEPTED" ? "Purchase Request Accepted" : "Purchase Request Rejected",
    impactedEntity: pr.requestCode,
    module: "Purchases",
    ...parseClientMeta(req)
  });
  persist();
  res.json(pr);
});

// server/routes/recipes.routes.ts
import { Router as Router6 } from "express";
var recipesRouter = Router6();
recipesRouter.get("/recipes/productions", requireAuth, requirePermission("recipes", "view"), (req, res) => {
  const db = getDb();
  const actor = req.authUser;
  const allBranchesAllowed = hasAllBranchAccess(actor, db);
  const allowedSet = new Set(getUserAllowedBranchIds(actor, db));
  const filterOverride = req.query.manualOverride;
  const list = (db.recipeProductions || []).filter((rp) => {
    if (!allBranchesAllowed && !allowedSet.has(rp.branchId)) return false;
    if (filterOverride === "true" && !rp.manualOverride) return false;
    if (filterOverride === "false" && rp.manualOverride) return false;
    return true;
  });
  res.json({ productions: list });
});
function canPrepareRecipe(req) {
  const perms = req.authPermissions;
  if (!perms) return false;
  return Boolean(perms.modules.recipes?.update || perms.modules.recipes?.create);
}
function computeRecipeIngredientCost(ingredients, outputYieldQty) {
  const db = getDb();
  const batchCostRaw = ingredients.reduce((sum, ing) => {
    const prod = db.products.find((p) => p.id === ing.ingredientId && !p.deletedAt);
    return sum + (Number(ing.quantity) || 0) * (Number(prod?.costPrice) || 0);
  }, 0);
  const batchCost = Number(batchCostRaw.toFixed(2));
  const unitCost = outputYieldQty > 0 ? Number((batchCostRaw / outputYieldQty).toFixed(2)) : 0;
  return { batchCost, unitCost };
}
function formatProfitLossLabel(sellingPrice, unitCost) {
  const diff = Number((sellingPrice - unitCost).toFixed(2));
  if (diff > 5e-3) return `Profit +${diff.toFixed(2)} ETB/unit`;
  if (diff < -5e-3) return `Loss ${diff.toFixed(2)} ETB/unit`;
  return `Break-even (0.00 ETB/unit)`;
}
recipesRouter.post("/recipes", requireAuth, requirePermission("recipes", "create"), (req, res) => {
  const {
    name,
    finishedProductId,
    categoryId,
    outputYieldQty,
    outputUnit,
    ingredients,
    sellingPrice,
    branchIds,
    notes,
    initialBatches,
    initialBranchId,
    manualOverride
  } = req.body;
  if (!name || !outputYieldQty || !Array.isArray(ingredients) || ingredients.length === 0) {
    res.status(400).json({ error: "Recipe & product name, yield, and at least one ingredient are required" });
    return;
  }
  const yieldNum = Number(outputYieldQty);
  if (!Number.isFinite(yieldNum) || yieldNum <= 0) {
    res.status(400).json({ error: "Output yield quantity must be greater than 0" });
    return;
  }
  const db = getDb();
  const trimmedName = String(name).trim();
  const { batchCost, unitCost } = computeRecipeIngredientCost(ingredients, yieldNum);
  const parsedSell = sellingPrice !== void 0 && sellingPrice !== null && String(sellingPrice).trim() !== "" ? Number(sellingPrice) : unitCost;
  if (!Number.isFinite(parsedSell) || parsedSell < 0) {
    res.status(400).json({ error: "Selling price must be 0 or greater" });
    return;
  }
  const resolvedSellingPrice = Number(parsedSell.toFixed(2));
  const cleanBranchIds = Array.isArray(branchIds) ? Array.from(new Set(branchIds.map(String).filter(Boolean))) : [];
  const scopeLabel = cleanBranchIds.length > 0 ? cleanBranchIds.map((bid) => db.branches.find((b) => b.id === bid)?.name || bid).join(", ") : "All Branches";
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  let targetProduct = finishedProductId ? db.products.find((p) => p.id === String(finishedProductId) && !p.deletedAt) : void 0;
  let autoCreatedProductId = null;
  const fallbackProductCategory = db.categories.find(
    (c) => !c.deletedAt && c.id === String(categoryId || "")
  ) || db.categories.find((c) => !c.deletedAt && c.categoryType !== "RAW_MATERIAL") || db.categories.find((c) => !c.deletedAt);
  if (!targetProduct) {
    const activeBranches = db.branches.filter((b) => !b.deletedAt);
    const seedBranchIds = cleanBranchIds.length > 0 ? cleanBranchIds : activeBranches.map((b) => b.id);
    const branchStocks = {};
    for (const bid of seedBranchIds) {
      branchStocks[bid] = 0;
    }
    targetProduct = {
      id: uid("prod"),
      name: trimmedName,
      sku: suggestNextUniqueSku(db.products),
      barcode: suggestNextUniqueBarcode(db.products),
      categoryId: fallbackProductCategory?.id || "cat-food",
      unit: String(outputUnit || "Cup"),
      variant: "",
      costPrice: unitCost,
      sellingPrice: resolvedSellingPrice,
      reorderLevel: db.config.notifications.defaultReorderLevel ?? 10,
      currentQty: 0,
      branchStocks,
      trackExpiry: false,
      isFinishedGood: true,
      allowDirectSale: false,
      status: "ACTIVE",
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null
    };
    db.products.unshift(targetProduct);
    autoCreatedProductId = targetProduct.id;
  } else {
    targetProduct.name = trimmedName;
    if (categoryId && fallbackProductCategory) {
      targetProduct.categoryId = fallbackProductCategory.id;
    }
    targetProduct.unit = String(outputUnit || targetProduct.unit);
    targetProduct.costPrice = unitCost;
    targetProduct.sellingPrice = resolvedSellingPrice;
    targetProduct.isFinishedGood = true;
    targetProduct.updatedAt = nowIso;
  }
  const recipe = {
    id: uid("rec"),
    name: trimmedName,
    finishedProductId: targetProduct.id,
    outputYieldQty: yieldNum,
    outputUnit: String(outputUnit || "Cup"),
    ingredients,
    calculatedUnitCost: unitCost,
    calculatedBatchCost: batchCost,
    sellingPrice: resolvedSellingPrice,
    branchIds: cleanBranchIds,
    notes: String(notes || ""),
    isActive: true,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null
  };
  db.recipes.unshift(recipe);
  let initialProduction;
  const initCount = Number(initialBatches || 0);
  if (initCount > 0) {
    const targetBranch = String(initialBranchId || "") || (cleanBranchIds.length === 1 ? cleanBranchIds[0] : "") || req.authUser.branchId || "branch-bole";
    if (!assertBranchAccess(req, res, targetBranch)) {
      db.recipes = db.recipes.filter((r) => r.id !== recipe.id);
      if (autoCreatedProductId) {
        db.products = db.products.filter((p) => p.id !== autoCreatedProductId);
      }
      return;
    }
    if (cleanBranchIds.length > 0 && !cleanBranchIds.includes(targetBranch)) {
      db.recipes = db.recipes.filter((r) => r.id !== recipe.id);
      if (autoCreatedProductId) {
        db.products = db.products.filter((p) => p.id !== autoCreatedProductId);
      }
      res.status(403).json({ error: "This recipe is not enabled for the selected branch" });
      return;
    }
    try {
      const canUseBranchAllocs = Boolean(
        req.authPermissions?.special?.viewAllStockAllocations || req.authPermissions?.modules.recipes?.update || req.authPermissions?.modules.requisitions?.update
      );
      initialProduction = produceRecipeBatch({
        recipeId: recipe.id,
        batchesCount: initCount,
        branchId: targetBranch,
        manualOverride: Boolean(manualOverride) && Boolean(req.authPermissions?.special?.manualRecipeOverride),
        canUseBranchAllocations: canUseBranchAllocs,
        actorId: req.authUser.id,
        actorName: req.authUser.fullName
      });
    } catch (err) {
      db.recipes = db.recipes.filter((r) => r.id !== recipe.id);
      if (autoCreatedProductId) {
        db.products = db.products.filter((p) => p.id !== autoCreatedProductId);
      }
      res.status(400).json({ error: err.message });
      return;
    }
  }
  addAuditLog({
    eventName: "Recipe Created",
    description: `Configured recipe & product "${recipe.name}" (Category: ${fallbackProductCategory?.name || targetProduct.categoryId}, SKU: ${targetProduct.sku}, Yield: ${recipe.outputYieldQty} ${recipe.outputUnit}, Ingredient Cost: ${unitCost.toFixed(2)} ETB/${recipe.outputUnit}, Selling Price: ${resolvedSellingPrice.toFixed(2)} ETB \u2014 ${formatProfitLossLabel(resolvedSellingPrice, unitCost)}, Branches: ${scopeLabel}).`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Recipe Created",
    impactedEntity: recipe.name,
    module: "Recipes",
    ...parseClientMeta(req)
  });
  if (initialProduction) {
    addAuditLog({
      eventName: "Recipe Production Executed",
      description: `Prepared ${initialProduction.producedUnits} ${recipe.outputUnit} of "${initialProduction.finishedProduct.name}" via "${recipe.name}" (${initialProduction.reference}).`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      action: "Recipe Production Executed",
      impactedEntity: recipe.name,
      module: "Recipes",
      ...parseClientMeta(req)
    });
  }
  persist();
  res.status(201).json(initialProduction ? { ...recipe, initialProduction } : recipe);
});
recipesRouter.put("/recipes/:id", requireAuth, requirePermission("recipes", "update"), (req, res) => {
  const db = getDb();
  const recipe = db.recipes.find((r) => r.id === req.params.id && !r.deletedAt);
  if (!recipe) {
    res.status(404).json({ error: "Recipe not found" });
    return;
  }
  const { name, finishedProductId, categoryId, outputYieldQty, outputUnit, ingredients, sellingPrice, branchIds, notes, isActive } = req.body;
  const changes = [];
  if (name && String(name).trim() !== recipe.name) {
    changes.push(`Name: "${recipe.name}" \u2192 "${String(name).trim()}"`);
    recipe.name = String(name).trim();
  }
  if (finishedProductId && String(finishedProductId) !== recipe.finishedProductId) {
    const prevProd = db.products.find((p) => p.id === recipe.finishedProductId)?.name || recipe.finishedProductId;
    const nextProd = db.products.find((p) => p.id === finishedProductId)?.name || finishedProductId;
    changes.push(`Finished Product: "${prevProd}" \u2192 "${nextProd}"`);
    recipe.finishedProductId = String(finishedProductId);
  }
  if (outputYieldQty !== void 0 && Number(outputYieldQty) !== recipe.outputYieldQty) {
    const yieldNum = Number(outputYieldQty);
    if (!Number.isFinite(yieldNum) || yieldNum <= 0) {
      res.status(400).json({ error: "Output yield quantity must be greater than 0" });
      return;
    }
    changes.push(`Yield: ${recipe.outputYieldQty} \u2192 ${yieldNum}`);
    recipe.outputYieldQty = yieldNum;
  }
  if (outputUnit && String(outputUnit) !== recipe.outputUnit) {
    changes.push(`Output Unit: "${recipe.outputUnit}" \u2192 "${String(outputUnit)}"`);
    recipe.outputUnit = String(outputUnit);
  }
  if (Array.isArray(ingredients) && JSON.stringify(ingredients) !== JSON.stringify(recipe.ingredients)) {
    changes.push(`Ingredients: ${recipe.ingredients.length} \u2192 ${ingredients.length} items updated`);
    recipe.ingredients = ingredients;
  }
  if (Array.isArray(branchIds)) {
    const nextBranches = Array.from(new Set(branchIds.map(String).filter(Boolean)));
    const prevBranches = recipe.branchIds || [];
    if (JSON.stringify(prevBranches) !== JSON.stringify(nextBranches)) {
      const fmtScope = (ids) => ids.length > 0 ? ids.map((bid) => db.branches.find((b) => b.id === bid)?.name || bid).join(", ") : "All Branches";
      changes.push(`Branches: "${fmtScope(prevBranches)}" \u2192 "${fmtScope(nextBranches)}"`);
      recipe.branchIds = nextBranches;
    }
  }
  if (notes !== void 0 && String(notes) !== recipe.notes) {
    changes.push(`Production notes updated`);
    recipe.notes = String(notes);
  }
  if (isActive !== void 0 && Boolean(isActive) !== recipe.isActive) {
    changes.push(`Active: ${recipe.isActive ? "Yes" : "No"} \u2192 ${Boolean(isActive) ? "Yes" : "No"}`);
    recipe.isActive = Boolean(isActive);
  }
  const { batchCost, unitCost } = computeRecipeIngredientCost(recipe.ingredients, recipe.outputYieldQty);
  recipe.calculatedBatchCost = batchCost;
  recipe.calculatedUnitCost = unitCost;
  const finishedProd = db.products.find((p) => p.id === recipe.finishedProductId && !p.deletedAt);
  const resolvedSell = sellingPrice !== void 0 && sellingPrice !== null && String(sellingPrice).trim() !== "" ? Number(sellingPrice) : recipe.sellingPrice ?? finishedProd?.sellingPrice ?? unitCost;
  if (!Number.isFinite(resolvedSell) || resolvedSell < 0) {
    res.status(400).json({ error: "Selling price must be 0 or greater" });
    return;
  }
  const roundedSell = Number(resolvedSell.toFixed(2));
  if (recipe.sellingPrice !== roundedSell) {
    changes.push(
      `Selling Price: ${(recipe.sellingPrice ?? 0).toFixed(2)} \u2192 ${roundedSell.toFixed(2)} ETB (${formatProfitLossLabel(roundedSell, unitCost)})`
    );
    recipe.sellingPrice = roundedSell;
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  recipe.updatedAt = nowIso;
  if (finishedProd) {
    finishedProd.name = recipe.name;
    finishedProd.unit = recipe.outputUnit;
    if (categoryId) {
      const nextCat = db.categories.find((c) => c.id === String(categoryId) && !c.deletedAt);
      if (nextCat && nextCat.id !== finishedProd.categoryId) {
        const prevCatName = db.categories.find((c) => c.id === finishedProd.categoryId)?.name || finishedProd.categoryId;
        changes.push(`Product Category: "${prevCatName}" \u2192 "${nextCat.name}"`);
        finishedProd.categoryId = nextCat.id;
      }
    }
    if (!finishedProd.branchStocks) finishedProd.branchStocks = {};
    const targetScopes = recipe.branchIds && recipe.branchIds.length > 0 ? recipe.branchIds : db.branches.filter((b) => !b.deletedAt).map((b) => b.id);
    for (const bid of targetScopes) {
      if (!Object.prototype.hasOwnProperty.call(finishedProd.branchStocks, bid)) {
        finishedProd.branchStocks[bid] = 0;
      }
    }
    finishedProd.costPrice = unitCost;
    finishedProd.sellingPrice = roundedSell;
    finishedProd.isFinishedGood = true;
    finishedProd.updatedAt = nowIso;
  }
  addAuditLog({
    eventName: "Recipe Updated",
    description: changes.length > 0 ? `Updated recipe "${recipe.name}": ${changes.join("; ")}.` : `Saved recipe "${recipe.name}" with no field changes.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Recipe Updated",
    impactedEntity: recipe.name,
    module: "Recipes",
    ...parseClientMeta(req)
  });
  persist();
  res.json(recipe);
});
recipesRouter.post("/recipes/:id/produce", requireAuth, (req, res) => {
  if (!canPrepareRecipe(req)) {
    res.status(403).json({ error: "Access denied: recipe preparation privilege required" });
    return;
  }
  const db = getDb();
  const recipe = db.recipes.find((r) => r.id === req.params.id && !r.deletedAt);
  if (!recipe) {
    res.status(404).json({ error: "Recipe not found" });
    return;
  }
  const { batchesCount, branchId, manualOverride } = req.body;
  if (manualOverride && !req.authPermissions?.special?.manualRecipeOverride) {
    res.status(403).json({ error: "Your role does not permit manual recipe override" });
    return;
  }
  const targetBranch = branchId || req.authUser.branchId || "branch-bole";
  if (!assertBranchAccess(req, res, targetBranch)) return;
  if (recipe.branchIds && recipe.branchIds.length > 0 && !recipe.branchIds.includes(targetBranch)) {
    res.status(403).json({ error: "This recipe is not enabled for the selected branch" });
    return;
  }
  try {
    const canUseBranchAllocations = Boolean(
      req.authPermissions?.special?.viewAllStockAllocations || req.authPermissions?.modules.recipes?.update || req.authPermissions?.modules.requisitions?.update
    );
    const result = produceRecipeBatch({
      recipeId: req.params.id,
      batchesCount: Number(batchesCount || 1),
      branchId: targetBranch,
      manualOverride: Boolean(manualOverride),
      canUseBranchAllocations,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName
    });
    const branchName = db.branches.find((b) => b.id === targetBranch)?.name || targetBranch;
    addAuditLog({
      eventName: result.productionRecord.manualOverride ? "Recipe Production Executed (Manual Override)" : "Recipe Production Executed",
      description: `Prepared ${result.producedUnits} ${recipe.outputUnit} of "${result.finishedProduct.name}" at "${branchName}" via "${recipe.name}" (${result.reference})${result.productionRecord.manualOverride ? " using Manual Override from Available Raw Material without deducting Store stock" : ""}. Updated Products stock to ${result.finishedProduct.branchStockAfter} ${result.finishedProduct.unit}.`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      action: result.productionRecord.manualOverride ? "Recipe Production (Manual Override)" : "Recipe Production Executed",
      impactedEntity: recipe.name,
      module: "Recipes",
      ...parseClientMeta(req)
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
recipesRouter.delete("/recipes/:id", requireAuth, requirePermission("recipes", "delete"), (req, res) => {
  const db = getDb();
  const recipe = db.recipes.find((r) => r.id === req.params.id && !r.deletedAt);
  if (!recipe) {
    res.status(404).json({ error: "Recipe not found" });
    return;
  }
  recipe.deletedAt = (/* @__PURE__ */ new Date()).toISOString();
  addAuditLog({
    eventName: "Recipe Deleted",
    description: `Archived recipe "${recipe.name}".`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Recipe Archived",
    impactedEntity: recipe.name,
    module: "Recipes",
    ...parseClientMeta(req)
  });
  persist();
  res.json({ success: true });
});

// server/routes/requisitions.routes.ts
import { Router as Router7 } from "express";
var requisitionsRouter = Router7();
requisitionsRouter.get("/requisitions", requireAuth, (req, res) => {
  const db = getDb();
  const perms = req.authPermissions;
  const hasRequisitionAccess = Boolean(
    perms.modules.requisitions?.view || perms.modules.inventory?.view || perms.modules.inventory?.update
  );
  if (!hasRequisitionAccess) {
    res.status(403).json({ error: "Permission denied: Inventory or Requisitions view required" });
    return;
  }
  const allBranchesAllowed = hasAllBranchAccess(req.authUser, db);
  const allowedSet = new Set(getUserAllowedBranchIds(req.authUser, db));
  const canSeeAll = Boolean(
    perms.special?.viewAllStockAllocations || perms.modules.requisitions?.update || perms.modules.inventory?.update || perms.modules.reports?.view
  );
  const canSeeAllReqs = Boolean(canSeeAll || perms.modules.inventory?.view);
  const reqs = (db.requisitions || []).filter(
    (r) => !r.deletedAt && (allBranchesAllowed || allowedSet.has(r.branchId))
  );
  const productsById = new Map(
    db.products.filter((p) => !p.deletedAt).map((p) => [p.id, p])
  );
  const allocs = (db.allocations || []).filter((a) => {
    if (!allBranchesAllowed && !allowedSet.has(a.branchId)) return false;
    const prod = productsById.get(a.productId);
    if (!prod) return false;
    return Boolean(
      prod.branchStocks && Object.prototype.hasOwnProperty.call(prod.branchStocks, a.branchId)
    );
  });
  res.json({
    requisitions: canSeeAllReqs ? reqs : reqs.filter((r) => r.requestedById === req.authUser.id),
    allocations: canSeeAll ? allocs : allocs.filter((a) => a.salesPersonId === req.authUser.id)
  });
});
requisitionsRouter.post("/requisitions", requireAuth, requirePermission("requisitions", "create"), (req, res) => {
  const { productId, branchId, requestedQty, notes, items } = req.body;
  const resolvedBranchId = String(branchId || "").trim();
  if (!resolvedBranchId) {
    res.status(400).json({ error: "Source branch is required" });
    return;
  }
  if (!assertBranchAccess(req, res, resolvedBranchId)) return;
  const isBatch = Array.isArray(items);
  const rawLines = isBatch ? items : [{ productId, requestedQty, notes }];
  if (!rawLines || rawLines.length === 0) {
    res.status(400).json({ error: "At least one raw material line is required" });
    return;
  }
  try {
    const db = getDb();
    const branch = db.branches.find((b) => b.id === resolvedBranchId && !b.deletedAt);
    if (!branch) {
      res.status(400).json({ error: "Selected branch not found" });
      return;
    }
    const validatedLines = [];
    for (let i = 0; i < rawLines.length; i++) {
      const line = rawLines[i];
      const pId = String(line?.productId || "").trim();
      const qty = Number(line?.requestedQty);
      if (!pId || !Number.isFinite(qty) || qty <= 0) {
        res.status(400).json({
          error: `Line #${i + 1}: Raw material and positive quantity are required`
        });
        return;
      }
      const prod = db.products.find((p) => p.id === pId && !p.deletedAt);
      if (!prod) {
        res.status(400).json({ error: `Line #${i + 1}: Requested raw material not found` });
        return;
      }
      validatedLines.push({
        productId: prod.id,
        requestedQty: Number(qty.toFixed(4)),
        notes: String(line?.notes ?? notes ?? "").trim(),
        prodName: prod.name
      });
    }
    const createdReversed = [...validatedLines].reverse().map(
      (line) => createStockRequisition({
        productId: line.productId,
        branchId: resolvedBranchId,
        requestedQty: line.requestedQty,
        notes: line.notes,
        actorId: req.authUser.id,
        actorName: req.authUser.fullName
      })
    );
    const created = createdReversed.reverse();
    const branchName = branch.name || resolvedBranchId;
    if (created.length === 1) {
      const record = created[0];
      const prodName = validatedLines[0].prodName;
      addAuditLog({
        eventName: "Raw Material Requested",
        description: `${req.authUser.fullName} requested ${record.requestedQty} ${record.unit} of "${prodName}" from "${branchName}" (${record.requestCode}).`,
        actorId: req.authUser.id,
        actorName: req.authUser.fullName,
        action: "Raw Material Request Submitted",
        impactedEntity: `${record.requestCode} \u2014 ${prodName}`,
        module: "Inventory",
        ...parseClientMeta(req)
      });
    } else {
      const summaryText = created.map((r, idx) => `${r.requestCode}: ${r.requestedQty} ${r.unit} ${validatedLines[idx].prodName}`).join("; ");
      addAuditLog({
        eventName: "Raw Materials Requested (Multi-Line)",
        description: `${req.authUser.fullName} requested ${created.length} raw materials from "${branchName}": ${summaryText}.`,
        actorId: req.authUser.id,
        actorName: req.authUser.fullName,
        action: "Multi-Line Raw Material Request Submitted",
        impactedEntity: `${created.length} Requisitions (${created.map((r) => r.requestCode).join(", ")})`,
        module: "Inventory",
        ...parseClientMeta(req)
      });
    }
    if (isBatch) {
      res.status(201).json({ requisitions: created, count: created.length });
    } else {
      res.status(201).json(created[0]);
    }
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
requisitionsRouter.put("/requisitions/:id/review", requireAuth, (req, res) => {
  const perms = req.authPermissions;
  if (!perms.modules.inventory?.update && !perms.modules.requisitions?.update) {
    res.status(403).json({
      error: "Permission denied: Inventory Update or Requisition Update required"
    });
    return;
  }
  const { decision, approvedQty, reviewNotes } = req.body;
  if (decision !== "APPROVED" && decision !== "REJECTED") {
    res.status(400).json({ error: "Decision must be APPROVED or REJECTED" });
    return;
  }
  try {
    const db = getDb();
    const targetReq = (db.requisitions || []).find((r) => r.id === req.params.id && !r.deletedAt);
    if (!targetReq) {
      res.status(404).json({ error: "Stock requisition not found" });
      return;
    }
    if (!assertBranchAccess(req, res, targetReq.branchId)) return;
    const { requisition, allocation } = reviewStockRequisition({
      requisitionId: req.params.id,
      decision,
      approvedQty: approvedQty !== void 0 ? Number(approvedQty) : void 0,
      reviewNotes: reviewNotes ? String(reviewNotes) : void 0,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName
    });
    const prodName = db.products.find((p) => p.id === requisition.productId)?.name || requisition.productId;
    const branchName = db.branches.find((b) => b.id === requisition.branchId)?.name || requisition.branchId;
    addAuditLog({
      eventName: decision === "APPROVED" ? "Raw Material Approved & Issued" : "Raw Material Request Rejected",
      description: decision === "APPROVED" ? `Approved ${requisition.requestCode}: deducted ${requisition.approvedQty} ${requisition.unit} of "${prodName}" from "${branchName}" stock and added to ${requisition.requestedByName} (${allocation?.allocationCode} \xB7 Total Issued: ${allocation?.allocatedQty} ${requisition.unit}, Remaining: ${allocation?.remainingQty} ${requisition.unit}).` : `Rejected ${requisition.requestCode} from ${requisition.requestedByName} for ${requisition.requestedQty} ${requisition.unit} "${prodName}"${reviewNotes ? `: ${reviewNotes}` : ""}.`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      action: decision === "APPROVED" ? "Raw Material Approved" : "Raw Material Rejected",
      impactedEntity: `${requisition.requestCode} \u2014 ${prodName}`,
      module: "Inventory",
      ...parseClientMeta(req)
    });
    res.json({ requisition, allocation });
  } catch (err) {
    const status = err.message.includes("not found") ? 404 : 400;
    res.status(status).json({ error: err.message });
  }
});
requisitionsRouter.post(
  "/requisitions/:id/reverse",
  requireAuth,
  requireApprovedRequisitionPrivilege,
  (req, res) => {
    const { reason } = req.body;
    const targetReq = (getDb().requisitions || []).find((r) => r.id === req.params.id && !r.deletedAt);
    if (!targetReq) {
      res.status(404).json({ error: "Stock requisition not found" });
      return;
    }
    if (!assertBranchAccess(req, res, targetReq.branchId)) return;
    try {
      const result = reverseApprovedStockRequisition({
        requisitionId: req.params.id,
        reason,
        actorId: req.authUser.id,
        actorName: req.authUser.fullName
      });
      addAuditLog({
        eventName: "Approved Stock Request Reversed",
        description: `Reversed approved request ${result.requisition.requestCode} ("${result.productName}" issued to ${result.requisition.requestedByName} at "${result.branchName}"): returned ${result.returnedToStockQty} ${result.requisition.unit} to branch warehouse stock${result.requisition.reverseReason ? ` \u2014 Reason: ${result.requisition.reverseReason}` : ""}.`,
        actorId: req.authUser.id,
        actorName: req.authUser.fullName,
        action: "Approved Request Reversed",
        impactedEntity: `${result.requisition.requestCode} \u2014 ${result.productName}`,
        module: "Inventory",
        ...parseClientMeta(req)
      });
      res.json({
        requisition: result.requisition,
        allocation: result.allocation,
        returnedToStockQty: result.returnedToStockQty
      });
    } catch (err) {
      const status = err.message.includes("not found") ? 404 : 400;
      res.status(status).json({ error: err.message });
    }
  }
);
requisitionsRouter.put(
  "/requisitions/:id/approved-edit",
  requireAuth,
  requireApprovedRequisitionPrivilege,
  (req, res) => {
    const { approvedQty, productId, branchId, reviewNotes } = req.body;
    const targetReq = (getDb().requisitions || []).find((r) => r.id === req.params.id && !r.deletedAt);
    if (!targetReq) {
      res.status(404).json({ error: "Stock requisition not found" });
      return;
    }
    if (!assertBranchAccess(req, res, targetReq.branchId) || branchId && !assertBranchAccess(req, res, branchId)) {
      return;
    }
    try {
      const result = editApprovedStockRequisition({
        requisitionId: req.params.id,
        approvedQty: approvedQty !== void 0 ? Number(approvedQty) : void 0,
        productId,
        branchId,
        reviewNotes,
        actorId: req.authUser.id,
        actorName: req.authUser.fullName
      });
      const changes = [];
      if (result.prev.productId !== result.next.productId) {
        changes.push(`Material: "${result.prev.productName}" \u2192 "${result.next.productName}"`);
      }
      if (result.prev.branchId !== result.next.branchId) {
        changes.push(`Branch: "${result.prev.branchName}" \u2192 "${result.next.branchName}"`);
      }
      if (result.prev.approvedQty !== result.next.approvedQty) {
        changes.push(
          `Approved Qty: ${result.prev.approvedQty} ${result.prev.unit} \u2192 ${result.next.approvedQty} ${result.next.unit}`
        );
      }
      if (result.prev.reviewNotes !== result.next.reviewNotes) {
        changes.push(`Notes updated`);
      }
      addAuditLog({
        eventName: "Approved Stock Request Edited",
        description: changes.length > 0 ? `Edited approved request ${result.requisition.requestCode} for ${result.requisition.requestedByName}: ${changes.join("; ")}.` : `Saved approved request ${result.requisition.requestCode} with no quantity/branch changes.`,
        actorId: req.authUser.id,
        actorName: req.authUser.fullName,
        action: "Approved Request Edited",
        impactedEntity: `${result.requisition.requestCode} \u2014 ${result.next.productName}`,
        module: "Inventory",
        ...parseClientMeta(req)
      });
      res.json({
        requisition: result.requisition,
        allocation: result.allocation
      });
    } catch (err) {
      const status = err.message.includes("not found") ? 404 : 400;
      res.status(status).json({ error: err.message });
    }
  }
);
requisitionsRouter.delete("/requisitions/:id", requireAuth, (req, res) => {
  const db = getDb();
  const reqRecord = (db.requisitions || []).find((r) => r.id === req.params.id && !r.deletedAt);
  if (!reqRecord) {
    res.status(404).json({ error: "Requisition not found" });
    return;
  }
  if (!assertBranchAccess(req, res, reqRecord.branchId)) return;
  const perms = req.authPermissions;
  const isOwnerPending = reqRecord.requestedById === req.authUser.id && reqRecord.status === "PENDING" && perms.modules.requisitions?.create;
  if (!perms.modules.requisitions?.delete && !isOwnerPending) {
    res.status(403).json({ error: "Permission denied to delete this request" });
    return;
  }
  if (reqRecord.status === "APPROVED") {
    res.status(400).json({ error: "Approved requests must be reversed before archiving so branch stock stays balanced" });
    return;
  }
  reqRecord.deletedAt = (/* @__PURE__ */ new Date()).toISOString();
  addAuditLog({
    eventName: "Raw Material Request Cancelled",
    description: `Cancelled request ${reqRecord.requestCode} (${reqRecord.requestedQty} ${reqRecord.unit}).`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Requisition Archived",
    impactedEntity: reqRecord.requestCode,
    module: "Inventory",
    ...parseClientMeta(req)
  });
  persist();
  res.json({ success: true });
});
requisitionsRouter.post("/allocations/:id/close", requireAuth, (req, res) => {
  const db = getDb();
  const existing = (db.allocations || []).find((a) => a.id === req.params.id);
  if (!existing) {
    res.status(404).json({ error: "Allocation not found" });
    return;
  }
  if (!assertBranchAccess(req, res, existing.branchId)) return;
  const perms = req.authPermissions;
  const canClose = Boolean(perms.modules.requisitions?.update || perms.special?.viewAllStockAllocations) || Boolean(perms.modules.requisitions?.create) && existing.salesPersonId === req.authUser.id;
  if (!canClose) {
    res.status(403).json({ error: "Permission denied to finish or close this allocation" });
    return;
  }
  const { actualRemainingQty, notes } = req.body;
  try {
    const updated = closeSalesAllocation({
      allocationId: req.params.id,
      actualRemainingQty: actualRemainingQty !== void 0 ? Number(actualRemainingQty) : 0,
      notes,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName
    });
    const prodName = db.products.find((p) => p.id === updated.productId)?.name || updated.productId;
    if (updated.varianceStatus === "LOSS" && db.config.notifications?.lossVarianceAlerts !== false) {
      pushAlert({
        type: "VARIANCE_LOSS",
        severity: "WARNING",
        title: `Loss Variance (${updated.allocationCode}): ${prodName}`,
        message: `${updated.salesPersonName} closed batch ${updated.allocationCode} with ${updated.varianceQty} ${updated.unit} unaccounted loss (${updated.varianceAmount.toLocaleString()} ${db.config.company?.currency || "ETB"}).`,
        productId: updated.productId,
        branchId: updated.branchId
      });
    }
    addAuditLog({
      eventName: "Raw Material Batch Closed",
      description: `Closed ${updated.allocationCode} ("${prodName}" issued to ${updated.salesPersonName}): Allocated ${updated.allocatedQty} ${updated.unit}, Sales Used ${updated.usedQty} ${updated.unit}, Returned ${updated.returnedQty} ${updated.unit} \u2192 Status: ${updated.varianceStatus}${updated.varianceQty > 0 ? ` (${updated.varianceQty} ${updated.unit} / ${updated.varianceAmount.toLocaleString()} ETB)` : ""}.`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      action: `Batch Variance: ${updated.varianceStatus}`,
      impactedEntity: `${updated.allocationCode} \u2014 ${prodName}`,
      module: "Sales",
      ...parseClientMeta(req)
    });
    persist();
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// server/routes/rolesUsers.routes.ts
import bcrypt3 from "bcryptjs";
import { Router as Router8 } from "express";
var rolesUsersRouter = Router8();
rolesUsersRouter.get("/roles", requireAuth, requirePermission("roles", "view"), (_req, res) => {
  res.json(getDb().roles.filter((r) => !r.deletedAt));
});
rolesUsersRouter.post("/roles", requireAuth, requirePermission("roles", "create"), (req, res) => {
  const { name, description, otpExpirationMinutes, permissions } = req.body;
  if (!name) {
    res.status(400).json({ error: "Role name is required" });
    return;
  }
  const db = getDb();
  if (db.roles.some((r) => r.name.toLowerCase() === String(name).toLowerCase() && !r.deletedAt)) {
    res.status(409).json({ error: "A role with this name already exists" });
    return;
  }
  const expiryMins = Math.max(
    1,
    Math.min(120, Number(otpExpirationMinutes || db.config.security.otpExpirationMinutes || 5))
  );
  const role = {
    id: uid("role"),
    name: String(name).trim(),
    description: String(description || ""),
    isSystem: false,
    otpExpirationMinutes: expiryMins,
    permissions,
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    deletedAt: null
  };
  db.roles.push(role);
  addAuditLog({
    eventName: "Role Created",
    description: `Created role "${role.name}" with OTP expiry ${expiryMins} min.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Role Created",
    impactedEntity: role.name,
    module: "Roles",
    ...parseClientMeta(req)
  });
  persist();
  res.status(201).json(role);
});
rolesUsersRouter.put("/roles/:id", requireAuth, requirePermission("roles", "update"), (req, res) => {
  const db = getDb();
  const role = db.roles.find((r) => r.id === req.params.id && !r.deletedAt);
  if (!role) {
    res.status(404).json({ error: "Role not found" });
    return;
  }
  const { name, description, otpExpirationMinutes, permissions } = req.body;
  const changes = [];
  if (name && String(name).trim() !== role.name) {
    changes.push(`Name: "${role.name}" \u2192 "${String(name).trim()}"`);
    role.name = String(name).trim();
  }
  if (description !== void 0 && String(description) !== role.description) {
    changes.push(`Description updated`);
    role.description = String(description);
  }
  if (otpExpirationMinutes !== void 0) {
    const prevExp = role.otpExpirationMinutes || db.config.security.otpExpirationMinutes || 5;
    const nextExp = Math.max(1, Math.min(120, Number(otpExpirationMinutes)));
    if (prevExp !== nextExp) {
      changes.push(`OTP Expiry: ${prevExp} min \u2192 ${nextExp} min`);
    }
    role.otpExpirationMinutes = nextExp;
  }
  if (permissions) {
    const permChanges = [];
    const oldMods = role.permissions?.modules || {};
    const newMods = permissions.modules || {};
    for (const modKey of Object.keys(newMods)) {
      const oldM = oldMods[modKey] || {};
      const newM = newMods[modKey] || {};
      const actDiffs = [];
      for (const act of ["view", "create", "update", "delete", "export"]) {
        if (Boolean(oldM[act]) !== Boolean(newM[act])) {
          actDiffs.push(`${act}: ${oldM[act] ? "ON" : "OFF"} \u2192 ${newM[act] ? "ON" : "OFF"}`);
        }
      }
      if (actDiffs.length > 0) {
        permChanges.push(`${modKey} (${actDiffs.join(", ")})`);
      }
    }
    if (role.permissions?.special && permissions.special) {
      for (const sp of [
        "resetPassword",
        "manageUsers",
        "manualRecipeOverride",
        "viewAllStockAllocations",
        "manageApprovedRequisitions"
      ]) {
        const oldVal = Boolean(role.permissions.special[sp]);
        const newVal = Boolean(permissions.special[sp]);
        if (oldVal !== newVal) {
          permChanges.push(`${sp}: ${oldVal ? "ON" : "OFF"} \u2192 ${newVal ? "ON" : "OFF"}`);
        }
      }
    }
    if (permChanges.length > 0) {
      changes.push(
        `Permissions: ${permChanges.slice(0, 5).join("; ")}${permChanges.length > 5 ? ` (+${permChanges.length - 5} more)` : ""}`
      );
    }
    role.permissions = permissions;
  }
  role.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  addAuditLog({
    eventName: "Role Updated",
    description: changes.length > 0 ? `Updated role "${role.name}": ${changes.join("; ")}.` : `Saved role "${role.name}" with no field changes.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Role Permissions / Policy Updated",
    impactedEntity: role.name,
    module: "Roles",
    ...parseClientMeta(req)
  });
  persist();
  res.json(role);
});
rolesUsersRouter.put("/security/role-otp-expiry", requireAuth, requirePermission("settings", "update"), (req, res) => {
  const { roleId, otpExpirationMinutes } = req.body;
  const db = getDb();
  const role = db.roles.find((r) => r.id === roleId && !r.deletedAt);
  if (!role) {
    res.status(404).json({ error: "Role not found" });
    return;
  }
  const prevExp = role.otpExpirationMinutes || db.config.security.otpExpirationMinutes || 5;
  const nextExp = Math.max(1, Math.min(120, Number(otpExpirationMinutes || 5)));
  role.otpExpirationMinutes = nextExp;
  role.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  addAuditLog({
    eventName: "Role OTP Expiry Updated",
    description: `Updated OTP expiration for role "${role.name}" from ${prevExp} min to ${nextExp} min.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "OTP Expiry Policy Changed",
    impactedEntity: role.name,
    module: "Roles",
    ...parseClientMeta(req)
  });
  persist();
  res.json(role);
});
rolesUsersRouter.delete("/roles/:id", requireAuth, requirePermission("roles", "delete"), (req, res) => {
  const db = getDb();
  const role = db.roles.find((r) => r.id === req.params.id && !r.deletedAt);
  if (!role) {
    res.status(404).json({ error: "Role not found" });
    return;
  }
  if (role.id === "role-super-admin") {
    res.status(400).json({ error: "Super Admin system role cannot be deleted" });
    return;
  }
  role.deletedAt = (/* @__PURE__ */ new Date()).toISOString();
  addAuditLog({
    eventName: "Role Deleted",
    description: `Archived role "${role.name}".`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Role Archived",
    impactedEntity: role.name,
    module: "Roles",
    ...parseClientMeta(req)
  });
  persist();
  res.json({ success: true });
});
rolesUsersRouter.get("/users", requireAuth, requirePermission("users", "view"), (_req, res) => {
  res.json(getDb().users.filter((u) => !u.deletedAt).map(sanitizeUser));
});
rolesUsersRouter.post("/users", requireAuth, requirePermission("users", "create"), (req, res) => {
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
    otpChannel
  } = req.body;
  if (!fullName || !username || !email || !phone || !password || !roleId) {
    res.status(400).json({ error: "All user fields are required" });
    return;
  }
  if (!isValidEthiopianPhone(phone)) {
    res.status(400).json({ error: "Please enter a valid Ethiopian phone number (+2519... or 09...)" });
    return;
  }
  const pwErr = validatePasswordAgainstPolicy(password);
  if (pwErr) {
    res.status(400).json({ error: pwErr });
    return;
  }
  const db = getDb();
  const normalizedUsername = String(username).trim().toLowerCase();
  const normalizedEmail = String(email).trim().toLowerCase();
  const normalizedPhone = normalizeEthiopianPhone(String(phone));
  if (db.users.some(
    (u) => !u.deletedAt && u.username.trim().toLowerCase() === normalizedUsername
  )) {
    res.status(409).json({ error: "Username already exists. Please choose a unique username." });
    return;
  }
  if (db.users.some(
    (u) => !u.deletedAt && u.email.trim().toLowerCase() === normalizedEmail
  )) {
    res.status(409).json({ error: "Email address already exists. Each user must have a unique email." });
    return;
  }
  if (db.users.some(
    (u) => !u.deletedAt && normalizeEthiopianPhone(u.phone || "") === normalizedPhone
  )) {
    res.status(409).json({ error: "Phone number already exists. Each user must have a unique phone number." });
    return;
  }
  const targetRole = db.roles.find((r) => r.id === String(roleId) && !r.deletedAt);
  const isSuperRole = String(roleId) === "role-super-admin" || (targetRole?.name || "").trim().toLowerCase() === "super admin";
  const primaryBranchId = String(branchId || "branch-bole");
  const activeBranchSet = new Set(db.branches.filter((b) => !b.deletedAt).map((b) => b.id));
  const resolvedMode = isSuperRole ? "ALL" : branchAccessMode === "ALL" || branchAccessMode === "SELECTED" || branchAccessMode === "SINGLE" ? branchAccessMode : "SINGLE";
  const resolvedAllowedIds = resolvedMode === "ALL" ? Array.from(activeBranchSet) : resolvedMode === "SELECTED" ? Array.from(
    /* @__PURE__ */ new Set([
      primaryBranchId,
      ...Array.isArray(allowedBranchIds) ? allowedBranchIds.map(String).filter((id) => activeBranchSet.has(id)) : []
    ])
  ) : [primaryBranchId];
  const user = {
    id: uid("user"),
    fullName: String(fullName).trim(),
    username: String(username).trim(),
    email: String(email).trim(),
    phone: normalizedPhone,
    passwordHash: bcrypt3.hashSync(password, 10),
    roleId: String(roleId),
    branchId: primaryBranchId,
    branchAccessMode: resolvedMode,
    allowedBranchIds: resolvedAllowedIds,
    otpEnabled: Boolean(otpEnabled),
    otpChannel: otpChannel || "SMS",
    status: "ACTIVE",
    mustChangePassword: true,
    failedAttempts: 0,
    lockedUntil: null,
    passwordUpdatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    lastLogin: null,
    createdBy: req.authUser.username,
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    deletedAt: null
  };
  db.users.unshift(user);
  const roleName = targetRole?.name || user.roleId;
  const branchName = db.branches.find((b) => b.id === user.branchId)?.name || user.branchId;
  const scopeLabel = resolvedMode === "ALL" ? "All Branches" : resolvedMode === "SELECTED" ? `Selected (${resolvedAllowedIds.length} branches)` : `Single (${branchName})`;
  addAuditLog({
    eventName: "User Created",
    description: `Created user ${user.fullName} (@${user.username}) with Role "${roleName}", Branch "${branchName}", Branch Scope: ${scopeLabel}, OTP ${user.otpEnabled ? "ON (Email & SMS)" : "OFF"}.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "User Account Created",
    impactedEntity: user.username,
    module: "Users",
    ...parseClientMeta(req)
  });
  persist();
  res.status(201).json(sanitizeUser(user));
});
rolesUsersRouter.put("/users/:id", requireAuth, requirePermission("users", "update"), (req, res) => {
  const db = getDb();
  const user = db.users.find((u) => u.id === req.params.id && !u.deletedAt);
  if (!user) {
    res.status(404).json({ error: "User not found" });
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
    status
  } = req.body;
  if (phone && !isValidEthiopianPhone(phone)) {
    res.status(400).json({ error: "Invalid Ethiopian phone number" });
    return;
  }
  if (email !== void 0 && String(email).trim()) {
    const nextEmailNorm = String(email).trim().toLowerCase();
    if (db.users.some(
      (u) => !u.deletedAt && u.id !== user.id && u.email.trim().toLowerCase() === nextEmailNorm
    )) {
      res.status(409).json({ error: "Email address already exists. Each user must have a unique email." });
      return;
    }
  }
  if (phone !== void 0 && String(phone).trim()) {
    const nextPhoneNorm = normalizeEthiopianPhone(String(phone));
    if (db.users.some(
      (u) => !u.deletedAt && u.id !== user.id && normalizeEthiopianPhone(u.phone || "") === nextPhoneNorm
    )) {
      res.status(409).json({ error: "Phone number already exists. Each user must have a unique phone number." });
      return;
    }
  }
  const changes = [];
  if (fullName && String(fullName).trim() !== user.fullName) {
    changes.push(`Full Name: "${user.fullName}" \u2192 "${String(fullName).trim()}"`);
    user.fullName = String(fullName).trim();
  }
  if (email && String(email).trim() !== user.email) {
    changes.push(`Email: "${user.email}" \u2192 "${String(email).trim()}"`);
    user.email = String(email).trim();
  }
  if (phone) {
    const nextPhone = normalizeEthiopianPhone(phone);
    if (nextPhone !== user.phone) {
      changes.push(`Phone: "${user.phone}" \u2192 "${nextPhone}"`);
      user.phone = nextPhone;
    }
  }
  if (roleId && String(roleId) !== user.roleId) {
    const prevRole = db.roles.find((r) => r.id === user.roleId)?.name || user.roleId;
    const nextRole = db.roles.find((r) => r.id === String(roleId))?.name || String(roleId);
    changes.push(`Role: "${prevRole}" \u2192 "${nextRole}"`);
    user.roleId = String(roleId);
  }
  if (branchId && String(branchId) !== user.branchId) {
    const prevBranch = db.branches.find((b) => b.id === user.branchId)?.name || user.branchId;
    const nextBranch = db.branches.find((b) => b.id === String(branchId))?.name || String(branchId);
    changes.push(`Branch: "${prevBranch}" \u2192 "${nextBranch}"`);
    user.branchId = String(branchId);
  }
  if (branchAccessMode !== void 0 || allowedBranchIds !== void 0) {
    const activeBranchSet = new Set(db.branches.filter((b) => !b.deletedAt).map((b) => b.id));
    const currentRole = db.roles.find((r) => r.id === user.roleId && !r.deletedAt);
    const isSuperRole = user.roleId === "role-super-admin" || (currentRole?.name || "").trim().toLowerCase() === "super admin";
    const prevMode = user.branchAccessMode || "SINGLE";
    const nextMode = isSuperRole ? "ALL" : branchAccessMode === "ALL" || branchAccessMode === "SELECTED" || branchAccessMode === "SINGLE" ? branchAccessMode : prevMode;
    const nextAllowed = nextMode === "ALL" ? Array.from(activeBranchSet) : nextMode === "SELECTED" ? Array.from(
      /* @__PURE__ */ new Set([
        user.branchId,
        ...Array.isArray(allowedBranchIds) ? allowedBranchIds.map(String).filter((id) => activeBranchSet.has(id)) : (user.allowedBranchIds || []).filter((id) => activeBranchSet.has(id))
      ])
    ) : [user.branchId];
    if (prevMode !== nextMode || JSON.stringify([...user.allowedBranchIds || []].sort()) !== JSON.stringify([...nextAllowed].sort())) {
      changes.push(`Branch Access: ${prevMode} \u2192 ${nextMode} (${nextAllowed.length} branch(es))`);
    }
    user.branchAccessMode = nextMode;
    user.allowedBranchIds = nextAllowed;
  } else if (user.branchAccessMode === "SINGLE") {
    user.allowedBranchIds = [user.branchId];
  }
  if (otpEnabled !== void 0 && Boolean(otpEnabled) !== user.otpEnabled) {
    changes.push(`OTP: ${user.otpEnabled ? "ON" : "OFF"} \u2192 ${Boolean(otpEnabled) ? "ON" : "OFF"}`);
    user.otpEnabled = Boolean(otpEnabled);
  }
  if (otpChannel) user.otpChannel = otpChannel;
  if (status && status !== user.status) {
    changes.push(`Status: ${user.status} \u2192 ${status}`);
    user.status = status;
    if (status === "ACTIVE") {
      user.failedAttempts = 0;
      user.lockedUntil = null;
    }
  }
  addAuditLog({
    eventName: "User Profile & Role Updated",
    description: changes.length > 0 ? `Updated ${user.fullName} (@${user.username}): ${changes.join("; ")}.` : `Saved ${user.fullName} (@${user.username}) with no field changes.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: changes.some((c) => c.startsWith("Role:")) ? "User Role & Profile Changed" : changes.some((c) => c.startsWith("Status:")) ? "User Status Changed" : "User Profile Updated",
    impactedEntity: user.username,
    module: "Users",
    ...parseClientMeta(req)
  });
  persist();
  res.json(sanitizeUser(user));
});
rolesUsersRouter.post("/users/:id/reset-password", requireAuth, (req, res) => {
  if (!req.authPermissions?.special.resetPassword) {
    res.status(403).json({ error: "Missing Reset Password privilege" });
    return;
  }
  const db = getDb();
  const user = db.users.find((u) => u.id === req.params.id && !u.deletedAt);
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  const { temporaryPassword } = req.body;
  const temp = temporaryPassword && temporaryPassword.trim().length >= 6 ? temporaryPassword.trim() : `Guansa@${Math.floor(1e3 + Math.random() * 9e3)}`;
  user.passwordHash = bcrypt3.hashSync(temp, 10);
  user.mustChangePassword = true;
  user.failedAttempts = 0;
  user.lockedUntil = null;
  if (user.status === "LOCKED") user.status = "ACTIVE";
  user.passwordUpdatedAt = (/* @__PURE__ */ new Date()).toISOString();
  addAuditLog({
    eventName: "Password Reset",
    description: `Administrator reset password for ${user.fullName} (@${user.username}). First-login password change enforced.`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "Admin Password Reset",
    impactedEntity: user.username,
    module: "Users",
    ...parseClientMeta(req)
  });
  persist();
  res.json({ success: true, temporaryPassword: temp });
});
rolesUsersRouter.delete("/users/:id", requireAuth, requirePermission("users", "delete"), (req, res) => {
  const db = getDb();
  if (req.params.id === req.authUser.id) {
    res.status(400).json({ error: "You cannot delete your own active account" });
    return;
  }
  const user = db.users.find((u) => u.id === req.params.id && !u.deletedAt);
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  user.deletedAt = (/* @__PURE__ */ new Date()).toISOString();
  addAuditLog({
    eventName: "User Deleted",
    description: `Archived user account ${user.fullName} (@${user.username}).`,
    actorId: req.authUser.id,
    actorName: req.authUser.fullName,
    action: "User Archived",
    impactedEntity: user.username,
    module: "Users",
    ...parseClientMeta(req)
  });
  persist();
  res.json({ success: true });
});

// server/routes/transactions.routes.ts
import { Router as Router9 } from "express";
var transactionsRouter = Router9();
transactionsRouter.post("/purchases", requireAuth, requirePermission("purchases", "create"), (req, res) => {
  const {
    supplierName,
    branchId,
    items,
    notes,
    purchaseDate,
    asDraft,
    grnNumber,
    purchaseRequestId,
    purchaseRequestOrderedBy,
    attachmentName,
    attachmentDataUrl
  } = req.body;
  if (!supplierName || !branchId || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: "Supplier, branch, and at least one item are required" });
    return;
  }
  if (!assertBranchAccess(req, res, String(branchId))) return;
  try {
    const grn = grnNumber || `GRN-${(/* @__PURE__ */ new Date()).getFullYear()}-${Date.now().toString().slice(-4)}`;
    const purchase = createPurchaseRecord({
      grnNumber: grn,
      supplierName: String(supplierName).trim(),
      branchId: String(branchId),
      items,
      notes: String(notes || ""),
      purchaseDate: purchaseDate ? String(purchaseDate) : void 0,
      asDraft: Boolean(asDraft),
      purchaseRequestId: purchaseRequestId ? String(purchaseRequestId) : void 0,
      purchaseRequestOrderedBy: purchaseRequestOrderedBy ? String(purchaseRequestOrderedBy) : void 0,
      attachmentName,
      attachmentDataUrl,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName
    });
    const branchName = getDb().branches.find((b) => b.id === purchase.branchId)?.name || purchase.branchId;
    const matSummary = purchase.items.map((it) => `${it.materialName || it.productId} (${it.quantity} ${it.unit || ""} @ ${it.unitCost} ETB)`).join(", ");
    addAuditLog({
      eventName: purchase.status === "DRAFT" ? "Purchase Saved as Draft" : "Purchase Submitted for Verification",
      description: `${purchase.status === "DRAFT" ? "Saved draft purchase" : "Submitted purchase"} ${purchase.grnNumber} from "${purchase.supplierName}" (${branchName}, ${purchase.totalAmount.toLocaleString()} ETB): ${matSummary}${purchase.purchaseRequestCode ? ` [Ref: ${purchase.purchaseRequestCode}${purchase.purchaseRequestOrderedBy ? ` by ${purchase.purchaseRequestOrderedBy}` : ""}]` : ""}. Status: ${purchase.status} \u2014 awaiting Inventory verification before stock update.`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      action: purchase.status === "DRAFT" ? "Purchase Drafted" : "Purchase Pending Verification",
      impactedEntity: purchase.grnNumber,
      module: "Purchases",
      ...parseClientMeta(req)
    });
    res.status(201).json(purchase);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
transactionsRouter.put("/purchases/:id", requireAuth, requirePermission("purchases", "update"), (req, res) => {
  const { supplierName, branchId, items, notes, purchaseDate, attachmentName, attachmentDataUrl } = req.body;
  if (!supplierName || !branchId || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: "Supplier, branch, and at least one item are required" });
    return;
  }
  try {
    const db = getDb();
    const existingPur = db.purchases.find((p) => p.id === req.params.id && !p.deletedAt);
    if (!existingPur) {
      res.status(404).json({ error: "Purchase record not found" });
      return;
    }
    if (!assertBranchAccess(req, res, existingPur.branchId) || !assertBranchAccess(req, res, String(branchId))) {
      return;
    }
    const { purchase, prev } = updatePurchaseReceipt({
      purchaseId: req.params.id,
      supplierName: String(supplierName).trim(),
      branchId: String(branchId),
      items,
      notes: String(notes || ""),
      purchaseDate: purchaseDate ? String(purchaseDate) : void 0,
      attachmentName,
      attachmentDataUrl,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName
    });
    const changes = [];
    if (prev.supplierName !== purchase.supplierName) {
      changes.push(`Supplier: "${prev.supplierName}" \u2192 "${purchase.supplierName}"`);
    }
    if (prev.branchId !== purchase.branchId) {
      const prevBr = db.branches.find((b) => b.id === prev.branchId)?.name || prev.branchId;
      const nextBr = db.branches.find((b) => b.id === purchase.branchId)?.name || purchase.branchId;
      changes.push(`Branch: "${prevBr}" \u2192 "${nextBr}"`);
    }
    if (prev.totalAmount !== purchase.totalAmount) {
      changes.push(`Total: ${prev.totalAmount.toLocaleString()} \u2192 ${purchase.totalAmount.toLocaleString()} ETB`);
    }
    if (prev.itemsCount !== purchase.items.length) {
      changes.push(`Line items: ${prev.itemsCount} \u2192 ${purchase.items.length} rows`);
    }
    if (prev.status !== purchase.status) {
      changes.push(`Status: ${prev.status} \u2192 ${purchase.status}`);
    }
    if (prev.notes !== purchase.notes) {
      changes.push(`Notes updated`);
    }
    addAuditLog({
      eventName: "Purchase Updated",
      description: changes.length > 0 ? `Updated purchase ${purchase.grnNumber}: ${changes.join("; ")}.` : `Saved purchase ${purchase.grnNumber} with no field changes.`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      action: "Purchase Updated",
      impactedEntity: purchase.grnNumber,
      module: "Purchases",
      ...parseClientMeta(req)
    });
    res.json(purchase);
  } catch (err) {
    const status = err.message === "Purchase record not found" ? 404 : 400;
    res.status(status).json({ error: err.message });
  }
});
transactionsRouter.put("/purchases/:id/submit", requireAuth, requirePermission("purchases", "update"), (req, res) => {
  const db = getDb();
  const existing = db.purchases.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!existing) {
    res.status(404).json({ error: "Purchase record not found" });
    return;
  }
  if (!assertBranchAccess(req, res, existing.branchId)) return;
  try {
    const prevStatus = existing.status;
    const purchase = submitDraftPurchase(req.params.id);
    addAuditLog({
      eventName: "Purchase Submitted for Verification",
      description: `Submitted purchase ${purchase.grnNumber} (${prevStatus} \u2192 PENDING_VERIFICATION) to Inventory Stock Receive Queue.`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      action: "Purchase Submitted",
      impactedEntity: purchase.grnNumber,
      module: "Purchases",
      ...parseClientMeta(req)
    });
    res.json(purchase);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
transactionsRouter.put("/purchases/:id/verify", requireAuth, requirePermission("inventory", "update"), (req, res) => {
  const db = getDb();
  const existing = db.purchases.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!existing) {
    res.status(404).json({ error: "Purchase record not found" });
    return;
  }
  if (!assertBranchAccess(req, res, existing.branchId)) return;
  try {
    const prevStatus = existing.status;
    const purchase = verifyPurchaseRecord({
      purchaseId: req.params.id,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName
    });
    addAuditLog({
      eventName: "Purchase Receipt Verified",
      description: `Inventory Officer ${req.authUser.fullName} verified physical delivery details for ${purchase.grnNumber} (${prevStatus} \u2192 VERIFIED). Stock remains unposted until final receipt confirmation.`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      action: "Purchase Verified",
      impactedEntity: purchase.grnNumber,
      module: "Inventory",
      ...parseClientMeta(req)
    });
    res.json(purchase);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
transactionsRouter.put("/purchases/:id/reject", requireAuth, requirePermission("inventory", "update"), (req, res) => {
  const db = getDb();
  const existing = db.purchases.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!existing) {
    res.status(404).json({ error: "Purchase record not found" });
    return;
  }
  if (!assertBranchAccess(req, res, existing.branchId)) return;
  try {
    const prevStatus = existing.status;
    const purchase = rejectPurchaseRecord({
      purchaseId: req.params.id,
      reason: String(req.body?.rejectionReason || req.body?.reason || ""),
      actorId: req.authUser.id,
      actorName: req.authUser.fullName
    });
    addAuditLog({
      eventName: "Purchase Receipt Rejected",
      description: `Rejected purchase receipt ${purchase.grnNumber} (${prevStatus} \u2192 REJECTED). Reason: "${purchase.rejectionReason}". Inventory stock was not modified.`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      action: "Purchase Rejected",
      impactedEntity: purchase.grnNumber,
      module: "Inventory",
      ...parseClientMeta(req)
    });
    res.json(purchase);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
transactionsRouter.put("/purchases/:id/confirm-receipt", requireAuth, requirePermission("inventory", "update"), (req, res) => {
  const db = getDb();
  const existing = db.purchases.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!existing) {
    res.status(404).json({ error: "Purchase record not found" });
    return;
  }
  if (!assertBranchAccess(req, res, existing.branchId)) return;
  try {
    const prevStatus = existing.status;
    const prevReceivedByIdx = existing.items.map((it) => Number(it.receivedQuantity ?? 0));
    const acceptedItems = Array.isArray(req.body?.acceptedItems) ? req.body.acceptedItems : void 0;
    const purchase = confirmPurchaseReceipt({
      purchaseId: req.params.id,
      acceptedItems,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName
    });
    const branchName = db.branches.find((b) => b.id === purchase.branchId)?.name || purchase.branchId;
    const receivedSummary = purchase.items.map((it, idx) => {
      const delta = Number(
        (Number(it.receivedQuantity ?? it.quantity) - (prevReceivedByIdx[idx] ?? 0)).toFixed(4)
      );
      return delta > 0 ? `${it.materialName || it.productId} (+${delta}/${it.quantity} ${it.unit || ""})` : null;
    }).filter(Boolean).join(", ");
    const eventLabel = purchase.status === "PARTIALLY_RECEIVED" ? "Partial Stock Receipt Confirmed" : "Stock Receipt Confirmed";
    addAuditLog({
      eventName: eventLabel,
      description: `Confirmed ${purchase.status === "PARTIALLY_RECEIVED" ? "partial " : ""}stock receipt for ${purchase.grnNumber} (${prevStatus} \u2192 ${purchase.status}) into "${branchName}" (${receivedSummary}; GRN Total: ${purchase.totalAmount.toLocaleString()} ETB). Raw material catalog, branch stock levels, batches & linked recipe costs updated.`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      action: eventLabel,
      impactedEntity: purchase.grnNumber,
      module: "Inventory",
      ...parseClientMeta(req)
    });
    res.json(purchase);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
transactionsRouter.delete("/purchases/:id", requireAuth, requirePermission("purchases", "delete"), (req, res) => {
  const db = getDb();
  const pur = db.purchases.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!pur) {
    res.status(404).json({ error: "Purchase record not found" });
    return;
  }
  if (!assertBranchAccess(req, res, pur.branchId)) return;
  try {
    const deleted = softDeletePurchaseRecord({
      purchaseId: req.params.id,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName
    });
    addAuditLog({
      eventName: "Purchase Deleted",
      description: `Archived purchase record ${deleted.grnNumber} (${deleted.supplierName}, Status: ${deleted.status})${deleted.status === "RECEIVED" ? " and reversed received stock balances" : ""}.`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      action: "Purchase Archived",
      impactedEntity: deleted.grnNumber,
      module: "Purchases",
      ...parseClientMeta(req)
    });
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
transactionsRouter.post("/sales", requireAuth, requirePermission("sales", "create"), (req, res) => {
  const {
    customerName,
    branchId,
    paymentMethod,
    items,
    discountType,
    discountValue,
    discount,
    manualOverride,
    salesPersonId
  } = req.body;
  if (!branchId || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: "Branch and at least one sale item are required" });
    return;
  }
  if (!assertBranchAccess(req, res, String(branchId))) return;
  if (manualOverride && !req.authPermissions?.special.manualRecipeOverride) {
    res.status(403).json({ error: "Your role does not permit manual recipe override" });
    return;
  }
  const canAttributeOthers = Boolean(
    req.authPermissions?.special?.viewAllStockAllocations || req.authPermissions?.modules.requisitions?.update || req.authPermissions?.modules.sales?.update
  );
  const resolvedSellerId = salesPersonId && canAttributeOthers ? String(salesPersonId) : req.authUser.id;
  try {
    const invoice = `INV-${(/* @__PURE__ */ new Date()).getFullYear()}-${Date.now().toString().slice(-4)}`;
    const sale = processSaleTransaction({
      invoiceNumber: invoice,
      customerName: String(customerName || "Walk-in Guest").trim(),
      branchId: String(branchId),
      paymentMethod: paymentMethod || "CASH",
      items,
      discountType,
      discountValue: discountValue !== void 0 ? Number(discountValue) : void 0,
      discount: discount !== void 0 ? Number(discount) : void 0,
      manualOverride: Boolean(manualOverride),
      salesPersonId: resolvedSellerId,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName
    });
    const recipeSummary = sale.items.filter((i) => i.recipeUsed && i.recipeDeductions?.length).flatMap((i) => i.recipeDeductions.map((d) => `${d.deductedQty} ${d.unit} ${d.ingredientName}`)).join(", ");
    const discountNote = sale.discount > 0 ? ` | Discount (${sale.discountType === "PERCENTAGE" ? `${sale.discountValue}%` : "Fixed"}): -${sale.discount.toLocaleString()} ETB` : "";
    addAuditLog({
      eventName: "Sale Recorded",
      description: `Completed ${sale.invoiceNumber} for "${sale.customerName}" (${sale.totalAmount.toLocaleString()} ETB, ${sale.paymentMethod}${discountNote})${recipeSummary ? `; auto-consumed: ${recipeSummary}` : ""}.`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      action: "Sale Completed",
      impactedEntity: sale.invoiceNumber,
      module: "Sales",
      ...parseClientMeta(req)
    });
    res.status(201).json(sale);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
transactionsRouter.put("/sales/:id", requireAuth, requirePermission("sales", "update"), (req, res) => {
  const {
    customerName,
    branchId,
    paymentMethod,
    items,
    discountType,
    discountValue,
    discount,
    manualOverride
  } = req.body;
  if (!branchId || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: "Branch and at least one sale item are required" });
    return;
  }
  const db = getDb();
  const existing = db.sales.find((s) => s.id === req.params.id && !s.deletedAt);
  if (!existing) {
    res.status(404).json({ error: "Sale record not found" });
    return;
  }
  if (!assertBranchAccess(req, res, existing.branchId) || !assertBranchAccess(req, res, String(branchId))) {
    return;
  }
  if (Boolean(manualOverride) !== existing.manualOverride && Boolean(manualOverride) && !req.authPermissions?.special.manualRecipeOverride) {
    res.status(403).json({ error: "Your role does not permit manual recipe override" });
    return;
  }
  const canAttributeOthers = Boolean(
    req.authPermissions?.special?.viewAllStockAllocations || req.authPermissions?.modules.requisitions?.update || req.authPermissions?.modules.sales?.update
  );
  const nextSellerId = req.body.salesPersonId && canAttributeOthers ? String(req.body.salesPersonId) : existing.salesPersonId;
  try {
    const { sale, prev } = updateSaleTransaction({
      saleId: req.params.id,
      customerName: String(customerName || "Walk-in Guest").trim(),
      branchId: String(branchId),
      paymentMethod: paymentMethod || "CASH",
      items,
      discountType,
      discountValue: discountValue !== void 0 ? Number(discountValue) : void 0,
      discount: discount !== void 0 ? Number(discount) : void 0,
      manualOverride: Boolean(manualOverride),
      salesPersonId: nextSellerId,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName
    });
    const changes = [];
    if (prev.customerName !== sale.customerName) {
      changes.push(`Customer: "${prev.customerName}" \u2192 "${sale.customerName}"`);
    }
    if (prev.branchId !== sale.branchId) {
      const prevBr = db.branches.find((b) => b.id === prev.branchId)?.name || prev.branchId;
      const nextBr = db.branches.find((b) => b.id === sale.branchId)?.name || sale.branchId;
      changes.push(`Branch: "${prevBr}" \u2192 "${nextBr}"`);
    }
    if (prev.paymentMethod !== sale.paymentMethod) {
      changes.push(`Payment: ${prev.paymentMethod} \u2192 ${sale.paymentMethod}`);
    }
    if (prev.discount !== sale.discount || prev.discountType !== (sale.discountType || "FIXED")) {
      changes.push(
        `Discount: ${prev.discount} ETB (${prev.discountType}) \u2192 ${sale.discount} ETB (${sale.discountType})`
      );
    }
    if (prev.totalAmount !== sale.totalAmount) {
      changes.push(`Total: ${prev.totalAmount.toLocaleString()} \u2192 ${sale.totalAmount.toLocaleString()} ETB`);
    }
    if (prev.manualOverride !== sale.manualOverride) {
      changes.push(`Manual Override: ${prev.manualOverride ? "Yes" : "No"} \u2192 ${sale.manualOverride ? "Yes" : "No"}`);
    }
    if (prev.itemsCount !== sale.items.length) {
      changes.push(`Line items: ${prev.itemsCount} \u2192 ${sale.items.length} items`);
    }
    addAuditLog({
      eventName: "Sale Updated",
      description: changes.length > 0 ? `Updated sale ${sale.invoiceNumber}: ${changes.join("; ")}.` : `Saved sale ${sale.invoiceNumber} with no field changes.`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      action: "Sale Updated",
      impactedEntity: sale.invoiceNumber,
      module: "Sales",
      ...parseClientMeta(req)
    });
    res.json(sale);
  } catch (err) {
    const status = err.message === "Sale record not found" ? 404 : 400;
    res.status(status).json({ error: err.message });
  }
});
transactionsRouter.post("/sales/import", requireAuth, requirePermission("sales", "create"), (req, res) => {
  const {
    rows,
    branchId,
    paymentMethod,
    customerName,
    importSource,
    reportDate,
    groupingMode,
    saveAliases
  } = req.body;
  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: "No sales rows found to import" });
    return;
  }
  const db = getDb();
  const targetBranch = branchId || req.authUser.branchId || db.branches.find((b) => !b.deletedAt)?.id || "branch-piassa";
  if (!assertBranchAccess(req, res, targetBranch)) return;
  try {
    const result = processPosImportTransactions({
      rows: rows.map((r) => ({
        productId: r.productId ? String(r.productId) : void 0,
        sku: r.sku ? String(r.sku) : void 0,
        productName: r.productName ? String(r.productName) : void 0,
        externalItemName: r.externalItemName ? String(r.externalItemName) : r.description ? String(r.description) : void 0,
        category: r.category ? String(r.category) : void 0,
        quantity: Number(r.quantity || 0),
        unitPrice: Number(r.unitPrice || 0),
        totalBeforeTax: r.totalBeforeTax !== void 0 ? Number(r.totalBeforeTax) : void 0,
        adds: r.adds !== void 0 ? Number(r.adds) : void 0,
        discount: r.discount !== void 0 ? Number(r.discount) : void 0,
        discountType: r.discountType === "PERCENTAGE" ? "PERCENTAGE" : "FIXED",
        discountValue: r.discountValue !== void 0 ? Number(r.discountValue) : void 0,
        tax: r.tax !== void 0 ? Number(r.tax) : void 0,
        grandTotal: r.grandTotal !== void 0 ? Number(r.grandTotal) : void 0,
        customerName: r.customerName ? String(r.customerName) : void 0,
        paymentMethod: r.paymentMethod,
        invoiceNumber: r.invoiceNumber ? String(r.invoiceNumber) : void 0,
        saveAlias: r.saveAlias !== void 0 ? Boolean(r.saveAlias) : void 0
      })),
      branchId: targetBranch,
      paymentMethod,
      customerName,
      importSource,
      reportDate,
      groupingMode: groupingMode || "PER_CATEGORY",
      saveAliases,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName
    });
    const branchName = db.branches.find((b) => b.id === targetBranch)?.name || targetBranch;
    const totalImportedValue = result.sales.reduce((s, inv) => s + inv.totalAmount, 0);
    addAuditLog({
      eventName: "POS Sales Imported",
      description: `Imported ${result.importedInvoices} invoice(s) (${result.importedLines} item lines, ${Number(totalImportedValue.toFixed(2)).toLocaleString()} ETB) from "${importSource || "PEDSPOS CR V1.0.0"}"${reportDate ? ` [${reportDate}]` : ""} into "${branchName}"${result.overrideLinesCount > 0 ? ` \u2014 Safe POS Import Override on ${result.overrideLinesCount} zero/low-stock line(s)` : ""}${result.aliasesAdded > 0 ? ` \u2014 ${result.aliasesAdded} POS product alias(es) synced` : ""}.`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      action: "POS Sales Imported",
      impactedEntity: `${result.importedInvoices} Invoices (${result.importedLines} Lines)`,
      module: "Sales",
      ...parseClientMeta(req)
    });
    res.json({
      imported: result.importedInvoices,
      ...result
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
transactionsRouter.delete("/sales/:id", requireAuth, requirePermission("sales", "delete"), (req, res) => {
  const existingSale = getDb().sales.find((s) => s.id === req.params.id && !s.deletedAt);
  if (!existingSale) {
    res.status(404).json({ error: "Sale not found" });
    return;
  }
  if (!assertBranchAccess(req, res, existingSale.branchId)) return;
  try {
    const sale = softDeleteSaleTransaction({
      saleId: req.params.id,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName
    });
    addAuditLog({
      eventName: "Sale Deleted",
      description: `Archived sale invoice ${sale.invoiceNumber} (${sale.customerName}) and restored stock/allocation balances.`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      action: "Sale Archived",
      impactedEntity: sale.invoiceNumber,
      module: "Sales",
      ...parseClientMeta(req)
    });
    res.json({ success: true });
  } catch (err) {
    const status = err.message === "Sale not found" ? 404 : 400;
    res.status(status).json({ error: err.message });
  }
});
transactionsRouter.post("/sales/:id/return", requireAuth, (req, res) => {
  const perms = req.authPermissions;
  if (!perms.modules.sales?.create && !perms.modules.sales?.update) {
    res.status(403).json({ error: "Permission denied: sales privilege required to process returns" });
    return;
  }
  const existingSale = getDb().sales.find((s) => s.id === req.params.id && !s.deletedAt);
  if (!existingSale) {
    res.status(404).json({ error: "Sale not found" });
    return;
  }
  if (!assertBranchAccess(req, res, existingSale.branchId)) return;
  const { items, reason } = req.body;
  try {
    const { sale, returnRecord } = processSaleReturn({
      saleId: req.params.id,
      items: items || [],
      reason,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName
    });
    const returnedSummary = returnRecord.items.map((it) => `${it.quantity} \xD7 ${it.productName || it.productId}`).join(", ");
    addAuditLog({
      eventName: "Sale Items Returned",
      description: `Processed Sale Return ${returnRecord.returnCode} for ${sale.invoiceNumber} (${returnedSummary}; Refund: ${returnRecord.refundAmount.toLocaleString()} ETB). Reason: ${returnRecord.reason}`,
      actorId: req.authUser.id,
      actorName: req.authUser.fullName,
      action: "Sale Return Processed",
      impactedEntity: sale.invoiceNumber,
      module: "Sales",
      ...parseClientMeta(req)
    });
    res.json({ sale, returnRecord });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// server/routes/index.ts
var apiRouter = Router10();
apiRouter.use("/auth", authRouter);
apiRouter.use("/", systemRouter);
apiRouter.use("/", rolesUsersRouter);
apiRouter.use("/", catalogRouter);
apiRouter.use("/", inventoryRouter);
apiRouter.use("/", requisitionsRouter);
apiRouter.use("/", recipesRouter);
apiRouter.use("/", transactionsRouter);
apiRouter.use("/", adminRouter);

// server/app.ts
function createApiApp() {
  const app = express();
  app.set("etag", false);
  app.use(express.json({ limit: "4mb" }));
  app.use(express.urlencoded({ extended: true, limit: "4mb" }));
  app.use("/api", dbContextMiddleware, apiRouter);
  app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));
  return app;
}

// server/vercel.ts
var vercel_default = createApiApp();
export {
  vercel_default as default
};
