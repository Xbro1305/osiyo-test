// ---------------------------------------------------------------------------
//  Weaving → Production.
//
//  View: { type: "weave_production" }  →  /weaving/production
//
//  The loom-floor output log that was kept in the "Производства <month>.xlsx"
//  workbook. Its "Дневной" sheet is the data: ONE ROW PER WEAVER PER LOOM PER
//  DAY — date, workshop, loom, the weaver's tabel number, metres woven, the
//  article, and, on the row where a roll was taken off, the roll's length and
//  grade. Every other sheet in that workbook is a pivot of those rows, and the
//  Reports tab rebuilds the same pivots for any period.
//
//  Built the way the printing stations are: a data tab (filters, add, edit,
//  delete, export) and a dashboard tab. Adds a "shift sheet" entry — one
//  weaver, one day, all looms on one screen — because a day is ~130 rows and
//  a modal per row would not keep up.
//
//  Rows live in the generic /records store under the `weave_prod` station key,
//  so they work on both backends without a schema change. They are loaded
//  per period (dateFrom/dateTo on the server), not all at once: a month is
//  ~4000 rows.
//
//  The October 2026 workbook is brought in by backend/scripts/
//  import-weaving-prod.js, which derives the same ids, so re-importing a file
//  updates rows in place.
// ---------------------------------------------------------------------------

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  BarChart3, ChevronRight, ClipboardList, Download, Edit2, Factory, Layers,
  Loader2, Plus, Rows3, Trash2, Users, X,
} from "lucide-react";

import { useT } from "../i18n/lang";
import { storage } from "../lib/storage";
import { todayISO, uid } from "../lib/dates";
import { canEditDepartment } from "../lib/access";
import type { AppContext } from "../types/app";

// ============== SHAPES ==============
interface ProdRow {
  id: string;
  date: string; // YYYY-MM-DD
  workshop: number; // № цеха
  loom: number; // станок
  tabel: string; // табельный номер ткача
  shift: string; // "1" | "2" | "3" | ""
  meters: number;
  article: string;
  rollMeters?: number | null; // метр рулона — only on the row a roll came off
  grade?: string; // сорт — only with a roll
  notes?: string;
  operator?: string;
  createdAt?: string | null;
}

const KEY = "rec_weave_prod:";

// Loom ranges per workshop, as in the September–December 2026 workbooks:
// workshop 1 runs looms 1–48, workshop 2 runs 49–94.
const WORKSHOPS: { id: number; from: number; to: number }[] = [
  { id: 1, from: 1, to: 48 },
  { id: 2, from: 49, to: 94 },
];
const DEFAULT_ARTICLES = ["Бязь (240)", "Поплин (180)"];
const GRADES = [
  "1-сорт ёпик кромка",
  "1-сорт очик кромка",
  "2-сорт ёпик кромка",
  "2-сорт очик кромка",
];

const loomsOf = (workshop: number) => {
  const w = WORKSHOPS.find((x) => x.id === workshop);
  if (!w) return [];
  return Array.from({ length: w.to - w.from + 1 }, (_, i) => w.from + i);
};
const workshopOfLoom = (loom: number) =>
  WORKSHOPS.find((w) => loom >= w.from && loom <= w.to)?.id ?? 0;

// Tabel numbers are 3 digits with the shift as the first digit (101 → 1st
// shift, 2xx → 2nd, 3xx → 3rd). Anything else (1001 in workshop 2) has no
// shift encoded, so the operator picks it.
function shiftOfTabel(tabel: string) {
  const s = String(tabel || "").trim();
  return /^[123]\d\d$/.test(s) ? s[0] : "";
}

// ============== HELPERS ==============
const INPUT = "w-full p-2.5 border border-slate-300 rounded-lg text-sm";
const FILTER = "px-2 py-1.5 border border-slate-200 rounded text-sm";
const TH = "p-2.5 font-medium text-slate-600 whitespace-nowrap";
const TD = "p-2.5 whitespace-nowrap";

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const fmt = (n: number) => Math.round(n).toLocaleString("ru-RU");
const hasRoll = (r: ProdRow) => num(r.rollMeters) > 0;

function monthStart() {
  return todayISO().slice(0, 8) + "01";
}
// The whole month that `iso` falls in; the current month runs to today.
function monthOf(iso: string) {
  const from = iso.slice(0, 8) + "01";
  if (from === monthStart()) return { from, to: todayISO() };
  const d = new Date(from + "T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return { from, to: d.toISOString().slice(0, 10) };
}
function upsert(list: ProdRow[], item: ProdRow) {
  return list.some((x) => x.id === item.id)
    ? list.map((x) => (x.id === item.id ? item : x))
    : [...list, item];
}
// Newest day first; inside a day by workshop, loom, then tabel — the order of
// the "Дневной" sheet.
function rowOrder(a: ProdRow, b: ProdRow) {
  return (
    b.date.localeCompare(a.date) ||
    num(a.workshop) - num(b.workshop) ||
    num(a.loom) - num(b.loom) ||
    String(a.tabel).localeCompare(String(b.tabel), undefined, { numeric: true })
  );
}
const ddmm = (iso: string) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}` : "");
const dmy = (iso: string) =>
  iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "";

// xlsx download. exceljs is lazy-loaded so the page does not pay for it until
// someone exports.
async function downloadXlsx(
  filename: string,
  sheets: { name: string; header: string[]; rows: (string | number | null)[][] }[],
) {
  const mod: any = await import("exceljs");
  const ExcelJS = mod.default || mod;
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

// ============== SMALL UI ==============
// Local copies of App.tsx's Modal/Field: importing them from App.tsx would be
// circular, since App.tsx imports this page to route to it.
function Modal({ title, onClose, wide, children }: {
  title: string; onClose: () => void; wide?: boolean; children: ReactNode;
}) {
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
      <div className={`bg-white rounded-2xl p-5 w-full ${wide ? "max-w-4xl" : "max-w-lg"} max-h-[94vh] overflow-y-auto`}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-bold text-lg text-slate-800">{title}</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600">
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <label className="block text-sm font-medium text-slate-700 mb-1">{label}</label>
      {children}
    </div>
  );
}

function Footer({ onCancel, saving, label }: { onCancel: () => void; saving: boolean; label?: string }) {
  const t = useT();
  return (
    <div className="flex gap-2 pt-2">
      <button type="button" onClick={onCancel} className="flex-1 py-2.5 border border-slate-300 rounded-lg font-medium">
        {t("common.cancel")}
      </button>
      <button
        type="submit"
        disabled={saving}
        className="flex-1 py-2.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white rounded-lg font-medium flex items-center justify-center gap-2"
      >
        {saving && <Loader2 size={16} className="animate-spin" />}
        {label || t("common.save")}
      </button>
    </div>
  );
}

function Stat({ label, value, icon: Icon, color }: { label: string; value: string; icon: any; color: string }) {
  return (
    <div className="bg-white rounded-xl p-4 shadow-sm">
      <div className="flex items-center gap-2 text-xs text-slate-500">
        <Icon size={14} className={color} /> {label}
      </div>
      <div className="text-xl font-bold text-slate-800 mt-1">{value}</div>
    </div>
  );
}

function SmallBtn({ onClick, icon: Icon, children, primary }: {
  onClick: () => void; icon: any; children: ReactNode; primary?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 ${
        primary ? "bg-amber-600 hover:bg-amber-700 text-white" : "bg-slate-100 hover:bg-slate-200 text-slate-700"
      }`}
    >
      <Icon size={14} /> {children}
    </button>
  );
}

