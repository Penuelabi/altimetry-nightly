import { useEffect, useMemo, useState } from 'react';
import { SEASON, countiesOf, listPayams, payamAt, payamsOf, statesList, type SharedCounty } from '@abuk/core';
import { api, explain } from '../api';
import { openSpecies } from '../store';
import { usePlace } from '../net';
import { Field } from '../ui';
import { PayamCard } from './PayamCard';

// Crop calendar from the FEWS NET livelihood-zone calendars (shared with the GEE map), for the place the phone is in
// or any state / county / payam picked here. Cells are half-months; each crop row shows its stages.

interface Sel { state: string; county: string; payam: string }
type Cell = [number, number, string];                 // [month 0-11, half 1|2, stage or '']
interface ZoneCal { months: string[]; zone: string; name: string; seasonal: Record<string, Cell[]> }

const MONTHS = 'JFMAMJJASOND'.split('');
const COLS = '104px repeat(24,1fr)';
const STAGE: Record<string, { label: string; color: string }> = {
  'Land prep': { label: 'Land preparation', color: '#c49a6c' },
  'Sowing': { label: 'Sowing', color: '#7bc96f' },
  'Weeding': { label: 'Weeding', color: '#3b8f3b' },
  'Green Cons.': { label: 'Green harvest (eaten fresh)', color: '#b5d96b' },
  'Harvest/Thresh.': { label: 'Harvest and threshing', color: '#e0a800' }
};
const EVENT_COLOR = '#9ecae1';

// Saved copy on the phone, so the calendar opens without signal once it has been seen.
function useCached<T>(key: string | null, path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!key || !path) { setData(null); setErr(''); return; }
    let live = true;
    setErr('');
    try { const c = localStorage.getItem(key); setData(c ? JSON.parse(c) as T : null); } catch { setData(null); }
    api<T>(path)
      .then(x => { if (!live) return; setData(x); try { localStorage.setItem(key, JSON.stringify(x)); } catch { /* storage full or off */ } })
      .catch(e => { if (live) setErr(explain(e)); });
    return () => { live = false; };
  }, [key, path]);
  return { data, err };
}

function CalendarGrid({ cal }: { cal: ZoneCal }) {
  const now = new Date(), col = now.getMonth() * 2 + (now.getDate() > 15 ? 1 : 0);
  const rows = Object.entries(cal.seasonal);
  const crops = rows.filter(([, cells]) => cells.some(c => STAGE[c[2]])).sort((a, b) => a[0].localeCompare(b[0]));
  const rank = (n: string) => (n === 'Rainy season' ? -2 : n === 'Lean season' ? -1 : 0);
  const events = rows.filter(([, cells]) => !cells.some(c => STAGE[c[2]])).sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]));
  const used = Object.keys(STAGE).filter(k => crops.some(([, cells]) => cells.some(c => c[2] === k)));

  const line = (name: string, cells: Cell[], crop: boolean) => (
    <div key={name} style={{ display: 'grid', gridTemplateColumns: COLS, alignItems: 'center', minHeight: 26, borderBottom: '1px solid var(--color-divider)' }}>
      <span style={{ fontSize: 12, gridColumn: '1 / 2', gridRow: 1, paddingRight: 4 }}>{name}</span>
      {cells.map(([m, h, st], i) => (
        <span key={i} title={`${MONTHS[m]} ${h === 1 ? '1st' : '2nd'} half: ${STAGE[st]?.label ?? (crop ? 'growing' : name)}`}
          style={{ gridRow: 1, gridColumn: `${m * 2 + h + 1} / ${m * 2 + h + 2}`, height: 12, background: STAGE[st]?.color ?? (crop ? 'var(--color-accent-200)' : EVENT_COLOR) }} />
      ))}
      <span style={{ gridRow: 1, gridColumn: `${col + 2} / ${col + 3}`, justifySelf: 'center', width: 0, height: '100%', borderLeft: '1px dashed #b30000' }} />
    </div>
  );

  return (
    <div>
      <div className="num" style={{ display: 'grid', gridTemplateColumns: COLS, fontSize: 9.5, textAlign: 'center', borderBottom: '1px solid var(--color-divider)', padding: '4px 0' }}>
        <span />
        {MONTHS.map((l, i) => <span key={i} style={{ gridColumn: `${i * 2 + 2} / ${i * 2 + 4}`, color: i === now.getMonth() ? '#b30000' : 'var(--color-neutral-700)', fontWeight: i === now.getMonth() ? 700 : 400 }}>{l}</span>)}
      </div>
      <div className="kick sm" style={{ padding: '8px 0 4px' }}>Crops</div>
      {crops.length ? crops.map(([n, c]) => line(n, c, true)) : <p className="sub">No crop rows in this zone's calendar.</p>}
      {events.length > 0 && <div className="kick sm" style={{ padding: '12px 0 4px' }}>Season and livelihood</div>}
      {events.map(([n, c]) => line(n, c, false))}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 14px', fontSize: 11, color: 'var(--color-neutral-700)', padding: '8px 0 0' }}>
        {used.map(k => <span key={k} style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span style={{ width: 14, height: 9, background: STAGE[k].color, borderRadius: 2 }} />{STAGE[k].label}</span>)}
        <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span style={{ width: 14, height: 9, background: EVENT_COLOR, borderRadius: 2 }} />season or event</span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span style={{ width: 0, height: 10, borderLeft: '1px dashed #b30000' }} />today</span>
      </div>
    </div>
  );
}

