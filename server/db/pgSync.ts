import type {Pool, PoolClient} from 'pg';
import type {
  AlertNotification,
  AppDatabase,
  AuditLog,
  Branch,
  Category,
  DeviceSession,
  Product,
  ProductBatch,
  Purchase,
  PurchaseItem,
  PurchaseRequest,
  Recipe,
  RecipeIngredient,
  RecipeProductionRecord,
  Role,
  Sale,
  SaleItem,
  SalesAllocation,
  StockMovement,
  StockRequisition,
  StockTransfer,
  SystemConfig,
  User,
} from '../../src/types/index.ts';

function toIso(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function toNullableIso(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

export async function isDatabaseInitialized(pool: Pool): Promise<boolean> {
  try {
    const res = await pool.query<{exists: boolean}>(
      `SELECT EXISTS(SELECT 1 FROM gm_app_meta WHERE key = 'initialized') AS exists;`
    );
    return Boolean(res.rows[0]?.exists);
  } catch {
    return false;
  }
}

export async function markDatabaseInitialized(
  poolOrClient: Pool | PoolClient,
  source: string
): Promise<void> {
  await poolOrClient.query(
    `
    INSERT INTO gm_app_meta (key, value, updated_at)
    VALUES ('initialized', $1::jsonb, NOW())
    ON CONFLICT (key) DO UPDATE SET
      value = EXCLUDED.value,
      updated_at = NOW();
    `,
    [JSON.stringify({source, initializedAt: new Date().toISOString()})]
  );
}

export async function hasRelationalData(pool: Pool): Promise<boolean> {
  const res = await pool.query<{has_data: boolean}>(`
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

export async function loadLegacyJsonbState(pool: Pool): Promise<AppDatabase | null> {
  try {
    const check = await pool.query<{exists: boolean}>(`
      SELECT EXISTS (
        SELECT 1
        FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'gm_database_state'
      ) AS exists;
    `);
    if (!check.rows[0]?.exists) return null;

    const existing = await pool.query<{payload: AppDatabase}>(
      `SELECT payload FROM gm_database_state WHERE id = 'primary' LIMIT 1;`
    );
    return existing.rows[0]?.payload ?? null;
  } catch {
    return null;
  }
}

export async function loadDatabaseFromPostgres(pool: Pool): Promise<AppDatabase> {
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
    configRes,
  ] = await Promise.all([
    pool.query('SELECT * FROM gm_branches ORDER BY created_at ASC'),
    pool.query('SELECT * FROM gm_roles ORDER BY created_at ASC'),
    pool.query('SELECT * FROM gm_users ORDER BY created_at DESC'),
    pool.query('SELECT * FROM gm_device_sessions ORDER BY login_at DESC LIMIT 200'),
    pool.query('SELECT * FROM gm_categories ORDER BY created_at DESC'),
    pool.query('SELECT * FROM gm_products ORDER BY created_at DESC'),
    pool.query('SELECT * FROM gm_product_batches ORDER BY received_at DESC'),
    pool.query('SELECT * FROM gm_stock_movements ORDER BY created_at DESC LIMIT 1000'),
    pool.query('SELECT * FROM gm_recipes ORDER BY created_at DESC'),
    pool.query('SELECT * FROM gm_recipe_ingredients ORDER BY recipe_id, line_index ASC'),
    pool.query('SELECT * FROM gm_purchases ORDER BY created_at DESC'),
    pool.query('SELECT * FROM gm_purchase_items ORDER BY purchase_id, line_index ASC'),
    pool.query('SELECT * FROM gm_sales ORDER BY created_at DESC'),
    pool.query('SELECT * FROM gm_sale_items ORDER BY sale_id, line_index ASC'),
    pool.query('SELECT * FROM gm_stock_transfers ORDER BY created_at DESC'),
    pool.query('SELECT * FROM gm_stock_requisitions ORDER BY created_at DESC'),
    pool.query('SELECT * FROM gm_sales_allocations ORDER BY created_at DESC'),
    pool.query('SELECT * FROM gm_purchase_requests ORDER BY created_at DESC'),
    pool.query('SELECT * FROM gm_recipe_productions ORDER BY created_at DESC LIMIT 1000'),
    pool.query('SELECT * FROM gm_audit_logs ORDER BY created_at DESC LIMIT 2000'),
    pool.query('SELECT * FROM gm_alerts ORDER BY created_at DESC LIMIT 300'),
    pool.query(`SELECT * FROM gm_system_config WHERE id = 'primary' LIMIT 1`),
  ]);

  const branches: Branch[] = branchesRes.rows.map((r) => ({
    id: r.id,
    name: r.name,
    code: r.code,
    location: r.location || '',
    phone: r.phone || '',
    isMain: Boolean(r.is_main),
    status: r.status as 'ACTIVE' | 'INACTIVE',
    createdAt: toIso(r.created_at),
    deletedAt: toNullableIso(r.deleted_at),
  }));

  const roles: Role[] = rolesRes.rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description || '',
    isSystem: Boolean(r.is_system),
    otpExpirationMinutes: Number(r.otp_expiration_minutes ?? 5),
    permissions: r.permissions,
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at),
    deletedAt: toNullableIso(r.deleted_at),
  }));

  const users: User[] = usersRes.rows.map((r) => ({
    id: r.id,
    fullName: r.full_name,
    username: r.username,
    email: r.email,
    phone: r.phone || '',
    passwordHash: r.password_hash,
    roleId: r.role_id,
    branchId: r.branch_id,
    branchAccessMode: (r.branch_access_mode || 'SINGLE') as 'SINGLE' | 'SELECTED' | 'ALL',
    allowedBranchIds: Array.isArray(r.allowed_branch_ids) ? r.allowed_branch_ids : [],
    otpEnabled: Boolean(r.otp_enabled),
    otpChannel: (r.otp_channel || 'SMS') as 'SMS' | 'EMAIL',
    status: r.status as 'ACTIVE' | 'DISABLED' | 'LOCKED',
    mustChangePassword: Boolean(r.must_change_password),
    failedAttempts: Number(r.failed_attempts ?? 0),
    lockedUntil: toNullableIso(r.locked_until),
    passwordUpdatedAt: toIso(r.password_updated_at),
    lastLogin: toNullableIso(r.last_login),
    createdBy: r.created_by || 'system',
    createdAt: toIso(r.created_at),
    deletedAt: toNullableIso(r.deleted_at),
  }));

  const deviceSessions: DeviceSession[] = sessionsRes.rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    username: r.username,
    ipAddress: r.ip_address || '127.0.0.1',
    device: r.device || 'Workstation',
    browser: r.browser || 'Web Client',
    location: r.location || 'Addis Ababa, ET',
    status: r.status as 'SUCCESS' | 'FAILED' | 'OTP_PENDING',
    loginAt: toIso(r.login_at),
  }));

  const categories: Category[] = categoriesRes.rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description || '',
    categoryType: (r.category_type === 'RAW_MATERIAL' ? 'RAW_MATERIAL' : 'PRODUCT') as Category['categoryType'],
    parentId: r.parent_id ?? null,
    status: r.status as 'ACTIVE' | 'INACTIVE',
    createdAt: toIso(r.created_at),
    deletedAt: toNullableIso(r.deleted_at),
  }));

  const products: Product[] = productsRes.rows.map((r) => ({
    id: r.id,
    name: r.name,
    sku: r.sku,
    barcode: r.barcode || '',
    categoryId: r.category_id,
    unit: r.unit || 'Piece',
    variant: r.variant || '',
    costPrice: Number(r.cost_price ?? 0),
    sellingPrice: Number(r.selling_price ?? 0),
    reorderLevel: Number(r.reorder_level ?? 0),
    currentQty: Number(r.current_qty ?? 0),
    branchStocks: r.branch_stocks || {},
    imageUrl: r.image_url ?? undefined,
    trackExpiry: Boolean(r.track_expiry),
    isFinishedGood: Boolean(r.is_finished_good),
    allowDirectSale: Boolean(r.allow_direct_sale),
    externalAliases: Array.isArray(r.external_aliases) ? r.external_aliases : [],
    status: r.status as 'ACTIVE' | 'INACTIVE',
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at),
    deletedAt: toNullableIso(r.deleted_at),
  }));

  const batches: ProductBatch[] = batchesRes.rows.map((r) => ({
    id: r.id,
    productId: r.product_id,
    branchId: r.branch_id,
    batchNumber: r.batch_number,
    quantity: Number(r.quantity ?? 0),
    unitCost: Number(r.unit_cost ?? 0),
    receivedAt: toIso(r.received_at),
    expiryDate: r.expiry_date ?? null,
    deletedAt: toNullableIso(r.deleted_at),
  }));

  const movements: StockMovement[] = movementsRes.rows.map((r) => ({
    id: r.id,
    productId: r.product_id,
    branchId: r.branch_id,
    type: r.type as StockMovement['type'],
    reason: r.reason || '',
    quantity: Number(r.quantity ?? 0),
    balanceAfter: Number(r.balance_after ?? 0),
    reference: r.reference || '',
    batchNumber: r.batch_number ?? undefined,
    actorId: r.actor_id,
    actorName: r.actor_name,
    createdAt: toIso(r.created_at),
  }));

  const ingsByRecipe = new Map<string, RecipeIngredient[]>();
  for (const row of recipeIngsRes.rows) {
    const list = ingsByRecipe.get(row.recipe_id) || [];
    list.push({
      ingredientId: row.ingredient_id,
      quantity: Number(row.quantity ?? 0),
      unit: row.unit || 'kg',
    });
    ingsByRecipe.set(row.recipe_id, list);
  }

  const recipes: Recipe[] = recipesRes.rows.map((r) => ({
    id: r.id,
    name: r.name,
    finishedProductId: r.finished_product_id,
    outputYieldQty: Number(r.output_yield_qty ?? 1),
    outputUnit: r.output_unit || 'Cup',
    ingredients: ingsByRecipe.get(r.id) || [],
    calculatedUnitCost: r.calculated_unit_cost !== null && r.calculated_unit_cost !== undefined ? Number(r.calculated_unit_cost) : undefined,
    calculatedBatchCost: r.calculated_batch_cost !== null && r.calculated_batch_cost !== undefined ? Number(r.calculated_batch_cost) : undefined,
    sellingPrice: r.selling_price !== null && r.selling_price !== undefined ? Number(r.selling_price) : undefined,
    branchIds: Array.isArray(r.branch_ids) ? r.branch_ids : [],
    notes: r.notes || '',
    isActive: Boolean(r.is_active),
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at),
    deletedAt: toNullableIso(r.deleted_at),
  }));

  const itemsByPurchase = new Map<string, PurchaseItem[]>();
  for (const row of purchaseItemsRes.rows) {
    const list = itemsByPurchase.get(row.purchase_id) || [];
    list.push({
      productId: row.product_id ?? undefined,
      materialName: row.material_name ?? undefined,
      categoryId: row.category_id ?? undefined,
      categoryName: row.category_name ?? undefined,
      sku: row.sku ?? undefined,
      barcode: row.barcode ?? undefined,
      unit: row.unit ?? undefined,
      variant: row.variant ?? undefined,
      reorderLevel: row.reorder_level !== null && row.reorder_level !== undefined ? Number(row.reorder_level) : undefined,
      trackExpiry: Boolean(row.track_expiry),
      quantity: Number(row.quantity ?? 0),
      receivedQuantity:
        row.received_quantity !== null && row.received_quantity !== undefined
          ? Number(row.received_quantity)
          : undefined,
      unitCost: Number(row.unit_cost ?? 0),
      batchNumber: row.batch_number ?? undefined,
      expiryDate: row.expiry_date ?? null,
    });
    itemsByPurchase.set(row.purchase_id, list);
  }

  const purchases: Purchase[] = purchasesRes.rows.map((r) => ({
    id: r.id,
    grnNumber: r.grn_number,
    supplierName: r.supplier_name,
    branchId: r.branch_id,
    items: itemsByPurchase.get(r.id) || [],
    totalAmount: Number(r.total_amount ?? 0),
    status: (r.status || 'RECEIVED') as Purchase['status'],
    purchaseDate: toNullableIso(r.purchase_date) ?? toIso(r.created_at),
    verifiedById: r.verified_by_id ?? undefined,
    verifiedBy: r.verified_by ?? undefined,
    verifiedAt: toNullableIso(r.verified_at) ?? undefined,
    confirmedById: r.confirmed_by_id ?? undefined,
    confirmedBy: r.confirmed_by ?? undefined,
    confirmedAt: toNullableIso(r.confirmed_at) ?? undefined,
    rejectedById: r.rejected_by_id ?? undefined,
    rejectedBy: r.rejected_by ?? undefined,
    rejectedAt: toNullableIso(r.rejected_at) ?? undefined,
    rejectionReason: r.rejection_reason ?? undefined,
    purchaseRequestId: r.purchase_request_id ?? undefined,
    purchaseRequestCode: r.purchase_request_code ?? undefined,
    purchaseRequestOrderedBy: r.purchase_request_ordered_by ?? undefined,
    notes: r.notes || '',
    attachmentName: r.attachment_name ?? undefined,
    attachmentDataUrl: r.attachment_data_url ?? undefined,
    createdBy: r.created_by,
    createdAt: toIso(r.created_at),
    deletedAt: toNullableIso(r.deleted_at),
  }));

  const itemsBySale = new Map<string, SaleItem[]>();
  for (const row of saleItemsRes.rows) {
    const list = itemsBySale.get(row.sale_id) || [];
    list.push({
      productId: row.product_id,
      quantity: Number(row.quantity ?? 0),
      returnedQty: Number(row.returned_qty ?? 0),
      unitPrice: Number(row.unit_price ?? 0),
      unitCost: Number(row.unit_cost ?? 0),
      externalItemName: row.external_item_name ?? undefined,
      importOverride: Boolean(row.import_override),
      importOverrideQty: Number(row.import_override_qty ?? 0),
      recipeUsed: Boolean(row.recipe_used),
      recipeDeductions: row.recipe_deductions ?? undefined,
    });
    itemsBySale.set(row.sale_id, list);
  }

  const sales: Sale[] = salesRes.rows.map((r) => {
    const legacyDiscount = Number(r.discount ?? 0);
    const discountAmount =
      Number(r.discount_amount ?? 0) > 0 ? Number(r.discount_amount) : legacyDiscount;
    const discountType = (r.discount_type || 'FIXED') as 'PERCENTAGE' | 'FIXED';
    const discountValue =
      Number(r.discount_value ?? 0) > 0
        ? Number(r.discount_value)
        : discountType === 'FIXED'
        ? discountAmount
        : 0;
    return {
      id: r.id,
      invoiceNumber: r.invoice_number,
      customerName: r.customer_name || 'Walk-in Guest',
      branchId: r.branch_id,
      paymentMethod: r.payment_method as Sale['paymentMethod'],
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
      importSource: r.import_source ?? undefined,
      importCategory: r.import_category ?? undefined,
      importReportDate: r.import_report_date ?? undefined,
      importOverrideCount: Number(r.import_override_count ?? 0) || undefined,
      importNotes: r.import_notes ?? undefined,
      salesPersonId: r.sales_person_id ?? undefined,
      createdBy: r.created_by,
      createdAt: toIso(r.created_at),
      deletedAt: toNullableIso(r.deleted_at),
    };
  });

  const transfers: StockTransfer[] = transfersRes.rows.map((r) => ({
    id: r.id,
    transferCode: r.transfer_code,
    fromBranchId: r.from_branch_id,
    toBranchId: r.to_branch_id,
    productId: r.product_id,
    quantity: Number(r.quantity ?? 0),
    notes: r.notes || '',
    status: (r.status || 'COMPLETED') as 'COMPLETED',
    createdBy: r.created_by,
    createdAt: toIso(r.created_at),
    deletedAt: toNullableIso(r.deleted_at),
  }));

  const requisitions: StockRequisition[] = requisitionsRes.rows.map((r) => ({
    id: r.id,
    requestCode: r.request_code,
    productId: r.product_id,
    branchId: r.branch_id,
    requestedById: r.requested_by_id,
    requestedByName: r.requested_by_name,
    requestedQty: Number(r.requested_qty ?? 0),
    approvedQty: r.approved_qty === null || r.approved_qty === undefined ? null : Number(r.approved_qty),
    unit: r.unit || 'kg',
    status: r.status as StockRequisition['status'],
    notes: r.notes || '',
    reviewNotes: r.review_notes ?? undefined,
    reviewedById: r.reviewed_by_id ?? undefined,
    reviewedByName: r.reviewed_by_name ?? undefined,
    reviewedAt: toNullableIso(r.reviewed_at) ?? undefined,
    allocationId: r.allocation_id ?? undefined,
    reversedById: r.reversed_by_id ?? undefined,
    reversedByName: r.reversed_by_name ?? undefined,
    reversedAt: toNullableIso(r.reversed_at) ?? undefined,
    reverseReason: r.reverse_reason ?? undefined,
    editedById: r.edited_by_id ?? undefined,
    editedByName: r.edited_by_name ?? undefined,
    editedAt: toNullableIso(r.edited_at) ?? undefined,
    createdAt: toIso(r.created_at),
    deletedAt: toNullableIso(r.deleted_at),
  }));

  const allocations: SalesAllocation[] = allocationsRes.rows.map((r) => ({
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
    varianceStatus: r.variance_status as SalesAllocation['varianceStatus'],
    varianceQty: Number(r.variance_qty ?? 0),
    varianceAmount: Number(r.variance_amount ?? 0),
    unit: r.unit || 'kg',
    status: r.status as SalesAllocation['status'],
    usageHistory: Array.isArray(r.usage_history) ? r.usage_history : [],
    approvedById: r.approved_by_id,
    approvedByName: r.approved_by_name,
    reversedById: r.reversed_by_id ?? undefined,
    reversedByName: r.reversed_by_name ?? undefined,
    reversedAt: toNullableIso(r.reversed_at) ?? undefined,
    reverseReason: r.reverse_reason ?? undefined,
    createdAt: toIso(r.created_at),
    closedAt: toNullableIso(r.closed_at),
    notes: r.notes ?? undefined,
  }));

  const purchaseRequests: PurchaseRequest[] = purchaseRequestsRes.rows.map((r) => ({
    id: r.id,
    requestCode: r.request_code,
    productId: r.product_id ?? undefined,
    materialName: r.material_name,
    sku: r.sku || '',
    categoryId: r.category_id || '',
    branchId: r.branch_id,
    requestedQty: Number(r.requested_qty ?? 0),
    acceptedTotalQty:
      r.accepted_total_qty !== null && r.accepted_total_qty !== undefined
        ? Number(r.accepted_total_qty)
        : undefined,
    unit: r.unit || 'kg',
    estimatedUnitPrice:
      r.estimated_unit_price !== null && r.estimated_unit_price !== undefined
        ? Number(r.estimated_unit_price)
        : undefined,
    items: Array.isArray(r.items) ? r.items : [],
    deliveryEndDate: r.delivery_end_date ?? undefined,
    acceptedDeliveryDate: r.accepted_delivery_date ?? undefined,
    notes: r.notes || '',
    reviewNotes: r.review_notes ?? undefined,
    attachmentName: r.attachment_name ?? undefined,
    attachmentDataUrl: r.attachment_data_url ?? undefined,
    status: r.status as PurchaseRequest['status'],
    requestedById: r.requested_by_id,
    requestedByName: r.requested_by_name,
    createdAt: toIso(r.created_at),
    reviewedById: r.reviewed_by_id ?? undefined,
    reviewedByName: r.reviewed_by_name ?? undefined,
    reviewedAt: toNullableIso(r.reviewed_at) ?? undefined,
    linkedPurchaseId: r.linked_purchase_id ?? undefined,
    linkedGrnNumber: r.linked_grn_number ?? undefined,
    purchasedById: r.purchased_by_id ?? undefined,
    purchasedByName: r.purchased_by_name ?? undefined,
    purchasedAt: toNullableIso(r.purchased_at) ?? undefined,
    deletedAt: toNullableIso(r.deleted_at),
  }));

  const recipeProductions: RecipeProductionRecord[] = recipeProductionsRes.rows.map((r) => ({
    id: r.id,
    productionCode: r.production_code,
    recipeId: r.recipe_id,
    recipeName: r.recipe_name,
    finishedProductId: r.finished_product_id,
    finishedProductName: r.finished_product_name,
    branchId: r.branch_id,
    batchesProduced: Number(r.batches_produced ?? 0),
    unitsProduced: Number(r.units_produced ?? 0),
    outputUnit: r.output_unit || 'Cup',
    manualOverride: Boolean(r.manual_override),
    emptyRawMaterials: Array.isArray(r.empty_raw_materials) ? r.empty_raw_materials : [],
    warningMessage: r.warning_message ?? undefined,
    actorId: r.actor_id,
    actorName: r.actor_name,
    createdAt: toIso(r.created_at),
  }));

  const auditLogs: AuditLog[] = auditLogsRes.rows.map((r) => ({
    id: r.id,
    eventId: r.event_id,
    eventName: r.event_name,
    description: r.description,
    actorId: r.actor_id,
    actorName: r.actor_name,
    action: r.action,
    impactedEntity: r.impacted_entity,
    module: r.module,
    ipAddress: r.ip_address || '127.0.0.1',
    deviceInfo: r.device_info || 'Workstation',
    browserInfo: r.browser_info || 'Web Client',
    location: r.location || 'Addis Ababa, ET',
    createdAt: toIso(r.created_at),
  }));

  const alerts: AlertNotification[] = alertsRes.rows.map((r) => ({
    id: r.id,
    type: r.type as AlertNotification['type'],
    severity: r.severity as AlertNotification['severity'],
    title: r.title,
    message: r.message,
    productId: r.product_id ?? undefined,
    branchId: r.branch_id ?? undefined,
    batchId: r.batch_id ?? undefined,
    lastNotifiedAt: toNullableIso(r.last_notified_at) ?? undefined,
    isRead: Boolean(r.is_read),
    createdAt: toIso(r.created_at),
  }));

  const defaultConfig: SystemConfig = {
    company: {
      name: "Guansa Ma'ed",
      tagline: 'Enterprise Stock & Recipe Management',
      tin: '',
      phone: '',
      email: '',
      address: '',
      currency: 'ETB',
    },
    smtp: {
      host: 'smtp.gmail.com',
      port: 465,
      user: '',
      pass: '',
      from: '',
      enabled: false,
    },
    sms: {
      enabled: false,
      providerName: 'Ethiopian SMS Gateway',
      apiUrl: '',
      apiKey: '',
      senderId: 'GUANSAMAED',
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
        expiryDays: 90,
      },
    },
    theme: {
      mode: 'light',
      primaryColor: '#2563EB',
      backgroundColor: '',
      textColor: '',
      buttonColor: '#2563EB',
      headingColor: '',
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
      highStockExpiryIntervalDays: 2,
    },
    backup: {
      autoBackupEnabled: false,
      frequency: 'DAILY',
      lastBackupAt: '',
    },
    sales: {
      defaultVatRate: 15,
      allowPosDiscount: true,
      maxDiscountPercent: 50,
      allowReturns: true,
      requireReturnReason: true,
      autoPrintReceipt: false,
    },
    purchases: {
      requireApprovalForGrn: true,
      defaultLeadTimeDays: 3,
      autoSyncRecipeCostOnGrn: true,
      allowPartialPrApproval: true,
    },
    recipes: {
      defaultMarkupPercent: 30,
      autoSuggestSellingPrice: true,
      allowManualOverrideAlert: true,
      defaultYieldUnit: 'Portion',
    },
  };

  const cfgRow = configRes.rows[0];
  const config: SystemConfig = cfgRow
    ? {
        company: cfgRow.company || defaultConfig.company,
        smtp: cfgRow.smtp || defaultConfig.smtp,
        sms: cfgRow.sms || defaultConfig.sms,
        security: cfgRow.security || defaultConfig.security,
        theme: cfgRow.theme || defaultConfig.theme,
        notifications: cfgRow.notifications || defaultConfig.notifications,
        backup: cfgRow.backup || defaultConfig.backup,
        ...(cfgRow.sales ? {sales: cfgRow.sales} : {}),
        ...(cfgRow.purchases ? {purchases: cfgRow.purchases} : {}),
        ...(cfgRow.recipes ? {recipes: cfgRow.recipes} : {}),
      }
    : defaultConfig;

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
    config,
  };
}

export interface SyncDatabaseOptions {
  baseline?: AppDatabase;
  fullReplace?: boolean;
  auditPruneCutoff?: string;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== typeof b) return false;
  if (typeof a !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const recA = a as Record<string, unknown>;
  const recB = b as Record<string, unknown>;
  const keysA = Object.keys(recA).filter((k) => recA[k] !== undefined);
  const keysB = Object.keys(recB).filter((k) => recB[k] !== undefined);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!Object.prototype.hasOwnProperty.call(recB, k) || !deepEqual(recA[k], recB[k])) {
      return false;
    }
  }
  return true;
}

function computeTableDiff<T extends {id: string}>(
  baselineRows: T[] | undefined,
  currentRows: T[] | undefined,
  fullReplace = false
): {upserts: T[]; deleteIds: string[]} {
  const current = currentRows || [];
  if (!baselineRows || fullReplace) {
    return {upserts: current, deleteIds: []};
  }
  const baseById = new Map<string, T>();
  for (const row of baselineRows) {
    baseById.set(row.id, row);
  }
  const curById = new Map<string, T>();
  const upserts: T[] = [];
  for (const row of current) {
    curById.set(row.id, row);
    const prev = baseById.get(row.id);
    if (!prev || !deepEqual(prev, row)) {
      upserts.push(row);
    }
  }
  const deleteIds: string[] = [];
  for (const id of baseById.keys()) {
    if (!curById.has(id)) {
      deleteIds.push(id);
    }
  }
  return {upserts, deleteIds};
}

async function deleteIdsFromTable(
  client: PoolClient,
  table: string,
  ids: string[]
): Promise<void> {
  if (ids.length === 0) return;
  await client.query(`DELETE FROM ${table} WHERE id = ANY($1::text[])`, [ids]);
}

async function pruneMissingIds(
  client: PoolClient,
  table: string,
  ids: string[]
): Promise<void> {
  if (ids.length === 0) {
    await client.query(`DELETE FROM ${table}`);
  } else {
    await client.query(`DELETE FROM ${table} WHERE id <> ALL($1::text[])`, [ids]);
  }
}

export async function syncDatabaseToPostgres(
  pool: Pool,
  db: AppDatabase,
  options?: SyncDatabaseOptions
): Promise<void> {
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
    db.movements?.slice(0, 1000),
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
    db.recipeProductions?.slice(0, 1000),
    fullReplace
  );
  const auditLogsDiff = computeTableDiff(
    baseline?.auditLogs,
    db.auditLogs?.slice(0, 2000),
    fullReplace
  );
  const alertsDiff = computeTableDiff(baseline?.alerts, db.alerts?.slice(0, 300), fullReplace);
  const configChanged =
    Boolean(db.config) && (!baseline?.config || fullReplace || !deepEqual(baseline.config, db.config));

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialize PostgreSQL sync transactions safely across serverless/process instances
    await client.query('SELECT pg_advisory_xact_lock(749283104)');

    // 1. Branches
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
        [b.id, b.name, b.code, b.location || '', b.phone || '', b.isMain, b.status, b.createdAt, b.deletedAt]
      );
    }

    // 2. Roles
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
          r.description || '',
          r.isSystem,
          r.otpExpirationMinutes ?? 5,
          JSON.stringify(r.permissions),
          r.createdAt,
          r.updatedAt,
          r.deletedAt,
        ]
      );
    }

    // 3. Users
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
          u.phone || '',
          u.passwordHash || '',
          u.roleId,
          u.branchId,
          u.branchAccessMode || 'SINGLE',
          JSON.stringify(u.allowedBranchIds || (u.branchId ? [u.branchId] : [])),
          u.otpEnabled,
          u.otpChannel || 'SMS',
          u.status,
          u.mustChangePassword,
          u.failedAttempts ?? 0,
          u.lockedUntil,
          u.passwordUpdatedAt,
          u.lastLogin,
          u.createdBy || 'system',
          u.createdAt,
          u.deletedAt,
        ]
      );
    }

    // 4. Device sessions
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

    // 5. Categories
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
          c.description || '',
          c.categoryType === 'RAW_MATERIAL' ? 'RAW_MATERIAL' : 'PRODUCT',
          c.parentId ?? null,
          c.status,
          c.createdAt,
          c.deletedAt,
        ]
      );
    }

    // 6. Products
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
          p.barcode || '',
          p.categoryId,
          p.unit,
          p.variant || '',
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
          p.deletedAt,
        ]
      );
    }

    // 7. Batches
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

    // 8. Stock movements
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
          m.createdAt,
        ]
      );
    }

    // 9. Recipes & ingredients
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
          rec.notes || '',
          rec.isActive,
          rec.createdAt,
          rec.updatedAt,
          rec.deletedAt,
        ]
      );
      await client.query('DELETE FROM gm_recipe_ingredients WHERE recipe_id = $1', [rec.id]);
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

    // 10. Purchases & purchase items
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
          pur.status || 'RECEIVED',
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
          pur.notes || '',
          pur.attachmentName ?? null,
          pur.attachmentDataUrl ?? null,
          pur.createdBy,
          pur.createdAt,
          pur.deletedAt,
        ]
      );
      await client.query('DELETE FROM gm_purchase_items WHERE purchase_id = $1', [pur.id]);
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
            item.expiryDate ?? null,
          ]
        );
      }
    }

    // 11. Sales & sale items
    for (const s of salesDiff.upserts) {
      const resolvedDiscountAmount = s.discountAmount ?? s.discount ?? 0;
      const resolvedDiscountType = s.discountType || 'FIXED';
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
          s.deletedAt,
        ]
      );
      await client.query('DELETE FROM gm_sale_items WHERE sale_id = $1', [s.id]);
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
            item.recipeDeductions ? JSON.stringify(item.recipeDeductions) : null,
          ]
        );
      }
    }

    // 12. Transfers
    for (const t of transfersDiff.upserts) {
      await client.query(
        `
        INSERT INTO gm_stock_transfers (id, transfer_code, from_branch_id, to_branch_id, product_id, quantity, notes, status, created_by, created_at, deleted_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        ON CONFLICT (id) DO UPDATE SET
          status = EXCLUDED.status,
          deleted_at = EXCLUDED.deleted_at;
        `,
        [t.id, t.transferCode, t.fromBranchId, t.toBranchId, t.productId, t.quantity, t.notes || '', t.status, t.createdBy, t.createdAt, t.deletedAt]
      );
    }

    // 13. Stock Requisitions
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
          req.notes || '',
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
          req.deletedAt,
        ]
      );
    }

    // 14. Sales Allocations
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
          a.notes ?? null,
        ]
      );
    }

    // 14b. Purchase Requests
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
          pr.sku || '',
          pr.categoryId || '',
          pr.branchId,
          pr.requestedQty,
          pr.acceptedTotalQty ?? null,
          pr.unit,
          pr.estimatedUnitPrice ?? null,
          JSON.stringify(pr.items || []),
          pr.deliveryEndDate ?? null,
          pr.acceptedDeliveryDate ?? null,
          pr.notes || '',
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
          pr.deletedAt,
        ]
      );
    }

    // 14c. Recipe Productions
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
          rp.createdAt,
        ]
      );
    }

    // 15. Audit Logs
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
          log.createdAt,
        ]
      );
    }

    // 16. Alerts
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
          alt.createdAt,
        ]
      );
    }

    // 17. System config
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
          JSON.stringify(db.config.recipes || null),
        ]
      );
    }

    // 18. Apply deletions in strict Child -> Parent order so FK constraints are always respected
    if (fullReplace) {
      await pruneMissingIds(client, 'gm_alerts', (db.alerts || []).map((a) => a.id));
      await pruneMissingIds(client, 'gm_audit_logs', (db.auditLogs || []).map((l) => l.id));
      await pruneMissingIds(
        client,
        'gm_recipe_productions',
        (db.recipeProductions || []).map((rp) => rp.id)
      );
      await pruneMissingIds(
        client,
        'gm_purchase_requests',
        (db.purchaseRequests || []).map((pr) => pr.id)
      );
      await pruneMissingIds(
        client,
        'gm_sales_allocations',
        (db.allocations || []).map((a) => a.id)
      );
      await pruneMissingIds(
        client,
        'gm_stock_requisitions',
        (db.requisitions || []).map((r) => r.id)
      );
      await pruneMissingIds(client, 'gm_stock_transfers', (db.transfers || []).map((t) => t.id));
      await pruneMissingIds(client, 'gm_sales', (db.sales || []).map((s) => s.id));
      await pruneMissingIds(client, 'gm_purchases', (db.purchases || []).map((p) => p.id));
      await pruneMissingIds(client, 'gm_recipes', (db.recipes || []).map((r) => r.id));
      await pruneMissingIds(client, 'gm_stock_movements', (db.movements || []).map((m) => m.id));
      await pruneMissingIds(client, 'gm_product_batches', (db.batches || []).map((b) => b.id));
      await pruneMissingIds(client, 'gm_products', (db.products || []).map((p) => p.id));
      await pruneMissingIds(client, 'gm_categories', (db.categories || []).map((c) => c.id));
      await pruneMissingIds(
        client,
        'gm_device_sessions',
        (db.deviceSessions || []).map((s) => s.id)
      );
      await pruneMissingIds(client, 'gm_users', (db.users || []).map((u) => u.id));
      await pruneMissingIds(client, 'gm_roles', (db.roles || []).map((r) => r.id));
      await pruneMissingIds(client, 'gm_branches', (db.branches || []).map((b) => b.id));
    } else if (baseline) {
      await deleteIdsFromTable(client, 'gm_alerts', alertsDiff.deleteIds);
      await deleteIdsFromTable(client, 'gm_audit_logs', auditLogsDiff.deleteIds);
      await deleteIdsFromTable(client, 'gm_recipe_productions', recipeProductionsDiff.deleteIds);
      await deleteIdsFromTable(client, 'gm_purchase_requests', purchaseRequestsDiff.deleteIds);
      await deleteIdsFromTable(client, 'gm_sales_allocations', allocationsDiff.deleteIds);
      await deleteIdsFromTable(client, 'gm_stock_requisitions', requisitionsDiff.deleteIds);
      await deleteIdsFromTable(client, 'gm_stock_transfers', transfersDiff.deleteIds);
      await deleteIdsFromTable(client, 'gm_sales', salesDiff.deleteIds);
      await deleteIdsFromTable(client, 'gm_purchases', purchasesDiff.deleteIds);
      await deleteIdsFromTable(client, 'gm_recipes', recipesDiff.deleteIds);
      await deleteIdsFromTable(client, 'gm_stock_movements', movementsDiff.deleteIds);
      await deleteIdsFromTable(client, 'gm_product_batches', batchesDiff.deleteIds);
      await deleteIdsFromTable(client, 'gm_products', productsDiff.deleteIds);
      await deleteIdsFromTable(client, 'gm_categories', categoriesDiff.deleteIds);
      await deleteIdsFromTable(client, 'gm_device_sessions', sessionsDiff.deleteIds);
      await deleteIdsFromTable(client, 'gm_users', usersDiff.deleteIds);
      await deleteIdsFromTable(client, 'gm_roles', rolesDiff.deleteIds);
      await deleteIdsFromTable(client, 'gm_branches', branchesDiff.deleteIds);
    }

    if (options?.auditPruneCutoff) {
      await client.query(`DELETE FROM gm_audit_logs WHERE created_at < $1`, [
        options.auditPruneCutoff,
      ]);
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
