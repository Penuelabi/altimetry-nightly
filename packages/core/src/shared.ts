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
  flood_type?: string; flood_type_note?: string; flood_type_label?: string; vci?: number | null;
}
export interface SharedCalendar { months: string[]; zones: Record<string, { name: string; seasonal: Record<string, [number, number, string][]>; consumption: Record<string, [number, number, string][]> }> }
export interface SharedNbs { gcf_result_areas: Record<string, string>; hazards: Record<string, { label: string; note: string; practices: { id: string; label: string; months: number[]; gcf: string[] }[] }> }

// The shared practice ids that the Abuk Guide knows, in the county's order; ids the app does not have are dropped.
export function countyPractices(c: Pick<SharedCounty, 'nbs'>, known: { id: string }[]): string[] {
  const have = new Set(known.map(k => k.id));
  return c.nbs.filter(id => have.has(id));
}

// One payam row of shared/payam_cdrd.csv. Hazard and exposure are the payam's own; the county_* fields are the county's.
export interface SharedPayam {
  county: string; state: string; payam: string; pcode: string;
  area_km2: number | null; flood_risk_share: number | null; flood_risk_pctile: number | null; flood_hotspot: boolean;
  schools_at_risk: number | null; health_at_risk: number | null; buildings_at_risk: number | null; roads_at_risk_km: number | null;
  vci: number | null; vci_date: string | null;
  // Added Dec 2026: flood frequency (share of the payam flooded in a typical year), share flooded this season,
  // vegetation condition on cropland only, cropland share, the 30-day rain window start and whether the rains are on.
  flood_freq?: number | null; flooded_now_share?: number | null; flood_rank_basis?: string;
  vci_crop?: number | null; crop_share?: number | null; rain_30d_start?: string | null; rainy_season_now?: boolean;
  // CDRD climate hazard screening (cdrd_hazard.py): hazard indices 0-1, risk and the main hazard.
  H_drought?: number | null; H_flood?: number | null; H_heat?: number | null; H_fire?: number | null; H_future_drying?: number | null;
  H_composite?: number | null; cdrd_risk?: number | null; cdrd_risk_class?: string | null; cdrd_main_hazard?: string | null; cdrd_v_source?: string | null;
  rain_30d_mm: number | null; rain_30d_pct_normal: number | null; rain_last_pentad_mm: number | null;
  dry_pentads_running: number | null; rain_newest_pentad_end: string | null; rain_source: string | null;
  county_risk_class: string | null; county_vulnerability: number | null; county_lack_of_coping: number | null;
  primary_zone: string | null; hazards: string[]; nbs: string[];
}

// Rows from the project's own guides that FEWS NET does not carry (shared/extra_calendar.json).
export interface ExtraSegment { months: number[]; stage: string; label: string }
export interface ExtraRow { row: string; kind: 'crop' | 'tree' | 'activity' | 'hazard'; site: string; counties: string[]; zones: string[]; note: string; source: string; source_ref: string; segments: ExtraSegment[] }
export interface CropRank { crop: string; pressure: number; threat: string; group: string; advice: string; source: string }
export interface ExtraCalendar { rule: string; rows: ExtraRow[]; climate_rank: Record<string, CropRank[]> }