// The Abuk farm plan from the app design (ridge / slope / basin). Not FEWS NET; kept for the Abuk site.
function FarmPlan() {
  const m = new Date().getMonth();
  const C = '92px repeat(12,1fr)';
  return (
    <details style={{ marginTop: 6 }}>
      <summary className="kick sm" style={{ cursor: 'pointer', padding: '6px 0' }}>Abuk farm plan (design, not FEWS NET)</summary>
      {SEASON.map(g => (
        <div key={g.zone}>
          <div className="kick sm" style={{ padding: '8px 0 4px', borderBottom: '1px solid var(--color-divider)' }}>{g.zone}</div>
          {g.rows.map(([name, key, bars]) => (
            <button key={key} className="hov" onClick={() => openSpecies(key)} style={{ width: '100%', display: 'grid', gridTemplateColumns: C, alignItems: 'center', minHeight: 30, borderBottom: '1px solid var(--color-divider)', background: 'none', textAlign: 'left', padding: 0 }}>
              <span style={{ fontSize: 12, gridColumn: '1 / 2', gridRow: 1 }}>{name}</span>
              {bars.map(([a, b, k], i) => <span key={i} style={{ gridRow: 1, gridColumn: `${a + 2} / ${b + 3}`, height: 12, border: '1px solid var(--color-accent)', borderRadius: 2, background: k === 'h' ? 'var(--color-accent-200)' : 'transparent' }} />)}
              <span style={{ gridRow: 1, gridColumn: `${m + 2} / ${m + 3}`, justifySelf: 'center', width: 0, height: '100%', borderLeft: '1px dashed var(--color-accent-700)' }} />
            </button>
          ))}
        </div>
      ))}
    </details>
  );
}

