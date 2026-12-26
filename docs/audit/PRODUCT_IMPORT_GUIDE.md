# Product import guide

**Inventory → Import**

## Excel or CSV
1. Download the empty template, or use the shop's own file. Row 1 must be headings. Up to 1000 rows per file, `.xlsx` or `.csv`.
2. Choose the branch that receives the opening stock.
3. Check which column is which. Known headings are matched for you.
4. Press **Check**. Nothing is saved yet.
5. Download the problem list if needed, then press **Save**.

| Result | Meaning |
|---|---|
| CREATE | New product |
| CREATE + "needs checking" | Name, unit or retail price is missing. Cannot be sold until a price is set |
| UPDATE | Existing product; only filled-in cells change (tick the option first) |
| SKIP | Already in the system |
| ERROR | Not saved: missing code, duplicate, bad number, unknown unit |

## Only product codes
Choose **Codes only** and scan or type them. They are saved as "needs checking". Open **Needs checking** in Inventory to fill in the details.

## Good to know
- Units: L, ml, kg, g, m, cm, ft, pcs, tin, can, bucket, box, pack and others. Without a unit the product is saved in pieces. The unit cannot be changed later, so fill it in for paint.
- Format long barcodes as **Text** in Excel, or Excel shortens them.
- Prices, names and stock are never guessed.
- **History → Undo** removes added products and restores changed ones. Products already sold or edited stay.
