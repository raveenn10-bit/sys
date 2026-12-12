-- ============================================================================
-- Sureshan Paint Center — Multi-Branch Cloud POS & ERP System
-- Migration 0001: Normalized Relational Schema (Cloudflare D1 / SQLite)
-- Money is stored as exact INTEGER cents (LKR * 100) to prevent float drift.
-- Base stock quantities are stored as exact INTEGER milli-units (qty * 1000)
-- so fractional quantities (e.g., 350ml, 1.25L, 2.75kg, 3.5m) are exact.
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. BUSINESSES & SYSTEM SETTINGS (Configurable branding: Sureshan / Abhineth)
CREATE TABLE IF NOT EXISTS businesses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  legal_name TEXT,
  tagline TEXT,
  logo_url TEXT,
  owner_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  business_hours TEXT NOT NULL DEFAULT '8.30 AM – 6.00 PM',
  currency_code TEXT NOT NULL DEFAULT 'LKR',
  currency_symbol TEXT NOT NULL DEFAULT 'Rs.',
  timezone TEXT NOT NULL DEFAULT 'Asia/Colombo',
  date_format TEXT NOT NULL DEFAULT 'DD/MM/YYYY',
  tax_enabled INTEGER NOT NULL DEFAULT 0,
  tax_rate_bps INTEGER NOT NULL DEFAULT 0, -- basis points (e.g. 1800 = 18.00%)
  costing_method TEXT NOT NULL DEFAULT 'FIFO' CHECK (costing_method IN ('FIFO', 'WEIGHTED_AVG')),
  loyalty_enabled INTEGER NOT NULL DEFAULT 1,
  loyalty_earn_cents_per_point INTEGER NOT NULL DEFAULT 10000, -- Rs. 100 = 1 point
  loyalty_redeem_cents_per_point INTEGER NOT NULL DEFAULT 100, -- 1 point = Rs. 1.00
  loyalty_expiry_months INTEGER NOT NULL DEFAULT 12,
  sms_enabled INTEGER NOT NULL DEFAULT 0,
  whatsapp_enabled INTEGER NOT NULL DEFAULT 0,
  phase2_public_catalog INTEGER NOT NULL DEFAULT 0,
  invoice_footer TEXT DEFAULT 'Thank you for your business! Goods once sold cannot be returned without receipt.',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS system_settings (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  setting_key TEXT NOT NULL,
  setting_value TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(business_id, setting_key)
);

