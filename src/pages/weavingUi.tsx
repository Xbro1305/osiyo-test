// ---------------------------------------------------------------------------
//  Small pieces shared by the weaving Production and roll warehouse pages.
//
//  Modal and Field also exist in App.tsx; importing them from there would be
//  circular, since App.tsx imports these pages to route to them.
// ---------------------------------------------------------------------------
import type { ReactNode } from "react";
import { Loader2, X } from "lucide-react";

import { useT } from "../i18n/lang";
import { comboKey, splitCombo } from "../lib/weaving";
import type { Edge } from "../lib/weaving";
import { prevMonth, thisMonth, thisYear, today } from "../lib/period";
import type { Period } from "../lib/period";
import { FILTER } from "./weavingStyles";

export function Modal({ title, onClose, wide, children }: {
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

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <label className="block text-sm font-medium text-slate-700 mb-1">{label}</label>
      {children}
    </div>
  );
}

export function Footer({ onCancel, saving, label }: { onCancel: () => void; saving: boolean; label?: string }) {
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

export function Stat({ label, value, icon: Icon, color }: { label: string; value: string; icon: any; color: string }) {
  return (
    <div className="bg-white rounded-xl p-4 shadow-sm">
      <div className="flex items-center gap-2 text-xs text-slate-500">
        <Icon size={14} className={color} /> {label}
      </div>
      <div className="text-xl font-bold text-slate-800 mt-1">{value}</div>
    </div>
  );
}

export function SmallBtn({ onClick, icon: Icon, children, primary }: {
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

export function ErrorBar({ error, onRetry }: { error: string; onRetry: () => void }) {
  const t = useT();
  if (!error) return null;
  return (
    <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-3 text-sm flex items-center justify-between gap-3">
      <span>{error}</span>
      <button onClick={onRetry} className="underline font-medium whitespace-nowrap">{t("wvw.retry")}</button>
    </div>
  );
}

export function PeriodBar({ period, setPeriod }: { period: Period; setPeriod: (p: Period) => void }) {
  const t = useT();
  const { from, to } = period;
  const btn = `${FILTER} hover:bg-slate-50`;
  return (
    <div className="bg-white rounded-xl shadow-sm p-3 flex flex-wrap items-end gap-3">
      <label className="text-xs text-slate-500">
        {t("wvp.period.from")}
        <input type="date" value={from} onChange={(e) => setPeriod({ from: e.target.value, to })} className={`${FILTER} block mt-0.5`} />
      </label>
      <label className="text-xs text-slate-500">
        {t("wvp.period.to")}
        <input type="date" value={to} onChange={(e) => setPeriod({ from, to: e.target.value })} className={`${FILTER} block mt-0.5`} />
      </label>
      <div className="flex gap-1 flex-wrap">
        <button className={btn} onClick={() => setPeriod(today())}>{t("wvp.period.today")}</button>
        <button className={btn} onClick={() => setPeriod(thisMonth())}>{t("wvp.period.month")}</button>
        <button className={btn} onClick={() => setPeriod(prevMonth())}>{t("wvp.period.prevMonth")}</button>
        <button
          className={period.year ? `${FILTER} bg-amber-600 border-amber-600 text-white` : btn}
          onClick={() => setPeriod(thisYear())}
        >
          {t("wvp.period.year")}
        </button>
      </div>
    </div>
  );
}

export function EdgeSelect({ value, onChange, className, tabIndex }: {
  value: Edge; onChange: (e: Edge) => void; className: string; tabIndex?: number;
}) {
  const t = useT();
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as Edge)} className={className} tabIndex={tabIndex}>
      <option value="">—</option>
      <option value="closed">{t("wvp.edge.closed")}</option>
      <option value="open">{t("wvp.edge.open")}</option>
    </select>
  );
}

// Article filter, each article also split by edge: "Бязь (240) · yopiq".
export function ComboSelect({ combos, value, onChange }: {
  combos: string[]; value: string; onChange: (v: string) => void;
}) {
  const t = useT();
  const articles = [...new Set(combos.map((c) => splitCombo(c).article))];
  const edges: Edge[] = ["closed", "open", ""];
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={FILTER}>
      <option value="">{t("wvp.allArticles")}</option>
      {articles.map((a) => (
        <optgroup key={a} label={a}>
          <option value={a}>{a} · {t("wvp.edge.all")}</option>
          {edges.map((e) => comboKey(a, e)).filter((c) => combos.includes(c)).map((c) => (
            <option key={c} value={c}>{a} · {t(`wvp.edge.${splitCombo(c).edge || "none"}`)}</option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
