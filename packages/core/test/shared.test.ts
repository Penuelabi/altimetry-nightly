import { describe, expect, it } from 'vitest';
import { PRACTICES, countyPractices } from '../src';

describe('shared county practices', () => {
  it('keeps only practice ids the Guide has, in the shared order', () => {
    const ids = countyPractices({ nbs: ['check-dams', 'not-a-practice', 'hermetic'] }, PRACTICES);
    expect(ids).toEqual(['check-dams', 'hermetic']);
  });
  it('every practice id in the shared NBS table exists in the app (guards against drift)', async () => {
    const fs = await import('node:fs');
    const path = '/home/claude/altimetry-nightly/shared/nbs_practices.json';
    if (!fs.existsSync(path)) return;     // the table lives in the other repository
    const t = JSON.parse(fs.readFileSync(path, 'utf8'));
    const have = new Set(PRACTICES.map(p => p.id));
    const missing = Object.values<any>(t.hazards).flatMap(h => h.practices.map((p: any) => p.id)).filter(id => !have.has(id));
    expect(missing).toEqual([]);
  });
});
