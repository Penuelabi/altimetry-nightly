import { useState } from 'react';
import { PRACTICES, SPECIES } from '@abuk/core';
import { go, openSpecies, useApp } from '../store';
import { Chevron, Seg } from '../ui';
import { CONCEPTS, FIELD_GUIDE, MANUAL, type ManualEntry } from '../manual';

export function Guide() {
  const [tab, setTab] = useState<'manual' | 'farming' | 'concepts' | 'species'>('manual');
  return (
    <div className="pad" style={{ paddingTop: 14, gap: 10 }}>
      <Seg items={[['manual', 'How to use'], ['farming', 'Farming'], ['concepts', 'Meanings'], ['species', 'Species']]} value={tab} onPick={setTab} />
      {tab === 'manual' && <Manual key="manual" entries={MANUAL} intro={'How to use each part of the app, step by step. Tap a title to read it, then "Open" to go there. Works without signal. (English only for now.)'} dataLabel="Where the data goes:" />}
      {tab === 'farming' && <Manual key="farming" entries={FIELD_GUIDE} intro="How to do the work in the field, step by step, with pictures. General practice: confirm planting dates, varieties and seed rates with the county agriculture office. Works without signal once a picture has been opened." dataLabel="In the app:" />}
      {tab === 'concepts' && <Concepts />}
      {tab === 'species' && <SpeciesList />}
    </div>
  );
}

// A picture from the field guide. The words inside the pictures are small on a phone, so tapping opens a wide, scrollable view.
function Figure({ file, caption }: { file: string; caption: string }) {
  const [big, setBig] = useState(false);
  const src = `/guide/${file}`;
  return (
    <figure style={{ margin: 0 }}>
      <button onClick={() => setBig(true)} aria-label={`Enlarge: ${caption}`} style={{ display: 'block', width: '100%', padding: 0, background: '#fff', border: '1px solid var(--color-divider)', borderRadius: 6 }}>
        <img src={src} alt={caption} loading="lazy" style={{ display: 'block', width: '100%', height: 'auto', borderRadius: 6 }} />
      </button>
      <figcaption style={{ fontSize: 12, color: 'var(--color-neutral-700)', marginTop: 4 }}>{caption}. Tap the picture to enlarge it.</figcaption>
      {big && (
        <div role="dialog" aria-label={caption} style={{ position: 'fixed', inset: 0, zIndex: 100, background: 'rgba(0,0,0,.88)', display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '10px 14px', color: '#fff', fontSize: 13.5 }}>
            <span>{caption}</span>
            <button className="btn plain md" onClick={() => setBig(false)} style={{ color: '#fff', borderColor: '#fff' }}>Close</button>
          </div>
          <div style={{ flex: 1, overflow: 'auto', WebkitOverflowScrolling: 'touch', padding: '0 0 24px' }}>
            <img src={src} alt={caption} style={{ display: 'block', width: 'max(100%, 980px)', height: 'auto', background: '#fff' }} />
          </div>
        </div>
      )}
    </figure>
  );
}

const SCREEN_NAME: Record<string, string> = { monitor: 'crop check', harvest: 'harvest log', store: 'seed and input store', container: 'container farming', herd: 'livestock, forest and fish', degradation: 'land assessment', process: 'processing', market: 'market', tasks: 'tasks', map: 'map and plots', vsla: 'VSLA savings and loans', practices: 'field practices' };

