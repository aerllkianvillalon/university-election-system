// Pure helpers for the turnout panels (kept apart from the page so they can be tested).
export const HOUR = 3_600_000;
export const pctOf = (g: { voted: number; eligible: number }): number => (g.eligible ? Math.round((g.voted / g.eligible) * 100) : 0);

/** One bar per hour from the first hour that matters until now (or the close), empty hours included so gaps are visible. */
export function hoursFor(details: { hour: string; online: number; lab: number }[], opensAt: string | null, closesAt: string | null, now = Date.now()): { t: number; online: number; lab: number }[] {
  if (!details.length) return [];
  const floor = (t: number) => Math.floor(t / HOUR) * HOUR, by = new Map(details.map((h) => [floor(Date.parse(h.hour)), h]));
  const first = Math.min(...by.keys()), last = Math.max(...by.keys());
  const start = opensAt && floor(Date.parse(opensAt)) <= first ? floor(Date.parse(opensAt)) : first;
  const end = Math.max(last, Math.min(floor(now), closesAt ? floor(Date.parse(closesAt)) : floor(now)));
  const out: { t: number; online: number; lab: number }[] = [];
  for (let t = Math.max(start, end - 167 * HOUR); t <= end; t += HOUR) { const h = by.get(t); out.push({ t, online: h?.online ?? 0, lab: h?.lab ?? 0 }); }
  return out;
}

