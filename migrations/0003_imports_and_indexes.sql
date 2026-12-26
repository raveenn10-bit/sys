-- Additive only: bulk product import history, a "needs checking" flag, and missing indexes.
CREATE TABLE IF NOT EXISTS product_imports (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  branch_id TEXT REFERENCES branches(id),
  file_name TEXT NOT NULL,
  mode TEXT NOT NULL,
  created_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  errors_json TEXT NOT NULL DEFAULT '[]',
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  rolled_back_at TEXT
);
CREATE TABLE IF NOT EXISTS product_import_items (
  import_id TEXT NOT NULL REFERENCES product_imports(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  action TEXT NOT NULL CHECK (action IN ('CREATED', 'UPDATED')),
  opening_qty_milli INTEGER NOT NULL DEFAULT 0,
  before_json TEXT,
  after_json TEXT,
  PRIMARY KEY (import_id, product_id)
);
ALTER TABLE products ADD COLUMN needs_verification INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN colour_name TEXT;

CREATE INDEX IF NOT EXISTS idx_products_list ON products(business_id, is_active, name);
CREATE INDEX IF NOT EXISTS idx_branch_inv_product ON branch_inventory(product_id);
CREATE INDEX IF NOT EXISTS idx_invoice_items_product ON invoice_items(product_id);
CREATE INDEX IF NOT EXISTS idx_invoice_payments_inv ON invoice_payments(invoice_id);
CREATE INDEX IF NOT EXISTS idx_sales_returns_branch ON sales_returns(branch_id, created_at);
CREATE INDEX IF NOT EXISTS idx_sales_returns_inv ON sales_returns(invoice_id);
CREATE INDEX IF NOT EXISTS idx_sales_return_items_ret ON sales_return_items(sales_return_id);
CREATE INDEX IF NOT EXISTS idx_customer_payments_cust ON customer_payments(customer_id, created_at);
CREATE INDEX IF NOT EXISTS idx_payment_alloc_payment ON customer_payment_allocations(customer_payment_id);
CREATE INDEX IF NOT EXISTS idx_expenses_branch_date ON expenses(branch_id, expense_date);
CREATE INDEX IF NOT EXISTS idx_transfer_items_transfer ON stock_transfer_items(transfer_id);
CREATE INDEX IF NOT EXISTS idx_movements_product ON stock_movements(product_id, created_at);
CREATE INDEX IF NOT EXISTS idx_loyalty_txn_invoice ON loyalty_transactions(invoice_id);
CREATE INDEX IF NOT EXISTS idx_loyalty_txn_account ON loyalty_transactions(loyalty_account_id, txn_type);
CREATE INDEX IF NOT EXISTS idx_purchase_inv_supplier ON purchase_invoices(supplier_id, supplier_invoice_number);
CREATE INDEX IF NOT EXISTS idx_shifts_user ON cashier_shifts(user_id, branch_id, status);
CREATE INDEX IF NOT EXISTS idx_audit_business_date ON audit_logs(business_id, created_at);