// Step-by-step entries: one block per topic, with an optional picture and a button that opens the matching screen.
function Manual({ entries, intro, dataLabel }: { entries: ManualEntry[]; intro: string; dataLabel: string }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div>
      <p className="body" style={{ fontSize: 13.5, marginBottom: 6 }}>{intro}</p>
      {entries.map(m => (
        <div key={m.key} style={{ borderBottom: '1px solid var(--color-divider)' }}>
          <button className="row hov" onClick={() => setOpen(open === m.key ? null : m.key)} aria-expanded={open === m.key} style={{ display: 'grid', gridTemplateColumns: '1fr 16px', gap: 8, alignItems: 'center', padding: '11px 0', minHeight: 48 }}>
            <span className="head" style={{ fontSize: 18, fontWeight: 600, lineHeight: 1.15, textAlign: 'left' }}>{m.title}</span>
            <Chevron />
          </button>
          {open === m.key && (
            <div className="col g8" style={{ paddingBottom: 12 }}>
              <p className="body" style={{ fontSize: 13.5 }}>{m.use}</p>
              {m.fig?.map(([file, caption]) => <Figure key={file} file={file} caption={caption} />)}
              <ol style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 5, fontSize: 13.5, lineHeight: 1.45 }}>{m.steps.map((x, i) => <li key={i}>{x}</li>)}</ol>
              <div style={{ background: 'var(--color-surface-2, transparent)', borderLeft: '2px solid var(--color-accent)', paddingLeft: 10, fontSize: 12.5, lineHeight: 1.45, color: 'var(--color-neutral-800)' }}><strong style={{ fontWeight: 600 }}>{dataLabel}</strong> {m.data}</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn plain md" onClick={() => go(m.open)}>Open {entries === MANUAL ? m.title.toLowerCase() : (SCREEN_NAME[m.open] ?? 'the screen')}</button>
                {m.open2 && <button className="btn plain md" onClick={() => go(m.open2![0])}>{m.open2[1]}</button>}
                {entries !== MANUAL && m.open !== 'practices' && PRACTICES.some(p => p.guide === m.key) && <button className="btn plain md" onClick={() => go('practices')}>Record a practice</button>}
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Concepts() {
  return (
    <div>
      <p className="body" style={{ fontSize: 13.5, marginBottom: 6 }}>The words used in the app and what they mean.</p>
      {CONCEPTS.map(([k, v]) => (
        <div key={k} style={{ padding: '10px 0', borderBottom: '1px solid var(--color-divider)' }}>
          <div className="head" style={{ fontSize: 17, fontWeight: 600 }}>{k}</div>
          <div style={{ fontSize: 13.5, lineHeight: 1.45 }}>{v}</div>
        </div>
      ))}
    </div>
  );
}

function SpeciesList() {
  const groups = [{ label: 'Trees', g: 'trees' }, { label: 'Field & recession crops', g: 'field' }] as const;
  return (
    <div style={{ gap: 4 }}>
      <p className="body" style={{ fontSize: 13.5, marginBottom: 8 }}>Twelve species grown on the Abuk land, all native or long‑naturalised in South Sudan.</p>
      {groups.map(g => (
        <div key={g.g}>
          <div className="kick sm" style={{ padding: '12px 0 4px', borderBottom: '1px solid var(--color-divider)' }}>{g.label}</div>
          {SPECIES.filter(x => x.g === g.g).map(x => (
            <button key={x.key} className="row hov" onClick={() => openSpecies(x.key)} style={{ display: 'grid', gridTemplateColumns: '1fr auto 16px', gap: 8, alignItems: 'center', padding: '10px 0', minHeight: 48 }}>
              <span><span className="head" style={{ display: 'block', fontSize: 19, fontWeight: 600, lineHeight: 1.1 }}>{x.name}</span><span className="it" style={{ fontSize: 12, color: 'var(--color-neutral-700)' }}>{x.sci}</span></span>
              <span style={{ fontSize: 13, color: 'var(--color-neutral-800)' }}>{x.ar}</span>
              <Chevron />
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

export function Species() {
  const s = useApp();
  const sp = SPECIES.find(x => x.key === s.species) ?? SPECIES[0];
  return (
    <div className="pad g14">
      <div>
        <div className="it" style={{ fontSize: 12.5, color: 'var(--color-neutral-700)' }}>{sp.sci}</div>
        <h1 className="h1" style={{ margin: '2px 0 4px', fontSize: 36, lineHeight: 1 }}>{sp.name}</h1>
        <div style={{ fontSize: 13, color: 'var(--color-accent-800)' }}>{sp.ar}{sp.local ? ` · ${sp.local}` : ''}</div>
      </div>
      <div className="photo" style={{ height: 150 }}>Field photograph · {sp.name}</div>
      <div className="grid2" style={{ gap: 0, borderTop: '1px solid var(--color-divider)' }}>
        <div style={{ padding: '9px 0', borderBottom: '1px solid var(--color-divider)' }}><div className="lbl">Zone</div><div style={{ fontSize: 14 }}>{sp.zone}</div></div>
        <div style={{ padding: '9px 0 9px 10px', borderBottom: '1px solid var(--color-divider)', borderLeft: '1px solid var(--color-divider)' }}><div className="lbl">Season</div><div style={{ fontSize: 14 }}>{sp.season}</div></div>
      </div>
      <div><h2 className="h2 h20" style={{ marginBottom: 4 }}>Growing it here</h2><p className="body">{sp.notes}</p></div>
      <div><h2 className="h2 h20" style={{ marginBottom: 4 }}>Uses</h2><p className="body">{sp.uses}</p></div>
      <div style={{ borderTop: '1px solid var(--color-divider)', borderBottom: '1px solid var(--color-divider)', padding: '10px 0' }}>
        <div className="kick sm" style={{ marginBottom: 4 }}>Value chain</div>
        <div style={{ fontSize: 13, lineHeight: 1.55 }}>{sp.chain}</div>
      </div>
    </div>
  );
}
