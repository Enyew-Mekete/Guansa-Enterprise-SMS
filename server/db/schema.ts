import type {Pool} from 'pg';

export const POSTGRES_TABLES_DDL = `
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

export async function ensureRelationalSchema(pool: Pool): Promise<void> {
  await pool.query(POSTGRES_TABLES_DDL);
}
