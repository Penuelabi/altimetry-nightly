import { describe, expect, it, vi } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';

const CSV = '/home/claude/altimetry-nightly/shared/payam_cdrd.csv';

describe('sharedPayams', () => {
  it('reads payam_cdrd.csv into typed rows', async () => {
    if (!existsSync(CSV)) return;      // the file lives in the other repository
    vi.stubGlobal('fetch', async () => new Response(readFileSync(CSV, 'utf8'), { status: 200 }));
    const { sharedPayams } = await import('../src/shared');
    const rows = await sharedPayams() as any[];
    expect(rows.length).toBe(512);
    const r = rows[0];
    expect(typeof r.payam).toBe('string');
    expect(Array.isArray(r.hazards)).toBe(true);
    expect(rows.every(x => x.flood_risk_pctile === null || typeof x.flood_risk_pctile === 'number')).toBe(true);
    expect(rows.some(x => x.flood_hotspot === true)).toBe(true);
    expect(rows.some(x => x.nbs.length > 0)).toBe(true);
    // the app calls this payam "Juba"; the shared table says "Juba Town": the payam code is what joins them
    expect(rows.find(x => x.pcode === 'SS010105')?.payam).toBe('Juba Town');
  });
});
