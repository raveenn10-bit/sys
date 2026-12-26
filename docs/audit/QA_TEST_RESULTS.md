# QA test results

Final run, 26 December 2026, on isolated local databases. No live account was touched.

| Suite | Environment | Passed | Failed |
|---|---|---|---|
| `npm test` (24 earlier + 38 new) | SQLite | 62 | 0 |
| `tests/e2e/api_d1.py` | Cloudflare Workers + D1, local | 30 | 0 |
| `tests/e2e/ui_chromium.py` | Chromium on the same | 45 | 0 |
| **Total** | | **137** | **0** |

| Scenario | Result |
|---|---|
| A cash sale, receipt, stock, profit | Pass |
| B fractional: 18.5 L left | Pass |
| C credit, part payment, settlement | Pass |
| D branch transfer | Pass |
| E return and reports | Pass |
| F import with duplicates and gaps | Pass |
| G cashier tries admin work | Pass |
| H two tills, last stock (also 12 tills at once) | Pass |
| I internet lost during billing | Pass |
| J owner's branch reports | Pass |

All 12 screens were opened at 360, 390, 768, 1024, 1366 and 1920 px: no sideways scrolling, broken images or console errors.

One earlier existing test was edited: it deleted a customer who still owed money, which is now refused on purpose.

## Blocked (6)
1. Firefox and WebKit/Safari: the browsers could not be downloaded here
2. Live site and live database
3. Real 58mm/80mm printers and cash drawer
4. Real barcode scanner
5. Load test over days of real use
6. Check against the WhatsApp chat and proposal: not supplied

## Screenshots
`docs/audit/screens/`: `before-*.jpg` and `after-*.jpg`.
