import { useEffect, useMemo, useRef, useState } from 'react';
import {
  PRACTICES, PRACTICE_GROUPS, WHERE_TEXT, addTrackPoint, adoption, adoptionCsv, adoptionPct, compareAdopters, editAllowed, latestByPractice, lineLengthM, newId, plotForGps, plotLabel,
  practiceById, practiceError, spotHint, testVerdict, whereAt, wwalkOverdue, type LatLon, type PracticeDef, type PracticeGroup, type PracticeRecord, type Register
} from '@abuk/core';
import { farmChange, go, useApp } from '../store';
import { savePhoto, Photo } from '../photos';
import { GpsLine, PhotoPick, gpsStamp, useFix } from '../evidence';
import { Field, Seg } from '../ui';

type Tab = 'record' | 'plots' | 'adoption';
const isoToday = () => new Date().toISOString().slice(0, 10);
const GROUP_COLOR: Record<PracticeGroup, string> = { seed: '#b8a040', soil: '#8a5a2c', water: '#2f6fa8', trees: '#2f7d4f', crop: '#c03020', harvest: '#7a4fa0', garden: '#d27a1f' };

export function Practices() {
  const s = useApp();
  const role = s.session?.user.role ?? '';
  const [tab, setTab] = useState<Tab>('record');
  const tabs: [Tab, string][] = [['record', 'Record'], ['plots', 'Plots'], ...(editAllowed(role) ? [['adoption', 'Adoption'] as [Tab, string]] : [])];
  return (
    <div className="pad g14" style={{ paddingTop: 14 }}>
      <p className="body" style={{ fontSize: 13, color: 'var(--color-neutral-800)' }}>Record the farming practices from the Farming guide as they are done. Each record is stamped with GPS and the date, and keeps photos, so the cooperative can see what is being adopted and where.</p>
      <Seg items={tabs} value={tab} onPick={setTab} fontSize={13} />
      {tab === 'record' && <RecordTab />}
      {tab === 'plots' && <PlotsTab />}
      {tab === 'adoption' && <AdoptionTab />}
    </div>
  );
}

