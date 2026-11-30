import { describe, expect, it } from 'vitest';
import { addTrackPoint, adoption, adoptionCsv, adoptionPct, applyOps, blankPerson, compareAdopters, lineLengthM, opAllowed, opError, practiceError, seasonalReminders, seedRegister, spotHint, testVerdict, whereAt, wwalkOverdue, type FarmOp, type PracticeRecord, type Register } from '../src';

const plotSq = { id: 'P1', code: 'R-01', boundary: [{ lat: 7, lon: 31 }, { lat: 7, lon: 31.001 }, { lat: 7.001, lon: 31.001 }, { lat: 7.001, lon: 31 }] };
const rec = (over: Partial<PracticeRecord>): PracticeRecord => ({ id: 'r1', plotId: 'P1', practice: 'basins', date: '2027-01-10', at: '2027-01-10T08:00:00Z', by: 'EW-001', qty: 40, photos: [], note: '', ...over });
const reg = (): Register => ({
  ...seedRegister(),
  groups: [{ id: 'g1', name: 'Group 1', lead: '', members: [{ id: 'm1', name: 'A', workDays: 0, personId: 'pa' }, { id: 'm2', name: 'B', workDays: 0, personId: 'pb' }, { id: 'm3', name: 'C', workDays: 0 }] }],
  plots: [
    { id: 'P1', code: 'R-01', zone: 'ridge', crop: 'Sorghum', groupId: 'g1', holder: '', areaHa: 1, boundary: plotSq.boundary, notes: '' },
    { id: 'P2', code: 'R-02', zone: 'ridge', crop: 'Sorghum', groupId: 'g1', holder: '', areaHa: 2, boundary: [], notes: '' }
  ],
  people: [{ ...blankPerson('pa'), sex: 'female', youth: true }, { ...blankPerson('pb'), sex: 'male' }]
});

