// ---------------------------------------------------------------------------
//  Excel import for the weaving department.
//
//  One "Производства <month>.xlsx" feeds two places. Each line of its
//  "Дневной" sheet is a Production entry; each line a roll came off on is
//  also a roll in the warehouse.
//
//  The file is read in the browser and compared with what is saved for the
//  same days BEFORE anything is written: the person sees what will be added
//  and what will change, and then confirms. Nothing is deleted unless they
//  tick the box for it.
// ---------------------------------------------------------------------------
import { useState } from "react";
import { FileSpreadsheet, Loader2 } from "lucide-react";

import { useT } from "../i18n/lang";
import { storage } from "../lib/storage";
import {
  PROD_KEY, ROLL_KEY, SHEET, dmy, fmt, mapHeader, num, parseLines, planImport,
} from "../lib/weaving";
import type { ParsedBook, Plan, ProdRow, RollRow } from "../lib/weaving";
import { readSheet } from "../lib/xlsx";
import { Modal } from "./weavingUi";

type Preview = {
  file: string; book: ParsedBook; from: string; to: string;
  prod: Plan<ProdRow>; rolls: Plan<RollRow>;
};

export default function WeavingImport({ operator, onClose, onDone }: {
  operator: string;
  onClose: () => void;
  onDone: (lastDate: string) => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState<"" | "read" | "save">("");
  const [err, setErr] = useState("");
  const [pv, setPv] = useState<Preview | null>(null);
  const [drop, setDrop] = useState(false);
  const [saved, setSaved] = useState(false);

  async function read(file: File) {
    setBusy("read");
    setErr("");
    setPv(null);
    setDrop(false);
    try {
      let sheet;
      try {
        sheet = await readSheet(await file.arrayBuffer(), SHEET);
      } catch {
        throw new Error(t("wvi.err.file"));
      }
      if (!sheet?.length) throw new Error(`${t("wvi.err.sheet")} «${SHEET}»`);
      const col = mapHeader(sheet[0].cells);
      if (!col) throw new Error(t("wvi.err.header"));
      const book = parseLines(sheet.slice(1), col, operator);
      if (!book.prod.length) throw new Error(t("wvi.err.empty"));

      const dates = book.prod.map((r) => r.date).sort();
      const from = dates[0];
      const to = dates[dates.length - 1];
      const range = { dateFrom: from, dateTo: to };
      const [oldProd, oldRolls] = await Promise.all([
        storage.getAll(PROD_KEY, range), storage.getAll(ROLL_KEY, range),
      ]);
      // null is a failed request, not an empty month: comparing against
      // nothing would show every line as new.
      if (!oldProd || !oldRolls) throw new Error(t("wvp.loadFailed"));
      setPv({
        file: file.name, book, from, to,
        prod: planImport(book.prod, oldProd as ProdRow[],
          ["workshop", "loom", "tabel", "meters", "article", "edge", "rollMeters", "grade"]),
        rolls: planImport(book.rolls, oldRolls as RollRow[],
          ["workshop", "loom", "tabel", "meters", "article", "edge", "sort"]),
      });
    } catch (e: any) {
      setErr(e?.message || t("wvi.err.file"));
    }
    setBusy("");
  }

  async function save() {
    if (!pv) return;
    setBusy("save");
    setErr("");
    try {
      const ids = (p: Plan<{ id: string }>) => (drop ? p.missing.map((r) => r.id) : []);
      await storage.bulk(PROD_KEY, [...pv.prod.add, ...pv.prod.change], ids(pv.prod));
      await storage.bulk(ROLL_KEY, [...pv.rolls.add, ...pv.rolls.change], ids(pv.rolls));
      setSaved(true);
      onDone(pv.to);
    } catch (e: any) {
      // Saving is by id, so running it again picks up where this one stopped.
      setErr(`${t("wvi.err.save")} ${e?.message || ""}`);
    }
    setBusy("");
  }

  const missing = pv ? pv.prod.missing.length + pv.rolls.missing.length : 0;
  const writes = pv
    ? pv.prod.add.length + pv.prod.change.length + pv.rolls.add.length + pv.rolls.change.length
      + (drop ? missing : 0)
    : 0;
  const cell = "p-2 text-right";

  return (
    <Modal title={t("wvi.title")} onClose={() => busy !== "save" && onClose()} wide>
      <div className="space-y-4 text-sm">
        {!saved && (
          <>
            <p className="text-slate-600">{t("wvi.hint")} «{SHEET}».</p>
            <label className={`flex items-center justify-center gap-2 border-2 border-dashed border-slate-300 rounded-xl p-5 text-slate-600 ${busy ? "opacity-60" : "cursor-pointer hover:border-amber-500"}`}>
              {busy === "read" ? <Loader2 size={18} className="animate-spin" /> : <FileSpreadsheet size={18} />}
              {busy === "read" ? t("wvi.reading") : pv ? pv.file : t("wvi.choose")}
              <input
                type="file" accept=".xlsx" className="hidden" disabled={!!busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) read(file);
                }}
              />
            </label>
          </>
        )}

        {pv && (
          <>
            <div className="font-medium text-slate-800">
              {dmy(pv.from)} — {dmy(pv.to)} · {fmt(pv.book.prod.reduce((s, r) => s + num(r.meters), 0))} {t("wvp.metersShort")}
            </div>
            <table className="w-full">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th />
                  {["add", "change", "same", "missing"].map((k) => (
                    <th key={k} className={`${cell} font-medium`}>{t(`wvi.${k}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {([["wvi.prod", pv.prod], ["wvi.rolls", pv.rolls]] as const).map(([label, p]) => (
                  <tr key={label} className="border-t border-slate-100">
                    <td className="p-2 font-medium">{t(label)}</td>
                    <td className={`${cell} text-emerald-700`}>{fmt(p.add.length)}</td>
                    <td className={`${cell} text-amber-700`}>{fmt(p.change.length)}</td>
                    <td className={cell}>{fmt(p.same)}</td>
                    <td className={cell}>{fmt(p.missing.length)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {!saved && missing > 0 && (
              <label className="flex items-start gap-2 bg-amber-50 text-amber-900 rounded-lg p-3">
                <input type="checkbox" className="mt-0.5" checked={drop} onChange={(e) => setDrop(e.target.checked)} />
                <span>{t("wvi.drop")} ({fmt(missing)})</span>
              </label>
            )}
            {pv.book.noEdge > 0 && (
              <div className="bg-amber-50 text-amber-900 rounded-lg p-3">{t("wvi.noEdge")} {fmt(pv.book.noEdge)}</div>
            )}
            {pv.book.problems.length > 0 && (
              <div className="bg-red-50 text-red-700 rounded-lg p-3 max-h-40 overflow-auto">
                <div className="font-medium">{t("wvi.problems")} {pv.book.problems.length}</div>
                {pv.book.problems.slice(0, 50).map((x) => (
                  <div key={x.line}>{t("wvi.line")} {x.line}: {t(`wvi.bad.${x.code}`)} {x.value && `(${x.value})`}</div>
                ))}
              </div>
            )}
          </>
        )}

        {err && <div className="bg-red-50 text-red-700 rounded-lg p-3">{err}</div>}
        {saved && <div className="bg-emerald-50 text-emerald-800 rounded-lg p-3 font-medium">{t("wvi.saved")}</div>}

        <div className="flex gap-2">
          <button onClick={onClose} disabled={busy === "save"} className="flex-1 py-2.5 border border-slate-300 rounded-lg font-medium disabled:opacity-60">
            {t(saved ? "wvi.close" : "common.cancel")}
          </button>
          {pv && !saved && (
            <button
              onClick={save} disabled={!!busy || !writes}
              className="flex-1 py-2.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white rounded-lg font-medium flex items-center justify-center gap-2"
            >
              {busy === "save" && <Loader2 size={16} className="animate-spin" />}
              {writes ? t("wvi.save") : t("wvi.nothing")}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
