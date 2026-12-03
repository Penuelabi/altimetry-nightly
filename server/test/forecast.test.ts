import { describe, expect, it } from 'vitest';
import { bulletinInputs } from '@abuk/core';
import { bulletinRowFor } from '../src/sources';

const ALIAS: Record<string, string> = { mayiendit: 'mayendit', panyijar: 'panyijiar', pariangruweng: 'pariang' };
const norm = (s: string) => { const k = s.toLowerCase().replace(/[^a-z0-9]/g, ''); return ALIAS[k] ?? k; };
const head = ['county', 'state', 'data_end_date', 'run_utc', 'week1_rain_median_mm', 'week1_rain_p20_mm', 'week1_rain_p80_mm',
  'week2_rain_median_mm', 'week2_rain_p20_mm', 'week2_rain_p80_mm', 'p_dry_spell_7d_in_15d', 'p_wet_spell_3d_week1', 'p_heavy_50mm_week1', 'p_wet_1204', 'p_wet_1205', 'alert_level'];
const table = [head,
  ['Juba', 'Central Equatoria', '2026-12-01', '2026-12-03 00', '4.2', '0.5', '11', '2', '0', '7', '0.8', '0.05', '0', '0.1', '0.3', 'green'],
  ['Mayendit', 'Unity', '2026-12-01', '2026-12-03 00', '0', '0', '1', '0', '0', '0', '0.95', '0', '0', '0', '0', 'green']];

describe('county forecast from the bulletin', () => {
  it('finds a county and reads its forecast columns', () => {
    const row = bulletinRowFor(table, 'Juba', norm)!;
    const f = bulletinInputs(row.values);
    expect(f.week1).toEqual({ median: 4.2, p20: 0.5, p80: 11 });
    expect(f.pDrySpell).toBe(0.8);
    expect(f.pWetByDay).toEqual([{ day: '4 Dec', p: 0.1 }, { day: '5 Dec', p: 0.3 }]);
  });
  it('matches the app spelling of a county to the bulletin spelling', () => {
    expect(bulletinRowFor(table, 'Mayiendit', norm)?.county).toBe('Mayendit');
    expect(bulletinRowFor(table, 'Nowhere', norm)).toBeNull();
  });
});
