import { useEffect, useState } from 'react';
import { PRACTICES, countyPractices, whereIs, type SharedCounty, type SharedPayam } from '@abuk/core';
import { api, explain } from '../api';
import { usePlace } from '../net';

interface Reply { payam: SharedPayam | null; county: SharedCounty | null; generated: string }
const KEY = (p: string) => `abuk.shared.payam.${p}`;
// -1 in the exposure data means "too many to count"; show it as unknown, not as a number.
const day = (iso: string | null | undefined) => (iso ? new Date(iso.slice(0, 10)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '—');
const n0 = (v: number | null | undefined) => (v == null || v < 0 ? '—' : String(Math.round(v)));

// What the shared county/payam data says about the payam the phone is in: flood rank, rain against normal,
// dry spell, vegetation condition, what is at risk, and the practices to promote. Same files as the GEE map.
export function PayamCard({ sel }: { sel?: { county: string; payam: string; pcode?: string } } = {}) {
  const gps = usePlace();
  const place = sel ? { ...gps, county: sel.county, payam: sel.payam } : gps;
  const code = sel ? (sel.pcode ?? '') : (whereIs(gps.lat, gps.lon)?.pcode ?? '');
  const [r, setR] = useState<Reply | null>(null);
  const [err, setErr] = useState('');
  const [cached, setCached] = useState(false);

  useEffect(() => {
    let live = true;
    setErr(''); setCached(false);
    try { const c = localStorage.getItem(KEY(`${place.county}.${place.payam}`)); setR(c ? JSON.parse(c) as Reply : null); } catch { setR(null); }
    // Whole county chosen (no payam): the county part only.
    const req = place.payam || code
      ? api<Reply>(`/api/shared/payam?county=${encodeURIComponent(place.county)}&payam=${encodeURIComponent(place.payam)}&pcode=${encodeURIComponent(code)}`)
      : api<{ county: SharedCounty; generated: string }>(`/api/shared/county?name=${encodeURIComponent(place.county)}`).then(x => ({ payam: null, county: x.county, generated: x.generated }));
    req
      .then(x => { if (!live) return; setR(x); try { localStorage.setItem(KEY(`${place.county}.${place.payam}`), JSON.stringify(x)); } catch { /* storage full or off */ } })
      .catch(e => { if (!live) return; setErr(explain(e)); setCached(true); });
    return () => { live = false; };
  }, [place.county, place.payam, code]);

  const box = { border: '1px solid var(--color-divider)', borderRadius: 10, padding: '10px 12px', margin: '0 0 4px 0' } as const;
  // Nothing to show yet (loading, offline with no saved copy, server not set up): stay out of the way.
  if (!r) return err ? null : <div style={box}><div className="kick sm">Shared risk data</div><p className="body" style={{ fontSize: 12.5, margin: '6px 0 0' }}>Loading…</p></div>;

  const p = r.payam, c = r.county;
  if (!p && !c) return null;
  const dry = p?.dry_pentads_running ?? 0;
  const practices = c ? countyPractices(c, PRACTICES).map(id => PRACTICES.find(x => x.id === id)?.label).filter(Boolean) : [];
  const row = (k: string, v: string) => <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, padding: '2px 0' }}><span style={{ color: 'var(--color-neutral-700)' }}>{k}</span><span className="num">{v}</span></div>;
  return (
    <div style={box}>
      <div className="kick sm">{p ? `${p.payam}, ${p.county}` : `${c?.county} county`} · shared risk data</div>
      {!p && place.payam && <p className="body" style={{ fontSize: 12, margin: '6px 0 0' }}>No payam-level figures for {place.payam}; showing the county.</p>}
      {p && <>
      {p.flood_hotspot && <p className="body" style={{ fontSize: 12.5, margin: '6px 0 2px', fontWeight: 600 }}>Flood hotspot: among the fifth of payams that flood most often.</p>}
      {p.flood_freq != null && row('Floods in a typical year', `${Math.round(100 * p.flood_freq)}% of the payam`)}
      {p.flooded_now_share != null && row('Flooded this season', `${Math.round(100 * p.flooded_now_share)}% of the payam`)}
      {row('Flood rank among 512 payams (100 = most often)', n0(p.flood_risk_pctile))}
      {row('On flood-prone land: schools / health / buildings', `${n0(p.schools_at_risk)} / ${n0(p.health_at_risk)} / ${n0(p.buildings_at_risk)}`)}
      {row(`Rain ${p.rain_30d_start ? `${day(p.rain_30d_start)}–${day(p.rain_newest_pentad_end)}` : 'last 30 days'}`, p.rain_30d_mm == null ? '—' : `${n0(p.rain_30d_mm)} mm${p.rain_30d_pct_normal == null ? ' (normal near zero)' : ` (${n0(p.rain_30d_pct_normal)}% of normal)`}`)}
      {row('Dry pentads in a row', p.rainy_season_now === false ? 'dry season, not counted' : dry ? `${dry} (${dry * 5} days)` : 'none')}
      {p.vci_crop != null
        ? row(`Crop condition${p.vci_date ? `, ${day(p.vci_date)}` : ''} (0 worst – 100 best)`, n0(p.vci_crop))
        : row(`Vegetation${p.vci_date ? `, ${day(p.vci_date)}` : ''} (no cropland mapped)`, n0(p.vci))}
      {p.H_composite != null && (
        <div style={{ marginTop: 8 }}>
          <div className="kick sm" style={{ padding: '2px 0' }}>Climate hazards (CDRD screening)</div>
          {([['Drought and dry spells', p.H_drought], ['Flood and heavy rain', p.H_flood], ['Heat', p.H_heat], ['Fire', p.H_fire], ['Future drying (2041–2060)', p.H_future_drying]] as [string, number | null | undefined][]).map(([k, v]) => (
            <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, padding: '2px 0' }}>
              <span style={{ width: 150, color: 'var(--color-neutral-700)' }}>{k}</span>
              <span style={{ flex: 1, height: 8, background: 'var(--color-divider)', borderRadius: 4, overflow: 'hidden' }}>
                <span style={{ display: 'block', height: '100%', width: `${Math.round(100 * (v ?? 0))}%`, background: (v ?? 0) >= 0.65 ? '#b30000' : (v ?? 0) >= 0.35 ? '#e08a00' : '#4c9a2a' }} />
              </span>
              <span className="num" style={{ width: 30, textAlign: 'right' }}>{v == null ? '—' : (v as number).toFixed(2)}</span>
            </div>
          ))}
          {row('Overall climate risk', `${p.cdrd_risk_class ?? '—'}${p.cdrd_main_hazard ? ` · mainly ${p.cdrd_main_hazard}` : ''}`)}
          <div style={{ fontSize: 10, color: 'var(--color-neutral-700)' }}>0 = lowest, 1 = highest on the CDRD scales (1991–2025 records, CMIP6 for the future). Risk = hazard × exposure × vulnerability; vulnerability is {p.cdrd_v_source === 'default 0.5' ? 'a default until the survey' : 'the county score until the payam survey'}.</div>
        </div>
      )}
      </>}
      {c && row('County risk', `${c.risk_class} (rank ${c.risk_rank} of 79)`)}
      {c?.flood_type_label && row('Flood type now', c.flood_type_label)}
      {c && c.now.length > 0 && <p className="body" style={{ fontSize: 12, margin: '6px 0 0' }}>On the zone calendar now: {c.now.join(', ')}.</p>}
      {practices.length > 0 && <p className="body" style={{ fontSize: 12, margin: '6px 0 0' }}>Practices to promote here: {practices.join(', ')}. See Guide › Farming.</p>}
      <p style={{ fontSize: 10.5, color: 'var(--color-neutral-700)', margin: '6px 0 0' }}>
        {p ? `Rain to ${p.rain_newest_pentad_end ?? '—'} (${p.rain_source ?? '—'}); ` : ''}data built {r.generated}. Floods: Sentinel-1 radar, mid-September 2017–2025 and this season. Crop condition: MODIS, cropland from ESA WorldCover. Risk class, vulnerability and coping are the county's, not the payam's.
        {cached && err ? ` Offline: showing the last copy saved on this phone.` : ''}
      </p>
    </div>
  );
}
