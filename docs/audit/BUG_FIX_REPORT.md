# Bug fix report

**34 defects found and fixed:** 7 Critical, 13 High, 12 Medium, 2 Low.

Proof the defects were real: the 38 new scenario tests were also run on the original code. **31 failed there; all pass now.** (Some of the 31 cover features that did not exist, such as import and stock count.)

| Level | Problem | Cause | Fix |
|---|---|---|---|
| Critical | A bill that failed half-way (short stock on line 2, lost connection, or over the free-plan limit of 50 database queries) had already taken stock and loyalty points | Every step was saved separately | One all-or-nothing save; 60-line bill uses under 50 queries |
| Critical | After a lost connection, pressing Finalize again created a second invoice | New key on every click | One key per bill; the bill waits on the till and is sent once |
| Critical | With "All Branches" selected, sales, purchases and stock changes went to the first branch in the list (in a fresh database: the Negombo demo branch) | Hidden default | Branch shown and selectable; demo branch never first |
| Critical | Returning an unpaid credit bill paid out cash and left the debt | Return ignored the balance | Debt is cancelled first; only paid money goes back |
| Critical | Returns ignored the bill discount, so too much was refunded | Used line price | Refund is the real share paid; part returns add up exactly |
| Critical | A branch admin could create a Super Admin or reset the owner password | No level check | Guard on users and roles |
| Critical | A cashier could send any price, e.g. Rs. 0.01 | Server trusted the screen | Only managers can change a price; changes are logged |
| High | Two tills at once: clashing invoice numbers, double returns, double transfer dispatch | Read, then write later | Database refuses the second one |
| High | Dispatching a transfer with one short item removed the other items and crashed | Same as above | All or nothing |
| High | A payment could be applied to another customer's invoice; overpayment vanished | No check | Refused |
| High | A discount above 100% on one item reduced the price of other items | No limit | Capped at 100% |
| High | Only the first 200 products could be found or scanned | Limit 200 | 5,000, with search |
| High | Document numbers (returns, receipts, GRN) repeated every 17 minutes and could crash | Last 6 digits of the clock | Date + random code |
| High | Printing one receipt produced 6 Letter pages, with no branch name | App hidden, not removed | 1 page at the real paper width |
| High | Refreshing the page without internet signed the cashier out | Any error = sign out | Stays signed in with saved profile |
| High | A bill saved while waiting bills were being sent could be lost | Queue overwritten | Queue updated one bill at a time |
| High | Cost and profit visible to cashiers in invoice lines, repeat replies and unit data | Fields not removed | Removed everywhere |
| High | Dashboard ignored returns and used UTC days (sales before 5:30 am on the wrong day) | Different rules per page | Same rule on all three |
| High | Purchases: paid part never left the cash account; same supplier invoice accepted twice | Not posted | Posted; duplicate refused |
| High | Cash drawer ignored refunds and credit collections; no screen existed | Missing | Counted; screen added |
| Medium | Cost of damaged returns disappeared from the P&L | Cost always reversed | Reversed only for goods put back |
| Medium | Changing RETAIL to WHOLESALE left old prices on the bill | Not re-priced | Re-priced |
| Medium | Points above the bill value were burned | No cap | Capped |
| Medium | Returned supplier cheques did not restore the debt; cleared ones never left the bank | Status only | Balances move |
| Medium | Back-dated expenses counted today; cash not reduced | Date not passed on | Fixed |
| Medium | Duplicate SKU gave "Internal Server Error" | No handler | Clear message |
| Medium | Two branches could share an invoice prefix and block billing | No check | Refused |
| Medium | Backup file had no bill lines, payments or stock history | 12 tables | All business tables, no passwords |
| Medium | Managers saw other branches' purchases; could approve other branches' transfers | No branch filter | Filtered |
| Medium | Customer and cost data stayed in the browser after sign-out | Cache kept | Cleared |
| Medium | Expired session showed errors instead of the sign-in page | Not handled | Returns to sign-in |
| Medium | Tax was missing from the POS total when switched on | Not calculated on screen | Added |
| Low | New product form was pre-filled with invented prices (5000 / 6800 / 6200) | Demo values | Empty |
| Low | Messages covered the Save button; branch box cut off on phones; receipt footer not shown | Layout | Fixed |

## Old records
The fixes apply to new transactions. Bills, refunds or stock saved wrongly before are **not** changed. Check especially: sales recorded under the Negombo demo branch, returns of discounted or credit bills, and gaps between stock and bills.