// ---- Record ----
function RecordTab() {
  const s = useApp();
  const reg = s.farm;
  const g = useFix();
  const me = s.session?.user.id ?? '';
  const [plotId, setPlotId] = useState(reg.plots[0]?.id ?? '');
  const [practiceId, setPracticeId] = useState('basins');
  const [memberId, setMemberId] = useState('');
  const [date, setDate] = useState(isoToday());
  const [qty, setQty] = useState('');
  const [qty2, setQty2] = useState('');
  const [result, setResult] = useState<'pass' | 'fail' | ''>('');
  const [note, setNote] = useState('');
  const [photos, setPhotos] = useState<Blob[]>([]);
  const [retakeOf, setRetakeOf] = useState('');
  const [line, setLine] = useState<LatLon[]>([]);
  const [walking, setWalking] = useState(false);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(false);
  const edited = useRef(false);
  const watch = useRef<number | null>(null);

  const def = practiceById(practiceId) as PracticeDef;
  const plot = reg.plots.find(p => p.id === plotId);
  const group = reg.groups.find(x => x.id === plot?.groupId);
  const where = whereAt(g.fix, plot);

  // Choose the plot the phone is standing in, unless the worker already picked one.
  useEffect(() => {
    if (!g.fix || edited.current) return;
    const m = plotForGps(g.fix, reg.plots);
    const p = m && reg.plots.find(x => x.code === m.code);
    if (p) setPlotId(p.id);
  }, [g.fix]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (watch.current != null) navigator.geolocation.clearWatch(watch.current); }, []);
  // Changing practice clears what belonged to the old one.
  useEffect(() => { setQty(''); setQty2(''); setResult(''); setLine([]); stopWalk(); setRetakeOf(''); }, [practiceId]); // eslint-disable-line react-hooks/exhaustive-deps

  const stopWalk = () => { if (watch.current != null) { navigator.geolocation.clearWatch(watch.current); watch.current = null; } setWalking(false); };
  const startWalk = () => {
    if (!navigator.geolocation) return setErr('This phone cannot give GPS.');
    setLine([]); setWalking(true); setErr('');
    watch.current = navigator.geolocation.watchPosition(
      p => setLine(l => addTrackPoint(l, { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy })),
      e => { setErr(e.message); stopWalk(); },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }
    );
  };
  const lengthM = lineLengthM(line);

  // Earlier records on this plot and practice that have a photo and a saved spot: the photo can be repeated from the same place.
  const earlier = useMemo(() => (reg.practices ?? []).filter(r => r.plotId === plotId && r.practice === practiceId && r.photos.length > 0 && r.gps).sort((a, b) => b.at.localeCompare(a.at)), [reg.practices, plotId, practiceId]);
  const first = earlier.find(r => r.id === retakeOf);

  const num = (v: string) => (v.trim() === '' || isNaN(Number(v)) ? null : Number(v));
  const draft = (): PracticeRecord => ({
    id: newId('prac'), plotId, practice: practiceId, date, at: new Date().toISOString(), by: me,
    ...(memberId ? { memberId } : {}),
    qty: def.geo === 'line' ? lengthM : num(qty), ...(def.test === 'moisture' ? { qty2: num(qty2) } : {}), ...(result ? { result } : {}),
    gps: gpsStamp(g.fix), where, ...(def.geo === 'line' ? { line, lengthM } : {}),
    photos: [], ...(retakeOf ? { retakeOf } : {}), note: note.trim()
  });
  const verdict = def.test && (def.test === 'salt' ? result !== '' : num(qty) != null && (def.test !== 'moisture' || num(qty2) != null))
    ? testVerdict(def.test, { qty: num(qty), qty2: num(qty2), result }) : null;

  const save = async () => {
    const r = draft();
    const bad = practiceError(r);
    if (bad) return setErr(bad);
    if (!g.fix && !confirm('There is no GPS fix, so this record will have no position. Save anyway?')) return;
    r.photos = await Promise.all(photos.map(b => savePhoto(b, 'practice')));
    farmChange({ op: 'upsert', kind: 'practice', item: r });
    setQty(''); setQty2(''); setResult(''); setNote(''); setPhotos([]); setLine([]); setRetakeOf(''); setErr(''); setSaved(true);
  };
  const touch = () => { setErr(''); setSaved(false); };

  if (!reg.plots.length) return <div className="msg">Register a plot first (Home → Register), then come back to record practices.</div>;

  return (
    <div className="col g10">
      <GpsLine g={g} where={g.fix ? where : undefined} />
      <Field label="Plot"><select className="input" value={plotId} onChange={e => { edited.current = true; setPlotId(e.target.value); setMemberId(''); touch(); }}>{reg.plots.map(p => <option key={p.id} value={p.id}>{plotLabel(p, reg)}</option>)}</select></Field>
      <Field label="Practice">
        <select className="input" value={practiceId} onChange={e => { setPracticeId(e.target.value); touch(); }}>
          {(Object.keys(PRACTICE_GROUPS) as PracticeGroup[]).map(k => (
            <optgroup key={k} label={PRACTICE_GROUPS[k]}>{PRACTICES.filter(p => p.group === k).map(p => <option key={p.id} value={p.id}>{p.label}</option>)}</optgroup>
          ))}
        </select>
      </Field>
      <button className="link" style={{ textAlign: 'left', fontSize: 12.5 }} onClick={() => go('guide')}>How to do this: open the Farming guide ›</button>
      <div className="grid2">
        <Field label="Household"><select className="input" value={memberId} onChange={e => { setMemberId(e.target.value); touch(); }}><option value="">Not recorded</option>{(group?.members ?? []).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
        <Field label="Date"><input className="input" type="date" value={date} onChange={e => { setDate(e.target.value); touch(); }} style={{ fontSize: 14, padding: '0 8px' }} /></Field>
      </div>

      {def.geo === 'line' && (
        <div className="col g6">
          <div className="between">
            <span style={{ fontSize: 12, color: 'var(--color-neutral-700)' }}>Walk along the {def.label.toLowerCase()} with the phone</span>
            <span className="num" style={{ fontSize: 13 }}>{line.length} points · {lengthM} m</span>
          </div>
          {walking
            ? <button className="btn plain" onClick={stopWalk}>Stop walking</button>
            : <button className="btn plain" onClick={startWalk}>{line.length ? 'Walk it again' : 'Start walking'}</button>}
          <div className="sub">Points are added every few metres while the GPS is good (better than 25 m). Walk slowly and keep the phone out of your pocket.</div>
        </div>
      )}
      {def.geo !== 'line' && def.qtyLabel && (
        <Field label={def.qtyLabel}><input className="input num" type="number" inputMode="numeric" value={qty} onChange={e => { setQty(e.target.value); touch(); }} /></Field>
      )}
      {def.test === 'moisture' && (
        <div className="grid2">
          <Field label="Basin plot (1 dry to 5 wet)"><input className="input num" type="number" inputMode="numeric" min={1} max={5} value={qty} onChange={e => { setQty(e.target.value); touch(); }} /></Field>
          <Field label="Usual plot (1 dry to 5 wet)"><input className="input num" type="number" inputMode="numeric" min={1} max={5} value={qty2} onChange={e => { setQty2(e.target.value); touch(); }} /></Field>
        </div>
      )}
      {def.test === 'salt' && (
        <div className="col g6">
          <div style={{ fontSize: 12, color: 'var(--color-neutral-700)' }}>Salt test (grain and salt in a jar, shaken: does the salt clump?)</div>
          <Seg items={[['pass', 'Salt stayed loose: dry'], ['fail', 'Salt clumped: too wet']] as ['pass' | 'fail', string][]} value={result as 'pass' | 'fail'} onPick={v => { setResult(v); touch(); }} fontSize={12.5} />
        </div>
      )}
      {verdict && <div className="box" style={{ padding: '8px 12px', fontSize: 13, background: verdict.ok ? 'var(--color-accent-100)' : '#fef3cd', color: verdict.ok ? undefined : '#856404' }}>{verdict.ok ? '✓ ' : '⚠ '}{verdict.text}</div>}

      <div className="section">Photos</div>
      {earlier.length > 0 && (
        <div className="col g6">
          <div style={{ fontSize: 12, color: 'var(--color-neutral-700)' }}>Repeat an earlier photo from the same spot (to show the change)</div>
          <select className="input" value={retakeOf} onChange={e => { setRetakeOf(e.target.value); touch(); }}>
            <option value="">No, a new spot</option>
            {earlier.map(r => <option key={r.id} value={r.id}>{r.date}{r.qty != null ? ` · ${r.qty} ${def.unit}` : ''}</option>)}
          </select>
          {first && (
            <div style={{ display: 'grid', gridTemplateColumns: '96px 1fr', gap: 10, alignItems: 'center' }}>
              <Photo k={first.photos[0]} alt="First photo of this spot" style={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 'var(--radius-md)' }} />
              <div className="sub">{spotHint(g.fix, first.gps)}<br />Stand where the first photo was taken and face the same way, so the two can be compared.</div>
            </div>
          )}
        </div>
      )}
      <PhotoPick blobs={photos} onChange={b => { setPhotos(b); touch(); }} label="Photos of the work done (a close one and a wide one)" />
      <textarea className="input" rows={2} placeholder="Notes (optional)" value={note} onChange={e => { setNote(e.target.value); touch(); }} />
      {err && <div className="msg" style={{ fontSize: 12 }}>{err}</div>}
      <button className="btn lg" onClick={save}>{saved ? 'Saved ✓' : 'Save practice record'}</button>
      <Recent reg={reg} />
    </div>
  );
}

