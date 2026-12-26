# Database audit

- Money is stored as whole cents and quantities as thousandths, so there are no rounding drifts.
- Foreign keys and "never below zero" checks existed; the code now relies on them to refuse clashes between tills.
- Billing, returns, transfers, payments, purchases, counts and imports each save in one atomic batch.

## Migration `0003_imports_and_indexes.sql` (adds only)
- Tables `product_imports`, `product_import_items`
- Columns `products.needs_verification`, `products.colour_name`
- 17 indexes for returns, payments, expenses, transfers, loyalty, shifts and audit log

Nothing is deleted or rewritten. Tested on local D1 together with 0001 and 0002. The previous code also runs with it.

## Backup before release (needs the owning Cloudflare account)
```
npx wrangler d1 export sureshan-paint-erp-db --remote --output backup-before-0003.sql
```
Not done: that account is not connected.

## Query use
- Invoice with 60 lines: at most 50 queries (free-plan limit per request); before, it passed 50 and could stop half-way.
- After a sale the POS updates stock on screen instead of downloading all products.
