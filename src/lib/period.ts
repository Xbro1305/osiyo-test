// Date ranges for the weaving pages.
import { todayISO } from "./dates";

// `year` is the "this year" view: the same range, shown month by month.
export type Period = { from: string; to: string; year?: boolean };

const iso = (d: Date) => d.toISOString().slice(0, 10);

// The whole month that `date` falls in; the current month runs to today.
export function monthOf(date: string): Period {
  const from = date.slice(0, 8) + "01";
  if (from === todayISO().slice(0, 8) + "01") return { from, to: todayISO() };
  const d = new Date(from + "T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return { from, to: iso(d) };
}
export const today = (): Period => ({ from: todayISO(), to: todayISO() });
export const thisMonth = (): Period => monthOf(todayISO());
export function prevMonth(): Period {
  const d = new Date(todayISO().slice(0, 8) + "01T00:00:00Z");
  d.setUTCDate(0);
  return monthOf(iso(d));
}
export const thisYear = (): Period => ({
  from: todayISO().slice(0, 4) + "-01-01", to: todayISO(), year: true,
});
export const inPeriod = (p: Period, date: string) =>
  (!p.from || date >= p.from) && (!p.to || date <= p.to);
