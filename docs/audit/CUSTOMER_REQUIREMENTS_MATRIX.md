# Customer requirements matrix

Source: the pasted audit brief. **The original WhatsApp chat and the agreed proposal were not supplied**, so nothing here confirms what the customer was promised.

"Working" means a test passed on an isolated copy. Test names: `vitest` = tests/*.test.ts, `api_d1` = tests/e2e/api_d1.py on local Cloudflare Workers + D1, `ui` = tests/e2e/ui_chromium.py.

## Totals

- Reviewed: **62**
- Working: **44**
- Partial: **10**
- Needs customer info: **4**
- Proposed (needs approval): **1**
- Missing: **3**

## Branches

| Requirement | Status | Evidence / note |
|---|---|---|
| Two branches with separate stock, sales and expenses | Working | vitest D, J |
| Separate POS per branch, branch shown and selectable on the bill | Working | ui; was silently billing to another branch under "All Branches" |
| Owner dashboard, combined and per-branch reports | Working | vitest J, E |
| Inter-branch transfers: approve, dispatch, part receive, damage, cancel | Working | vitest D, api_d1, ui |
| Branch name, address and phone on invoices | Working | ui |
| Cashier limited to own branch, enforced on the server | Working | vitest G |
| Live updates between open screens | Partial | Data is current on every load and after every save; other open screens do not refresh by themselves |
| Remote owner access | Partial | Works from any browser by design; live URL not tested |

## Inventory

| Requirement | Status | Evidence / note |
|---|---|---|
| Brands, categories, SKU, barcode, colour name and code | Working | vitest F, ui |
| Container sizes with own price and barcode | Working | vitest B, ui; no screen existed before |
| Colour/size variants as separate stock | Partial | Tables exist, no screen. Use one product per colour for now |
| Purchase, retail, wholesale and MRP prices | Working | vitest, ui |
| Supplier details, purchases (GRN), payments, cheques | Working | vitest, ui |
| Reorder level and low-stock list | Partial | Field and list work; alerts are on the dashboard only |
| Stock adjustment and movement history | Working | vitest |
| Physical stock count | Working | vitest, ui; was missing |

## Product import

| Requirement | Status | Evidence / note |
|---|---|---|
| Excel and CSV with column mapping, preview, validation | Working | vitest F, ui |
| Typed or scanned codes saved as "needs checking" | Working | vitest F (codes path uses the same API) |
| Duplicate detection, problem list, history, undo | Working | vitest F, ui |
| Bulk edit through import (update mode) | Working | vitest F |
| Matching against a supplier catalogue or price list | Needs customer info | Needs the supplier files. An Excel price list can already be imported in update mode |
| Reading purchase invoice photos | Proposed (needs approval) | Needs an AI service, which may cost money |

## Fractional sales

| Requirement | Status | Evidence / note |
|---|---|---|
| 250ml to 20L presets, custom ml, g/kg, m, boxes | Working | vitest B, ui |
| 20 L - 250 - 500 - 750 ml = 18.5 L exactly | Working | vitest, api_d1, ui |
| Cost and profit on part quantities | Working | vitest B |
| Different price per size | Working | vitest B |

## POS

| Requirement | Status | Evidence / note |
|---|---|---|
| Search, SKU, barcode and size-barcode scan | Working | ui (keyboard input, not a real scanner) |
| Cart, retail/wholesale/MRP, price list change re-prices the bill | Working | ui, vitest |
| Price override for managers only | Working | vitest G |
| Discounts capped at 100% | Working | vitest |
| Cashier discount limit | Needs customer info | What % may a cashier give? Today: no limit below 100% |
| Cash, card, bank, cheque, credit, split, change | Working | vitest, ui |
| Reprint, history search, held bills | Working | ui (reprint, hold: code review only) |
| Part and full returns | Working | vitest E, ui |
| Cancelled bills | Partial | Done as a full return. There is no separate void |
| Cash drawer open and close with difference | Working | vitest, ui; no screen existed before |
| No duplicate bills or double submit | Working | vitest I, api_d1, ui |
| Automatic screen lock when idle | Missing | PIN sign-in exists; no idle lock |

## Credit and customers

| Requirement | Status | Evidence / note |
|---|---|---|
| Registration, purchase history, limits | Working | vitest C |
| Part payment and final settlement | Working | vitest C, api_d1 |
| Statement, printable | Working | ui; was missing |
| Loyalty points | Working | vitest |
| Clearing customer cheques | Partial | A cheque reduces the debt when received; bounced customer cheques need a manual entry |

## Printing

| Requirement | Status | Evidence / note |
|---|---|---|
| 58mm, 80mm, A4, PDF: one page, right width | Working | ui, by PDF output. Real printers not tested |
| Branch, cashier, customer, SKU, tax, method, balance | Working | ui |
| Sinhala text | Partial | Prints as text; depends on fonts on the shop computer. Check on site |

## Reports

| Requirement | Status | Evidence / note |
|---|---|---|
| Day, week, month, 3 months, custom | Working | vitest E, J |
| Gross and net profit, cost, expenses agree everywhere | Working | vitest E |
| Profit when tax is switched on | Partial | Tax is counted inside sales. Fine while tax is off (default) |
| Top products, low stock, branch and cashier comparison | Working | ui load, vitest |
| Cash flow statement | Partial | Account balances and ledger exist; no single cash-flow page |
| Rupees and Sri Lanka time | Working | vitest E |

## Users and security

| Requirement | Status | Evidence / note |
|---|---|---|
| Owner, admin, manager, cashier roles | Working | vitest G |
| Server-side permission and branch checks | Working | vitest G |
| Password hashing, 24h sessions, lock after 5 wrong tries | Working | api_d1 |
| Audit log for money, stock and staff changes | Working | vitest E |
| Rate limit per internet address | Missing | Lock is per account only. Cloudflare rate-limit rule suggested |

## Cloudflare

| Requirement | Status | Evidence / note |
|---|---|---|
| Routes, D1 binding, schema, indexes | Working | local Workers + D1 |
| Live database, logs, usage, backup | Needs customer info | The Cloudflare account that owns it is not connected |
| R2 photo storage | Missing | Commented out in wrangler.toml; photos are links only |

## Showroom website

| Requirement | Status | Evidence / note |
|---|---|---|
| Abhineth Paint website | Needs customer info | No website exists in this repository. Only a disabled catalogue API was found |
| POS catalogue sync for the website | Partial | API ready but switched off; shows no cost, supplier or stock data |