-- 2. DYNAMIC UNLIMITED BRANCHES & WAREHOUSES
CREATE TABLE IF NOT EXISTS branches (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  branch_type TEXT NOT NULL DEFAULT 'SHOWROOM' CHECK (branch_type IN ('SHOWROOM', 'SHOP', 'WAREHOUSE', 'HQ')),
  address TEXT NOT NULL,
  phone TEXT NOT NULL,
  opening_hours TEXT NOT NULL DEFAULT '8.30 AM – 6.00 PM',
  logo_url TEXT,
  invoice_prefix TEXT NOT NULL,
  invoice_seq INTEGER NOT NULL DEFAULT 1000,
  manager_user_id TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 3. ROLES, PERMISSIONS & TEAM MANAGEMENT (RBAC)
CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT,
  is_system INTEGER NOT NULL DEFAULT 0,
  can_access_all_branches INTEGER NOT NULL DEFAULT 0,
  can_view_cost_and_profit INTEGER NOT NULL DEFAULT 0,
  permissions_json TEXT NOT NULL DEFAULT '{}', -- { module: ["view","create","edit","approve","delete","export"] }
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL REFERENCES roles(id),
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT,
  password_hash TEXT NOT NULL,
  pin_hash TEXT, -- Optional 4-digit cashier quick-login PIN (PBKDF2 hashed)
  pin_failed_attempts INTEGER NOT NULL DEFAULT 0,
  pin_locked_until TEXT,
  login_failed_attempts INTEGER NOT NULL DEFAULT 0,
  login_locked_until TEXT,
  default_branch_id TEXT REFERENCES branches(id),
  is_active INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_branches (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, branch_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  active_branch_id TEXT REFERENCES branches(id),
  ip_address TEXT,
  user_agent TEXT,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 4. UNITS, BRANDS, CATEGORIES, PRODUCTS, VARIANTS & FRACTIONAL CONVERSIONS
CREATE TABLE IF NOT EXISTS units (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  unit_type TEXT NOT NULL CHECK (unit_type IN ('VOLUME', 'WEIGHT', 'LENGTH', 'COUNT', 'CONTAINER')),
  is_fractional INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS brands (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES categories(id),
  name TEXT NOT NULL,
  image_url TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  sku TEXT NOT NULL UNIQUE,
  barcode TEXT UNIQUE,
  name TEXT NOT NULL,
  brand_id TEXT REFERENCES brands(id),
  category_id TEXT REFERENCES categories(id),
  base_unit_id TEXT NOT NULL REFERENCES units(id),
  allow_fractional INTEGER NOT NULL DEFAULT 0,
  allow_custom_qty INTEGER NOT NULL DEFAULT 0,
  is_case_pack_managed INTEGER NOT NULL DEFAULT 0,
  colour_code TEXT,
  colour_hex TEXT,
  size_label TEXT,
  description TEXT,
  image_url TEXT,
  default_cost_cents INTEGER NOT NULL DEFAULT 0,
  default_retail_cents INTEGER NOT NULL DEFAULT 0,
  default_wholesale_cents INTEGER NOT NULL DEFAULT 0,
  default_mrp_cents INTEGER NOT NULL DEFAULT 0,
  min_stock_milli INTEGER NOT NULL DEFAULT 0,
  max_stock_milli INTEGER NOT NULL DEFAULT 0,
  reorder_level_milli INTEGER NOT NULL DEFAULT 0,
  track_expiry INTEGER NOT NULL DEFAULT 0,
  publish_to_web INTEGER NOT NULL DEFAULT 0, -- Phase 02 readiness
  is_active INTEGER NOT NULL DEFAULT 1,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS product_variants (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  sku TEXT NOT NULL UNIQUE,
  barcode TEXT UNIQUE,
  variant_name TEXT NOT NULL,
  colour_name TEXT,
  colour_code TEXT,
  colour_hex TEXT,
  size_label TEXT,
  cost_cents INTEGER NOT NULL DEFAULT 0,
  retail_cents INTEGER NOT NULL DEFAULT 0,
  wholesale_cents INTEGER NOT NULL DEFAULT 0,
  mrp_cents INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Selling Units linked to single underlying base stock balance (Fractional & Case/Pack/Single)
CREATE TABLE IF NOT EXISTS product_selling_units (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  unit_id TEXT NOT NULL REFERENCES units(id),
  label TEXT NOT NULL, -- e.g. "Quarter (250ml)", "1 Litre", "Full Can (20L)", "Case (10 Packs)", "Pack (12 Pcs)"
  conversion_factor_milli INTEGER NOT NULL CHECK (conversion_factor_milli > 0), -- base units * 1000
  retail_cents INTEGER NOT NULL DEFAULT 0,
  wholesale_cents INTEGER NOT NULL DEFAULT 0,
  mrp_cents INTEGER NOT NULL DEFAULT 0,
  packaging_cost_cents INTEGER NOT NULL DEFAULT 0,
  barcode TEXT UNIQUE,
  min_qty_milli INTEGER NOT NULL DEFAULT 1000,
  max_qty_milli INTEGER,
  max_discount_bps INTEGER NOT NULL DEFAULT 10000,
  is_default INTEGER NOT NULL DEFAULT 0,
  is_sealed_container INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Branch-specific pricing overrides & historical price records
CREATE TABLE IF NOT EXISTS branch_product_prices (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  selling_unit_id TEXT REFERENCES product_selling_units(id) ON DELETE CASCADE,
  retail_cents INTEGER NOT NULL,
  wholesale_cents INTEGER NOT NULL,
  mrp_cents INTEGER NOT NULL,
  effective_from TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT REFERENCES users(id),
  UNIQUE(branch_id, product_id, selling_unit_id)
);

CREATE TABLE IF NOT EXISTS price_history (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  branch_id TEXT REFERENCES branches(id),
  old_retail_cents INTEGER NOT NULL,
  new_retail_cents INTEGER NOT NULL,
  old_cost_cents INTEGER NOT NULL,
  new_cost_cents INTEGER NOT NULL,
  changed_by TEXT REFERENCES users(id),
  changed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 5. BRANCH INVENTORY, FIFO BATCHES & STOCK MOVEMENTS
CREATE TABLE IF NOT EXISTS branch_inventory (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  variant_id TEXT REFERENCES product_variants(id) ON DELETE CASCADE,
  on_hand_milli INTEGER NOT NULL DEFAULT 0 CHECK (on_hand_milli >= 0),
  opened_bulk_milli INTEGER NOT NULL DEFAULT 0 CHECK (opened_bulk_milli >= 0),
  reserved_milli INTEGER NOT NULL DEFAULT 0 CHECK (reserved_milli >= 0),
  in_transit_milli INTEGER NOT NULL DEFAULT 0 CHECK (in_transit_milli >= 0),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(branch_id, product_id, variant_id)
);

CREATE TABLE IF NOT EXISTS inventory_batches (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  variant_id TEXT REFERENCES product_variants(id),
  batch_number TEXT NOT NULL,
  supplier_id TEXT,
  purchase_invoice_id TEXT,
  unit_cost_cents INTEGER NOT NULL DEFAULT 0, -- Cost per 1 base unit (in cents)
  initial_qty_milli INTEGER NOT NULL CHECK (initial_qty_milli > 0),
  remaining_qty_milli INTEGER NOT NULL CHECK (remaining_qty_milli >= 0),
  expiry_date TEXT,
  received_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  variant_id TEXT REFERENCES product_variants(id),
  batch_id TEXT REFERENCES inventory_batches(id),
  movement_type TEXT NOT NULL CHECK (movement_type IN (
    'OPENING', 'PURCHASE', 'SALE', 'SALE_RETURN', 'PURCHASE_RETURN',
    'TRANSFER_OUT', 'TRANSFER_IN', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT',
    'DAMAGE', 'WASTAGE', 'UNPACK_CONVERSION', 'STOCK_COUNT'
  )),
  qty_delta_milli INTEGER NOT NULL,
  unit_cost_cents INTEGER NOT NULL DEFAULT 0,
  total_cost_cents INTEGER NOT NULL DEFAULT 0,
  reference_type TEXT,
  reference_id TEXT,
  notes TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS stock_counts (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  count_number TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'COMPLETED', 'RECONCILED')),
  notes TEXT,
  counted_by TEXT REFERENCES users(id),
  approved_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS stock_count_items (
  id TEXT PRIMARY KEY,
  stock_count_id TEXT NOT NULL REFERENCES stock_counts(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  system_qty_milli INTEGER NOT NULL,
  counted_qty_milli INTEGER NOT NULL,
  variance_milli INTEGER NOT NULL,
  notes TEXT
);

-- 6. INTER-BRANCH STOCK TRANSFERS
CREATE TABLE IF NOT EXISTS stock_transfers (
  id TEXT PRIMARY KEY,
  transfer_number TEXT NOT NULL UNIQUE,
  source_branch_id TEXT NOT NULL REFERENCES branches(id),
  destination_branch_id TEXT NOT NULL REFERENCES branches(id),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN (
    'DRAFT', 'REQUESTED', 'APPROVED', 'DISPATCHED', 'IN_TRANSIT',
    'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'
  )),
  notes TEXT,
  idempotency_key TEXT UNIQUE,
  requested_by TEXT REFERENCES users(id),
  approved_by TEXT REFERENCES users(id),
  dispatched_by TEXT REFERENCES users(id),
  received_by TEXT REFERENCES users(id),
  dispatched_at TEXT,
  received_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (source_branch_id <> destination_branch_id)
);

CREATE TABLE IF NOT EXISTS stock_transfer_items (
  id TEXT PRIMARY KEY,
  transfer_id TEXT NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  variant_id TEXT REFERENCES product_variants(id),
  selling_unit_id TEXT REFERENCES product_selling_units(id),
  requested_qty_milli INTEGER NOT NULL CHECK (requested_qty_milli > 0),
  dispatched_qty_milli INTEGER NOT NULL DEFAULT 0,
  received_qty_milli INTEGER NOT NULL DEFAULT 0,
  damaged_qty_milli INTEGER NOT NULL DEFAULT 0,
  preserved_unit_cost_cents INTEGER NOT NULL DEFAULT 0,
  discrepancy_notes TEXT
);

-- 7. CUSTOMERS, CRM & CREDIT MANAGEMENT
CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id TEXT REFERENCES branches(id),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  whatsapp TEXT,
  email TEXT,
  address TEXT,
  customer_type TEXT NOT NULL DEFAULT 'RETAIL' CHECK (customer_type IN ('RETAIL', 'WHOLESALE', 'CONTRACTOR', 'SPECIAL')),
  category TEXT DEFAULT 'General',
  route TEXT,
  discount_bps INTEGER NOT NULL DEFAULT 0, -- individual default discount in bps
  credit_limit_cents INTEGER NOT NULL DEFAULT 0,
  credit_period_days INTEGER NOT NULL DEFAULT 0,
  opening_balance_cents INTEGER NOT NULL DEFAULT 0,
  outstanding_balance_cents INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS customer_special_prices (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  selling_unit_id TEXT REFERENCES product_selling_units(id),
  special_price_cents INTEGER NOT NULL,
  UNIQUE(customer_id, product_id, selling_unit_id)
);

-- 8. LOYALTY & REWARDS LEDGER
CREATE TABLE IF NOT EXISTS loyalty_accounts (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
  phone TEXT NOT NULL UNIQUE,
  membership_number TEXT UNIQUE,
  points_balance INTEGER NOT NULL DEFAULT 0 CHECK (points_balance >= 0),
  lifetime_earned INTEGER NOT NULL DEFAULT 0,
  lifetime_redeemed INTEGER NOT NULL DEFAULT 0,
  lifetime_expired INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS loyalty_transactions (
  id TEXT PRIMARY KEY,
  loyalty_account_id TEXT NOT NULL REFERENCES loyalty_accounts(id) ON DELETE CASCADE,
  branch_id TEXT REFERENCES branches(id),
  invoice_id TEXT,
  txn_type TEXT NOT NULL CHECK (txn_type IN ('EARN', 'REDEEM', 'EXPIRE', 'RETURN_REVERSAL', 'MANUAL_ADJUST')),
  points_delta INTEGER NOT NULL,
  remaining_points INTEGER NOT NULL DEFAULT 0, -- for FIFO point expiry
  lkr_value_cents INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  idempotency_key TEXT UNIQUE,
  notes TEXT,
  approved_by TEXT REFERENCES users(id),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 9. CASHIER SHIFTS & POS CANONICAL INVOICES
CREATE TABLE IF NOT EXISTS cashier_shifts (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  opened_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT,
  opening_float_cents INTEGER NOT NULL DEFAULT 0,
  expected_cash_cents INTEGER NOT NULL DEFAULT 0,
  counted_cash_cents INTEGER,
  variance_cents INTEGER,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
  notes TEXT
);

CREATE TABLE IF NOT EXISTS held_bills (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  customer_id TEXT REFERENCES customers(id),
  label TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sales_invoices (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  invoice_number TEXT NOT NULL UNIQUE,
  shift_id TEXT REFERENCES cashier_shifts(id),
  customer_id TEXT REFERENCES customers(id),
  cashier_id TEXT NOT NULL REFERENCES users(id),
  price_tier TEXT NOT NULL DEFAULT 'RETAIL' CHECK (price_tier IN ('RETAIL', 'WHOLESALE', 'MRP')),
  subtotal_cents INTEGER NOT NULL DEFAULT 0,
  item_discount_cents INTEGER NOT NULL DEFAULT 0,
  invoice_discount_cents INTEGER NOT NULL DEFAULT 0,
  tax_cents INTEGER NOT NULL DEFAULT 0,
  loyalty_discount_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL DEFAULT 0,
  paid_cents INTEGER NOT NULL DEFAULT 0,
  balance_due_cents INTEGER NOT NULL DEFAULT 0,
  change_cents INTEGER NOT NULL DEFAULT 0,
  cogs_cents INTEGER NOT NULL DEFAULT 0,
  gross_profit_cents INTEGER NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'PAID' CHECK (payment_status IN ('PAID', 'PARTIAL', 'UNPAID', 'REFUNDED')),
  status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('COMPLETED', 'PARTIALLY_RETURNED', 'RETURNED', 'VOIDED')),
  due_date TEXT,
  loyalty_points_earned INTEGER NOT NULL DEFAULT 0,
  loyalty_points_redeemed INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT UNIQUE,
  notes TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS invoice_items (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES sales_invoices(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  variant_id TEXT REFERENCES product_variants(id),
  selling_unit_id TEXT REFERENCES product_selling_units(id),
  product_name_snapshot TEXT NOT NULL,
  unit_label_snapshot TEXT NOT NULL,
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0), -- selling unit qty * 1000
  base_qty_milli INTEGER NOT NULL CHECK (base_qty_milli > 0), -- exact deducted base units * 1000
  unit_price_cents INTEGER NOT NULL,
  discount_type TEXT NOT NULL DEFAULT 'FIXED' CHECK (discount_type IN ('FIXED', 'PERCENT')),
  discount_value INTEGER NOT NULL DEFAULT 0, -- cents if FIXED, bps if PERCENT
  discount_cents INTEGER NOT NULL DEFAULT 0,
  line_total_cents INTEGER NOT NULL,
  cogs_cents INTEGER NOT NULL DEFAULT 0,
  returned_base_qty_milli INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS invoice_payments (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES sales_invoices(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  customer_id TEXT REFERENCES customers(id),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('CASH', 'CARD', 'BANK_TRANSFER', 'CHEQUE', 'CREDIT', 'LOYALTY')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  reference_number TEXT,
  cheque_number TEXT,
  cheque_bank TEXT,
  cheque_date TEXT,
  cheque_status TEXT CHECK (cheque_status IN ('PENDING', 'RECEIVED', 'DEPOSITED', 'CLEARED', 'RETURNED', 'CANCELLED')),
  financial_account_id TEXT,
  received_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS customer_payments (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  customer_id TEXT NOT NULL REFERENCES customers(id),
  receipt_number TEXT NOT NULL UNIQUE,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('CASH', 'CARD', 'BANK_TRANSFER', 'CHEQUE')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  reference_number TEXT,
  cheque_number TEXT,
  cheque_date TEXT,
  notes TEXT,
  idempotency_key TEXT UNIQUE,
  received_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS customer_payment_allocations (
  id TEXT PRIMARY KEY,
  customer_payment_id TEXT NOT NULL REFERENCES customer_payments(id) ON DELETE CASCADE,
  invoice_id TEXT NOT NULL REFERENCES sales_invoices(id),
  allocated_cents INTEGER NOT NULL CHECK (allocated_cents > 0)
);

CREATE TABLE IF NOT EXISTS sales_returns (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  invoice_id TEXT NOT NULL REFERENCES sales_invoices(id),
  return_number TEXT NOT NULL UNIQUE,
  customer_id TEXT REFERENCES customers(id),
  refund_method TEXT NOT NULL CHECK (refund_method IN ('CASH', 'CREDIT_NOTE', 'BANK_TRANSFER', 'EXCHANGE')),
  total_refund_cents INTEGER NOT NULL DEFAULT 0,
  cogs_reversed_cents INTEGER NOT NULL DEFAULT 0,
  loyalty_points_reversed INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  idempotency_key TEXT UNIQUE,
  processed_by TEXT REFERENCES users(id),
  approved_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sales_return_items (
  id TEXT PRIMARY KEY,
  sales_return_id TEXT NOT NULL REFERENCES sales_returns(id) ON DELETE CASCADE,
  invoice_item_id TEXT NOT NULL REFERENCES invoice_items(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  return_base_qty_milli INTEGER NOT NULL CHECK (return_base_qty_milli > 0),
  restock_condition TEXT NOT NULL DEFAULT 'GOOD' CHECK (restock_condition IN ('GOOD', 'DAMAGED', 'WASTAGE')),
  refund_cents INTEGER NOT NULL,
  cogs_reversed_cents INTEGER NOT NULL DEFAULT 0
);

-- 10. SUPPLIERS, PURCHASING, GRNs & CHEQUE MANAGEMENT
CREATE TABLE IF NOT EXISTS suppliers (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  contact_person TEXT,
  phone TEXT NOT NULL,
  email TEXT,
  address TEXT,
  category TEXT DEFAULT 'Paint Manufacturer',
  credit_period_days INTEGER NOT NULL DEFAULT 30,
  outstanding_balance_cents INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  po_number TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED')),
  expected_date TEXT,
  total_cents INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS purchase_invoices (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  purchase_order_id TEXT REFERENCES purchase_orders(id),
  grn_number TEXT NOT NULL UNIQUE,
  supplier_invoice_number TEXT NOT NULL,
  subtotal_cents INTEGER NOT NULL DEFAULT 0,
  discount_cents INTEGER NOT NULL DEFAULT 0,
  transport_cost_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL DEFAULT 0,
  paid_cents INTEGER NOT NULL DEFAULT 0,
  balance_due_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'RECEIVED' CHECK (status IN ('RECEIVED', 'PARTIAL_PAID', 'PAID', 'RETURNED')),
  due_date TEXT,
  idempotency_key TEXT UNIQUE,
  notes TEXT,
  received_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS purchase_invoice_items (
  id TEXT PRIMARY KEY,
  purchase_invoice_id TEXT NOT NULL REFERENCES purchase_invoices(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  variant_id TEXT REFERENCES product_variants(id),
  batch_number TEXT NOT NULL,
  qty_base_milli INTEGER NOT NULL CHECK (qty_base_milli > 0),
  unit_cost_cents INTEGER NOT NULL,
  line_total_cents INTEGER NOT NULL,
  expiry_date TEXT
);

CREATE TABLE IF NOT EXISTS supplier_payments (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  purchase_invoice_id TEXT REFERENCES purchase_invoices(id),
  payment_number TEXT NOT NULL UNIQUE,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('CASH', 'BANK_TRANSFER', 'CHEQUE')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  cheque_number TEXT,
  cheque_bank TEXT,
  cheque_date TEXT,
  cheque_status TEXT CHECK (cheque_status IN ('PENDING', 'ISSUED', 'RECEIVED', 'DEPOSITED', 'CLEARED', 'RETURNED', 'CANCELLED')),
  reference_number TEXT,
  notes TEXT,
  idempotency_key TEXT UNIQUE,
  paid_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS purchase_returns (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  purchase_invoice_id TEXT REFERENCES purchase_invoices(id),
  return_number TEXT NOT NULL UNIQUE,
  total_cents INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 11. FINANCIAL ACCOUNTS, EXPENSES & AUDITABLE ACCOUNTING LEDGER
CREATE TABLE IF NOT EXISTS financial_accounts (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  branch_id TEXT REFERENCES branches(id), -- NULL = Central HQ account
  name TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('CASH', 'BANK', 'MOBILE_WALLET')),
  account_number TEXT,
  bank_name TEXT,
  opening_balance_cents INTEGER NOT NULL DEFAULT 0,
  current_balance_cents INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS expense_categories (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  name TEXT NOT NULL UNIQUE,
  is_operating INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  category_id TEXT NOT NULL REFERENCES expense_categories(id),
  financial_account_id TEXT REFERENCES financial_accounts(id),
  title TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  expense_date TEXT NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'CASH',
  reference_number TEXT,
  notes TEXT,
  recorded_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS financial_transactions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  financial_account_id TEXT REFERENCES financial_accounts(id),
  txn_type TEXT NOT NULL CHECK (txn_type IN (
    'SALE_REVENUE', 'SALE_RETURN_REVERSAL', 'COGS', 'COGS_REVERSAL',
    'CUSTOMER_PAYMENT', 'SUPPLIER_PAYMENT', 'OPERATING_EXPENSE',
    'OTHER_INCOME', 'OPENING_BALANCE', 'ACCOUNT_TRANSFER', 'CASH_ADJUSTMENT'
  )),
  direction TEXT NOT NULL CHECK (direction IN ('INFLOW', 'OUTFLOW', 'MEMO')),
  amount_cents INTEGER NOT NULL,
  reference_type TEXT,
  reference_id TEXT,
  description TEXT NOT NULL,
  txn_date TEXT NOT NULL DEFAULT (datetime('now')),
  created_by TEXT REFERENCES users(id)
);

-- 12. NOTIFICATIONS & AUDIT LOGS
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  branch_id TEXT REFERENCES branches(id),
  user_id TEXT REFERENCES users(id),
  severity TEXT NOT NULL DEFAULT 'INFO' CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL', 'SUCCESS')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  branch_id TEXT REFERENCES branches(id),
  user_id TEXT REFERENCES users(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details_json TEXT,
  ip_address TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ============================================================================
-- PERFORMANCE INDEXES
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_branches_active ON branches(business_id, is_active);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_products_sku_barcode ON products(sku, barcode);
CREATE INDEX IF NOT EXISTS idx_products_cat_brand ON products(category_id, brand_id, is_active);
CREATE INDEX IF NOT EXISTS idx_selling_units_product ON product_selling_units(product_id);
CREATE INDEX IF NOT EXISTS idx_branch_inv_lookup ON branch_inventory(branch_id, product_id);
CREATE INDEX IF NOT EXISTS idx_batches_fifo ON inventory_batches(branch_id, product_id, received_at) WHERE remaining_qty_milli > 0;
CREATE INDEX IF NOT EXISTS idx_movements_branch_date ON stock_movements(branch_id, created_at);
CREATE INDEX IF NOT EXISTS idx_invoices_branch_date ON sales_invoices(branch_id, created_at);
CREATE INDEX IF NOT EXISTS idx_invoices_customer ON sales_invoices(customer_id, payment_status);
CREATE INDEX IF NOT EXISTS idx_invoice_items_inv ON invoice_items(invoice_id);
CREATE INDEX IF NOT EXISTS idx_transfers_branches ON stock_transfers(source_branch_id, destination_branch_id, status);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
CREATE INDEX IF NOT EXISTS idx_loyalty_phone ON loyalty_accounts(phone);
CREATE INDEX IF NOT EXISTS idx_fin_txns_branch_date ON financial_transactions(branch_id, txn_type, txn_date);
CREATE INDEX IF NOT EXISTS idx_audit_branch_date ON audit_logs(branch_id, created_at);
