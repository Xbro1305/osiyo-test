// ---------------------------------------------------------------------------
//  Weaving → Warehouse → Rolls.
//
//  One row per roll taken off a loom: date, loom, article, grade and edge,
//  metres. They arrive with the Excel import (see WeavingImport.tsx) or are
//  typed in here. Counted by grade + edge, as Production is by article + edge.
//
//  Kept apart from the goods in/out ledger on the other tabs: rolls do not
//  change the stock balance there.
// ---------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BarChart3, ClipboardList, Download, Edit2, FileSpreadsheet, Layers, Loader2,
  Plus, Rows3, Trash2,
} from "lucide-react";

import { useT } from "../i18n/lang";
import { storage } from "../lib/storage";
import { todayISO, uid } from "../lib/dates";
import {
  DEFAULT_ARTICLES, ROLL_KEY, WORKSHOPS, dmy, fmt, loomsOf, num, workshopOfLoom,
} from "../lib/weaving";
import type { Edge, RollRow } from "../lib/weaving";
import { inPeriod, monthOf, thisMonth } from "../lib/period";
import type { Period } from "../lib/period";
import { downloadXlsx } from "../lib/xlsx";
import { FILTER, INPUT, TD, TH } from "./weavingStyles";
import { EdgeSelect, ErrorBar, Field, Footer, Modal, PeriodBar, SmallBtn, Stat } from "./weavingUi";
import type { AppContext } from "../types/app";
import WeavingImport from "./WeavingImport";

const PAGE = 300;
const SORTS = ["1", "2"];

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
const order = (a: RollRow, b: RollRow) =>
  b.date.localeCompare(a.date) || num(a.loom) - num(b.loom) || natural(a.id, b.id);

// Grade + edge: "1|closed".
const gradeKey = (r: RollRow) => `${r.sort}|${r.edge}`;
function useGradeLabel() {
  const t = useT();
  return (key: string) => {
    const [sort, edge] = key.split("|");
    return `${sort ? `${sort}-${t("wvr.sortWord")}` : "—"} · ${t(`wvp.edge.${edge || "none"}`)}`;
  };
}

