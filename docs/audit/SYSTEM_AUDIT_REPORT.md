# System audit report

React + Hono on Cloudflare Workers + D1. The stack was kept.

- Requirements reviewed: 62 (44 working, 10 partial, 4 needs customer info, 1 proposed (needs approval), 3 missing)
- Defects fixed: 34
- Tests: 137 passed, 0 failed on the final run. Blocked checks are listed in QA_TEST_RESULTS.md
- Recommendation: **ready for the owner to test, not yet for unattended live use.** See DEPLOYMENT_READINESS.md

## Not inspected
The live site, live database, Worker logs and usage: the Cloudflare account that owns `sureshan-paint-erp-db` is not among the four connected accounts, and the test workspace cannot open the live address.

## Remaining risks
1. Demo sign-ins are written in the code and README. If they work on the live site, anyone with the code can sign in. **Change the passwords and PINs.**
2. Demo customers, suppliers, stock, bank balances and invoices are part of the first setup. If they are in the live database, reports include them.
3. Base prices for products stocked in millilitres are whole cents per ml, so Rs. 685/L becomes Rs. 690/L for custom amounts. Stock paint in litres, or set a price for each size.
4. Goods damaged in transfer are recorded but not shown as a loss in the P&L.
5. Points spent on a bill are not given back when it is returned.
6. `zod` 3 has a high-severity advisory (memory use on huge requests). Requests are now limited to 2 MB; moving to zod 4 is a breaking change.
7. The chart library is a 572 kB file, loaded only by the dashboard.
