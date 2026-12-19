// ---------------------------------------------------------------------------
//  Reading and writing .xlsx in the browser. exceljs is lazy-loaded, so a page
//  does not pay for it until someone exports or imports.
// ---------------------------------------------------------------------------
import { todayISO } from "./dates";

async function loadExcel() {
  const mod: any = await import("exceljs");
  return mod.default || mod;
}

export async function downloadXlsx(
  filename: string,
  sheets: { name: string; header: string[]; rows: (string | number | null)[][] }[],
) {
  const ExcelJS = await loadExcel();
  const wb = new ExcelJS.Workbook();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name.replace(/[:\\/?*[\]]/g, "_").slice(0, 31));
    ws.addRow(s.header);
    ws.getRow(1).font = { bold: true };
    for (const r of s.rows) ws.addRow(r);
    ws.columns.forEach((c: any, i: number) => {
      const longest = Math.max(
        String(s.header[i] ?? "").length,
        ...s.rows.slice(0, 500).map((r) => String(r[i] ?? "").length),
      );
      c.width = Math.min(Math.max(longest + 2, 8), 40);
    });
    ws.views = [{ state: "frozen", ySplit: 1 }];
  }
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${filename}_${todayISO()}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// A formula cell counts as its last calculated value, rich text as plain text.
function plain(v: any): unknown {
  if (v == null || typeof v !== "object" || v instanceof Date) return v;
  if (Array.isArray(v.richText)) return v.richText.map((x: any) => x.text).join("");
  if ("result" in v || "formula" in v || "sharedFormula" in v) return plain(v.result);
  if ("text" in v) return plain(v.text);
  return null; // #REF! and the like
}

// One sheet as rows of plain values. null when the workbook has no such sheet.
export async function readSheet(data: ArrayBuffer, name: string) {
  const ExcelJS = await loadExcel();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  const ws = wb.worksheets.find((s: any) => s.name.trim().toLowerCase() === name.toLowerCase());
  if (!ws) return null;
  const rows: { n: number; cells: unknown[] }[] = [];
  ws.eachRow((row: any, n: number) => {
    const cells: unknown[] = [];
    for (let c = 1; c <= ws.columnCount; c++) cells.push(plain(row.getCell(c).value));
    rows.push({ n, cells });
  });
  return rows;
}
