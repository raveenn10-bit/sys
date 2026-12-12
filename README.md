# Sureshan Paint Center — Multi-Branch Cloud POS & ERP System

Next-generation, commercial-grade Multi-Branch Cloud POS & ERP System engineered for paint, automotive paint, and hardware retailers. Built on **React 18 + TypeScript + Tailwind CSS + Framer Motion + Recharts + Hono + Cloudflare Workers + Cloudflare D1** with installable PWA support, exact fixed-point integer accounting, fractional inventory dispensing, Case/Pack/Single conversions, FIFO batch costing, and strict server-side RBAC & branch isolation.

## Client & Configurable Branding
- **Business Owner**: Nishan Hansana (`0771343737`, `Nishanhansana@gmail.com`)
- **Business Hours**: `8.30 AM – 6.00 PM` (`Asia/Colombo`, `LKR`, `DD/MM/YYYY`)
- **Initial Branches**:
  1. **New Sureshan Paint Center** — Rangammulla, Waikkala (`SPC-WK`, prefix `WK`)
  2. **Sureshan Paint Center** — Negombo Road, Maradagahamula (`SPC-MG`, prefix `MG`)
  3. **Negombo Central Paint Hub (Demo Branch)** — Clearly marked isolated test warehouse (`SPC-NW`)
- **Dynamic Branding**: Super Admin can switch between **Sureshan Paint Center** and the proposed **Abhineth Paint Center** branding (using the included `public/assets/abhineth-logo.webp`) directly from **Settings & Branding** without code changes.

## Local Development
```bash
npm install
# Terminal 1: Start local API server (exact Cloudflare Worker routes backed by SQLite)
npm run dev:api
# Terminal 2: Start Vite React frontend (http://localhost:5173)
npm run dev
```

### Demo Credentials (Test Environment Only)
- **Super Admin**: `nishanhansana@gmail.com` / `Admin@2026` (PIN: `1111`)
- **Waikkala Cashier**: `dilshan.wk@sureshanpaints.lk` / `Cashier@2026` (4-Digit Quick PIN: `2222`)
- **Maradagahamula Cashier**: `sanduni.mg@sureshanpaints.lk` / `Cashier@2026` (4-Digit Quick PIN: `3333`)
- **Accountant**: `accounts@sureshanpaints.lk` / `Account@2026`

## Automated Testing & Production Build
```bash
# Strict TypeScript check + production bundle
npm run build

# Run automated ERP, FIFO, Fractional, Transfer, Accounting & RBAC security test suite
npm test
```

## Cloudflare Workers + D1 Production Deployment (Free-Tier Friendly)
1. Authenticate Wrangler: `npx wrangler login`
2. Create Cloudflare D1 database:
   ```bash
   npx wrangler d1 create sureshan-paint-erp-db
   ```
3. Paste the returned `database_id` into `wrangler.toml`.
4. Set production JWT secret (never commit secrets):
   ```bash
   npx wrangler secret put JWT_SECRET
   ```
5. Apply version-controlled SQL migrations:
   ```bash
   npm run db:migrate:remote
   ```
6. Build and deploy:
   ```bash
   npm run deploy
   ```

## Cloud Backup & Recovery Procedures
- **One-Click JSON Backup**: Super Admin can export a complete sanitized JSON snapshot (excluding password hashes & session tokens) via **Settings → Download JSON Backup** (`GET /api/settings/backup`).
- **Cloudflare D1 Time Travel**: Cloudflare D1 provides built-in 30-day point-in-time recovery (`wrangler d1 time-travel restore sureshan-paint-erp-db --timestamp=<ISO>`).
- **Scheduled Export**: Run `wrangler d1 export sureshan-paint-erp-db --remote --output=backup-$(date +%F).sql` from a cron job or GitHub Action.

## Pending Hardware Verification Checklist
The following physical device checks are marked pending until connected at the Waikkala and Maradagahamula counters:
- [ ] USB / Bluetooth 1D/2D Barcode Scanner HID keyboard-wedge scan test on POS search input
- [ ] 58mm Thermal Receipt Printer alignment & auto-cut verification
- [ ] 80mm Thermal Receipt Printer alignment & cash drawer kick-out verification
- [ ] A4 Laser/Inkjet Invoice print pagination check
- [ ] Touchscreen POS terminal tap-target ergonomics check
