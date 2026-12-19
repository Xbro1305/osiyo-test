// ---------------------------------------------------------------------------
//  Weaving: what Production, the roll warehouse and the Excel import share.
//
//  The edge (кромка) is a property of the cloth on the loom, but the workbook
//  only writes it on the row a roll came off, inside the grade: "1-сорт ёпик
//  кромка". Every row before it on the same loom went into that same roll, so
//  its edge is the edge of the next roll taken off — see fillEdges().
// ---------------------------------------------------------------------------

export type Edge = "closed" | "open" | "";

export interface ProdRow {
  id: string;
  date: string; // YYYY-MM-DD
  workshop: number; // № цеха
  loom: number; // станок
  tabel: string; // табельный номер ткача
  shift?: string; // not shown; only on imported and older rows
  meters: number;
  article: string;
  edge?: Edge; // вид кромки; older rows have none saved, fillEdges() works it out
  rollMeters?: number | null; // метр рулона — only on the row a roll came off
  grade?: string; // сорт, as in the workbook — only with a roll
  notes?: string;
  operator?: string;
  createdAt?: string | null;
  source?: string; // "xlsx:Дневной:<row>" on imported rows
}

// One roll in the warehouse.
export interface RollRow {
  id: string;
  date: string;
  workshop: number;
  loom: number;
  tabel: string;
  article: string;
  sort: string; // "1" | "2" | ""
  edge: Edge;
  meters: number;
  notes?: string;
  operator?: string;
  createdAt?: string | null;
  source?: string;
}

export const PROD_KEY = "rec_weave_prod:";
export const ROLL_KEY = "rec_weave_wh_rolls:";

// Loom ranges per workshop, as in the September–December 2026 workbooks:
// workshop 1 runs looms 1–48, workshop 2 runs 49–94.
export const WORKSHOPS: { id: number; from: number; to: number }[] = [
  { id: 1, from: 1, to: 48 },
  { id: 2, from: 49, to: 94 },
];
export const DEFAULT_ARTICLES = ["Бязь (240)", "Поплин (180)"];

export const loomsOf = (workshop: number) => {
  const w = WORKSHOPS.find((x) => x.id === workshop);
  if (!w) return [];
  return Array.from({ length: w.to - w.from + 1 }, (_, i) => w.from + i);
};
export const workshopOfLoom = (loom: number) =>
  WORKSHOPS.find((w) => loom >= w.from && loom <= w.to)?.id ?? 0;

