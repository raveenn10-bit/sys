# Deployment readiness

**Not deployed.** The work is on branch `audit/production-qa`. Merging to `main` starts an automatic deploy.

## Before merging
1. [ ] Back up the live database (command in DATABASE_AUDIT.md).
2. [ ] Check the deploy command in Cloudflare → Workers → sureshan-paint-erp → Settings → Build. It must run the migration: `npm run deploy`. If it is only `npx wrangler deploy`, first run `npm run db:migrate:remote`. Without migration 0003, adding and importing products will fail.
3. [ ] Send unsent offline bills on every till.
4. [ ] Change demo passwords and PINs.

## After release
1. [ ] Sign in, open each branch, make one small real sale and return it.
2. [ ] Print on the shop's 58mm and 80mm printers, with a Sinhala name.
3. [ ] Test the barcode scanner.
4. [ ] Remove demo customers, suppliers, stock and the Negombo demo branch if they are there.

## Going back
Cloudflare → Deployments → Rollback. The previous code runs with the new database, so the database does not need to go back.

## Needed from the customer
- WhatsApp requirements and the agreed proposal
- Highest discount a cashier may give, and whether a cashier may refund without a manager
- Product list or supplier price lists
- Abhineth Paint website: logo, wording, which prices to show, map locations
- Printer models at each branch
