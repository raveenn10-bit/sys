# DEVELOPMENT_STATUS.md — Sureshan Paint Center Cloud POS & ERP

## Reference Project Audit Note
- **Existing `avonpaints.vercel.app` / Paintzone Repository**: The external live URL `https://avonpaints.vercel.app` was inaccessible to automated browsing in this isolated environment, and the original Paintzone POS/ERP Git repository is not mounted inside this sandbox. Per Section 2 of the Master Development Prompt, all required Phase 01 POS and ERP modules were engineered independently in a completely isolated application and database with zero copied customer data, credentials, or external branding.

## Completed Features (Phase 01)
- [x] **Normalized 38-Table Relational Database Schema** (`migrations/0001_initial_schema.sql`) with integer-cent money (`LKR * 100`), integer milli-unit quantities (`qty * 1000`), foreign keys, check constraints, idempotency keys, and performance indexes.
- [x] **Authentication & Server-Side RBAC** (`worker/middleware/auth.ts`, `worker/routes/auth.ts`, `worker/routes/team.ts`): PBKDF2-SHA256 password & 4-digit Cashier PIN hashing, attempt lockout, session management, 9 default roles + custom roles, strict server-side branch isolation, and cost/profit redaction for cashiers.
- [x] **Unlimited Dynamic Multi-Branch Architecture** (`worker/routes/branches.ts`, `src/pages/BranchesPage.tsx`): Add, edit, and non-destructively activate/deactivate unlimited showrooms, shops, and warehouses with auto-provisioned cash drawers and branch-specific invoice prefixes.
- [x] **Fractional Inventory, Case/Pack/Single & FIFO Engine** (`worker/services/inventory.ts`, `worker/routes/products.ts`, `src/pages/InventoryPage.tsx`): Supports ml, L, g, kg, cm, m, ft, pcs, bottles, tins, cans, buckets, bags, boxes, cases, packs, rolls; custom fractional quantities (e.g., 350ml, 1.25L, 2.75kg, 3.5m); atomic negative-stock prevention; FIFO batch cost allocation; non-double-counted Case/Pack unpack conversions; CSV export.
- [x] **Next-Level Cloud POS Terminal** (`worker/routes/pos.ts`, `src/pages/PosPage.tsx`, `src/components/InvoicePrintModal.tsx`): Canonical invoice record, idempotency retry protection, barcode scan support, Retail/Wholesale/MRP tiers, line & invoice discounts (`Rs.` / `%`), split/credit/cheque/loyalty payments, held bills, sales returns with COGS & loyalty reversal, 58mm/80mm thermal & A4 print layouts.
- [x] **Inter-Branch Stock Transfers** (`worker/routes/transfers.ts`, `src/pages/TransfersPage.tsx`): Full status workflow (`REQUESTED → APPROVED → IN_TRANSIT → PARTIALLY_RECEIVED / RECEIVED`), separate in-transit tracking, preserved FIFO batch cost, damaged goods discrepancy handling, zero fake revenue posting.
- [x] **Customer CRM & Credit Ledger** (`worker/routes/customers.ts`, `src/pages/CustomersPage.tsx`): Duplicate phone detection, credit limits & due dates, invoice-allocated partial repayments (never double-counted as sales revenue), WhatsApp outreach links.
- [x] **Suppliers, GRN Purchasing & Cheques** (`worker/routes/suppliers.ts`, `src/pages/SuppliersPage.tsx`): Purchase invoices / GRNs creating FIFO batches without overwriting historical invoice profits, supplier payables, and cheque lifecycle tracking.
- [x] **Operational Accounting & P&L** (`worker/routes/accounting.ts`, `src/pages/AccountingPage.tsx`): Branch-wise & combined Profit & Loss (`Gross Profit = Net Sales − COGS`; `Net Operating Profit = Gross Profit + Other Income − Operating Expenses`), Cash/Bank accounts, operating expenses, stock valuation.
- [x] **Cross-Branch Loyalty & Rewards** (`worker/services/loyalty.ts`, `worker/routes/loyalty.ts`, `src/pages/LoyaltyPage.tsx`): Phone-based accounts, configurable LKR/point rules, atomic double-redemption guard, 12-month FIFO point expiry, return point reversal, approved manual adjustments.
- [x] **Super Admin Executive Dashboard** (`worker/routes/dashboard.ts`, `src/pages/DashboardPage.tsx`): Real DB KPIs, global branch & date range filters, Recharts revenue/profit/payment/branch charts, low-stock/transfer/overdue alerts.
- [x] **Premium Light/Dark UI, EN/SI i18n, WebP Assets & Installable PWA**: Midnight Navy (`#0B1628`) + Champagne Gold (`#D6AE65`), 5 WebP-optimized assets (including uploaded Abhineth Paint Center logo), `manifest.webmanifest`, `sw.js`, durable offline invoice sync queue.
- [x] **Phase 02 Readiness**: `publish_to_web` product flag and feature-flagged `/api/public/catalog` endpoint (disabled by default in Phase 01).

## Current Architecture
- **Frontend**: React 18, TypeScript, Vite, Tailwind CSS, Framer Motion, Recharts, Lucide React
- **Backend**: Cloudflare Workers (Hono + Zod + Web Crypto PBKDF2)
- **Database**: Cloudflare D1 (SQLite) with portable `sql.js` local dev & Vitest adapter
- **CI/CD**: GitHub Actions (`.github/workflows/ci.yml`)

## Database Migration Status
- `migrations/0001_initial_schema.sql`: Verified & applied cleanly against SQLite/D1.

## Automated Test Results
- `tests/erp-core.test.ts`: **14 / 14 tests passing** (Auth, 4-digit PIN, RBAC, branch isolation, cost redaction, dynamic branches, fractional stock, idempotency, FIFO multi-batch COGS, negative stock prevention, Case/Pack unpack, inter-branch transfers with partial receive & cost preservation, credit limits & repayments, P&L formula consistency, dynamic Abhineth branding switch, Phase 02 gate).

## Known Blockers / External Prerequisites
- **Cloudflare Deployment**: Requires client's Cloudflare account authentication (`wrangler login`) and D1 `database_id` in `wrangler.toml` (not executed in sandbox to avoid unauthorized cloud account access).
- **Physical POS Hardware**: Barcode scanner, 58mm/80mm thermal printers, and cash drawer kick-out are pending on-site verification at Waikkala and Maradagahamula branches.

## Exact Next Steps for Go-Live
1. Run `wrangler login` and `wrangler d1 create sureshan-paint-erp-db`, update `wrangler.toml`, and set `JWT_SECRET`.
2. Run `npm run db:migrate:remote` and `npm run deploy`.
3. Complete the Pending Hardware Verification Checklist in `README.md`.
4. Switch `ENABLE_DEMO_RESET = "false"` in `wrangler.toml` before onboarding live client transactions.
