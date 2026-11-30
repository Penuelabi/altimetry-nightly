// Evidence helpers shared by the record forms: a GPS fix taken on opening the form, a line that says
// where the phone is, and a photo picker that keeps the pictures until the form is saved.
import { useEffect, useMemo, useRef, useState } from 'react';
import { WHERE_TEXT, type Gps, type PracticeWhere } from '@abuk/core';
import { oneFix, type Fix } from './net';

export interface FixState { fix: Fix | null; err: string; busy: boolean; retry: () => void }

// Takes one GPS fix when the form opens (and again on retry). The worker never has to type a position.
export function useFix(): FixState {
  const [fix, setFix] = useState<Fix | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const retry = () => {
    setBusy(true); setErr('');
    oneFix().then(f => { if (alive.current) { setFix(f); setBusy(false); } }, e => { if (alive.current) { setErr((e as Error).message); setBusy(false); } });
  };
  useEffect(() => { alive.current = true; retry(); return () => { alive.current = false; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return { fix, err, busy, retry };
}

// The GPS fix as it will be saved: the stamp for a record, or undefined when there is none.
export const gpsStamp = (fix: Fix | null): Gps | null => (fix ? { lat: fix.lat, lon: fix.lon, acc: Math.round(fix.acc) } : null);

export function GpsLine({ g, where }: { g: FixState; where?: PracticeWhere }) {
  const warn = where === 'outside';
  return (
    <div className="box num" style={{ padding: '8px 12px', fontSize: 12.5, background: warn ? '#fef3cd' : 'var(--color-accent-100)', color: warn ? '#856404' : undefined }}>
      <div className="between" style={{ gap: 8 }}>
        <span>
          <span className="lbl" style={{ display: 'block' }}>GPS · auto</span>
          {g.fix ? `${g.fix.lat.toFixed(5)}, ${g.fix.lon.toFixed(5)} ±${Math.round(g.fix.acc)} m` : g.busy ? 'getting fix…' : g.err || 'no fix yet'}
          {g.fix && where ? ` · ${WHERE_TEXT[where]}` : ''}
        </span>
        <button className="link" onClick={g.retry} disabled={g.busy}>{g.busy ? '…' : 'Refresh'}</button>
      </div>
      {g.fix && g.fix.acc > 25 && <div className="sub" style={{ marginTop: 2 }}>The fix is rough (±{Math.round(g.fix.acc)} m). Step into the open and refresh for a better one.</div>}
    </div>
  );
}

// Photos taken for a form: thumbnails with a remove button, and a camera button.
export function PhotoPick({ blobs, onChange, label, min = 0 }: { blobs: Blob[]; onChange: (b: Blob[]) => void; label: string; min?: number }) {
  const file = useRef<HTMLInputElement>(null);
  const urls = useMemo(() => blobs.map(b => URL.createObjectURL(b)), [blobs]);
  useEffect(() => () => urls.forEach(URL.revokeObjectURL), [urls]);
  return (
    <div className="col g8">
      <div className="between">
        <span style={{ fontSize: 12, color: 'var(--color-neutral-700)' }}>{label}</span>
        {min > 0 && <span className="num" style={{ fontSize: 12.5 }}>{blobs.length} / {min}{blobs.length >= min ? ' ✓' : ''}</span>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8 }}>
        {urls.map((u, i) => (
          <div key={u} style={{ position: 'relative', height: 92, borderRadius: 'var(--radius-md)', overflow: 'hidden', border: '1px solid var(--color-divider)' }}>
            <img src={u} alt={`Photo ${i + 1}`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            <button aria-label={`Remove photo ${i + 1}`} onClick={() => onChange(blobs.filter((_, j) => j !== i))} style={{ position: 'absolute', top: 4, right: 4, width: 24, height: 24, borderRadius: '50%', border: 'none', background: 'rgba(0,0,0,.55)', color: '#fff', fontSize: 14, lineHeight: '24px', padding: 0 }}>×</button>
          </div>
        ))}
        {blobs.length < 6 && (
          <button onClick={() => file.current?.click()} style={{ height: 92, border: '1px dashed var(--color-accent)', borderRadius: 'var(--radius-md)', background: 'repeating-linear-gradient(135deg,var(--color-neutral-200) 0 1px,transparent 1px 8px)', color: 'var(--color-accent-800)', fontSize: 12 }}>+ Photo</button>
        )}
      </div>
      <input ref={file} type="file" accept="image/*" capture="environment" hidden onChange={e => { const f = e.target.files?.[0]; if (f) onChange([...blobs, f]); e.target.value = ''; }} />
    </div>
  );
}
