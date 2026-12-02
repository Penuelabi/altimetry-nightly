// Shared county data from the altimetry-nightly repository (public raw files, or a token for a private repo).
// Cached for six hours; the last good copy is served if GitHub cannot be reached.
const BASE = () => (process.env.SHARED_DATA_BASE || 'https://raw.githubusercontent.com/Penuelabi/altimetry-nightly/main/shared').replace(/\/$/, '');
const TOKEN = () => (process.env.SHARED_DATA_TOKEN ?? '').trim();
const TTL_MS = 6 * 3600 * 1000;
const cache = new Map<string, { at: number; data: unknown }>();

export async function sharedFile<T>(name: 'county_cdrd.json' | 'crop_calendar_by_zone.json' | 'nbs_practices.json'): Promise<T> {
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