describe('field practices', () => {
  it('checks a practice record', () => {
    expect(practiceError(rec({}))).toBe('');
    expect(practiceError(rec({ qty: null }))).toMatch(/Enter the number/);
    expect(practiceError(rec({ plotId: '' }))).toBe('Choose the plot.');
    expect(practiceError(rec({ practice: 'germ-test', qty: 120 }))).toMatch(/0 to 100/);
    expect(practiceError(rec({ practice: 'w-walk', qty: 12 }))).toBe('');
    expect(practiceError(rec({ practice: 'w-walk', qty: 51 }))).toMatch(/0 to 50/);
    expect(practiceError(rec({ practice: 'grain-dry', qty: null }))).toMatch(/salt test/);
    expect(practiceError(rec({ practice: 'grain-dry', qty: null, result: 'pass' }))).toBe('');
    expect(practiceError(rec({ practice: 'swale', qty: null }))).toMatch(/Walk the line/);
    expect(practiceError(rec({ practice: 'swale', qty: null, line: [{ lat: 7, lon: 31 }, { lat: 7.0001, lon: 31 }], lengthM: 11 }))).toBe('');
  });

  it('measures a walked line and ignores poor or repeated fixes', () => {
    let pts = addTrackPoint([], { lat: 7, lon: 31, acc: 5 });
    pts = addTrackPoint(pts, { lat: 7, lon: 31.00001, acc: 5 }); // about 1 m: too close
    pts = addTrackPoint(pts, { lat: 7.001, lon: 31, acc: 60 }); // poor accuracy
    pts = addTrackPoint(pts, { lat: 7.0009, lon: 31, acc: 5 }); // about 100 m north
    expect(pts).toHaveLength(2);
    expect(lineLengthM(pts)).toBeGreaterThan(95);
    expect(lineLengthM(pts)).toBeLessThan(105);
  });

  it('says whether the phone is at the plot', () => {
    expect(whereAt({ lat: 7.0005, lon: 31.0005 }, plotSq)).toBe('inside');
    expect(whereAt({ lat: 7.01, lon: 31.01 }, plotSq)).toBe('outside');
    expect(whereAt({ lat: 7, lon: 31 }, { ...plotSq, boundary: [] })).toBe('unmapped');
    expect(whereAt(null, plotSq)).toBe('nogps');
    expect(spotHint({ lat: 7, lon: 31 }, { lat: 7, lon: 31 })).toMatch(/on the spot/);
    expect(spotHint({ lat: 7.001, lon: 31 }, { lat: 7, lon: 31 })).toMatch(/Walk 11\d m/);
  });

  it('gives the verdicts of the tests in the manual', () => {
    expect(testVerdict('germination', { qty: 85 }).ok).toBe(true);
    expect(testVerdict('germination', { qty: 70 }).text).toMatch(/more seeds/);
    expect(testVerdict('germination', { qty: 40 }).text).toMatch(/do not use/);
    expect(testVerdict('wwalk', { qty: 10 }).ok).toBe(true);
    expect(testVerdict('wwalk', { qty: 11 })).toEqual({ ok: false, text: '22% damaged: act now.' });
    expect(testVerdict('salt', { qty: null, result: 'fail' }).ok).toBe(false);
    expect(testVerdict('moisture', { qty: 4, qty2: 2 }).ok).toBe(true);
  });

  it('counts households using two or more practices, by sex and youth', () => {
    const r = reg();
    r.practices = [
      rec({ id: 'a', memberId: 'm1', practice: 'basins' }), rec({ id: 'b', memberId: 'm1', practice: 'mulch', qty: 60 }),
      rec({ id: 'c', memberId: 'm2', practice: 'basins' }),
      rec({ id: 'd', memberId: 'm3', practice: 'moisture-compare', qty: 4, qty2: 2 }), rec({ id: 'e', memberId: 'm3', practice: 'basins' })
    ];
    const [g] = adoption(r);
    expect(g.all).toEqual({ members: 3, adopters: 1 }); // m1 only: a moisture comparison is not an adopted practice
    expect(g.women).toEqual({ members: 1, adopters: 1 });
    expect(g.men).toEqual({ members: 1, adopters: 0 });
    expect(g.youth).toEqual({ members: 1, adopters: 1 });
    expect(g.unknown).toEqual({ members: 1, adopters: 0 });
    expect(adoptionPct(g.all)).toBe(33);
    expect(adoptionCsv(adoption(r)).split('\n')[1]).toBe('"Group 1",3,1,1/1,0/1,1/1,0/1');
  });

  it('compares plots that adopted practices with the rest', () => {
    const r = reg();
    r.practices = [rec({ id: 'a', practice: 'basins' }), rec({ id: 'b', practice: 'mulch', qty: 60 })];
    const c = compareAdopters(r, [{ plot: 'R-01', cond: 5 }, { plot: 'R-02', cond: 3 }, { plot: 'R-02', cond: 4 }], [{ plot: 'R-01', kg: 800 }, { plot: 'R-02', kg: 1000 }]);
    expect(c.adopters).toEqual({ plots: 1, cond: 5, kgHa: 800 });
    expect(c.others).toEqual({ plots: 1, cond: 3.5, kgHa: 500 });
  });

  it('reminds about overdue W-walks and the jobs of the season', () => {
    const r = reg();
    r.practices = [rec({ id: 'w', practice: 'w-walk', qty: 3, at: '2027-01-01T08:00:00Z' })];
    const now = new Date('2027-01-20T08:00:00Z');
    expect(wwalkOverdue(r, ['R-01', 'R-02'], now)).toEqual([{ plot: 'R-01', since: 19 }, { plot: 'R-02', since: null }]);
    expect(wwalkOverdue(r, ['R-01'], new Date('2027-01-05T08:00:00Z'))).toEqual([]);
    expect(seasonalReminders(r, now).map(x => x.id)).toEqual(['auto-prac-basins', 'auto-prac-half-moons']);
    r.practices.push(rec({ id: 'b', practice: 'basins', at: '2027-01-15T08:00:00Z' }));
    expect(seasonalReminders(r, now).map(x => x.id)).toEqual(['auto-prac-half-moons']);
    expect(seasonalReminders(r, new Date('2027-07-10T08:00:00Z')).map(x => x.id)).toEqual(['auto-prac-trees-planted']);
  });

  it('syncs practice records, lets any signed-in worker add them, and accepts a dated task', () => {
    const r = reg();
    const op: FarmOp = { op: 'upsert', kind: 'practice', item: rec({ id: 'x' }) };
    expect(opAllowed('Worker', op, r)).toBe(true);
    expect(opError(op)).toBe('');
    expect(opError({ op: 'upsert', kind: 'practice', item: rec({ id: 'x', qty: null }) })).toMatch(/Enter the number/);
    expect(applyOps(r, [op]).practices).toHaveLength(1);
    expect(opError({ op: 'upsert', kind: 'task', item: { id: 't', title: 'Dig', zone: 'All', who: '', due: '2027-02-01', done: false, by: 'a', at: '' } })).toBe('');
  });
});
