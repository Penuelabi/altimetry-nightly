// Types for the shared county data (CDRD, 79 counties) built by the altimetry-nightly repository
// (shared/county_cdrd.json, shared/crop_calendar_by_zone.json, shared/nbs_practices.json).
// The GEE app reads the same files, so county risk, crop calendar and practice advice agree in both apps.
export interface SharedZone { code: string; name: string; share: number }
export interface SharedGauge { uid: string; name: string; relation: string; confidence: string; km: number }
export interface SharedCounty {
  county: string; state: string; pcode: string; population: number;
  risk_rank: number; risk_score: number; risk_class: string;
  hazard: number | null; exposure: number | null; vulnerability: number | null; lack_of_coping: number | null;
  ipc_phase: number | null;
  zones: SharedZone[]; primary_zone: string; hazards: string[];
  nbs: string[];                 // Abuk practice ids (PRACTICES in practice.ts)
  nbs_text: string; lean_season: string; flood_pattern: string;
  now: string[];                 // farming stages the zone calendar shows this month
  gauges: SharedGauge[];
  rain_30d_pct_normal?: number | null; dry_pentads_running?: number; rain_newest_pentad_end?: string;
}
export interface SharedCalendar { months: string[]; zones: Record<string, { name: string; seasonal: Record<string, [number, number, string][]>; consumption: Record<string, [number, number, string][]> }> }
export interface SharedNbs { gcf_result_areas: Record<string, string>; hazards: Record<string, { label: string; note: string; practices: { id: string; label: string; months: number[]; gcf: string[] }[] }> }

// The shared practice ids that the Abuk Guide knows, in the county's order; ids the app does not have are dropped.
export function countyPractices(c: Pick<SharedCounty, 'nbs'>, known: { id: string }[]): string[] {
  const have = new Set(known.map(k => k.id));
  return c.nbs.filter(id => have.has(id));
}