export default function WeavingRolls({ canEdit, operator, askConfirm }: {
  canEdit: boolean;
  operator: string;
  askConfirm: AppContext["askConfirm"];
}) {
  const t = useT();
  const gradeLabel = useGradeLabel();
  const [period, setPeriod] = useState<Period>(thisMonth);
  const [ready, setReady] = useState(false);
  const [rows, setRows] = useState<RollRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"list" | "reports">("list");
  const [f, setF] = useState({ article: "", grade: "", workshop: "", loom: "" });
  const [shown, setShown] = useState(PAGE);
  const [editing, setEditing] = useState<RollRow | null>(null);
  const [importing, setImporting] = useState(false);

  // Opens on the month of the latest roll, as Production does.
  useEffect(() => {
    let cancelled = false;
    storage.getAll(ROLL_KEY, { limit: 1 }).then((latest) => {
      if (cancelled) return;
      const date = latest?.[0]?.date;
      if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)) setPeriod(monthOf(date));
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(async () => {
    if (!ready) return;
    setLoading(true);
    setError("");
    const list = await storage.getAll(ROLL_KEY, {
      ...(period.from ? { dateFrom: period.from } : {}),
      ...(period.to ? { dateTo: period.to } : {}),
    });
    if (!list) setError(t("wvr.loadFailed"));
    else setRows((list as RollRow[]).slice().sort(order));
    setLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period.from, period.to, ready]);
  useEffect(() => {
    load();
  }, [load]);

  const articles = useMemo(
    () => [...new Set([...DEFAULT_ARTICLES, ...rows.map((r) => r.article)])].filter(Boolean),
    [rows],
  );
  const grades = useMemo(() => [...new Set(rows.map(gradeKey))].sort(natural), [rows]);
  const filtered = useMemo(
    () =>
      rows.filter(
        (r) =>
          (!f.article || r.article === f.article) &&
          (!f.grade || gradeKey(r) === f.grade) &&
          (!f.workshop || String(r.workshop) === f.workshop) &&
          (!f.loom || String(r.loom) === f.loom.trim()),
      ),
    [rows, f],
  );
  const meters = filtered.reduce((s, r) => s + num(r.meters), 0);

  async function saveRoll(r: RollRow) {
    await storage.set(`${ROLL_KEY}${r.id}`, r);
    setRows((prev) =>
      [...prev.filter((x) => x.id !== r.id), ...(inPeriod(period, r.date) ? [r] : [])].sort(order),
    );
    setEditing(null);
  }
  function removeRoll(r: RollRow) {
    askConfirm(t("wvr.confirmDelete"), async () => {
      try {
        await storage.delete(`${ROLL_KEY}${r.id}`);
        setRows((prev) => prev.filter((x) => x.id !== r.id));
      } catch (e: any) {
        setError(e?.message || t("wvp.saveFailed"));
      }
    });
  }
  const blank = (): RollRow => ({
    id: uid(), date: todayISO(), workshop: 0, loom: 0, tabel: "", article: DEFAULT_ARTICLES[0],
    sort: "1", edge: "", meters: 0, notes: "", operator, createdAt: new Date().toISOString(),
  });

  function exportList() {
    if (!filtered.length) return alert(t("wvp.nothingToExport"));
    downloadXlsx("weaving_rolls", [{
      name: t("wvr.title"),
      header: [t("wvp.date"), t("wvp.workshop"), t("wvp.loom"), t("wvp.article"), t("wvp.grade"),
        t("wvp.edge"), t("wvp.rollMeters"), t("wvp.notes")],
      rows: filtered.map((r) => [dmy(r.date), r.workshop || null, r.loom || null, r.article,
        num(r.sort) || null, r.edge ? t(`wvp.edge.${r.edge}`) : null, num(r.meters), r.notes || null]),
    }]);
  }

  // The year view is the month report, so the list/reports switch goes away.
  const view = period.year ? "reports" : tab;
  const tabs = [
    { id: "list" as const, label: t("wvr.title"), icon: ClipboardList },
    { id: "reports" as const, label: t("wvp.tab.reports"), icon: BarChart3 },
  ];

  return (
    <div className="space-y-4">
      <PeriodBar period={period} setPeriod={setPeriod} />
      <ErrorBar error={error} onRetry={load} />
      <div className="grid grid-cols-2 gap-3">
        <Stat label={t("wvp.stat.rolls")} value={fmt(filtered.length)} icon={Rows3} color="text-indigo-600" />
        <Stat label={t("wvr.metersTotal")} value={fmt(meters)} icon={Layers} color="text-amber-600" />
      </div>

      <div className="bg-white rounded-xl shadow-sm p-3 flex flex-wrap items-center gap-2">
        {!period.year && tabs.map((x) => (
          <button
            key={x.id}
            onClick={() => setTab(x.id)}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 ${
              tab === x.id ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            <x.icon size={14} /> {x.label}
          </button>
        ))}
        <select value={f.article} onChange={(e) => setF({ ...f, article: e.target.value })} className={FILTER}>
          <option value="">{t("wvp.allArticles")}</option>
          {articles.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <select value={f.grade} onChange={(e) => setF({ ...f, grade: e.target.value })} className={FILTER}>
          <option value="">{t("wvr.allGrades")}</option>
          {grades.map((g) => <option key={g} value={g}>{gradeLabel(g)}</option>)}
        </select>
        <select value={f.workshop} onChange={(e) => setF({ ...f, workshop: e.target.value })} className={FILTER}>
          <option value="">{t("wvp.allWorkshops")}</option>
          {WORKSHOPS.map((w) => <option key={w.id} value={w.id}>{t("wvp.workshop")} {w.id}</option>)}
        </select>
        <input
          value={f.loom} onChange={(e) => setF({ ...f, loom: e.target.value })}
          placeholder={t("wvp.loom")} inputMode="numeric" className={`${FILTER} w-24`}
        />
        <div className="flex-1" />
        {canEdit && (
          <>
            <SmallBtn icon={Plus} onClick={() => setEditing(blank())}>{t("wvr.add")}</SmallBtn>
            <SmallBtn primary icon={FileSpreadsheet} onClick={() => setImporting(true)}>{t("wvi.button")}</SmallBtn>
          </>
        )}
        {view === "list" && <SmallBtn icon={Download} onClick={exportList}>{t("common.export")}</SmallBtn>}
      </div>

      {loading ? (
        <div className="bg-white rounded-xl shadow-sm p-10 flex justify-center text-slate-400">
          <Loader2 className="animate-spin" />
        </div>
      ) : view === "reports" ? (
        <RollReports
          key={period.year ? "year" : "period"} rows={filtered}
          initial={period.year ? "month" : "date"}
          onMonth={(m) => setPeriod(monthOf(`${m}-01`))}
        />
      ) : (
        <div className="bg-white rounded-xl shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left">
              <tr>
                {["date", "workshop", "loom", "article", "grade", "edge"].map((k) => (
                  <th key={k} className={TH}>{t(`wvp.${k}`)}</th>
                ))}
                <th className={`${TH} text-right`}>{t("wvp.rollMeters")}</th>
                <th className={TH}>{t("wvp.notes")}</th>
                {canEdit && <th className={TH} />}
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, shown).map((r) => (
                <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className={TD}>{dmy(r.date)}</td>
                  <td className={TD}>{r.workshop || "—"}</td>
                  <td className={`${TD} font-medium`}>{r.loom || "—"}</td>
                  <td className={TD}>{r.article}</td>
                  <td className={TD}>{r.sort ? `${r.sort}-${t("wvr.sortWord")}` : "—"}</td>
                  <td className={TD}>{r.edge ? t(`wvp.edge.${r.edge}`) : "—"}</td>
                  <td className={`${TD} text-right font-medium`}>{fmt(num(r.meters))}</td>
                  <td className={`${TD} text-slate-500`}>{r.notes}</td>
                  {canEdit && (
                    <td className={`${TD} text-right`}>
                      <button onClick={() => setEditing(r)} className="p-1 text-slate-400 hover:text-amber-600" title={t("common.edit")}>
                        <Edit2 size={15} />
                      </button>
                      <button onClick={() => removeRoll(r)} className="p-1 text-slate-400 hover:text-red-600" title={t("common.delete")}>
                        <Trash2 size={15} />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
              {!filtered.length && (
                <tr><td colSpan={9} className="p-8 text-center text-slate-400">{t("wvr.empty")}</td></tr>
              )}
            </tbody>
          </table>
          {filtered.length > shown && (
            <div className="p-3 text-center border-t border-slate-100">
              <button onClick={() => setShown((n) => n + PAGE)} className="text-sm text-amber-700 hover:underline">
                {t("wvp.showMore")} ({fmt(filtered.length - shown)})
              </button>
            </div>
          )}
        </div>
      )}

      {editing && (
        <RollForm initial={editing} articles={articles} onCancel={() => setEditing(null)} onSave={saveRoll} />
      )}
      {importing && (
        <WeavingImport
          operator={operator}
          onClose={() => setImporting(false)}
          onDone={(last) => {
            const p = monthOf(last);
            if (p.from === period.from && p.to === period.to && !period.year) load();
            else setPeriod(p);
          }}
        />
      )}
    </div>
  );
}

// ============== FORM ==============
function RollForm({ initial, articles, onCancel, onSave }: {
  initial: RollRow;
  articles: string[];
  onCancel: () => void;
  onSave: (r: RollRow) => Promise<void>;
}) {
  const t = useT();
  const [r, setR] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const set = (patch: Partial<RollRow>) => setR((x) => ({ ...x, ...patch }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!r.date || !r.loom || !r.article.trim() || !r.sort || !r.edge || num(r.meters) <= 0) {
      setErr(t("wvr.err.required"));
      return;
    }
    setSaving(true);
    try {
      await onSave({ ...r, article: r.article.trim(), meters: num(r.meters) });
    } catch (ex: any) {
      setErr(ex?.message || t("wvp.saveFailed"));
      setSaving(false);
    }
  }

  return (
    <Modal title={t(initial.loom ? "wvr.edit" : "wvr.add")} onClose={onCancel}>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("wvp.date")}>
            <input type="date" value={r.date} onChange={(e) => set({ date: e.target.value })} className={INPUT} />
          </Field>
          <Field label={t("wvp.loom")}>
            <select
              value={r.loom || ""} className={INPUT}
              onChange={(e) => set({ loom: num(e.target.value), workshop: workshopOfLoom(num(e.target.value)) })}
            >
              <option value="">—</option>
              {WORKSHOPS.map((w) => (
                <optgroup key={w.id} label={`${t("wvp.workshop")} ${w.id}`}>
                  {loomsOf(w.id).map((l) => <option key={l} value={l}>{l}</option>)}
                </optgroup>
              ))}
            </select>
          </Field>
          <Field label={t("wvp.article")}>
            <input list="wvr-articles" value={r.article} onChange={(e) => set({ article: e.target.value })} className={INPUT} />
            <datalist id="wvr-articles">{articles.map((a) => <option key={a} value={a} />)}</datalist>
          </Field>
          <Field label={t("wvp.rollMeters")}>
            <input
              type="number" min={0} inputMode="numeric" className={INPUT}
              value={r.meters || ""} onChange={(e) => set({ meters: num(e.target.value) })}
            />
          </Field>
          <Field label={t("wvp.grade")}>
            <select value={r.sort} onChange={(e) => set({ sort: e.target.value })} className={INPUT}>
              <option value="">—</option>
              {SORTS.map((s) => <option key={s} value={s}>{s}-{t("wvr.sortWord")}</option>)}
            </select>
          </Field>
          <Field label={t("wvp.edge")}>
            <EdgeSelect value={r.edge} onChange={(edge: Edge) => set({ edge })} className={INPUT} />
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

// ============== REPORTS ==============
type Dim = "date" | "month" | "article" | "workshop" | "loom";
type Sum = { n: number; m: number };

function RollReports({ rows, initial, onMonth }: {
  rows: RollRow[]; initial: Dim; onMonth: (month: string) => void;
}) {
  const t = useT();
  const gradeLabel = useGradeLabel();
  const [dim, setDim] = useState<Dim>(initial);

  const dims: { id: Dim; label: string; head: string; of: (r: RollRow) => string }[] = [
    { id: "date", label: t("wvp.rep.byDate"), head: t("wvp.date"), of: (r) => r.date },
    { id: "month", label: t("wvr.rep.byMonth"), head: t("wvp.month"), of: (r) => r.date.slice(0, 7) },
    { id: "article", label: t("wvr.rep.byArticle"), head: t("wvp.article"), of: (r) => r.article },
    { id: "workshop", label: t("wvp.rep.byWorkshop"), head: t("wvp.workshop"), of: (r) => String(r.workshop || "—") },
    { id: "loom", label: t("wvp.rep.byLoom"), head: t("wvp.loom"), of: (r) => String(r.loom || "—") },
  ];
  const d = dims.find((x) => x.id === dim)!;
  const rowLabel = (k: string) =>
    dim === "date" ? dmy(k)
      : dim === "month" ? `${t(`wvp.month.${Number(k.slice(5))}`)} ${k.slice(0, 4)}` : k;

  // Each cell is keyed row + column; "" stands for the total on either side.
  const cells = new Map<string, Sum>();
  const at = (row: string, col: string): Sum => cells.get(`${row}\u0000${col}`) || { n: 0, m: 0 };
  for (const r of rows) {
    for (const row of [d.of(r), ""]) {
      for (const col of [gradeKey(r), ""]) {
        const x = at(row, col);
        cells.set(`${row}\u0000${col}`, { n: x.n + 1, m: x.m + num(r.meters) });
      }
    }
  }
  const keys = [...new Set(rows.map(d.of))].sort(natural);
  const cols = [...[...new Set(rows.map(gradeKey))].sort(natural), ""];
  const colLabel = (c: string) => (c ? gradeLabel(c) : t("wvp.total"));

  function exportReport() {
    if (!keys.length) return alert(t("wvp.nothingToExport"));
    const line = (label: string, k: string) =>
      [label, ...cols.flatMap((c) => [at(k, c).n || null, at(k, c).m || null])];
    downloadXlsx(`weaving_rolls_${dim}`, [{
      name: d.label,
      header: [d.head, ...cols.flatMap((c) => [
        `${colLabel(c)} · ${t("wvp.rollsWord")}`, `${colLabel(c)} · ${t("wvp.metersShort")}`,
      ])],
      rows: [...keys.map((k) => line(rowLabel(k), k)), line(t("wvp.total"), "")],
    }]);
  }
  const pair = (k: string) =>
    cols.map((c) => {
      const x = at(k, c);
      const bg = c ? "" : "bg-slate-50 font-semibold";
      return [
        <td key={`${c}n`} className={`${TD} text-right border-l border-slate-200 text-indigo-700 ${bg}`}>{x.n ? fmt(x.n) : ""}</td>,
        <td key={`${c}m`} className={`${TD} text-right ${bg}`}>{x.m ? fmt(x.m) : ""}</td>,
      ];
    });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1">
        {dims.map((x) => (
          <button
            key={x.id}
            onClick={() => setDim(x.id)}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium ${
              dim === x.id ? "bg-slate-800 text-white" : "bg-white text-slate-700 hover:bg-slate-200"
            }`}
          >
            {x.label}
          </button>
        ))}
        <div className="flex-1" />
        <SmallBtn icon={Download} onClick={exportReport}>{t("common.export")}</SmallBtn>
      </div>
      <div className="bg-white rounded-xl shadow-sm overflow-auto max-h-[70vh]">
        {!keys.length ? <div className="p-8 text-center text-slate-400">{t("wvr.empty")}</div> : (
          <table className="text-sm min-w-full">
            <thead className="bg-slate-50 sticky top-0 z-10">
              <tr>
                <th rowSpan={2} className={`${TH} text-left`}>{d.head}</th>
                {cols.map((c) => (
                  <th key={c} colSpan={2} className={`${TH} text-center border-l border-slate-200`}>{colLabel(c)}</th>
                ))}
              </tr>
              <tr>
                {cols.map((c) => [
                  <th key={`${c}n`} className={`${TH} text-right border-l border-slate-200`}>{t("wvp.rollsWord")}</th>,
                  <th key={`${c}m`} className={`${TH} text-right`}>{t("wvp.metersShort")}</th>,
                ])}
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className={`${TD} font-medium`}>
                    {dim === "month" ? (
                      <button onClick={() => onMonth(k)} className="text-amber-700 hover:underline">{rowLabel(k)}</button>
                    ) : rowLabel(k)}
                  </td>
                  {pair(k)}
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-100 font-semibold sticky bottom-0">
              <tr className="border-t border-slate-200">
                <td className={TD}>{t("wvp.total")}</td>
                {pair("")}
              </tr>
            </tfoot>
          </table>
        )}
      </div>
    </div>
  );
}