// ============== PAGE ==============
type Tab = "data" | "reports";

export default function WeavingProduction({ ctx }: { ctx: AppContext }) {
  const t = useT();
  const { user, setCurrentView, askConfirm } = ctx;
  const canEdit = canEditDepartment(user, "weaving");
  const operator = user?.name || user?.login || "";

  const [period, setPeriod] = useState({ from: monthStart(), to: todayISO() });
  // The page opens on the month of the most recent entry, not blindly on the
  // current one: entries are typed in after the fact, so early in a month (or
  // before anyone has started on it) the current month is empty. Nothing is
  // loaded until that month is known.
  const [periodReady, setPeriodReady] = useState(false);
  const [rows, setRows] = useState<ProdRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("data");

  useEffect(() => {
    let cancelled = false;
    // The list comes back newest date first, so one row is the latest entry.
    storage.getAll(KEY, { limit: 1 }).then((latest) => {
      if (cancelled) return;
      const date = latest?.[0]?.date;
      if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)) setPeriod(monthOf(date));
      setPeriodReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(async () => {
    if (!periodReady) return;
    setLoading(true);
    setError("");
    const list = await storage.getAll(KEY, {
      ...(period.from ? { dateFrom: period.from } : {}),
      ...(period.to ? { dateTo: period.to } : {}),
    });
    // getAll answers null — not [] — when the request failed. An empty table
    // for a network error would look like the data had vanished.
    if (!list) setError(t("wvp.loadFailed"));
    else setRows((list as ProdRow[]).slice().sort(rowOrder));
    setLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period.from, period.to, periodReady]);

  useEffect(() => {
    load();
  }, [load]);

  // Articles offered in the forms: the known two plus anything already typed.
  const articles = useMemo(() => {
    const s = new Set(DEFAULT_ARTICLES);
    for (const r of rows) if (r.article) s.add(r.article);
    return [...s];
  }, [rows]);

  const inPeriod = (r: ProdRow) =>
    (!period.from || r.date >= period.from) && (!period.to || r.date <= period.to);

  async function saveRows(list: ProdRow[]) {
    for (const r of list) await storage.set(`${KEY}${r.id}`, r);
    setRows((prev) => list.filter(inPeriod).reduce(upsert, prev).sort(rowOrder));
  }
  async function removeRows(ids: string[]) {
    for (const id of ids) await storage.delete(`${KEY}${id}`);
    const gone = new Set(ids);
    setRows((prev) => prev.filter((x) => !gone.has(x.id)));
  }
  function deleteRow(r: ProdRow) {
    askConfirm(t("wvp.confirmDelete"), async () => {
      try {
        await removeRows([r.id]);
      } catch (e: any) {
        setError(e?.message || t("wvp.saveFailed"));
      }
    });
  }

  const totals = useMemo(() => {
    let meters = 0;
    let rolls = 0;
    const tabels = new Set<string>();
    for (const r of rows) {
      meters += num(r.meters);
      if (hasRoll(r)) rolls++;
      tabels.add(r.tabel);
    }
    return { meters, rolls, tabels: tabels.size, entries: rows.length };
  }, [rows]);

  const tabs: { id: Tab; label: string; icon: any }[] = [
    { id: "data", label: t("wvp.tab.data"), icon: ClipboardList },
    { id: "reports", label: t("wvp.tab.reports"), icon: BarChart3 },
  ];

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-sm text-slate-500">
          <button onClick={() => setCurrentView({ type: "home" })} className="hover:text-slate-700">
            {t("wvw.home")}
          </button>
          <ChevronRight size={12} />
          <button
            onClick={() => setCurrentView({ type: "department", departmentId: "weaving" })}
            className="hover:text-slate-700"
          >
            {t("dept.weaving")}
          </button>
          <ChevronRight size={12} />
          <span className="text-slate-700 font-medium">{t("wvp.title")}</span>
        </div>
        <div className="bg-white rounded-2xl p-4 shadow-sm flex items-center gap-3">
          <div className="w-11 h-11 bg-amber-600 rounded-xl flex items-center justify-center flex-shrink-0">
            <Factory className="text-white" size={22} />
          </div>
          <div>
            <div className="font-bold text-lg text-slate-800">{t("wvp.title")}</div>
            <div className="text-xs text-slate-500">{t("wvp.subtitle")}</div>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm p-3 flex flex-wrap items-end gap-3">
        <label className="text-xs text-slate-500">
          {t("wvp.period.from")}
          <input
            type="date"
            value={period.from}
            onChange={(e) => setPeriod((p) => ({ ...p, from: e.target.value }))}
            className={`${FILTER} block mt-0.5`}
          />
        </label>
        <label className="text-xs text-slate-500">
          {t("wvp.period.to")}
          <input
            type="date"
            value={period.to}
            onChange={(e) => setPeriod((p) => ({ ...p, to: e.target.value }))}
            className={`${FILTER} block mt-0.5`}
          />
        </label>
        <div className="flex gap-1 flex-wrap">
          <button className={`${FILTER} hover:bg-slate-50`} onClick={() => setPeriod({ from: todayISO(), to: todayISO() })}>
            {t("wvp.period.today")}
          </button>
          <button className={`${FILTER} hover:bg-slate-50`} onClick={() => setPeriod({ from: monthStart(), to: todayISO() })}>
            {t("wvp.period.month")}
          </button>
          <button
            className={`${FILTER} hover:bg-slate-50`}
            onClick={() => {
              const d = new Date(monthStart() + "T00:00:00Z");
              d.setUTCMonth(d.getUTCMonth() - 1);
              const from = d.toISOString().slice(0, 10);
              d.setUTCMonth(d.getUTCMonth() + 1);
              d.setUTCDate(0);
              setPeriod({ from, to: d.toISOString().slice(0, 10) });
            }}
          >
            {t("wvp.period.prevMonth")}
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-3 text-sm flex items-center justify-between gap-3">
          <span>{error}</span>
          <button onClick={load} className="underline font-medium whitespace-nowrap">
            {t("wvw.retry")}
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label={t("wvp.stat.meters")} value={fmt(totals.meters)} icon={Layers} color="text-amber-600" />
        <Stat label={t("wvp.stat.rolls")} value={fmt(totals.rolls)} icon={Rows3} color="text-indigo-600" />
        <Stat label={t("wvp.stat.weavers")} value={fmt(totals.tabels)} icon={Users} color="text-emerald-600" />
        <Stat label={t("wvp.stat.entries")} value={fmt(totals.entries)} icon={ClipboardList} color="text-slate-500" />
      </div>

      <div className="bg-white rounded-xl shadow-sm p-1 flex gap-1 overflow-x-auto">
        {tabs.map((x) => (
          <button
            key={x.id}
            onClick={() => setTab(x.id)}
            className={`px-3 py-2 rounded-lg text-sm font-medium flex items-center gap-1.5 whitespace-nowrap ${
              tab === x.id ? "bg-amber-600 text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <x.icon size={15} /> {x.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="bg-white rounded-xl shadow-sm p-10 flex justify-center text-slate-400">
          <Loader2 className="animate-spin" />
        </div>
      ) : tab === "data" ? (
        <DataTab
          rows={rows} articles={articles} canEdit={canEdit} operator={operator}
          onSave={saveRows} onRemove={removeRows} onDelete={deleteRow}
          askConfirm={askConfirm}
        />
      ) : (
        <ReportsTab rows={rows} articles={articles} />
      )}
    </div>
  );
}

// ============== DATA ==============
const PAGE = 300;

function DataTab({ rows, articles, canEdit, operator, onSave, onRemove, onDelete, askConfirm }: {
  rows: ProdRow[];
  articles: string[];
  canEdit: boolean;
  operator: string;
  onSave: (rows: ProdRow[]) => Promise<void>;
  onRemove: (ids: string[]) => Promise<void>;
  onDelete: (r: ProdRow) => void;
  askConfirm: AppContext["askConfirm"];
}) {
  const t = useT();
  const [f, setF] = useState({ workshop: "", shift: "", loom: "", tabel: "", article: "", rollsOnly: false });
  const [shown, setShown] = useState(PAGE);
  const [editing, setEditing] = useState<ProdRow | null>(null);
  const [sheet, setSheet] = useState(false);

  const filtered = useMemo(
    () =>
      rows.filter(
        (r) =>
          (!f.workshop || String(r.workshop) === f.workshop) &&
          (!f.shift || r.shift === f.shift) &&
          (!f.loom || String(r.loom) === f.loom.trim()) &&
          (!f.tabel || String(r.tabel) === f.tabel.trim()) &&
          (!f.article || r.article === f.article) &&
          (!f.rollsOnly || hasRoll(r)),
      ),
    [rows, f],
  );
  const sum = useMemo(
    () =>
      filtered.reduce(
        (a, r) => ({ m: a.m + num(r.meters), rm: a.rm + num(r.rollMeters), rolls: a.rolls + (hasRoll(r) ? 1 : 0) }),
        { m: 0, rm: 0, rolls: 0 },
      ),
    [filtered],
  );

  function blank(): ProdRow {
    return {
      id: uid(), date: todayISO(), workshop: 1, loom: 0, tabel: "", shift: "",
      meters: 0, article: DEFAULT_ARTICLES[0], rollMeters: null, grade: "",
      notes: "", operator, createdAt: new Date().toISOString(),
    };
  }

  function exportRows() {
    if (!filtered.length) return alert(t("wvp.nothingToExport"));
    // Same columns, same order as the "Дневной" sheet.
    downloadXlsx("weaving_production", [{
      name: "Дневной",
      header: ["Дата", "№ цеха", "Станок", "Табель", "Метр", "Артикуль", "Метр рулона", "Сорт"],
      rows: filtered
        .slice()
        // Oldest day first, as in the workbook; same order inside a day.
        .sort((a, b) => a.date.localeCompare(b.date) || rowOrder(a, b))
        .map((r) => [dmy(r.date), r.workshop, r.loom, num(r.tabel) || r.tabel, num(r.meters), r.article,
          hasRoll(r) ? num(r.rollMeters) : null, r.grade || null]),
    }]);
  }

  return (
    <div className="space-y-3">
      <div className="bg-white rounded-xl shadow-sm p-3 flex flex-wrap items-center gap-2">
        <select value={f.workshop} onChange={(e) => setF({ ...f, workshop: e.target.value })} className={FILTER}>
          <option value="">{t("wvp.allWorkshops")}</option>
          {WORKSHOPS.map((w) => (
            <option key={w.id} value={w.id}>{t("wvp.workshop")} {w.id}</option>
          ))}
        </select>
        <select value={f.shift} onChange={(e) => setF({ ...f, shift: e.target.value })} className={FILTER}>
          <option value="">{t("wvp.allShifts")}</option>
          {["1", "2", "3"].map((s) => (
            <option key={s} value={s}>{t("wvp.shift")} {s}</option>
          ))}
        </select>
        <input
          value={f.loom} onChange={(e) => setF({ ...f, loom: e.target.value })}
          placeholder={t("wvp.loom")} inputMode="numeric" className={`${FILTER} w-24`}
        />
        <input
          value={f.tabel} onChange={(e) => setF({ ...f, tabel: e.target.value })}
          placeholder={t("wvp.tabel")} inputMode="numeric" className={`${FILTER} w-24`}
        />
        <select value={f.article} onChange={(e) => setF({ ...f, article: e.target.value })} className={FILTER}>
          <option value="">{t("wvp.allArticles")}</option>
          {articles.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <label className="text-sm text-slate-600 flex items-center gap-1.5">
          <input type="checkbox" checked={f.rollsOnly} onChange={(e) => setF({ ...f, rollsOnly: e.target.checked })} />
          {t("wvp.rollsOnly")}
        </label>
        <div className="flex-1" />
        {canEdit && (
          <>
            <SmallBtn primary icon={Rows3} onClick={() => setSheet(true)}>{t("wvp.shiftSheet")}</SmallBtn>
            <SmallBtn icon={Plus} onClick={() => setEditing(blank())}>{t("wvp.addRow")}</SmallBtn>
          </>
        )}
        <SmallBtn icon={Download} onClick={exportRows}>{t("common.export")}</SmallBtn>
      </div>

      <div className="bg-white rounded-xl shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left">
            <tr>
              <th className={TH}>{t("wvp.date")}</th>
              <th className={TH}>{t("wvp.workshop")}</th>
              <th className={TH}>{t("wvp.loom")}</th>
              <th className={TH}>{t("wvp.tabel")}</th>
              <th className={TH}>{t("wvp.shift")}</th>
              <th className={`${TH} text-right`}>{t("wvp.meters")}</th>
              <th className={TH}>{t("wvp.article")}</th>
              <th className={`${TH} text-right`}>{t("wvp.rollMeters")}</th>
              <th className={TH}>{t("wvp.grade")}</th>
              {canEdit && <th className={TH} />}
            </tr>
          </thead>
          <tbody>
            {filtered.slice(0, shown).map((r) => (
              <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50">
                <td className={TD}>{dmy(r.date)}</td>
                <td className={TD}>{r.workshop}</td>
                <td className={`${TD} font-medium`}>{r.loom}</td>
                <td className={TD}>{r.tabel}</td>
                <td className={TD}>{r.shift}</td>
                <td className={`${TD} text-right font-medium`}>{fmt(num(r.meters))}</td>
                <td className={TD}>{r.article}</td>
                <td className={`${TD} text-right`}>{hasRoll(r) ? fmt(num(r.rollMeters)) : ""}</td>
                <td className={`${TD} text-xs text-slate-600`}>{r.grade}</td>
                {canEdit && (
                  <td className={`${TD} text-right`}>
                    <button onClick={() => setEditing(r)} className="p-1 text-slate-400 hover:text-amber-600" title={t("common.edit")}>
                      <Edit2 size={15} />
                    </button>
                    <button onClick={() => onDelete(r)} className="p-1 text-slate-400 hover:text-red-600" title={t("common.delete")}>
                      <Trash2 size={15} />
                    </button>
                  </td>
                )}
              </tr>
            ))}
            {!filtered.length && (
              <tr>
                <td colSpan={10} className="p-8 text-center text-slate-400">{t("wvp.empty")}</td>
              </tr>
            )}
          </tbody>
          {filtered.length > 0 && (
            <tfoot className="bg-slate-50 font-semibold">
              <tr className="border-t border-slate-200">
                <td className={TD} colSpan={5}>
                  {t("wvp.total")} · {fmt(filtered.length)} {t("wvp.rowsWord")}
                </td>
                <td className={`${TD} text-right`}>{fmt(sum.m)}</td>
                <td className={TD} />
                <td className={`${TD} text-right`}>{fmt(sum.rm)}</td>
                <td className={TD}>{fmt(sum.rolls)} {t("wvp.rollsWord")}</td>
                {canEdit && <td />}
              </tr>
            </tfoot>
          )}
        </table>
        {filtered.length > shown && (
          <div className="p-3 text-center border-t border-slate-100">
            <button onClick={() => setShown((n) => n + PAGE)} className="text-sm text-amber-700 hover:underline">
              {t("wvp.showMore")} ({fmt(filtered.length - shown)})
            </button>
          </div>
        )}
      </div>

      {editing && (
        <RowForm
          initial={editing}
          articles={articles}
          onCancel={() => setEditing(null)}
          onSave={async (r) => {
            await onSave([r]);
            setEditing(null);
          }}
        />
      )}
      {sheet && (
        <ShiftSheet
          rows={rows}
          articles={articles}
          operator={operator}
          askConfirm={askConfirm}
          onCancel={() => setSheet(false)}
          onSave={async (save, remove) => {
            if (save.length) await onSave(save);
            if (remove.length) await onRemove(remove);
            setSheet(false);
          }}
        />
      )}
    </div>
  );
}

// ============== SINGLE ROW FORM ==============
function RowForm({ initial, articles, onCancel, onSave }: {
  initial: ProdRow;
  articles: string[];
  onCancel: () => void;
  onSave: (r: ProdRow) => Promise<void>;
}) {
  const t = useT();
  const [r, setR] = useState<ProdRow>(initial);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const set = (patch: Partial<ProdRow>) => setR((x) => ({ ...x, ...patch }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!r.date || !r.loom || !String(r.tabel).trim() || num(r.meters) <= 0 || !r.article) {
      setErr(t("wvp.err.required"));
      return;
    }
    if (hasRoll(r) && !r.grade) {
      setErr(t("wvp.err.grade"));
      return;
    }
    setSaving(true);
    try {
      await onSave({
        ...r,
        tabel: String(r.tabel).trim(),
        meters: num(r.meters),
        rollMeters: hasRoll(r) ? num(r.rollMeters) : null,
        grade: hasRoll(r) ? r.grade : "",
      });
    } catch (e: any) {
      setErr(e?.message || t("wvp.saveFailed"));
      setSaving(false);
    }
  }

  return (
    <Modal title={t(initial.loom ? "wvp.editRow" : "wvp.addRow")} onClose={onCancel}>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("wvp.date")}>
            <input type="date" value={r.date} onChange={(e) => set({ date: e.target.value })} className={INPUT} />
          </Field>
          <Field label={t("wvp.workshop")}>
            <select
              value={r.workshop}
              onChange={(e) => {
                const w = num(e.target.value);
                set({ workshop: w, loom: workshopOfLoom(r.loom) === w ? r.loom : 0 });
              }}
              className={INPUT}
            >
              {WORKSHOPS.map((w) => <option key={w.id} value={w.id}>{w.id}</option>)}
            </select>
          </Field>
          <Field label={t("wvp.loom")}>
            <select value={r.loom || ""} onChange={(e) => set({ loom: num(e.target.value) })} className={INPUT}>
              <option value="">—</option>
              {loomsOf(r.workshop).map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          </Field>
          <Field label={t("wvp.tabel")}>
            <input
              value={r.tabel}
              inputMode="numeric"
              onChange={(e) => {
                const tabel = e.target.value;
                set({ tabel, shift: shiftOfTabel(tabel) || r.shift });
              }}
              className={INPUT}
            />
          </Field>
          <Field label={t("wvp.shift")}>
            <select value={r.shift} onChange={(e) => set({ shift: e.target.value })} className={INPUT}>
              <option value="">—</option>
              {["1", "2", "3"].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </Field>
          <Field label={t("wvp.meters")}>
            <input
              type="number" min={0} inputMode="numeric"
              value={r.meters || ""} onChange={(e) => set({ meters: num(e.target.value) })} className={INPUT}
            />
          </Field>
          <div className="col-span-2">
            <Field label={t("wvp.article")}>
              <input list="wvp-articles" value={r.article} onChange={(e) => set({ article: e.target.value })} className={INPUT} />
              <datalist id="wvp-articles">
                {articles.map((a) => <option key={a} value={a} />)}
              </datalist>
            </Field>
          </div>
          <Field label={t("wvp.rollMeters")}>
            <input
              type="number" min={0} inputMode="numeric" placeholder={t("wvp.rollHint")}
              value={r.rollMeters || ""} onChange={(e) => set({ rollMeters: num(e.target.value) || null })} className={INPUT}
            />
          </Field>
          <Field label={t("wvp.grade")}>
            <select
              value={r.grade || ""}
              onChange={(e) => set({ grade: e.target.value })}
              disabled={!hasRoll(r)}
              className={`${INPUT} disabled:bg-slate-50`}
            >
              <option value="">—</option>
              {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          </Field>
          <div className="col-span-2">
            <Field label={t("wvp.notes")}>
              <input value={r.notes || ""} onChange={(e) => set({ notes: e.target.value })} className={INPUT} />
            </Field>
          </div>
        </div>
        {err && <div className="text-sm text-red-600">{err}</div>}
        <Footer onCancel={onCancel} saving={saving} />
      </form>
    </Modal>
  );
}

// ============== SHIFT SHEET ==============
// One weaver, one day, every loom of the chosen workshop on one screen. Opens
// pre-filled with what is already saved for that weaver and day, so it is also
// how a day is corrected: change a figure and save, clear the metres to delete
// the row.
type Line = { id?: string; meters: string; article: string; rollMeters: string; grade: string };

function ShiftSheet({ rows, articles, operator, askConfirm, onCancel, onSave }: {
  rows: ProdRow[];
  articles: string[];
  operator: string;
  askConfirm: AppContext["askConfirm"];
  onCancel: () => void;
  onSave: (save: ProdRow[], remove: string[]) => Promise<void>;
}) {
  const t = useT();
  const [date, setDate] = useState(todayISO());
  const [workshop, setWorkshop] = useState(1);
  const [tabel, setTabel] = useState("");
  const [shift, setShift] = useState("");
  const [article, setArticle] = useState(DEFAULT_ARTICLES[0]);
  // Edits are kept against the weaver/day/workshop they were typed for; once
  // any of the three changes the grid starts again from what is saved.
  const head = `${date}|${workshop}|${tabel.trim()}`;
  const [edits, setEdits] = useState<{ head: string; lines: Record<number, Line> }>({ head: "", lines: {} });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  // Rows already saved for this weaver/day. Where one loom has two of them
  // (two rolls in a day) only the first is shown here; the rest are left alone
  // and can be edited one by one on the data tab.
  const existing = useMemo(() => {
    const out: Record<number, ProdRow> = {};
    let extra = 0;
    const key = tabel.trim();
    if (!key) return { byLoom: out, extra };
    for (const r of rows) {
      if (r.date !== date || String(r.tabel) !== key || num(r.workshop) !== workshop) continue;
      if (out[r.loom]) extra++;
      else out[r.loom] = r;
    }
    return { byLoom: out, extra };
  }, [rows, date, tabel, workshop]);

  const seed = useMemo(() => {
    const out: Record<number, Line> = {};
    for (const l of loomsOf(workshop)) {
      const r = existing.byLoom[l];
      out[l] = r
        ? {
            id: r.id, meters: String(num(r.meters) || ""), article: r.article,
            rollMeters: hasRoll(r) ? String(num(r.rollMeters)) : "", grade: r.grade || "",
          }
        : { meters: "", article: "", rollMeters: "", grade: "" };
    }
    return out;
  }, [existing, workshop]);
  const lines: Record<number, Line> = useMemo(
    () => (edits.head === head ? { ...seed, ...edits.lines } : seed),
    [edits, head, seed],
  );

  const setLine = (loom: number, patch: Partial<Line>) =>
    setEdits((x) => {
      const cur = x.head === head ? x.lines : {};
      return { head, lines: { ...cur, [loom]: { ...(cur[loom] || seed[loom]), ...patch } } };
    });

  const total = Object.values(lines).reduce((s, l) => s + num(l.meters), 0);
  const filledCount = Object.values(lines).filter((l) => num(l.meters) > 0).length;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (!date || !tabel.trim()) {
      setErr(t("wvp.err.sheetHead"));
      return;
    }
    const save: ProdRow[] = [];
    const remove: string[] = [];
    for (const [loomStr, l] of Object.entries(lines)) {
      const loom = num(loomStr);
      const meters = num(l.meters);
      if (meters <= 0) {
        if (l.id) remove.push(l.id);
        continue;
      }
      const roll = num(l.rollMeters);
      if (roll > 0 && !l.grade) {
        setErr(`${t("wvp.loom")} ${loom}: ${t("wvp.err.grade")}`);
        return;
      }
      const prev = l.id ? existing.byLoom[loom] : undefined;
      save.push({
        ...(prev || {}),
        id: l.id || uid(),
        date, workshop, loom,
        tabel: tabel.trim(),
        shift,
        meters,
        article: l.article || article,
        rollMeters: roll > 0 ? roll : null,
        grade: roll > 0 ? l.grade : "",
        operator: prev?.operator || operator,
        createdAt: prev?.createdAt || new Date().toISOString(),
      });
    }
    if (!save.length && !remove.length) {
      setErr(t("wvp.err.sheetEmpty"));
      return;
    }
    const go = async () => {
      setSaving(true);
      try {
        await onSave(save, remove);
      } catch (ex: any) {
        setErr(ex?.message || t("wvp.saveFailed"));
        setSaving(false);
      }
    };
    if (remove.length) {
      askConfirm(`${t("wvp.confirmSheetDelete")} ${remove.length}`, go);
    } else {
      await go();
    }
  }

  const SMALL = "w-full px-2 py-1.5 border border-slate-300 rounded text-sm";

  return (
    <Modal title={t("wvp.shiftSheet")} onClose={onCancel} wide>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <Field label={t("wvp.date")}>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={INPUT} />
          </Field>
          <Field label={t("wvp.workshop")}>
            <select value={workshop} onChange={(e) => setWorkshop(num(e.target.value))} className={INPUT}>
              {WORKSHOPS.map((w) => <option key={w.id} value={w.id}>{w.id}</option>)}
            </select>
          </Field>
          <Field label={t("wvp.tabel")}>
            <input
              value={tabel}
              autoFocus
              inputMode="numeric"
              onChange={(e) => {
                setTabel(e.target.value);
                const s = shiftOfTabel(e.target.value);
                if (s) setShift(s);
              }}
              className={INPUT}
            />
          </Field>
          <Field label={t("wvp.shift")}>
            <select value={shift} onChange={(e) => setShift(e.target.value)} className={INPUT}>
              <option value="">—</option>
              {["1", "2", "3"].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </Field>
          <Field label={t("wvp.article")}>
            <select value={article} onChange={(e) => setArticle(e.target.value)} className={INPUT}>
              {articles.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </Field>
        </div>

        {Object.keys(existing.byLoom).length > 0 && (
          <div className="text-xs bg-amber-50 text-amber-800 rounded-lg p-2">
            {t("wvp.sheetLoaded")} {Object.keys(existing.byLoom).length}
            {existing.extra > 0 && <> · {t("wvp.sheetExtra")} {existing.extra}</>}
          </div>
        )}

        <div className="border border-slate-200 rounded-lg overflow-auto max-h-[52vh]">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left sticky top-0">
              <tr>
                <th className={TH}>{t("wvp.loom")}</th>
                <th className={TH}>{t("wvp.meters")}</th>
                <th className={TH}>{t("wvp.article")}</th>
                <th className={TH}>{t("wvp.rollMeters")}</th>
                <th className={TH}>{t("wvp.grade")}</th>
              </tr>
            </thead>
            <tbody>
              {loomsOf(workshop).map((loom) => {
                const l = lines[loom] || { meters: "", article: "", rollMeters: "", grade: "" };
                const on = num(l.meters) > 0;
                return (
                  <tr key={loom} className={`border-t border-slate-100 ${on ? "bg-amber-50/50" : ""}`}>
                    <td className="px-2.5 py-1 font-medium w-16">{loom}</td>
                    <td className="px-1 py-1 w-28">
                      <input
                        type="number" min={0} inputMode="numeric"
                        value={l.meters} onChange={(e) => setLine(loom, { meters: e.target.value })}
                        className={SMALL}
                      />
                    </td>
                    <td className="px-1 py-1">
                      <select
                        value={l.article} onChange={(e) => setLine(loom, { article: e.target.value })}
                        className={SMALL} tabIndex={-1}
                      >
                        <option value="">{article}</option>
                        {articles.filter((a) => a !== article).map((a) => <option key={a} value={a}>{a}</option>)}
                      </select>
                    </td>
                    <td className="px-1 py-1 w-28">
                      <input
                        type="number" min={0} inputMode="numeric" tabIndex={-1}
                        value={l.rollMeters} onChange={(e) => setLine(loom, { rollMeters: e.target.value })}
                        className={SMALL}
                      />
                    </td>
                    <td className="px-1 py-1">
                      <select
                        value={l.grade} onChange={(e) => setLine(loom, { grade: e.target.value })}
                        disabled={!(num(l.rollMeters) > 0)} tabIndex={-1}
                        className={`${SMALL} disabled:bg-slate-50`}
                      >
                        <option value="">—</option>
                        {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between text-sm text-slate-600">
          <span>{t("wvp.sheetHint")}</span>
          <span className="font-semibold">
            {fmt(filledCount)} {t("wvp.loomsWord")} · {fmt(total)} {t("wvp.metersShort")}
          </span>
        </div>
        {err && <div className="text-sm text-red-600">{err}</div>}
        <Footer onCancel={onCancel} saving={saving} />
      </form>
    </Modal>
  );
}

// ============== REPORTS ==============
// The pivots of the October workbook, rebuilt for any period.
type ReportId = "byDate" | "byTabel" | "byWorkshop" | "rolls" | "byLoom" | "loomByDate";

type Pivot = {
  rowKeys: string[];
  colKeys: string[];
  cell: Map<string, number>;
  rowTotal: Map<string, number>;
  colTotal: Map<string, number>;
  grand: number;
};

const numericSort = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

function pivot(rows: ProdRow[], rowOf: (r: ProdRow) => string, colOf: (r: ProdRow) => string,
  valOf: (r: ProdRow) => number): Pivot {
  const cell = new Map<string, number>();
  const rowTotal = new Map<string, number>();
  const colTotal = new Map<string, number>();
  let grand = 0;
  for (const r of rows) {
    const v = valOf(r);
    if (!v) continue;
    const rk = rowOf(r);
    const ck = colOf(r);
    const k = `${rk}\u0000${ck}`;
    cell.set(k, (cell.get(k) || 0) + v);
    rowTotal.set(rk, (rowTotal.get(rk) || 0) + v);
    colTotal.set(ck, (colTotal.get(ck) || 0) + v);
    grand += v;
  }
  return {
    rowKeys: [...rowTotal.keys()].sort(numericSort),
    colKeys: [...colTotal.keys()].sort(numericSort),
    cell, rowTotal, colTotal, grand,
  };
}
const at = (p: Pivot, r: string, c: string) => p.cell.get(`${r}\u0000${c}`) || 0;

function ReportsTab({ rows, articles }: { rows: ProdRow[]; articles: string[] }) {
  const t = useT();
  const [report, setReport] = useState<ReportId>("byDate");
  const [article, setArticle] = useState("");

  const src = useMemo(() => (article ? rows.filter((r) => r.article === article) : rows), [rows, article]);
  const meters = (r: ProdRow) => num(r.meters);

  const reports: { id: ReportId; label: string }[] = [
    { id: "byDate", label: t("wvp.rep.byDate") },
    { id: "byTabel", label: t("wvp.rep.byTabel") },
    { id: "byWorkshop", label: t("wvp.rep.byWorkshop") },
    { id: "rolls", label: t("wvp.rep.rolls") },
    { id: "byLoom", label: t("wvp.rep.byLoom") },
    { id: "loomByDate", label: t("wvp.rep.loomByDate") },
  ];

  // Each report: a pivot plus how to label its rows and columns.
  const view = useMemo(() => {
    switch (report) {
      case "byDate":
        return { p: pivot(src, (r) => r.date, (r) => r.article, meters), rowHead: t("wvp.date"), rowLabel: dmy, colLabel: (c: string) => c };
      case "byTabel":
        return { p: pivot(src, (r) => String(r.tabel), (r) => r.date, meters), rowHead: t("wvp.tabel"), rowLabel: (s: string) => s, colLabel: ddmm };
      case "byWorkshop":
        return { p: pivot(src, (r) => String(r.workshop), (r) => r.article, meters), rowHead: t("wvp.workshop"), rowLabel: (s: string) => s, colLabel: (c: string) => c };
      case "byLoom":
        return { p: pivot(src, (r) => String(r.loom), (r) => r.article, meters), rowHead: t("wvp.loom"), rowLabel: (s: string) => s, colLabel: (c: string) => c };
      case "loomByDate":
        return { p: pivot(src, (r) => String(r.loom), (r) => r.date, meters), rowHead: t("wvp.loom"), rowLabel: (s: string) => s, colLabel: ddmm };
      default:
        return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, src]);

  // "Рулоны": metres and roll count per article per day.
  const rolls = useMemo(() => {
    if (report !== "rolls") return null;
    return {
      m: pivot(src, (r) => r.date, (r) => r.article, meters),
      n: pivot(src, (r) => r.date, (r) => r.article, (r) => (hasRoll(r) ? 1 : 0)),
    };
  }, [report, src]);

  function exportReport() {
    const name = reports.find((r) => r.id === report)?.label || report;
    if (rolls) {
      const cols = [...new Set([...rolls.m.colKeys, ...rolls.n.colKeys])].sort(numericSort);
      const dates = [...new Set([...rolls.m.rowKeys, ...rolls.n.rowKeys])].sort();
      downloadXlsx("weaving_rolls", [{
        name,
        header: [t("wvp.date"), ...cols.flatMap((c) => [`${c} · ${t("wvp.metersShort")}`, `${c} · ${t("wvp.rollsWord")}`]),
          `${t("wvp.total")} · ${t("wvp.metersShort")}`, `${t("wvp.total")} · ${t("wvp.rollsWord")}`],
        rows: [
          ...dates.map((d) => [dmy(d), ...cols.flatMap((c) => [at(rolls.m, d, c) || null, at(rolls.n, d, c) || null]),
            rolls.m.rowTotal.get(d) || 0, rolls.n.rowTotal.get(d) || 0]),
          [t("wvp.total"), ...cols.flatMap((c) => [rolls.m.colTotal.get(c) || 0, rolls.n.colTotal.get(c) || 0]),
            rolls.m.grand, rolls.n.grand],
        ],
      }]);
      return;
    }
    if (!view) return;
    const { p, rowHead, rowLabel, colLabel } = view;
    if (!p.rowKeys.length) return alert(t("wvp.nothingToExport"));
    downloadXlsx(`weaving_${report}`, [{
      name,
      header: [rowHead, ...p.colKeys.map(colLabel), t("wvp.total")],
      rows: [
        ...p.rowKeys.map((rk) => [rowLabel(rk), ...p.colKeys.map((ck) => at(p, rk, ck) || null), p.rowTotal.get(rk) || 0]),
        [t("wvp.total"), ...p.colKeys.map((ck) => p.colTotal.get(ck) || 0), p.grand],
      ],
    }]);
  }

  return (
    <div className="space-y-3">
      <div className="bg-white rounded-xl shadow-sm p-3 flex flex-wrap items-center gap-2">
        <div className="flex gap-1 flex-wrap">
          {reports.map((r) => (
            <button
              key={r.id}
              onClick={() => setReport(r.id)}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium ${
                report === r.id ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        <select value={article} onChange={(e) => setArticle(e.target.value)} className={FILTER}>
          <option value="">{t("wvp.allArticles")}</option>
          {articles.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <SmallBtn icon={Download} onClick={exportReport}>{t("common.export")}</SmallBtn>
      </div>

      <div className="bg-white rounded-xl shadow-sm overflow-auto max-h-[70vh]">
        {rolls ? <RollsTable m={rolls.m} n={rolls.n} /> : view && <PivotTable {...view} />}
      </div>
    </div>
  );
}

function PivotTable({ p, rowHead, rowLabel, colLabel }: {
  p: Pivot; rowHead: string; rowLabel: (k: string) => string; colLabel: (k: string) => string;
}) {
  const t = useT();
  if (!p.rowKeys.length) return <div className="p-8 text-center text-slate-400">{t("wvp.empty")}</div>;
  return (
    <table className="text-sm min-w-full">
      <thead className="bg-slate-50 sticky top-0 z-10">
        <tr>
          <th className={`${TH} text-left sticky left-0 bg-slate-50`}>{rowHead}</th>
          {p.colKeys.map((c) => <th key={c} className={`${TH} text-right`}>{colLabel(c)}</th>)}
          <th className={`${TH} text-right bg-slate-100`}>{t("wvp.total")}</th>
        </tr>
      </thead>
      <tbody>
        {p.rowKeys.map((rk) => (
          <tr key={rk} className="border-t border-slate-100 hover:bg-slate-50">
            <td className={`${TD} font-medium sticky left-0 bg-white`}>{rowLabel(rk)}</td>
            {p.colKeys.map((ck) => {
              const v = at(p, rk, ck);
              return <td key={ck} className={`${TD} text-right`}>{v ? fmt(v) : ""}</td>;
            })}
            <td className={`${TD} text-right font-semibold bg-slate-50`}>{fmt(p.rowTotal.get(rk) || 0)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot className="bg-slate-100 font-semibold sticky bottom-0">
        <tr className="border-t border-slate-200">
          <td className={`${TD} sticky left-0 bg-slate-100`}>{t("wvp.total")}</td>
          {p.colKeys.map((ck) => <td key={ck} className={`${TD} text-right`}>{fmt(p.colTotal.get(ck) || 0)}</td>)}
          <td className={`${TD} text-right`}>{fmt(p.grand)}</td>
        </tr>
      </tfoot>
    </table>
  );
}

function RollsTable({ m, n }: { m: Pivot; n: Pivot }) {
  const t = useT();
  const cols = [...new Set([...m.colKeys, ...n.colKeys])].sort(numericSort);
  const dates = [...new Set([...m.rowKeys, ...n.rowKeys])].sort();
  if (!dates.length) return <div className="p-8 text-center text-slate-400">{t("wvp.empty")}</div>;
  return (
    <table className="text-sm min-w-full">
      <thead className="bg-slate-50 sticky top-0 z-10">
        <tr>
          <th className={`${TH} text-left`} rowSpan={2}>{t("wvp.date")}</th>
          {cols.map((c) => <th key={c} className={`${TH} text-center border-l border-slate-200`} colSpan={2}>{c}</th>)}
          <th className={`${TH} text-center border-l border-slate-200 bg-slate-100`} colSpan={2}>{t("wvp.total")}</th>
        </tr>
        <tr>
          {[...cols, "__total"].map((c) => (
            <th key={c} colSpan={2} className="p-0">
              <div className="grid grid-cols-2 border-l border-slate-200">
                <span className={`${TH} text-right`}>{t("wvp.metersShort")}</span>
                <span className={`${TH} text-right`}>{t("wvp.rollsWord")}</span>
              </div>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {dates.map((d) => (
          <tr key={d} className="border-t border-slate-100 hover:bg-slate-50">
            <td className={`${TD} font-medium`}>{dmy(d)}</td>
            {cols.map((c) => (
              <td key={c} colSpan={2} className="p-0">
                <div className="grid grid-cols-2 border-l border-slate-100">
                  <span className={`${TD} text-right`}>{at(m, d, c) ? fmt(at(m, d, c)) : ""}</span>
                  <span className={`${TD} text-right text-indigo-700`}>{at(n, d, c) ? fmt(at(n, d, c)) : ""}</span>
                </div>
              </td>
            ))}
            <td colSpan={2} className="p-0 bg-slate-50 font-semibold">
              <div className="grid grid-cols-2 border-l border-slate-100">
                <span className={`${TD} text-right`}>{fmt(m.rowTotal.get(d) || 0)}</span>
                <span className={`${TD} text-right text-indigo-700`}>{fmt(n.rowTotal.get(d) || 0)}</span>
              </div>
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot className="bg-slate-100 font-semibold sticky bottom-0">
        <tr className="border-t border-slate-200">
          <td className={TD}>{t("wvp.total")}</td>
          {[...cols.map((c) => [m.colTotal.get(c) || 0, n.colTotal.get(c) || 0]), [m.grand, n.grand]].map(([a, b], i) => (
            <td key={i} colSpan={2} className="p-0">
              <div className="grid grid-cols-2 border-l border-slate-200">
                <span className={`${TD} text-right`}>{fmt(a)}</span>
                <span className={`${TD} text-right text-indigo-700`}>{fmt(b)}</span>
              </div>
            </td>
          ))}
        </tr>
      </tfoot>
    </table>
  );
}
