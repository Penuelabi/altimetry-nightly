// Shared county data from the altimetry-nightly repository (public raw files, or a token for a private repo).
// Cached for six hours; the last good copy is served if GitHub cannot be reached.
const BASE = () => (process.env.SHARED_DATA_BASE || 'https://raw.githubusercontent.com/Penuelabi/altimetry-nightly/main/shared').replace(/\/$/, '');
const TOKEN = () => (process.env.SHARED_DATA_TOKEN ?? '').trim();
const TTL_MS = 6 * 3600 * 1000;
const cache = new Map<string, { at: number; data: unknown }>();

export async function sharedFile<T>(name: 'county_cdrd.json' | 'crop_calendar_by_zone.json' | 'nbs_practices.json' | 'extra_calendar.json'): Promise<T> {
  const hit = cache.get(name);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data as T;
  try {
    const res = await fetch(`${BASE()}/${name}`, { headers: TOKEN() ? { authorization: `Bearer ${TOKEN()}` } : {} });
    if (!res.ok) throw new Error(`shared ${name} -> ${res.status}`);
    const data = await res.json();
    cache.set(name, { at: Date.now(), data });
    return data as T;
  } catch (e) {
    if (hit) return hit.data as T;
    throw e;
  }
}

// Minimal CSV reader (quoted fields, doubled quotes) for payam_cdrd.csv.
function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(f); f = ''; }
    else if (ch === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (ch !== '\r') f += ch;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}

const NUM = new Set(['area_km2', 'flood_risk_share', 'flood_risk_pctile', 'schools_at_risk', 'health_at_risk', 'buildings_at_risk', 'roads_at_risk_km', 'vci',
  'rain_30d_mm', 'rain_30d_pct_normal', 'rain_last_pentad_mm', 'dry_pentads_running', 'county_vulnerability', 'county_lack_of_coping',
  'flood_freq', 'flooded_now_share', 'vci_crop', 'crop_share',
  'H_drought', 'H_flood', 'H_heat', 'H_fire', 'H_future_drying', 'H_composite', 'cdrd_risk']);
const LIST = new Set(['hazards', 'nbs']);

export async function sharedPayams(): Promise<Record<string, unknown>[]> {
  const hit = cache.get('payam_cdrd.csv');
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data as Record<string, unknown>[];
  try {
    const res = await fetch(`${BASE()}/payam_cdrd.csv`, { headers: TOKEN() ? { authorization: `Bearer ${TOKEN()}` } : {} });
    if (!res.ok) throw new Error(`shared payam_cdrd.csv -> ${res.status}`);
    const [head, ...body] = parseCsv(await res.text());
    const data = body.filter(r => r.length === head.length).map(r => Object.fromEntries(head.map((k, i) => {
      const v = r[i];
      return [k, NUM.has(k) ? (v === '' ? null : Number(v)) : LIST.has(k) ? (v ? v.split(';') : []) : k === 'flood_hotspot' || k === 'rainy_season_now' ? v === 'True' : (v === '' ? null : v)];
    })));
    cache.set('payam_cdrd.csv', { at: Date.now(), data });
    return data;
  } catch (e) {
    if (hit) return hit.data as Record<string, unknown>[];
    throw e;
  }
}