export function Season() {
  const place = usePlace();
  const gps = useMemo(() => payamAt(place.lat, place.lon), [place.lat, place.lon]);
  // null = follow the phone's GPS; picking a state, county and payam looks at that place instead.
  const [pick, setPick] = useState<Sel | null>(null);
  const sel: Sel = pick ?? { state: gps?.state ?? place.state, county: gps?.county ?? place.county, payam: gps?.payam ?? place.payam };
  const away = !!pick;
  const states = statesList(), counties = sel.state ? countiesOf(sel.state) : [], payams = sel.state && sel.county ? payamsOf(sel.state, sel.county) : [];
  const pcode = useMemo(() => listPayams().find(x => x.state === sel.state && x.county === sel.county && x.payam === sel.payam)?.pcode ?? '', [sel.state, sel.county, sel.payam]);

  const county = useCached<{ county: SharedCounty }>(sel.county ? `abuk.shared.county.${sel.county}` : null,
    sel.county ? `/api/shared/county?name=${encodeURIComponent(sel.county)}` : null);
  const zones = county.data?.county.zones ?? [];
  const [zonePick, setZonePick] = useState('');
  useEffect(() => setZonePick(''), [sel.county]);
  const zone = zonePick || county.data?.county.primary_zone || '';
  const cal = useCached<ZoneCal>(zone ? `abuk.shared.cal.${zone}` : null, zone ? `/api/shared/calendar?zone=${zone}` : null);

  return (
    <div className="pad g12" style={{ padding: '16px 14px 24px' }}>
      <div className="box col g8" style={{ padding: '10px 14px' }}>
        <div className="between">
          <span className="kick sm">{away ? 'Place you are looking at' : 'Payam at your GPS position'}</span>
          {away && <button className="btn plain sm" onClick={() => setPick(null)}>Back to my position</button>}
        </div>
        <div className="head" style={{ fontSize: 22 }}>{sel.payam || (sel.county ? `${sel.county} county` : sel.state) || 'Choose a place'}</div>
        <div className="grid2">
          <Field label="State">
            <select className="input" value={sel.state} onChange={e => setPick({ state: e.target.value, county: '', payam: '' })}>
              <option value="">Choose</option>{states.map(x => <option key={x}>{x}</option>)}
            </select>
          </Field>
          <Field label="County">
            <select className="input" value={sel.county} disabled={!sel.state} onChange={e => setPick({ ...sel, county: e.target.value, payam: '' })}>
              <option value="">Choose</option>{counties.map(x => <option key={x}>{x}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Payam">
          <select className="input" value={sel.payam} disabled={!sel.county} onChange={e => setPick({ ...sel, payam: e.target.value })}>
            <option value="">Whole county</option>{payams.map(x => <option key={x}>{x}</option>)}
          </select>
        </Field>
      </div>

      {sel.county && <PayamCard sel={{ county: sel.county, payam: sel.payam, pcode }} />}

      <div>
        <div className="kick sm" style={{ padding: '4px 0' }}>FEWS NET crop calendar</div>
        {!sel.county && <p className="sub">Choose a state and county.</p>}
        {sel.county && !county.data && <p className="sub">{county.err ? `Calendar not available: ${county.err}` : 'Loading…'}</p>}
        {county.data && !zone && <p className="sub">{sel.county} has no FEWS NET livelihood zone, so there is no calendar.</p>}
        {zones.length > 1 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '4px 0 8px' }}>
            {zones.map(z => (
              <button key={z.code} className={`btn sm${z.code === zone ? '' : ' plain'}`} onClick={() => setZonePick(z.code)}>
                {z.code} · {Math.round(z.share * 100)}%
              </button>
            ))}
          </div>
        )}
        {zone && cal.data && (
          <>
            <p className="body" style={{ fontSize: 13, margin: '2px 0 8px' }}>
              {sel.county}{zones.length > 1 ? ` (${Math.round((zones.find(z => z.code === zone)?.share ?? 0) * 100)}% of the county)` : ''} is in
              livelihood zone <strong style={{ fontWeight: 600 }}>{zone} {cal.data.name}</strong>. These are the zone's typical months, not a forecast:
              when the rains come early or late, so does the work.
            </p>
            <CalendarGrid cal={cal.data} />
          </>
        )}
        {zone && !cal.data && <p className="sub">{cal.err ? `Calendar not available: ${cal.err}` : 'Loading…'}</p>}
        <p style={{ fontSize: 10.5, color: 'var(--color-neutral-700)', margin: '8px 0 0' }}>
          Source: FEWS NET livelihood zone calendars (zone level, half-month steps). The same calendar is on the GEE map.
        </p>
      </div>

      <FarmPlan />
    </div>
  );
}
