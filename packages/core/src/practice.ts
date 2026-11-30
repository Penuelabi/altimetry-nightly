// Monitoring the field practices in the Guide's Farming tab: what was done, where, by whom, and how much.
// A practice record is one visit that adopts, repeats or tests one practice on one plot. It carries a GPS
// stamp (a point, or a walked line for stone lines, swales, fences and fire breaks), photos, and for the
// tests in the manual the numbers that give the verdict (germination %, W-walk damage count, salt test).
import type { AdminLoc, AutoTask, Register } from './farm';
import { haversineKm, plotForGps, type LatLon } from './geo';

export type PracticeGeo = 'point' | 'line' | 'none';
export type PracticeGroup = 'seed' | 'soil' | 'water' | 'trees' | 'crop' | 'harvest' | 'garden';
export type PracticeTest = 'germination' | 'wwalk' | 'salt' | 'moisture';
export interface PracticeDef {
  id: string; group: PracticeGroup; label: string; geo: PracticeGeo;
  unit: string; qtyLabel: string;        // what the number means (empty: no number needed)
  adopt: boolean;                         // counts as an adopted practice (a comparison reading does not)
  test?: PracticeTest;
  months?: number[]; reminder?: string;   // months (0 = January) when it is due, and the reminder text
  guide: string;                          // Guide > Farming topic that explains it
}

export const PRACTICE_GROUPS: Record<PracticeGroup, string> = { seed: 'Seed', soil: 'Soil and fertility', water: 'Catching water', trees: 'Trees and fire', crop: 'Crop care', harvest: 'After harvest', garden: 'Small gardens' };
const DRY = [11, 0, 1, 2];

export const PRACTICES: PracticeDef[] = [
  { id: 'germ-test', group: 'seed', label: 'Germination test', geo: 'none', unit: 'of 100', qtyLabel: 'Seeds sprouted out of 100', adopt: true, test: 'germination', months: [3, 4], reminder: 'Test germination of your seed two weeks before planting', guide: 'f-seed' },
  { id: 'seed-saved', group: 'seed', label: 'Seed selected, dried and stored apart', geo: 'none', unit: '', qtyLabel: '', adopt: true, guide: 'f-seed' },
  { id: 'compost', group: 'soil', label: 'Compost or manure applied', geo: 'point', unit: 'heaps or holes', qtyLabel: 'Heaps made or planting holes manured', adopt: true, guide: 'f-compost' },
  { id: 'mulch', group: 'soil', label: 'Mulch on the soil', geo: 'none', unit: '% covered', qtyLabel: 'Share of the soil covered (%)', adopt: true, guide: 'f-basins' },
  { id: 'basins', group: 'soil', label: 'Planting basins dug', geo: 'point', unit: 'basins', qtyLabel: 'Basins dug', adopt: true, months: DRY, reminder: 'Dig planting basins in the dry season, when labour is free', guide: 'f-basins' },
  { id: 'raised-beds', group: 'soil', label: 'Raised beds and drains', geo: 'point', unit: 'beds', qtyLabel: 'Beds made', adopt: true, guide: 'f-gully' },
  { id: 'half-moons', group: 'water', label: 'Half-moons', geo: 'point', unit: 'half-moons', qtyLabel: 'Half-moons built', adopt: true, months: DRY, reminder: 'Build half-moons, zai pits and stone lines in the dry season', guide: 'f-contour' },
  { id: 'zai', group: 'water', label: 'Zai pits', geo: 'point', unit: 'pits', qtyLabel: 'Pits dug', adopt: true, guide: 'f-contour' },
  { id: 'stone-line', group: 'water', label: 'Stone line on the contour', geo: 'line', unit: 'm', qtyLabel: 'Length built (m)', adopt: true, guide: 'f-contour' },
  { id: 'swale', group: 'water', label: 'Swale', geo: 'line', unit: 'm', qtyLabel: 'Length dug (m)', adopt: true, guide: 'f-contour' },
  { id: 'check-dams', group: 'water', label: 'Gully check dams', geo: 'point', unit: 'dams', qtyLabel: 'Check dams built', adopt: true, guide: 'f-gully' },
  { id: 'trees-planted', group: 'trees', label: 'Trees planted', geo: 'point', unit: 'trees', qtyLabel: 'Trees planted', adopt: true, months: [4, 5, 6], reminder: 'Plant tree seedlings with the rains', guide: 'f-trees' },
  { id: 'fmnr', group: 'trees', label: 'Tree stumps protected and pruned (FMNR)', geo: 'point', unit: 'stumps', qtyLabel: 'Stumps protected', adopt: true, guide: 'f-agro' },
  { id: 'live-fence', group: 'trees', label: 'Live fence', geo: 'line', unit: 'm', qtyLabel: 'Length planted (m)', adopt: true, guide: 'f-agro' },
  { id: 'fire-break', group: 'trees', label: 'Fire break cleared', geo: 'line', unit: 'm', qtyLabel: 'Length cleared (m)', adopt: true, months: [9, 10, 11], reminder: 'Clear fire breaks around fields, stores and trees before the dry season', guide: 'f-trees' },
  { id: 'weeding', group: 'crop', label: 'Early weeding', geo: 'none', unit: '', qtyLabel: '', adopt: true, guide: 'f-weeds' },
  { id: 'w-walk', group: 'crop', label: 'Weekly W-walk pest count', geo: 'none', unit: 'of 50', qtyLabel: 'Plants damaged out of 50', adopt: true, test: 'wwalk', guide: 'f-pests' },
  { id: 'grain-dry', group: 'harvest', label: 'Grain dried to safe moisture', geo: 'none', unit: '%', qtyLabel: 'Moisture % if you measured it (optional)', adopt: true, test: 'salt', guide: 'f-postharvest' },
  { id: 'hermetic', group: 'harvest', label: 'Airtight (hermetic) storage', geo: 'none', unit: '', qtyLabel: '', adopt: true, guide: 'f-postharvest' },
  { id: 'small-garden', group: 'garden', label: 'Sack, keyhole or container garden', geo: 'point', unit: 'gardens', qtyLabel: 'Gardens made', adopt: true, guide: 'f-gardens' },
  { id: 'moisture-compare', group: 'soil', label: 'Soil moisture, basin plot against usual plot', geo: 'none', unit: '', qtyLabel: '', adopt: false, test: 'moisture', guide: 'f-basins' }
];
export const practiceById = (id: string) => PRACTICES.find(p => p.id === id);

