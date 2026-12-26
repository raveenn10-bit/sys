import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { AppEnv, HonoVariables } from './types';
import { authRoutes } from './routes/auth';
import { branchRoutes } from './routes/branches';
import { teamRoutes } from './routes/team';
import { productRoutes } from './routes/products';
import { posRoutes } from './routes/pos';
import { transferRoutes } from './routes/transfers';
import { customerRoutes } from './routes/customers';
import { supplierRoutes } from './routes/suppliers';
import { accountingRoutes } from './routes/accounting';
import { loyaltyRoutes } from './routes/loyalty';
import { dashboardRoutes } from './routes/dashboard';
import { reportRoutes } from './routes/reports';
import { settingsRoutes } from './routes/settings';
import { seedDatabase } from './seed';

export function createApp() {
  const app = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();

  // Largest real request is a 1000-row import; anything bigger is refused before it is parsed
  app.use('/api/*', bodyLimit({ maxSize: 2 * 1024 * 1024, onError: (c) => c.json({ error: 'Request is too large' }, 413) }));

  // Security headers on all API responses
  app.use('/api/*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('Cache-Control', 'no-store');
  });

  // Never leak a stack trace or a bare "Internal Server Error": the till always gets a readable JSON message
  app.onError((err, c) => {
    const msg = String(err instanceof Error ? err.message : err).toUpperCase();
    if (msg.includes('UNIQUE CONSTRAINT')) return c.json({ error: 'A record with the same code or number already exists' }, 409);
    if (msg.includes('FOREIGN KEY CONSTRAINT')) return c.json({ error: 'A linked record was not found' }, 400);
    console.error(c.req.method, c.req.path, err);
    return c.json({ error: 'Something went wrong on the server. Nothing was saved. Please try again.' }, 500);
  });

  // Health & automatic first-boot demo seed check for development/staging
  app.get('/api/health', async (c) => {
    await seedDatabase(c.env.DB);
    // Shows whether migration 0003 has reached this database (deploy check)
    const dbReady = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM pragma_table_info('products') WHERE name IN ('needs_verification', 'colour_name')`)
      .first<{ n: number }>()
      .then((r) => Number(r?.n) === 2)
      .catch(() => false);
    return c.json({
      status: 'ok',
      service: 'sureshan-paint-erp',
      release: '2026-12-26',
      db_ready: dbReady,
      timezone: c.env.TIMEZONE || 'Asia/Colombo',
      phase2_public_catalog: c.env.PHASE_2_PUBLIC_CATALOG === 'true',
    });
  });

  // Mount Phase 01 ERP & POS Modules
  app.route('/api/auth', authRoutes);
  app.route('/api/branches', branchRoutes);
  app.route('/api/team', teamRoutes);
  app.route('/api/products', productRoutes);
  app.route('/api/pos', posRoutes);
  app.route('/api/transfers', transferRoutes);
  app.route('/api/customers', customerRoutes);
  app.route('/api/suppliers', supplierRoutes);
  app.route('/api/accounting', accountingRoutes);
  app.route('/api/loyalty', loyaltyRoutes);
  app.route('/api/dashboard', dashboardRoutes);
  app.route('/api/reports', reportRoutes);
  app.route('/api/settings', settingsRoutes);

  // Phase 02 Readiness: Public Online Catalog API (Disabled by default in Phase 01)
  app.get('/api/public/catalog', async (c) => {
    if (c.env.PHASE_2_PUBLIC_CATALOG !== 'true') {
      return c.json(
        { error: 'Phase 02 Public Showroom Catalog API is disabled in Phase 01' },
        404
      );
    }
    const products = await c.env.DB.prepare(
      `SELECT p.id, p.sku, p.name, p.colour_code, p.colour_hex, p.size_label, p.default_retail_cents, p.image_url, b.name AS brand_name, cat.name AS category_name
       FROM products p
       LEFT JOIN brands b ON b.id = p.brand_id
       LEFT JOIN categories cat ON cat.id = p.category_id
       WHERE p.is_active = 1 AND p.publish_to_web = 1 AND p.needs_verification = 0`
    ).all();
    return c.json({ products: products.results });
  });

  return app;
}

const app = createApp();
// Unknown API routes and missing build files: a real 404 that is never cached,
// so a stale page can never receive HTML in place of a JavaScript chunk.
app.notFound((c) => {
  c.header('Cache-Control', 'no-store');
  if (c.req.path.startsWith('/api/')) return c.json({ error: 'Not found' }, 404);
  return c.text('Not found', 404);
});

export default app;