export const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
export const fmt = (n: number) => Math.round(n).toLocaleString("ru-RU");
export const ddmm = (iso: string) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}` : "");
export const dmy = (iso: string) =>
  iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "";

// ============== EDGE AND GRADE ==============
// "ё" is written both ways ("ёпик", "йопиқ"), and к/қ are mixed up freely.
export function edgeOfText(text: unknown): Edge {
  const s = String(text ?? "").toLowerCase();
  if (/(ё|йо|е)п[иi][кқ]|закрыт/.test(s)) return "closed";
  if (/оч[иi][кқ]|открыт/.test(s)) return "open";
  return "";
}
// "1-сорт ёпик кромка" → "1"
export const sortOfText = (text: unknown) => /^\s*(\d)/.exec(String(text ?? ""))?.[1] ?? "";

const ownEdge = (r: ProdRow): Edge => r.edge || (num(r.rollMeters) > 0 ? edgeOfText(r.grade) : "");
const lineNo = (r: ProdRow) => {
  const n = Number(String(r.source || "").split(":").pop());
  return Number.isInteger(n) && n > 0 ? n : Number.MAX_SAFE_INTEGER;
};

// Every row with its edge: its own if it has one, else that of the next roll
// off the same loom, else that of the previous one.
export function fillEdges(rows: ProdRow[]): ProdRow[] {
  const byLoom = new Map<number, ProdRow[]>();
  for (const r of rows) {
    const l = byLoom.get(num(r.loom));
    if (l) l.push(r);
    else byLoom.set(num(r.loom), [r]);
  }
  const found = new Map<ProdRow, Edge>();
  for (const list of byLoom.values()) {
    list.sort((a, b) => a.date.localeCompare(b.date) || lineNo(a) - lineNo(b));
    let next: Edge = "";
    for (let i = list.length - 1; i >= 0; i--) {
      next = ownEdge(list[i]) || next;
      if (next) found.set(list[i], next);
    }
    let prev: Edge = "";
    for (const r of list) {
      const e = found.get(r);
      if (e) prev = e;
      else if (prev) found.set(r, prev);
    }
  }
  return rows.map((r) => {
    const edge = found.get(r) || "";
    return r.edge === edge ? r : { ...r, edge };
  });
}

// Article + edge, the pair production is counted by.
const SEP = "\u0001";
export const comboKey = (article: string, edge?: Edge) => `${article}${SEP}${edge || ""}`;
export const splitCombo = (key: string) => {
  const i = key.lastIndexOf(SEP);
  return i < 0
    ? { article: key, edge: null }
    : { article: key.slice(0, i), edge: key.slice(i + 1) as Edge };
};
// A filter value is either a whole article or one article + edge pair.
export function matchesCombo(filter: string, r: { article: string; edge?: Edge }) {
  if (!filter) return true;
  const f = splitCombo(filter);
  return r.article === f.article && (f.edge === null || (r.edge || "") === f.edge);
}

// ============== EXCEL ==============
export const SHEET = "Дневной";

export interface ParsedBook {
  prod: ProdRow[];
  rolls: RollRow[];
  problems: { line: number; code: ProblemCode; value: string }[]; // rows not imported
  noEdge: number; // rows whose edge could not be worked out
}
export type ProblemCode = "date" | "workshop" | "loom" | "tabel" | "meters" | "article" | "roll";

const COLUMNS: { key: string; re: RegExp; optional?: boolean }[] = [
  { key: "date", re: /^(дата|сана)/ },
  { key: "workshop", re: /цех/ },
  { key: "loom", re: /^станок/ },
  { key: "tabel", re: /табел/ },
  { key: "roll", re: /рулон/, optional: true },
  { key: "meters", re: /^метр/ },
  { key: "article", re: /^артикул/ },
  // For when the edge moves out of the grade into a column of its own.
  { key: "edge", re: /кромк/, optional: true },
  { key: "grade", re: /^сорт/, optional: true },
];

// Which column holds what, by header text. null when a required one is missing.
export function mapHeader(header: unknown[]): Record<string, number> | null {
  const out: Record<string, number> = {};
  header.forEach((h, i) => {
    const s = String(h ?? "").trim().toLowerCase();
    if (!s) return;
    const c = COLUMNS.find((x) => x.re.test(s) && !(x.key in out));
    if (c) out[c.key] = i;
  });
  return COLUMNS.every((c) => c.optional || c.key in out) ? out : null;
}

export function cellDate(v: unknown): string {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  if (typeof v === "number" && v > 20000 && v < 80000) {
    return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
  }
  const s = String(v ?? "").trim();
  const ru = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(s);
  const iso = ru
    ? `${ru[3]}-${ru[2].padStart(2, "0")}-${ru[1].padStart(2, "0")}`
    : /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
  const d = new Date(`${iso}T00:00:00Z`);
  return iso && !Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso) ? iso : "";
}

const blank = (v: unknown) => v == null || String(v).trim() === "";
const number = (v: unknown) =>
  typeof v === "number" ? v : blank(v) ? NaN : Number(String(v).replace(/[\s\u00a0]/g, "").replace(",", "."));

// `lines` are the sheet's rows below the header: { n: Excel row number, cells }.
//
// Ids come from the content — wp_<date>_<loom>_<tabel>, then _2, _3 … when one
// weaver has several rows on a loom in a day — the same ids the server-side
// script has used since September, so a re-import lands on the same records.
export function parseLines(
  lines: { n: number; cells: unknown[] }[],
  col: Record<string, number>,
  operator: string,
): ParsedBook {
  const now = new Date().toISOString();
  const seen = new Map<string, number>();
  const prod: ProdRow[] = [];
  const problems: ParsedBook["problems"] = [];

  for (const { n, cells } of lines) {
    const get = (k: string) => (k in col ? cells[col[k]] : null);
    if (Object.values(col).every((i) => blank(cells[i]))) continue;
    const bad = (code: ProblemCode, v: unknown) =>
      problems.push({ line: n, code, value: v instanceof Date ? "" : String(v ?? "") });

    const date = cellDate(get("date"));
    const workshop = number(get("workshop"));
    const loom = number(get("loom"));
    const tabel = String(get("tabel") ?? "").trim();
    const meters = number(get("meters"));
    const article = String(get("article") ?? "").trim();
    const roll = blank(get("roll")) ? 0 : number(get("roll"));
    const grade = String(get("grade") ?? "").trim();

    if (!date) { bad("date", get("date")); continue; }
    if (!Number.isInteger(workshop) || workshop <= 0) { bad("workshop", get("workshop")); continue; }
    if (!Number.isInteger(loom) || loom <= 0) { bad("loom", get("loom")); continue; }
    if (!tabel || tabel === "0") { bad("tabel", tabel); continue; }
    if (!Number.isFinite(meters) || meters < 0) { bad("meters", get("meters")); continue; }
    if (!article) { bad("article", ""); continue; }
    if (!Number.isFinite(roll) || roll < 0) { bad("roll", get("roll")); continue; }

    const base = `wp_${date}_${loom}_${tabel}`;
    const k = (seen.get(base) || 0) + 1;
    seen.set(base, k);
    prod.push({
      id: k === 1 ? base : `${base}_${k}`,
      date, workshop, loom, tabel, meters, article,
      edge: edgeOfText(get("edge")) || (roll > 0 ? edgeOfText(grade) : ""),
      rollMeters: roll > 0 ? roll : null,
      grade: roll > 0 ? grade : "",
      notes: "",
      operator,
      createdAt: now,
      source: `xlsx:${SHEET}:${n}`,
    });
  }

  const filled = fillEdges(prod);
  return {
    prod: filled,
    rolls: filled.filter((r) => num(r.rollMeters) > 0).map(rollOf),
    problems,
    noEdge: filled.filter((r) => !r.edge).length,
  };
}

// The warehouse record for the roll that came off on a production row.
export function rollOf(r: ProdRow): RollRow {
  const sort = sortOfText(r.grade);
  return {
    id: r.id.replace(/^wp_/, "wr_"),
    date: r.date, workshop: r.workshop, loom: r.loom, tabel: r.tabel, article: r.article,
    sort, edge: edgeOfText(r.grade) || r.edge || "",
    meters: num(r.rollMeters),
    // A grade that is not "<sort> + edge" ("1-сорт 3 лик") keeps its wording.
    notes: r.grade && !(sort && edgeOfText(r.grade)) ? r.grade : "",
    operator: r.operator, createdAt: r.createdAt, source: r.source,
  };
}

// ============== IMPORT PLAN ==============
export interface Plan<T> {
  add: T[];
  change: T[];
  same: number;
  missing: T[]; // imported earlier for these days, not in this file
}

const sameValue = (a: unknown, b: unknown) =>
  (a == null ? "" : String(a)) === (b == null ? "" : String(b));

// What importing `rows` would do to `stored`, the records already saved for
// the same days. A row typed in by hand for the same day, loom and tabel is
// the same output, so the file's figures land on it instead of beside it.
export function planImport<
  T extends { id: string; date: string; loom: number; tabel: string; source?: string; notes?: string; createdAt?: string | null },
>(rows: T[], stored: T[], compare: (keyof T)[]): Plan<T> {
  const key = (r: T) => `${r.date}|${num(r.loom)}|${String(r.tabel).trim()}`;
  const byId = new Map(stored.map((r) => [r.id, r]));
  const typed = new Map<string, T[]>();
  for (const r of stored) {
    if (r.source) continue;
    const l = typed.get(key(r));
    if (l) l.push(r);
    else typed.set(key(r), [r]);
  }
  const days = new Set(rows.map((r) => r.date));
  const used = new Set<string>();
  const plan: Plan<T> = { add: [], change: [], same: 0, missing: [] };
  for (const r of rows) {
    let old = byId.get(r.id);
    if (!old) old = typed.get(key(r))?.find((x) => !used.has(x.id));
    if (!old) {
      plan.add.push(r);
      continue;
    }
    used.add(old.id);
    if (compare.every((k) => sameValue(old[k], r[k]))) plan.same++;
    else {
      plan.change.push({
        ...old, ...r, id: old.id,
        notes: r.notes || old.notes, createdAt: old.createdAt || r.createdAt,
      });
    }
  }
  plan.missing = stored.filter((r) => r.source && days.has(r.date) && !used.has(r.id));
  return plan;
}