export type PracticeWhere = 'inside' | 'outside' | 'unmapped' | 'nogps';
export interface Gps { lat: number; lon: number; acc: number }
export interface PracticeRecord {
  id: string; plotId: string; practice: string; date: string; at: string; by: string;
  memberId?: string;               // the household (group member) that did it
  qty: number | null; qty2?: number | null; result?: 'pass' | 'fail' | '';
  gps?: Gps | null; where?: PracticeWhere;
  line?: LatLon[]; lengthM?: number | null;   // a walked line, for line practices
  photos: string[]; retakeOf?: string;        // retakeOf: the earlier record whose spot this photo repeats
  note: string; admin?: AdminLoc;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
// What is missing before a practice record can be saved; '' when complete.
export function practiceError(r: PracticeRecord): string {
  const d = practiceById(r.practice);
  if (!r.plotId) return 'Choose the plot.';
  if (!d) return 'Choose the practice.';
  if (!DATE.test(r.date)) return 'Enter the date.';
  if (d.geo === 'line') { if (!r.line || r.line.length < 2 || !(r.lengthM && r.lengthM > 0)) return 'Walk the line with GPS first (at least two points).'; }
  else if (d.geo === 'point' && !(r.qty != null && r.qty > 0)) return `Enter the number: ${d.qtyLabel.toLowerCase()}.`;
  if (d.test === 'germination' && !(r.qty != null && r.qty >= 0 && r.qty <= 100)) return 'Enter how many of the 100 seeds sprouted (0 to 100).';
  if (d.test === 'wwalk' && !(r.qty != null && r.qty >= 0 && r.qty <= 50)) return 'Enter how many of the 50 plants were damaged (0 to 50).';
  if (d.test === 'salt' && r.result !== 'pass' && r.result !== 'fail') return 'Say whether the salt test passed or failed.';
  if (d.test === 'moisture' && ![r.qty, r.qty2].every(v => v != null && v >= 1 && v <= 5)) return 'Rate the soil moisture of both plots from 1 (dry) to 5 (wet).';
  if (d.id === 'mulch' && !(r.qty != null && r.qty >= 0 && r.qty <= 100)) return 'Enter the share of the soil covered, 0 to 100.';
  return '';
}

// ---- GPS ----
export const distM = (a: LatLon, b: LatLon) => haversineKm(a, b) * 1000;
export function lineLengthM(pts: LatLon[]): number {
  let m = 0;
  for (let i = 1; i < pts.length; i++) m += distM(pts[i - 1], pts[i]);
  return Math.round(m);
}
// Adds a walked GPS point unless the fix is poor (accuracy worse than maxAcc) or the walker has not moved minM metres.
export function addTrackPoint(pts: LatLon[], p: Gps, minM = 3, maxAcc = 25): LatLon[] {
  if (p.acc > maxAcc) return pts;
  const last = pts[pts.length - 1];
  if (last && distM(last, p) < minM) return pts;
  return [...pts, { lat: p.lat, lon: p.lon }];
}
// Is the phone at the plot? 'unmapped' when the plot has no boundary yet; 'nogps' without a fix.
export function whereAt(fix: LatLon | null | undefined, plot?: { id: string; code: string; boundary: LatLon[] }): PracticeWhere {
  if (!fix) return 'nogps';
  if (!plot || plot.boundary.length < 3) return 'unmapped';
  const m = plotForGps(fix, [plot]);
  return m?.inside ? 'inside' : 'outside';
}
export const WHERE_TEXT: Record<PracticeWhere, string> = { inside: 'at the plot', outside: 'outside the plot boundary', unmapped: 'plot boundary not mapped yet', nogps: 'no GPS fix' };
// A photo repeated from the same spot: how far the phone is from where the first one was taken.
export const spotHint = (now: LatLon | null, first: LatLon | null | undefined): string => {
  if (!first) return 'The first photo has no saved spot.';
  if (!now) return 'Waiting for GPS.';
  const m = Math.round(distM(now, first));
  return m <= 5 ? 'You are on the spot (within 5 m).' : `Walk ${m} m to the spot of the first photo.`;
};

// ---- tests from the manual ----
export function testVerdict(test: PracticeTest, r: Pick<PracticeRecord, 'qty' | 'qty2' | 'result'>): { ok: boolean; text: string } {
  if (test === 'germination') {
    const q = r.qty ?? 0;
    return q >= 80 ? { ok: true, text: 'Good seed: plant it.' } : q >= 60 ? { ok: false, text: 'Fair seed: sow more seeds per hole.' } : { ok: false, text: 'Poor seed: do not use it.' };
  }
  if (test === 'wwalk') {
    const q = r.qty ?? 0;
    return q > 10 ? { ok: false, text: `${Math.round(q / 50 * 100)}% damaged: act now.` } : { ok: true, text: `${Math.round(q / 50 * 100)}% damaged: under the 20% limit, keep watching.` };
  }
  if (test === 'salt') return r.result === 'pass' ? { ok: true, text: 'Dry enough to store.' } : { ok: false, text: 'Too wet: dry it more before storing.' };
  const d = (r.qty ?? 0) - (r.qty2 ?? 0);
  return d > 0 ? { ok: true, text: `The basin plot held more moisture (+${d} on the 1 to 5 scale).` } : d < 0 ? { ok: false, text: `The usual plot held more moisture (${d}).` } : { ok: false, text: 'No difference in moisture yet.' };
}

// ---- what a plot has adopted ----
export const practicesOf = (reg: Register, plotId: string) => (reg.practices ?? []).filter(r => r.plotId === plotId);
// The newest record of each practice on a plot.
export function latestByPractice(reg: Register, plotId: string): Map<string, PracticeRecord> {
  const m = new Map<string, PracticeRecord>();
  for (const r of practicesOf(reg, plotId)) { const c = m.get(r.practice); if (!c || r.at > c.at) m.set(r.practice, r); }
  return m;
}
export const adoptedOnPlot = (reg: Register, plotId: string): string[] =>
  [...new Set(practicesOf(reg, plotId).filter(r => practiceById(r.practice)?.adopt).map(r => r.practice))];

export interface AdoptCount { members: number; adopters: number }
export interface AdoptionRow { groupId: string; name: string; all: AdoptCount; women: AdoptCount; men: AdoptCount; youth: AdoptCount; unknown: AdoptCount }
const blank = (): AdoptCount => ({ members: 0, adopters: 0 });
// Households (group members) using at least `min` different practices, split by the person's sex and youth flag.
export function adoption(reg: Register, min = 2): AdoptionRow[] {
  const per = new Map<string, Set<string>>();
  for (const r of reg.practices ?? []) {
    if (!r.memberId || !practiceById(r.practice)?.adopt) continue;
    (per.get(r.memberId) ?? per.set(r.memberId, new Set()).get(r.memberId)!).add(r.practice);
  }
  return reg.groups.map(g => {
    const row: AdoptionRow = { groupId: g.id, name: g.name, all: blank(), women: blank(), men: blank(), youth: blank(), unknown: blank() };
    for (const m of g.members) {
      const p = (reg.people ?? []).find(x => x.id === m.personId);
      const yes = (per.get(m.id)?.size ?? 0) >= min;
      const bump = (c: AdoptCount) => { c.members++; if (yes) c.adopters++; };
      bump(row.all);
      bump(p?.sex === 'female' ? row.women : p?.sex === 'male' ? row.men : row.unknown);
      if (p?.youth) bump(row.youth);
    }
    return row;
  });
}
export const adoptionPct = (c: AdoptCount) => (c.members ? Math.round(c.adopters / c.members * 100) : null);
export function adoptionCsv(rows: AdoptionRow[]): string {
  const cell = (c: AdoptCount) => `${c.adopters}/${c.members}`;
  return [['group', 'households', 'using 2+ practices', 'women', 'men', 'youth', 'sex not recorded'].join(','), ...rows.map(r => [`"${r.name.replace(/"/g, '""')}"`, r.all.members, r.all.adopters, cell(r.women), cell(r.men), cell(r.youth), cell(r.unknown)].join(','))].join('\n');
}

// Plots that adopted `min` or more practices against the rest: average crop condition (1 to 5) and kg per hectare harvested.
export interface CompareSide { plots: number; cond: number | null; kgHa: number | null }
export function compareAdopters(reg: Register, checks: { plot: string; cond: number }[], harvests: { plot: string; kg: number }[], min = 2): { adopters: CompareSide; others: CompareSide } {
  const side = (plots: Register['plots']): CompareSide => {
    const codes = new Set(plots.map(p => p.code));
    const cs = checks.filter(c => codes.has(c.plot));
    const withArea = plots.filter(p => p.areaHa);
    const ha = withArea.reduce((n, p) => n + (p.areaHa ?? 0), 0);
    const kg = harvests.filter(h => withArea.some(p => p.code === h.plot)).reduce((n, h) => n + h.kg, 0);
    return { plots: plots.length, cond: cs.length ? Math.round(cs.reduce((n, c) => n + c.cond, 0) / cs.length * 10) / 10 : null, kgHa: ha > 0 && kg > 0 ? Math.round(kg / ha) : null };
  };
  const yes = reg.plots.filter(p => adoptedOnPlot(reg, p.id).length >= min);
  return { adopters: side(yes), others: side(reg.plots.filter(p => !yes.includes(p))) };
}

// ---- reminders ----
const DAY = 864e5;
// Plots that have crop checks but no W-walk in the last `days` days.
export function wwalkOverdue(reg: Register, checkedPlots: string[], now: Date, days = 14): { plot: string; since: number | null }[] {
  const last = new Map<string, number>();
  for (const r of reg.practices ?? []) if (r.practice === 'w-walk') { const t = Date.parse(r.at); const p = reg.plots.find(x => x.id === r.plotId)?.code ?? r.plotId; if (!last.has(p) || t > last.get(p)!) last.set(p, t); }
  return [...new Set(checkedPlots)].map(plot => { const t = last.get(plot); return { plot, since: t == null ? null : Math.floor((now.getTime() - t) / DAY) }; }).filter(x => x.since == null || x.since >= days);
}
// Seasonal jobs from the manual that fall in this month and have not been recorded on any plot in the last 90 days.
export function seasonalReminders(reg: Register, now: Date): AutoTask[] {
  const recent = new Set((reg.practices ?? []).filter(r => now.getTime() - Date.parse(r.at) < 90 * DAY).map(r => r.practice));
  return PRACTICES.filter(p => p.reminder && p.months?.includes(now.getMonth()) && !recent.has(p.id))
    .map(p => ({ id: `auto-prac-${p.id}`, title: p.reminder!, zone: 'All', why: 'no record of it on any plot in the last 3 months' }));
}
