/** Reads a product list from CSV or Excel and guesses which column is which (the user can change it). */
export const IMPORT_FIELDS = [
  ['sku', 'Product code', ['code', 'sku', 'productcode', 'itemcode', 'item', 'itemno', 'partno', 'productid']],
  ['barcode', 'Barcode', ['barcode', 'ean', 'upc']],
  ['name', 'Product name', ['name', 'productname', 'description', 'itemname', 'product', 'itemdescription']],
  ['brand', 'Brand', ['brand', 'brandname', 'make']],
  ['category', 'Category', ['category', 'group', 'type', 'department']],
  ['colour_name', 'Colour name', ['colour', 'color', 'colourname', 'colorname', 'shade']],
  ['colour_code', 'Colour code', ['colourcode', 'colorcode', 'shadecode']],
  ['size', 'Size', ['size', 'pack', 'packsize', 'volume']],
  ['unit', 'Unit', ['unit', 'uom', 'units', 'baseunit']],
  ['cost', 'Purchase price', ['cost', 'purchaseprice', 'costprice', 'buyingprice', 'costlkr']],
  ['retail', 'Retail price', ['retail', 'retailprice', 'price', 'sellingprice', 'unitprice', 'retaillkr']],
  ['wholesale', 'Wholesale price', ['wholesale', 'wholesaleprice', 'dealerprice', 'wholesalelkr']],
  ['mrp', 'MRP', ['mrp', 'maxprice', 'maximumretailprice']],
  ['opening_stock', 'Opening stock', ['openingstock', 'stock', 'qty', 'quantity', 'onhand', 'balance']],
  ['reorder_level', 'Reorder level', ['reorder', 'reorderlevel', 'minstock', 'minimum']],
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number][0];
export type ImportMapping = Partial<Record<ImportField, number>>;

export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const head = src.slice(0, src.indexOf('\n') + 1 || undefined);
  const count = (c: string) => head.split(c).length;
  const sep = [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (src[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

export async function readTable(file: File): Promise<string[][]> {
  let rows: string[][];
  if (/\.xlsx$/i.test(file.name)) {
    const { default: readXlsx } = await import('read-excel-file');
    rows = (await readXlsx(file)).map((r) => r.map((c) => (c === null || c === undefined ? '' : String(c))));
  } else if (/\.(csv|txt|tsv)$/i.test(file.name)) rows = parseCsv(await file.text());
  else throw new Error('Use an .xlsx or .csv file. For an old .xls file, open it in Excel and save as .xlsx');
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
}

export function guessMapping(headers: string[]): ImportMapping {
  const norm = headers.map((h) => h.toLowerCase().replace(/[^a-z]/g, ''));
  const used = new Set<number>();
  const out: ImportMapping = {};
  for (const [key, , names] of IMPORT_FIELDS) {
    const i = norm.findIndex((h, idx) => !used.has(idx) && (names as readonly string[]).includes(h));
    if (i >= 0) {
      out[key] = i;
      used.add(i);
    }
  }
  return out;
}

export function toRows(table: string[][], mapping: ImportMapping): Array<Partial<Record<ImportField, string>>> {
  return table.slice(1).map((r) => Object.fromEntries(Object.entries(mapping).filter(([, i]) => i !== undefined && i >= 0).map(([k, i]) => [k, r[i as number] ?? ''])));
}