function whereBadge(w?: PracticeRecord['where']) {
  if (!w || w === 'inside') return null;
  return <span className="it" style={{ fontSize: 11, color: w === 'outside' ? '#856404' : 'var(--color-neutral-600)' }}> · {WHERE_TEXT[w]}</span>;
}

function Recent({ reg }: { reg: Register }) {
  const list = [...(reg.practices ?? [])].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20);
  if (!list.length) return null;
  return (
    <div>
      <h2 className="h2 h20 rule" style={{ marginBottom: 2 }}>Recent records</h2>
      {list.map(r => {
        const d = practiceById(r.practice);
        const plot = reg.plots.find(p => p.id === r.plotId);
        const v = d?.test ? testVerdict(d.test, r) : null;
        return (
          <div key={r.id} className="rowg">
            <span>
              <span style={{ display: 'block', fontSize: 14 }}>{d?.label ?? r.practice}</span>
              <span className="sub">{plot?.code ?? r.plotId} · {r.date} · {r.by}{whereBadge(r.where)}</span>
              {v && <span className="sub" style={{ display: 'block', color: v.ok ? undefined : '#856404' }}>{v.text}</span>}
              {r.photos.length > 0 && <span style={{ display: 'flex', gap: 4, marginTop: 4 }}>{r.photos.slice(0, 3).map(k => <Photo key={k} k={k} alt="Practice photo" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 6 }} />)}</span>}
            </span>
            <span style={{ textAlign: 'right' }}>
              {r.qty != null && <span className="head num" style={{ display: 'block', fontSize: 19 }}>{r.qty}</span>}
              {d?.unit && r.qty != null && <span className="it" style={{ fontSize: 11, color: 'var(--color-accent-700)' }}>{d.unit}</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ---- Plots: what each plot has adopted ----
function PlotsTab() {
  const s = useApp(), reg = s.farm;
  const [open, setOpen] = useState('');
  const monitored = [...new Set([...s.monLog.map(m => m.plot), ...s.checksAll.map(c => c.plot)])];
  const overdue = wwalkOverdue(reg, monitored, new Date());
  if (!reg.plots.length) return <div className="msg">No plots registered yet.</div>;
  return (
    <div className="col g8">
      {overdue.length > 0 && (
        <div className="box" style={{ padding: '8px 12px', fontSize: 12.5, background: '#fef3cd', color: '#856404' }}>
          Weekly W-walk is overdue on {overdue.map(o => `${o.plot} (${o.since == null ? 'never' : `${o.since} days`})`).join(', ')}.
        </div>
      )}
      {reg.plots.map(p => {
        const latest = latestByPractice(reg, p.id);
        const adopted = PRACTICES.filter(d => d.adopt && latest.has(d.id));
        return (
          <div key={p.id} className="box" style={{ padding: '10px 12px' }}>
            <button className="between" style={{ width: '100%', background: 'none', border: 'none', padding: 0, textAlign: 'left' }} onClick={() => setOpen(open === p.id ? '' : p.id)}>
              <span><span style={{ display: 'block', fontSize: 14 }}>{plotLabel(p, reg)}</span><span className="sub">{adopted.length} practice{adopted.length === 1 ? '' : 's'} recorded</span></span>
              <span className="head num" style={{ fontSize: 20 }}>{adopted.length >= 2 ? '✓' : adopted.length}</span>
            </button>
            {open === p.id && (
              <div style={{ marginTop: 8 }}>
                {adopted.length === 0 && <div className="sub">Nothing recorded on this plot yet.</div>}
                {adopted.map(d => { const r = latest.get(d.id)!; return (
                  <div key={d.id} className="rowg" style={{ padding: '6px 0' }}>
                    <span><span style={{ display: 'block', fontSize: 13.5 }}>{d.label}</span><span className="sub">last {r.date}{whereBadge(r.where)}</span></span>
                    <span className="num" style={{ fontSize: 14 }}>{r.qty != null ? `${r.qty} ${d.unit}` : '✓'}</span>
                  </div>
                ); })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ---- Adoption: for the group lead and admin ----
function AdoptionTab() {
  const s = useApp(), reg = s.farm;
  const rows = adoption(reg);
  const cmp = compareAdopters(reg, s.monLog.map(m => ({ plot: m.plot, cond: m.cond })), s.harvests.map(h => ({ plot: h.plot, kg: h.kg })));
  const pct = (c: { members: number; adopters: number }) => { const p = adoptionPct(c); return c.members ? `${c.adopters}/${c.members}${p != null ? ` · ${p}%` : ''}` : '—'; };
  const total = rows.reduce((n, r) => ({ members: n.members + r.all.members, adopters: n.adopters + r.all.adopters }), { members: 0, adopters: 0 });
  const monitored = [...new Set([...s.monLog.map(m => m.plot), ...s.checksAll.map(c => c.plot)])];
  const overdue = wwalkOverdue(reg, monitored, new Date());
  const tested = (reg.practices ?? []).filter(r => practiceById(r.practice)?.test);
  const moist = (reg.practices ?? []).filter(r => r.practice === 'moisture-compare' && r.qty != null && r.qty2 != null);
  const moistGain = moist.length ? Math.round(moist.reduce((n, r) => n + ((r.qty ?? 0) - (r.qty2 ?? 0)), 0) / moist.length * 10) / 10 : null;
  const poorSeed = tested.filter(r => r.practice === 'germ-test' && (r.qty ?? 0) < 60).length;
  const pestAlert = tested.filter(r => r.practice === 'w-walk' && (r.qty ?? 0) > 10).length;

  const download = () => {
    const url = URL.createObjectURL(new Blob([adoptionCsv(rows)], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = `adoption-${isoToday()}.csv`; a.click(); URL.revokeObjectURL(url);
  };

  return (
    <div className="col g14">
      <div className="box" style={{ padding: '10px 12px' }}>
        <div className="lbl">Households using 2 or more practices</div>
        <div className="head num" style={{ fontSize: 26 }}>{total.adopters} of {total.members}{total.members ? ` · ${Math.round(total.adopters / total.members * 100)}%` : ''}</div>
        <div className="sub">Counted from practice records that name the household. Records with no household are not counted.</div>
      </div>

      <div>
        <div className="between rule-b" style={{ paddingBottom: 4 }}><span className="kick sm">By group</span><button className="link" style={{ fontSize: 12 }} onClick={download}>Download CSV</button></div>
        {rows.length === 0 && <div className="sub" style={{ paddingTop: 6 }}>No groups registered.</div>}
        {rows.map(r => (
          <div key={r.groupId} style={{ padding: '8px 0', borderBottom: '1px solid var(--color-divider)' }}>
            <div className="between"><span style={{ fontSize: 14 }}>{r.name}</span><span className="num" style={{ fontSize: 14 }}>{pct(r.all)}</span></div>
            <div className="sub num">Women {pct(r.women)} · Men {pct(r.men)} · Youth {pct(r.youth)}{r.unknown.members ? ` · Sex not recorded ${r.unknown.members}` : ''}</div>
          </div>
        ))}
        {rows.some(r => r.unknown.members > 0) && <div className="sub" style={{ paddingTop: 6 }}>Add each person's sex and whether they are youth in the people register to complete this table.</div>}
      </div>

      <div>
        <div className="section">Plots with the practices against the rest</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 6 }}>
          {([['Using 2 or more', cmp.adopters], ['Others', cmp.others]] as const).map(([t, c]) => (
            <div key={t} className="box" style={{ padding: '8px 10px' }}>
              <div className="lbl">{t}</div>
              <div className="num" style={{ fontSize: 13 }}>{c.plots} plots</div>
              <div className="num" style={{ fontSize: 13 }}>Condition {c.cond ?? '—'}{c.cond != null ? ' / 5' : ''}</div>
              <div className="num" style={{ fontSize: 13 }}>{c.kgHa != null ? `${c.kgHa} kg/ha` : 'No harvest yet'}</div>
            </div>
          ))}
        </div>
        <div className="sub" style={{ paddingTop: 6 }}>From the crop checks and harvests on this phone. It shows a pattern, not proof that the practices caused it.</div>
        {moistGain != null && <div className="sub">Soil moisture: basin plots were {moistGain > 0 ? `${moistGain} points wetter` : moistGain < 0 ? `${-moistGain} points drier` : 'the same'} than usual plots on average, from {moist.length} comparison{moist.length === 1 ? '' : 's'}.</div>}
      </div>

      <div>
        <div className="section">Needs attention</div>
        {overdue.length === 0 && poorSeed === 0 && pestAlert === 0 && <div className="sub" style={{ paddingTop: 6 }}>Nothing overdue.</div>}
        {overdue.map(o => <div key={o.plot} className="rowg"><span style={{ fontSize: 13.5 }}>{o.plot}: no W-walk {o.since == null ? 'recorded yet' : `for ${o.since} days`}</span></div>)}
        {poorSeed > 0 && <div className="rowg"><span style={{ fontSize: 13.5 }}>{poorSeed} germination test{poorSeed === 1 ? '' : 's'} showed poor seed</span></div>}
        {pestAlert > 0 && <div className="rowg"><span style={{ fontSize: 13.5 }}>{pestAlert} W-walk{pestAlert === 1 ? '' : 's'} found more than 20% of plants damaged</span></div>}
      </div>

      <div>
        <div className="section">Where the practices are</div>
        <PracticeMap reg={reg} />
      </div>
    </div>
  );
}

// A plain map of the plots and the recorded practice points and lines, drawn from the saved GPS stamps.
function PracticeMap({ reg }: { reg: Register }) {
  const recs = (reg.practices ?? []).filter(r => r.gps || (r.line && r.line.length > 1));
  const pts: LatLon[] = [...reg.plots.flatMap(p => p.boundary), ...recs.flatMap(r => (r.line?.length ? r.line : r.gps ? [r.gps] : []))];
  if (pts.length === 0) return <div className="sub" style={{ paddingTop: 6 }}>No GPS positions recorded yet.</div>;
  const lat0 = Math.min(...pts.map(p => p.lat)), lat1 = Math.max(...pts.map(p => p.lat)), lon0 = Math.min(...pts.map(p => p.lon)), lon1 = Math.max(...pts.map(p => p.lon));
  const W = 320, H = 240, pad = 14, k = Math.cos(((lat0 + lat1) / 2) * Math.PI / 180);
  const spanX = Math.max((lon1 - lon0) * k, 1e-5), spanY = Math.max(lat1 - lat0, 1e-5);
  const sc = Math.min((W - 2 * pad) / spanX, (H - 2 * pad) / spanY);
  const X = (lon: number) => pad + ((lon - lon0) * k) * sc, Y = (lat: number) => H - pad - (lat - lat0) * sc;
  const used = [...new Set(recs.map(r => practiceById(r.practice)?.group).filter(Boolean))] as PracticeGroup[];
  return (
    <div style={{ marginTop: 6 }}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Map of recorded practices" style={{ width: '100%', border: '1px solid var(--color-divider)', borderRadius: 'var(--radius-md)', background: 'var(--color-neutral-100, #f6f3ec)' }}>
        {reg.plots.filter(p => p.boundary.length > 2).map(p => <polygon key={p.id} points={p.boundary.map(b => `${X(b.lon).toFixed(1)},${Y(b.lat).toFixed(1)}`).join(' ')} fill="rgba(60,120,80,.10)" stroke="var(--color-accent)" strokeWidth={1} />)}
        {recs.map(r => {
          const c = GROUP_COLOR[practiceById(r.practice)?.group ?? 'soil'];
          return r.line && r.line.length > 1
            ? <polyline key={r.id} points={r.line.map(b => `${X(b.lon).toFixed(1)},${Y(b.lat).toFixed(1)}`).join(' ')} fill="none" stroke={c} strokeWidth={2.5} strokeLinecap="round" />
            : r.gps ? <circle key={r.id} cx={X(r.gps.lon)} cy={Y(r.gps.lat)} r={4} fill={c} stroke="#fff" strokeWidth={1} /> : null;
        })}
      </svg>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', marginTop: 6 }}>
        {used.map(gk => <span key={gk} className="sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><span style={{ width: 9, height: 9, borderRadius: '50%', background: GROUP_COLOR[gk] }} />{PRACTICE_GROUPS[gk]}</span>)}
      </div>
    </div>
  );
}
