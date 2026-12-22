import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import type { ColumnDef } from './columns';
import { normalizeHeader } from './columns';

export type RawRow = { rowNumber: number; values: Record<string, string> };

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    // Excel dates: render as DD-MM-YYYY in UTC (Excel stores date-only cells at UTC midnight).
    return `${String(v.getUTCDate()).padStart(2, '0')}-${String(v.getUTCMonth() + 1).padStart(2, '0')}-${v.getUTCFullYear()}`;
  }
  if (typeof v === 'object') {
    if ('text' in v && typeof v.text === 'string') return v.text.trim();
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('richText' in v) return v.richText.map((r) => r.text).join('').trim();
    return '';
  }
  return String(v).trim();
}

/** Reads the first worksheet of an .xlsx or a .csv into header-keyed rows. */
export async function readSheet(buffer: Buffer, fileName: string, columns: ColumnDef[]): Promise<{ rows: RawRow[]; unknownHeaders: string[]; missingHeaders: string[] }> {
  const wb = new ExcelJS.Workbook();
  let ws: ExcelJS.Worksheet | undefined;
  if (/\.csv$/i.test(fileName)) {
    ws = await wb.csv.read(Readable.from(buffer));
  } else {
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    ws = wb.worksheets.find((w) => w.name.toLowerCase() !== 'instructions') ?? wb.worksheets[0];
  }
  if (!ws) return { rows: [], unknownHeaders: [], missingHeaders: columns.filter((c) => c.required).map((c) => c.header) };

  const byHeader = new Map(columns.map((c) => [normalizeHeader(c.header), c.key]));
  const headerRow = ws.getRow(1);
  const colKey = new Map<number, string>();
  const unknownHeaders: string[] = [];
  headerRow.eachCell((cell, col) => {
    const text = cellText(cell.value);
    const key = byHeader.get(normalizeHeader(text));
    if (key) colKey.set(col, key);
    else if (text) unknownHeaders.push(text);
  });
  const present = new Set(colKey.values());
  const missingHeaders = columns.filter((c) => c.required && !present.has(c.key)).map((c) => c.header);

  const rows: RawRow[] = [];
  ws.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const values: Record<string, string> = {};
    let any = false;
    for (const [col, key] of colKey) {
      const v = cellText(row.getCell(col).value);
      if (v) any = true;
      values[key] = v;
    }
    if (any) rows.push({ rowNumber, values });
  });
  return { rows, unknownHeaders, missingHeaders };
}

/** Builds a template: data sheet with headers + one example row, and an Instructions sheet. */
export async function buildTemplate(columns: ColumnDef[], title: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'smartSchool';
  const ws = wb.addWorksheet(title);
  ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: Math.max(14, c.header.length + 4) }));
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E7FF' } };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.addRow(Object.fromEntries(columns.map((c) => [c.key, c.example])));
  // Keep identifiers as text so Excel does not drop leading zeros or reformat mobiles.
  for (let i = 1; i <= columns.length; i++) ws.getColumn(i).numFmt = '@';

  const help = wb.addWorksheet('Instructions');
  help.columns = [{ header: 'Column', key: 'h', width: 22 }, { header: 'Required', key: 'r', width: 10 }, { header: 'Notes', key: 'n', width: 70 }];
  help.getRow(1).font = { bold: true };
  for (const c of columns) help.addRow({ h: c.header, r: c.required ? 'Yes' : '', n: c.note ?? '' });
  help.addRow({});
  help.addRow({ h: 'Delete the example row before uploading. Rows with errors are skipped; you can fix and re-upload them.' });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
