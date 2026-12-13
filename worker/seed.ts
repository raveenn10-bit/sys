import type { D1DatabaseLike, PermissionsMap } from './types';
import { hashSecret } from './middleware/auth';
import { seedCatalog } from './catalog';

const ALL_MODULES = [
  'dashboard',
  'pos',
  'inventory',
  'transfers',
  'customers',
  'suppliers',
  'accounting',
  'loyalty',
  'branches',
  'team',
  'reports',
  'settings',
];

const FULL_PERMS: PermissionsMap = Object.fromEntries(
  ALL_MODULES.map((m) => [m, ['view', 'create', 'edit', 'approve', 'delete', 'export']])
);

export async function seedDatabase(db: D1DatabaseLike): Promise<void> {
  const existing = await db.prepare(`SELECT id FROM businesses WHERE id = 'biz_sureshan'`).first();
  if (existing) {
    await seedCatalog(db);
    return;
  }

  // 1. Business Profile (Client Info: Sureshan Paint Center — Nishan Hansana)
  await db
    .prepare(
      `INSERT INTO businesses (
        id, name, legal_name, tagline, logo_url, owner_name, phone, email, business_hours,
        currency_code, currency_symbol, timezone, date_format, costing_method,
        loyalty_enabled, loyalty_earn_cents_per_point, loyalty_redeem_cents_per_point, loyalty_expiry_months
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'LKR', 'Rs.', 'Asia/Colombo', 'DD/MM/YYYY', 'FIFO', 1, 10000, 100, 12)`
    )
    .bind(
      'biz_sureshan',
      'Sureshan Paint Center',
      'Sureshan Paint Center (Pvt) Ltd',
      'Architectural, Automotive Paints & Hardware Solutions',
      null,
      'Nishan Hansana',
      '0771343737',
      'Nishanhansana@gmail.com',
      '8.30 AM – 6.00 PM'
    )
    .run();

  // 2. Branches (Initial 2 Client Branches + 1 Clearly Marked Test/Demo Warehouse Branch)
  const branches = [
    ['br_waikkala', 'SPC-WK', 'New Sureshan Paint Center', 'SHOWROOM', 'Rangammulla, Waikkala', '0771343737', '8.30 AM – 6.00 PM', 'WK', 1004, 1, 0],
    ['br_maradagahamula', 'SPC-MG', 'Sureshan Paint Center', 'SHOWROOM', 'Negombo Road, Maradagahamula', '0771343737', '8.30 AM – 6.00 PM', 'MG', 1002, 1, 0],
    ['br_negombo_wh', 'SPC-NW', 'Negombo Central Paint Hub (Demo Branch)', 'WAREHOUSE', 'Colombo Road, Negombo', '0771343738', '8.00 AM – 6.30 PM', 'NW', 1001, 1, 1],
  ];
  for (const b of branches) {
    await db
      .prepare(
        `INSERT INTO branches (
          id, business_id, code, name, branch_type, address, phone, opening_hours, invoice_prefix, invoice_seq, is_active, is_demo
        ) VALUES (?, 'biz_sureshan', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(...b)
      .run();
  }

  // 3. Default Roles (9 Standard Roles + Custom Role Support)
  const roles: Array<[string, string, string, string, number, number, PermissionsMap]> = [
    ['role_super_admin', 'Super Admin', 'super_admin', 'Full cross-branch executive access, cost/profit visibility, and system configuration', 1, 1, FULL_PERMS],
    ['role_branch_admin', 'Branch Admin', 'branch_admin', 'Full operational control within assigned branches', 0, 1, {
      dashboard: ['view', 'export'], pos: ['view', 'create', 'edit', 'approve'], inventory: ['view', 'create', 'edit', 'approve', 'export'],
      transfers: ['view', 'create', 'edit', 'approve'], customers: ['view', 'create', 'edit', 'export'], suppliers: ['view', 'create', 'edit', 'approve'],
      accounting: ['view', 'create', 'edit', 'export'], loyalty: ['view', 'create', 'edit', 'approve'], team: ['view', 'create', 'edit'], reports: ['view', 'export'],
    }],
    ['role_branch_manager', 'Branch Manager', 'branch_manager', 'Branch operations, approvals, shifts, and inventory control', 0, 1, {
      dashboard: ['view'], pos: ['view', 'create', 'edit', 'approve'], inventory: ['view', 'create', 'edit', 'approve'],
      transfers: ['view', 'create', 'approve'], customers: ['view', 'create', 'edit'], suppliers: ['view', 'create'],
      accounting: ['view', 'create'], loyalty: ['view', 'create', 'approve'], reports: ['view', 'export'],
    }],
    ['role_cashier', 'Cashier', 'cashier', 'POS billing, customer registration, and shift cash drawer (no cost/profit or other branches)', 0, 0, {
      pos: ['view', 'create'], customers: ['view', 'create'], loyalty: ['view', 'create'],
    }],
    ['role_accountant', 'Accountant', 'accountant', 'Financial accounts, P&L, expenses, credit collections, supplier payables, and exports', 1, 1, {
      dashboard: ['view', 'export'], accounting: ['view', 'create', 'edit', 'approve', 'export'],
      customers: ['view', 'edit', 'export'], suppliers: ['view', 'edit', 'export'], reports: ['view', 'export'],
    }],
    ['role_inventory', 'Inventory Manager', 'inventory_manager', 'Products, fractional conversions, FIFO batches, stock counts, and transfers', 0, 1, {
      inventory: ['view', 'create', 'edit', 'approve', 'export'], transfers: ['view', 'create', 'edit', 'approve'],
      suppliers: ['view', 'create'], reports: ['view', 'export'],
    }],
    ['role_purchasing', 'Purchasing Officer', 'purchasing_officer', 'Suppliers, Purchase Orders, GRNs, and purchase returns', 0, 1, {
      inventory: ['view'], suppliers: ['view', 'create', 'edit', 'export'],
    }],
    ['role_sales_rep', 'Sales Representative', 'sales_rep', 'Wholesale orders, customer routes, and credit follow-ups', 0, 0, {
      pos: ['view', 'create'], customers: ['view', 'create', 'edit'], loyalty: ['view'],
    }],
    ['role_auditor', 'Auditor', 'auditor', 'Read-only cross-branch inspection of financials, stock movements, and audit logs', 1, 1, {
      dashboard: ['view', 'export'], inventory: ['view', 'export'], accounting: ['view', 'export'],
      reports: ['view', 'export'], team: ['view'], branches: ['view'],
    }],
  ];

  for (const [id, name, slug, desc, allBranches, viewCost, perms] of roles) {
    await db
      .prepare(
        `INSERT INTO roles (id, business_id, name, slug, description, is_system, can_access_all_branches, can_view_cost_and_profit, permissions_json)
         VALUES (?, 'biz_sureshan', ?, ?, ?, 1, ?, ?, ?)`
      )
      .bind(id, name, slug, desc, allBranches, viewCost, JSON.stringify(perms))
      .run();
  }

  // 4. Users (Hashed passwords & 4-digit Cashier PINs — fast 10k iterations in demo seed, 100k on new passwords)
  const adminHash = await hashSecret('Admin2026', 10_000);
  const mgrHash = await hashSecret('Manager@2026', 10_000);
  const cashierHash = await hashSecret('Cashier@2026', 10_000);
  const accHash = await hashSecret('Account@2026', 10_000);

  const pinAdmin = await hashSecret('1111', 10_000);
  const pinCashierWk = await hashSecret('2222', 10_000);
  const pinCashierMg = await hashSecret('3333', 10_000);

  const users = [
    ['usr_owner', 'role_super_admin', 'Nishan Hansana', 'nishanhansana@gmail.com', '0771343737', adminHash, pinAdmin, 'br_waikkala'],
    ['usr_mgr_wk', 'role_branch_manager', 'Kasun Perera', 'kasun.wk@sureshanpaints.lk', '0772100101', mgrHash, null, 'br_waikkala'],
    ['usr_cashier_wk', 'role_cashier', 'Dilshan Fernando', 'dilshan.wk@sureshanpaints.lk', '0772100102', cashierHash, pinCashierWk, 'br_waikkala'],
    ['usr_cashier_mg', 'role_cashier', 'Sanduni Silva', 'sanduni.mg@sureshanpaints.lk', '0772100103', cashierHash, pinCashierMg, 'br_maradagahamula'],
    ['usr_accountant', 'role_accountant', 'Tharindu Jayasinghe', 'accounts@sureshanpaints.lk', '0772100104', accHash, null, 'br_waikkala'],
  ];

  for (const u of users) {
    await db
      .prepare(
        `INSERT INTO users (id, business_id, role_id, full_name, email, phone, password_hash, pin_hash, default_branch_id, is_active)
         VALUES (?, 'biz_sureshan', ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .bind(...u)
      .run();
  }  // Owner signs in with the username "Admin" (column added by migration 0002)
  try {
    await db.prepare(`UPDATE users SET username = 'Admin' WHERE id = 'usr_owner' AND username IS NULL`).run();
  } catch {
    /* username column not present */
  }


  // Assign branch memberships
  const memberships = [
    ['usr_owner', 'br_waikkala'],
    ['usr_owner', 'br_maradagahamula'],
    ['usr_owner', 'br_negombo_wh'],
    ['usr_mgr_wk', 'br_waikkala'],
    ['usr_cashier_wk', 'br_waikkala'],
    ['usr_cashier_mg', 'br_maradagahamula'],
    ['usr_accountant', 'br_waikkala'],
    ['usr_accountant', 'br_maradagahamula'],
    ['usr_accountant', 'br_negombo_wh'],
  ];
  for (const [uid, bid] of memberships) {
    await db.prepare(`INSERT INTO user_branches (user_id, branch_id) VALUES (?, ?)`).bind(uid, bid).run();
  }

  // 5. Units (All required paint & hardware units)
  const units = [
    ['u_ml', 'ml', 'Millilitre', 'VOLUME', 1],
    ['u_l', 'L', 'Litre', 'VOLUME', 1],
    ['u_g', 'g', 'Gram', 'WEIGHT', 1],
    ['u_kg', 'kg', 'Kilogram', 'WEIGHT', 1],
    ['u_cm', 'cm', 'Centimetre', 'LENGTH', 1],
    ['u_m', 'm', 'Metre', 'LENGTH', 1],
    ['u_ft', 'ft', 'Feet', 'LENGTH', 1],
    ['u_pcs', 'pcs', 'Piece', 'COUNT', 0],
    ['u_btl', 'btl', 'Bottle', 'CONTAINER', 0],
    ['u_tin', 'tin', 'Tin', 'CONTAINER', 0],
    ['u_can', 'can', 'Can', 'CONTAINER', 0],
    ['u_bkt', 'bkt', 'Bucket', 'CONTAINER', 0],
    ['u_bag', 'bag', 'Bag', 'CONTAINER', 0],
    ['u_box', 'box', 'Box', 'CONTAINER', 0],
    ['u_case', 'case', 'Case', 'CONTAINER', 0],
    ['u_pack', 'pack', 'Pack', 'CONTAINER', 0],
    ['u_roll', 'roll', 'Roll', 'CONTAINER', 0],
  ];
  for (const u of units) {
    await db.prepare(`INSERT INTO units (id, code, name, unit_type, is_fractional) VALUES (?, ?, ?, ?, ?)`).bind(...u).run();
  }

  // 6. Brands & Categories
  const brands = ['Dulux', 'Nippon Paint', 'Multilac', 'Causeway', 'JAT Holdings', 'Robbialac', '3M Automotive', 'Sureshan Pro Tools'];
  for (const [idx, name] of brands.entries()) {
    await db.prepare(`INSERT INTO brands (id, business_id, name) VALUES (?, 'biz_sureshan', ?)`).bind(`brd_${idx + 1}`, name).run();
  }

  const categories = [
    ['cat_emulsion', 'Interior & Exterior Emulsions', '/assets/cat-paints.webp'],
    ['cat_auto', 'Automotive Paints & Clear Coats', '/assets/cat-paints.webp'],
    ['cat_thinners', 'Thinners & Solvents (Fractional)', '/assets/cat-paints.webp'],
    ['cat_wood', 'Wood Coatings & Varnishes', '/assets/cat-paints.webp'],
    ['cat_putty', 'Wall Putty & Fillers', '/assets/cat-tools.webp'],
    ['cat_tools', 'Brushes, Rollers & Hardware', '/assets/cat-tools.webp'],
  ];
  for (const [id, name, img] of categories) {
    await db.prepare(`INSERT INTO categories (id, business_id, name, image_url) VALUES (?, 'biz_sureshan', ?, ?)`).bind(id, name, img).run();
  }

  // 7. Products (Fractional Thinner, Case/Pack/Single Brushes, Decorative & Automotive Paints, Hardware)
  // Note: default_cost_cents is per 1 BASE unit (e.g., for Thinner base=ml, Rs. 0.45/ml = 45 cents/ml; 1L = Rs. 450 cost, Rs. 680 retail)
  const products = [
    // Fractional bulk liquid product: Base unit = ml
    ['prod_thinner_nc', 'SPC-THN-001', '4791001000011', 'NC Automotive Thinner (Bulk & Fractional)', 'brd_4', 'cat_thinners', 'u_ml', 1, 1, 0, 'CLR', '#E2E8F0', 'Bulk 20L Can', '/assets/cat-paints.webp', 45, 70, 60, 75, 10000_000, 100000_000, 15000_000],
    // Fractional weight product: Base unit = kg
    ['prod_putty_sk', 'SPC-PTY-002', '4791001000028', 'Nippon Skim Coat Wall Putty (Bulk / Bag)', 'brd_2', 'cat_putty', 'u_kg', 1, 1, 0, 'WHT', '#F8FAFC', '20kg Bag / Loose', '/assets/cat-tools.webp', 12000, 16500, 15000, 17500, 40_000, 500_000, 60_000],
    // Case / Pack / Single product: 1 Case = 10 Packs, 1 Pack = 12 Pieces (Base = pcs)
    ['prod_brush_2in', 'SPC-BRS-003', '4791001000035', 'Sureshan Pro 2-Inch Paint Brush (Case/Pack/Single)', 'brd_8', 'cat_tools', 'u_pcs', 0, 0, 1, 'NAT', '#D6AE65', '2 Inch', '/assets/cat-tools.webp', 21000, 35000, 29000, 38000, 24_000, 600_000, 36_000],
    // Decorative Emulsion Paints
    ['prod_dulux_ws_4l', 'SPC-DLX-004', '4791001000042', 'Dulux Weathershield Exterior — Brilliant White 4L', 'brd_1', 'cat_emulsion', 'u_tin', 0, 0, 0, 'BW-01', '#FFFFFF', '4 Litres', '/assets/cat-paints.webp', 840000, 1095000, 1020000, 1140000, 5_000, 100_000, 8_000],
    ['prod_dulux_ws_10l', 'SPC-DLX-005', '4791001000059', 'Dulux Weathershield Exterior — Ivory Mist 10L', 'brd_1', 'cat_emulsion', 'u_bkt', 0, 0, 0, 'IM-14', '#F6F1E3', '10 Litres', '/assets/cat-paints.webp', 1980000, 2550000, 2420000, 2650000, 3_000, 40_000, 5_000],
    ['prod_multilac_3in1', 'SPC-MLT-006', '4791001000066', 'Multilac 3-in-1 Weatherguard — Midnight Navy 4L', 'brd_3', 'cat_emulsion', 'u_tin', 0, 0, 0, 'MN-88', '#142D4E', '4 Litres', '/assets/cat-paints.webp', 720000, 945000, 880000, 980000, 4_000, 80_000, 6_000],
    // Automotive Paint
    ['prod_auto_2k_clear', 'SPC-AUT-007', '4791001000073', 'Causeway 2K High-Gloss Automotive Clear Coat 1L', 'brd_4', 'cat_auto', 'u_tin', 0, 0, 0, '2K-CLR', '#CBD5E1', '1 Litre Kit', '/assets/cat-paints.webp', 360000, 485000, 445000, 510000, 6_000, 60_000, 10_000],
    ['prod_jat_sayerlack', 'SPC-JAT-008', '4791001000080', 'JAT Sayerlack PU Wood Sealer — Satin 4L', 'brd_5', 'cat_wood', 'u_tin', 0, 0, 0, 'PU-SAT', '#B47B44', '4 Litres', '/assets/cat-paints.webp', 680000, 890000, 830000, 920000, 4_000, 50_000, 6_000],
    // Fractional length product: Base unit = m (metres)
    ['prod_sandpaper_roll', 'SPC-HW-009', '4791001000097', '3M Abrasive Sandpaper Roll P120 (Per Metre / Roll)', 'brd_7', 'cat_tools', 'u_m', 1, 1, 0, 'P120', '#92400E', '50m Roll / Cut', '/assets/cat-tools.webp', 18000, 29000, 25000, 32000, 15_000, 250_000, 25_000],
    ['prod_roller_9in', 'SPC-HW-010', '4791001000103', 'Premium Microfiber Paint Roller 9-Inch Complete', 'brd_8', 'cat_tools', 'u_pcs', 0, 0, 0, 'GOLD', '#D6AE65', '9 Inch', '/assets/cat-tools.webp', 65000, 115000, 98000, 125000, 10_000, 120_000, 15_000],
  ];

  for (const p of products) {
    await db
      .prepare(
        `INSERT INTO products (
          id, business_id, sku, barcode, name, brand_id, category_id, base_unit_id,
          allow_fractional, allow_custom_qty, is_case_pack_managed, colour_code, colour_hex, size_label, image_url,
          default_cost_cents, default_retail_cents, default_wholesale_cents, default_mrp_cents,
          min_stock_milli, max_stock_milli, reorder_level_milli, is_active, is_demo
        ) VALUES (?, 'biz_sureshan', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`
      )
      .bind(...p)
      .run();
  }

  // 8. Selling Units (Fractional Thinner: 250ml, 500ml, 750ml, 1L, 2L, 5L, 20L; Case/Pack/Single Brush; Putty; Sandpaper)
  const sellingUnits = [
    // Thinner (base = ml -> conversion_factor_milli = ml * 1000)
    ['su_thn_250', 'prod_thinner_nc', 'u_ml', 'Quarter (250ml)', 250_000, 22000, 19000, 24000, 3500, '4791001000011-Q', 0, 0],
    ['su_thn_500', 'prod_thinner_nc', 'u_ml', 'Half (500ml)', 500_000, 39000, 34000, 42000, 4500, '4791001000011-H', 0, 0],
    ['su_thn_750', 'prod_thinner_nc', 'u_btl', 'Bottle (750ml)', 750_000, 56000, 49000, 60000, 5500, '4791001000011-B', 0, 0],
    ['su_thn_1l', 'prod_thinner_nc', 'u_l', '1 Litre (1,000ml)', 1000_000, 72000, 64000, 78000, 6000, '4791001000011-1L', 1, 0],
    ['su_thn_2l', 'prod_thinner_nc', 'u_l', '2 Litres (2,000ml)', 2000_000, 140000, 125000, 150000, 8000, '4791001000011-2L', 0, 0],
    ['su_thn_5l', 'prod_thinner_nc', 'u_can', '5 Litre Can (5,000ml)', 5000_000, 335000, 300000, 360000, 15000, '4791001000011-5L', 0, 1],
    ['su_thn_20l', 'prod_thinner_nc', 'u_can', 'Full Can (20,000ml)', 20000_000, 1280000, 1180000, 1360000, 0, '4791001000011-20L', 0, 1],

    // Case / Pack / Single Paint Brush (base = pcs: 1 Case = 10 Packs = 120 pcs, 1 Pack = 12 pcs)
    ['su_brs_1', 'prod_brush_2in', 'u_pcs', 'Single Piece (1 pc)', 1_000, 35000, 29000, 38000, 0, '4791001000035-1', 1, 0],
    ['su_brs_pack', 'prod_brush_2in', 'u_pack', 'Pack (12 Pieces)', 12_000, 396000, 336000, 430000, 0, '4791001000035-PK', 0, 1],
    ['su_brs_case', 'prod_brush_2in', 'u_case', 'Master Case (10 Packs / 120 Pcs)', 120_000, 3720000, 3180000, 4100000, 0, '4791001000035-CS', 0, 1],

    // Wall Putty (base = kg)
    ['su_pty_1kg', 'prod_putty_sk', 'u_kg', 'Loose 1 kg', 1_000, 16500, 15000, 17500, 1000, '4791001000028-1K', 0, 0],
    ['su_pty_20kg', 'prod_putty_sk', 'u_bag', 'Full 20 kg Bag', 20_000, 295000, 275000, 315000, 0, '4791001000028-20K', 1, 1],

    // Sandpaper (base = m)
    ['su_snd_1m', 'prod_sandpaper_roll', 'u_m', 'Cut 1 Metre', 1_000, 29000, 25000, 32000, 0, '4791001000097-1M', 1, 0],
    ['su_snd_50m', 'prod_sandpaper_roll', 'u_roll', 'Full 50m Roll', 50_000, 1280000, 1150000, 1380000, 0, '4791001000097-50M', 0, 1],
  ];

  for (const su of sellingUnits) {
    await db
      .prepare(
        `INSERT INTO product_selling_units (
          id, product_id, unit_id, label, conversion_factor_milli,
          retail_cents, wholesale_cents, mrp_cents, packaging_cost_cents, barcode, is_default, is_sealed_container
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(...su)
      .run();
  }

  // 9. Opening Branch Inventory & FIFO Batches (including two differently-priced FIFO batches for Dulux 4L!)
  const stockSeeds: Array<[string, string, number, number, string]> = [
    // Waikkala Branch
    ['br_waikkala', 'prod_thinner_nc', 60000_000, 45, 'BAT-THN-WK-01'], // 60,000 ml (60L)
    ['br_waikkala', 'prod_putty_sk', 240_000, 12000, 'BAT-PTY-WK-01'], // 240 kg
    ['br_waikkala', 'prod_brush_2in', 264_000, 21000, 'BAT-BRS-WK-01'], // 264 pcs (2 Cases + 2 Packs)
    ['br_waikkala', 'prod_dulux_ws_4l', 18_000, 820000, 'BAT-DLX-WK-01'], // Batch 1: 18 tins @ Rs. 8,200
    ['br_waikkala', 'prod_dulux_ws_10l', 12_000, 1980000, 'BAT-DLX10-WK-01'],
    ['br_waikkala', 'prod_multilac_3in1', 15_000, 720000, 'BAT-MLT-WK-01'],
    ['br_waikkala', 'prod_auto_2k_clear', 22_000, 360000, 'BAT-AUT-WK-01'],
    ['br_waikkala', 'prod_jat_sayerlack', 14_000, 680000, 'BAT-JAT-WK-01'],
    ['br_waikkala', 'prod_sandpaper_roll', 120_000, 18000, 'BAT-SND-WK-01'],
    ['br_waikkala', 'prod_roller_9in', 45_000, 65000, 'BAT-RLR-WK-01'],

    // Maradagahamula Branch
    ['br_maradagahamula', 'prod_thinner_nc', 40000_000, 45, 'BAT-THN-MG-01'],
    ['br_maradagahamula', 'prod_putty_sk', 160_000, 12000, 'BAT-PTY-MG-01'],
    ['br_maradagahamula', 'prod_brush_2in', 144_000, 21000, 'BAT-BRS-MG-01'],
    ['br_maradagahamula', 'prod_dulux_ws_4l', 14_000, 840000, 'BAT-DLX-MG-01'],
    ['br_maradagahamula', 'prod_dulux_ws_10l', 4_000, 1980000, 'BAT-DLX10-MG-01'], // Low stock alert trigger!
    ['br_maradagahamula', 'prod_multilac_3in1', 10_000, 720000, 'BAT-MLT-MG-01'],
    ['br_maradagahamula', 'prod_auto_2k_clear', 16_000, 360000, 'BAT-AUT-MG-01'],
    ['br_maradagahamula', 'prod_jat_sayerlack', 8_000, 680000, 'BAT-JAT-MG-01'],
    ['br_maradagahamula', 'prod_sandpaper_roll', 75_000, 18000, 'BAT-SND-MG-01'],
    ['br_maradagahamula', 'prod_roller_9in', 28_000, 65000, 'BAT-RLR-MG-01'],

    // Negombo Warehouse (Demo Branch 03)
    ['br_negombo_wh', 'prod_thinner_nc', 200000_000, 43, 'BAT-THN-NW-01'],
    ['br_negombo_wh', 'prod_dulux_ws_4l', 60_000, 810000, 'BAT-DLX-NW-01'],
    ['br_negombo_wh', 'prod_brush_2in', 480_000, 20000, 'BAT-BRS-NW-01'],
  ];

  for (const [idx, [branchId, prodId, qtyMilli, costCents, batNo]] of stockSeeds.entries()) {
    await db
      .prepare(
        `INSERT INTO branch_inventory (id, branch_id, product_id, on_hand_milli) VALUES (?, ?, ?, ?)`
      )
      .bind(`binv_seed_${idx + 1}`, branchId, prodId, qtyMilli)
      .run();

    await db
      .prepare(
        `INSERT INTO inventory_batches (id, branch_id, product_id, batch_number, unit_cost_cents, initial_qty_milli, remaining_qty_milli, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', '-14 days'))`
      )
      .bind(`bat_seed_${idx + 1}`, branchId, prodId, batNo, costCents, qtyMilli, qtyMilli)
      .run();
  }

  // Add a second newer higher-cost FIFO batch for Dulux 4L at Waikkala (10 tins @ Rs. 8,600)
  await db
    .prepare(`UPDATE branch_inventory SET on_hand_milli = on_hand_milli + 10000 WHERE branch_id = 'br_waikkala' AND product_id = 'prod_dulux_ws_4l'`)
    .run();
  await db
    .prepare(
      `INSERT INTO inventory_batches (id, branch_id, product_id, batch_number, unit_cost_cents, initial_qty_milli, remaining_qty_milli, received_at)
       VALUES ('bat_seed_fifo2', 'br_waikkala', 'prod_dulux_ws_4l', 'BAT-DLX-WK-02', 860000, 10000, 10000, datetime('now', '-3 days'))`
    )
    .run();

  // 10. Financial Accounts & Expense Categories
  const accounts = [
    ['acc_cash_wk', 'br_waikkala', 'Waikkala Main Cash Drawer', 'CASH', null, null, 25000000, 31450000],
    ['acc_bank_wk', 'br_waikkala', 'Commercial Bank — Waikkala', 'BANK', '1000482910', 'Commercial Bank', 125000000, 148200000],
    ['acc_cash_mg', 'br_maradagahamula', 'Maradagahamula Cash Drawer', 'CASH', null, null, 18000000, 22600000],
    ['acc_bank_mg', 'br_maradagahamula', 'Sampath Bank — Maradagahamula', 'BANK', '0042918472', 'Sampath Bank', 85000000, 96400000],
    ['acc_cash_nw', 'br_negombo_wh', 'Negombo Hub Petty Cash', 'CASH', null, null, 10000000, 10000000],
  ];
  for (const a of accounts) {
    await db
      .prepare(
        `INSERT INTO financial_accounts (id, business_id, branch_id, name, account_type, account_number, bank_name, opening_balance_cents, current_balance_cents)
         VALUES (?, 'biz_sureshan', ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(...a)
      .run();
  }

  const expCats = [
    ['expcat_rent', 'Showroom Rent'],
    ['expcat_elec', 'Electricity & Utilities'],
    ['expcat_sal', 'Staff Salaries & Allowances'],
    ['expcat_trans', 'Delivery & Transport'],
    ['expcat_maint', 'Tinting Machine Maintenance'],
    ['expcat_misc', 'General Store Expenses'],
  ];
  for (const [id, name] of expCats) {
    await db.prepare(`INSERT INTO expense_categories (id, business_id, name) VALUES (?, 'biz_sureshan', ?)`).bind(id, name).run();
  }

  // 11. Customers (Retail, Wholesale, Contractor, Special with Credit Limits)
  const customers = [
    ['cust_walkin', 'br_waikkala', 'CUS-0001', 'Walk-In Retail Customer', '0770000000', '0770000000', 'Waikkala', 'RETAIL', 'Walk-in', 'Local', 0, 0, 0, 0],
    ['cust_lakshan', 'br_waikkala', 'CUS-0002', 'Lakshan Auto Body & Paint Works', '0774561234', '94774561234', 'Kochchikade, Negombo', 'WHOLESALE', 'Auto Garage', 'Negombo Route', 300, 50000000, 30, 8450000],
    ['cust_ruwan', 'br_maradagahamula', 'CUS-0003', 'Ruwan Builders & Contractors', '0718899221', '94718899221', 'Divulapitiya Road, Maradagahamula', 'CONTRACTOR', 'Construction', 'Divulapitiya Route', 500, 100000000, 45, 14200000],
    ['cust_nimal', 'br_waikkala', 'CUS-0004', 'Nimal Fernando (VIP Contractor)', '0769922334', '94769922334', 'Wennappuwa', 'SPECIAL', 'VIP Painter', 'Chilaw Route', 400, 35000000, 14, 0],
  ];
  for (const c of customers) {
    await db
      .prepare(
        `INSERT INTO customers (
          id, business_id, branch_id, code, name, phone, whatsapp, address,
          customer_type, category, route, discount_bps, credit_limit_cents, credit_period_days, outstanding_balance_cents, is_demo
        ) VALUES (?, 'biz_sureshan', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .bind(...c)
      .run();
  }

  // Loyalty Accounts
  await db
    .prepare(
      `INSERT INTO loyalty_accounts (id, business_id, customer_id, phone, membership_number, points_balance, lifetime_earned, lifetime_redeemed)
       VALUES ('loy_lakshan', 'biz_sureshan', 'cust_lakshan', '0774561234', 'SPC-561234-101', 1250, 1850, 600)`
    )
    .run();
  await db
    .prepare(
      `INSERT INTO loyalty_transactions (id, loyalty_account_id, branch_id, txn_type, points_delta, remaining_points, lkr_value_cents, expires_at, notes)
       VALUES ('ltx_seed_1', 'loy_lakshan', 'br_waikkala', 'EARN', 1250, 1250, 125000, datetime('now', '+11 months'), 'Demo opening earned points')`
    )
    .run();

  // 12. Suppliers & Sample Purchase Invoice
  const suppliers = [
    ['sup_akzo', 'SUP-001', 'AkzoNobel Paints Lanka (Dulux)', 'Chamara Silva', '0112445566', 'orders@dulux.lk', 'Colombo 02', 'Paint Manufacturer', 30, 32500000],
    ['sup_nippon', 'SUP-002', 'Nippon Paint Lanka (Pvt) Ltd', 'Dinesh Rajapaksa', '0112778899', 'sales@nipponpaint.lk', 'Biyagama', 'Paint Manufacturer', 30, 18400000],
    ['sup_causeway', 'SUP-003', 'Asian Paints Causeway', 'Mahesh Bandara', '0112991122', 'supply@causeway.lk', 'Kelaniya', 'Automotive & Solvents', 45, 11200000],
  ];
  for (const s of suppliers) {
    await db
      .prepare(
        `INSERT INTO suppliers (id, business_id, code, name, contact_person, phone, email, address, category, credit_period_days, outstanding_balance_cents, is_demo)
         VALUES (?, 'biz_sureshan', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .bind(...s)
      .run();
  }

  // 13. Realistic Demo Sales Invoices, Financial Ledger Entries & Expenses so Executive Dashboard shows real DB numbers
  const demoInvoices = [
    ['inv_seed_1', 'br_waikkala', 'WK-1001', 'cust_lakshan', 'usr_cashier_wk', 'WHOLESALE', 2550000, 0, 0, 2550000, 2550000, 0, 1980000, 570000, 'PAID', 'CASH', '-4 days'],
    ['inv_seed_2', 'br_waikkala', 'WK-1002', 'cust_nimal', 'usr_cashier_wk', 'RETAIL', 1845000, 50000, 0, 1795000, 1795000, 0, 1320000, 475000, 'PAID', 'CARD', '-2 days'],
    ['inv_seed_3', 'br_waikkala', 'WK-1003', 'cust_lakshan', 'usr_owner', 'WHOLESALE', 1480000, 0, 0, 1480000, 635000, 845000, 1090000, 390000, 'PARTIAL', 'CREDIT', '-1 days'],
    ['inv_seed_4', 'br_maradagahamula', 'MG-1001', 'cust_ruwan', 'usr_cashier_mg', 'WHOLESALE', 2920000, 100000, 0, 2820000, 1400000, 1420000, 2140000, 680000, 'PARTIAL', 'CREDIT', '-3 days'],
    ['inv_seed_5', 'br_maradagahamula', 'MG-1002', 'cust_walkin', 'usr_cashier_mg', 'RETAIL', 1095000, 0, 0, 1095000, 1095000, 0, 840000, 255000, 'PAID', 'CASH', '0 days'],
  ];

  for (const inv of demoInvoices) {
    const [id, branchId, invNo, custId, cashierId, tier, sub, itemDisc, invDisc, total, paid, bal, cogs, gp, payStatus, method, offset] = inv;
    await db
      .prepare(
        `INSERT INTO sales_invoices (
          id, business_id, branch_id, invoice_number, customer_id, cashier_id, price_tier,
          subtotal_cents, item_discount_cents, invoice_discount_cents, total_cents, paid_cents, balance_due_cents,
          cogs_cents, gross_profit_cents, payment_status, status, due_date, is_demo, created_at
        ) VALUES (?, 'biz_sureshan', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', date('now', '+30 days'), 1, datetime('now', ?))`
      )
      .bind(id, branchId, invNo, custId, cashierId, tier, sub, itemDisc, invDisc, total, paid, bal, cogs, gp, payStatus, offset)
      .run();

    // Invoice item snapshot
    await db
      .prepare(
        `INSERT INTO invoice_items (id, invoice_id, product_id, product_name_snapshot, unit_label_snapshot, qty_milli, base_qty_milli, unit_price_cents, line_total_cents, cogs_cents)
         VALUES (?, ?, 'prod_dulux_ws_4l', 'Dulux Weathershield Exterior — Brilliant White 4L', 'Tin', 1000, 1000, ?, ?, ?)`
      )
      .bind(`ii_${id}`, id, total, total, cogs)
      .run();

    // Payment record
    await db
      .prepare(
        `INSERT INTO invoice_payments (id, invoice_id, branch_id, customer_id, payment_method, amount_cents, received_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', ?))`
      )
      .bind(`ip_${id}`, id, branchId, custId, method, Number(paid) > 0 ? Number(paid) : Number(total), cashierId, offset)
      .run();

    // Financial ledger entries (Revenue + COGS)
    await db
      .prepare(
        `INSERT INTO financial_transactions (id, business_id, branch_id, txn_type, direction, amount_cents, reference_type, reference_id, description, txn_date, created_by)
         VALUES (?, 'biz_sureshan', ?, 'SALE_REVENUE', 'MEMO', ?, 'INVOICE', ?, ?, datetime('now', ?), ?)`
      )
      .bind(`ftx_rev_${id}`, branchId, total, id, `Sales Revenue ${invNo}`, offset, cashierId)
      .run();

    await db
      .prepare(
        `INSERT INTO financial_transactions (id, business_id, branch_id, txn_type, direction, amount_cents, reference_type, reference_id, description, txn_date, created_by)
         VALUES (?, 'biz_sureshan', ?, 'COGS', 'MEMO', ?, 'INVOICE', ?, ?, datetime('now', ?), ?)`
      )
      .bind(`ftx_cogs_${id}`, branchId, cogs, id, `Cost of Goods Sold ${invNo}`, offset, cashierId)
      .run();
  }

  // Demo Operating Expenses
  const demoExpenses = [
    ['exp_seed_1', 'br_waikkala', 'expcat_elec', 'acc_cash_wk', 'Waikkala Showroom Electricity Bill', 345000, '-2 days'],
    ['exp_seed_2', 'br_maradagahamula', 'expcat_trans', 'acc_cash_mg', 'Negombo Delivery Van Fuel', 185000, '-1 days'],
  ];
  for (const [id, branchId, catId, accId, title, amt, offset] of demoExpenses) {
    await db
      .prepare(
        `INSERT INTO expenses (id, branch_id, category_id, financial_account_id, title, amount_cents, expense_date, payment_method, recorded_by)
         VALUES (?, ?, ?, ?, ?, ?, date('now', ?), 'CASH', 'usr_owner')`
      )
      .bind(id, branchId, catId, accId, title, amt, offset)
      .run();
    await db
      .prepare(
        `INSERT INTO financial_transactions (id, business_id, branch_id, financial_account_id, txn_type, direction, amount_cents, reference_type, reference_id, description, txn_date, created_by)
         VALUES (?, 'biz_sureshan', ?, ?, 'OPERATING_EXPENSE', 'OUTFLOW', ?, 'EXPENSE', ?, ?, datetime('now', ?), 'usr_owner')`
      )
      .bind(`ftx_${id}`, branchId, accId, amt, id, title, offset)
      .run();
  }

  // Demo Pending Inter-Branch Transfer
  await db
    .prepare(
      `INSERT INTO stock_transfers (id, transfer_number, source_branch_id, destination_branch_id, status, notes, requested_by)
       VALUES ('trf_seed_1', 'TRF-2026-001', 'br_negombo_wh', 'br_maradagahamula', 'APPROVED', 'Restock Dulux 10L & Thinner for Maradagahamula', 'usr_owner')`
    )
    .run();
  await db
    .prepare(
      `INSERT INTO stock_transfer_items (id, transfer_id, product_id, requested_qty_milli, preserved_unit_cost_cents)
       VALUES ('trfi_seed_1', 'trf_seed_1', 'prod_dulux_ws_4l', 5000, 810000)`
    )
    .run();

  // 12. Full paint & hardware catalogue with photos (prices set later by owner)
  await seedCatalog(db);
}
