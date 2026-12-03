# -*- coding: utf-8 -*-
"""
Score the CDRD hazard indicators (shared/hazard_payam.csv from cdrd_hazard.py) with NATIONAL ranges.

The Code Editor script's fixed ranges (NORM in cdrd_hazard.py) were set for Juba, Torit and Yambio. Across the whole
country they saturate heat (most of the north passes 120 days above 35 C) and mute floods (a payam rarely floods 50 % of
its area each year), so heat came out as the main hazard in 324 of 512 payams and flood in 11.

Here each absolute indicator (dry pentads, flood frequency, heavy-rain days, hot days, fire, cropland, population) is
scaled between its 5th and 95th percentile across all payams (values beyond are clipped), so
every hazard can reach 0 and 1 somewhere in South Sudan. Direction is kept (more rain in the future scores lower).
Population density is scaled on a log scale so towns do not swamp exposure. Weights, the risk formula
R = (H x E x V)^(1/3), the class breaks and the value-chain overlay are unchanged from the script.

The Equatoria-range scores are kept beside the national ones (columns ending _eq) so the two can be compared.
No Earth Engine: runs in a second from the saved indicators.   python cdrd_hazard_score.py
"""
import json
import os

import numpy as np
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
SH = os.path.join(HERE, 'shared')
LO_PCT, HI_PCT = 5, 95
EQ_NORM = {'drought_freq': (0, 30), 'ndvi_freq': (0, 40), 'dry_pentads': (2, 14), 'flood_freq': (0, 50), 'r20': (2, 15),
           'hot_days': (0, 120), 'dtx_245': (1, 3), 'dpr_245': (10, -10), 'fire_freq': (0, 80), 'crop_frac': (0, 0.6),
           'pop_dens': (0, 200)}
W = {'drought': 0.30, 'flood': 0.25, 'heat': 0.20, 'fire': 0.10, 'future': 0.15}
BREAKS, LABELS = [-1, 0.2, 0.35, 0.5, 0.65, 9], ['Very low', 'Low', 'Medium', 'High', 'Very high']
SENS = {'maize': [0.9, 0.6, 0.7, 0.3], 'sorghum': [0.5, 0.5, 0.4, 0.3], 'millet': [0.4, 0.4, 0.3, 0.3], 'rice': [0.8, 0.3, 0.6, 0.2],
        'groundnut': [0.7, 0.7, 0.5, 0.2], 'sesame': [0.5, 0.8, 0.4, 0.3], 'cassava': [0.3, 0.6, 0.3, 0.6], 'sweet_potato': [0.5, 0.6, 0.5, 0.3],
        'irish_potato': [0.8, 0.7, 0.9, 0.2], 'yams': [0.5, 0.5, 0.4, 0.4], 'vegetables': [0.9, 0.8, 0.9, 0.2], 'fruits': [0.6, 0.6, 0.6, 0.5]}
VC_BY_COUNTY = {
    'Juba': ['maize', 'sorghum', 'groundnut', 'sesame', 'cassava', 'sweet_potato', 'yams', 'vegetables'],
    'Torit': ['maize', 'sorghum', 'millet', 'groundnut', 'sesame', 'cassava', 'sweet_potato', 'irish_potato', 'yams', 'vegetables', 'fruits'],
    'Yambio': ['maize', 'sorghum', 'rice', 'millet', 'groundnut', 'sesame', 'cassava', 'sweet_potato', 'irish_potato', 'yams'],
    'ALL': ['maize', 'sorghum', 'millet', 'rice', 'groundnut', 'sesame', 'cassava', 'sweet_potato', 'irish_potato', 'yams', 'vegetables', 'fruits']}
HAZ = ['H_drought', 'H_flood', 'H_heat', 'H_fire', 'H_future_drying']
# Scaled nationally: absolute measures whose spread across the country is wide and meaningful.
# Kept on the script's fixed ranges: standardised frequencies (SPI-3 and NDVI below -1 SD are ~16 % everywhere by
# construction, so percentiles would blow up noise) and CMIP6 changes (every payam is projected wetter by 4-14 % and
# 1.0-1.2 C warmer; percentiles would turn "least wetting" into "high future drying").
NATIONAL = ['dry_pentads', 'flood_freq', 'r20', 'hot_days', 'fire_freq', 'crop_frac', 'pop_dens']


def scale(x, lo, hi):
    a, b = min(lo, hi), max(lo, hi)
    s = (pd.to_numeric(x, errors='coerce').fillna(a).clip(a, b) - a) / ((b - a) or 1)
    return 1 - s if lo > hi else s


def national_ranges(df):
    rng = {}
    for k, (lo, hi) in EQ_NORM.items():
        if k not in NATIONAL:
            rng[k] = (lo, hi)
            continue
        v = pd.to_numeric(df[k], errors='coerce')
        if k == 'pop_dens':
            v = np.log10(v.clip(lower=0.1))
        p_lo, p_hi = float(np.nanpercentile(v, LO_PCT)), float(np.nanpercentile(v, HI_PCT))
        rng[k] = (p_hi, p_lo) if lo > hi else (p_lo, p_hi)       # keep the script's direction
    return rng


def indices(df, rng, log_pop):
    n = {k: scale(np.log10(pd.to_numeric(df[k], errors='coerce').clip(lower=0.1)) if (k == 'pop_dens' and log_pop) else df[k], *rng[k])
         for k in rng}
    h = pd.DataFrame(index=df.index)
    h['H_drought'] = (n['drought_freq'] + n['ndvi_freq'] + n['dry_pentads']) / 3
    # River floods can carry the score on their own: the larger of the observed flood frequency and the script's
    # 0.6 flood / 0.4 heavy-rain mix. So the Sudd is no longer averaged down by its modest rain intensity, while heavy
    # rain alone (hill counties) cannot score above the script's mix. The _eq scores keep the plain mix for comparison.
    mix = 0.6 * n['flood_freq'] + 0.4 * n['r20']
    h['H_flood'] = np.maximum(n['flood_freq'], mix) if log_pop else mix
    h['H_heat'] = 0.6 * n['hot_days'] + 0.4 * n['dtx_245']
    h['H_fire'] = n['fire_freq']
    h['H_future_drying'] = n['dpr_245']
    h['H_composite'] = (W['drought'] * h.H_drought + W['flood'] * h.H_flood + W['heat'] * h.H_heat + W['fire'] * h.H_fire
                        + W['future'] * h.H_future_drying)
    h['E_exposure'] = (0.5 * n['crop_frac'] + 0.5 * n['pop_dens']).clip(lower=0.01)
    h['R_overall'] = (h.H_composite * h.E_exposure * df['V_vulnerability']) ** (1 / 3)
    h['V_vulnerability'] = df['V_vulnerability']
    h['R_class'] = pd.cut(h.R_overall, BREAKS, labels=LABELS).astype(str)
    h['main_hazard'] = h[HAZ].idxmax(axis=1).str.replace('H_', '').str.replace('_', ' ')
    return h


def key(x):
    return ''.join(ch for ch in str(x).lower() if ch.isalnum())


def payam_vulnerability(df):
    """V = 0.6 x county score + 0.4 x payam access, until the payam survey: aa_config/payam_vulnerability.csv (columns
    pcode or county+payam, and v 0-1) replaces it payam by payam when the file exists.
    Access (0 = good, 1 = poor) is the mean of what is available for the payam, each scaled 5th-95th percentile:
    travel time to the nearest city (Oxford/MAP 2015), health facilities per 10,000 people and schools per 10,000
    people (facility counts from data/exposure_cache.json, people from WorldPop 2020)."""
    v_cty = pd.to_numeric(df.get('V_county', df.get('V_vulnerability')), errors='coerce')
    cache = json.load(open(os.path.join(HERE, 'data', 'exposure_cache.json'))).get('payams', {})
    fac = {(key(c), key(p.get('payam'))): p for c, ps in cache.items() for p in ps}
    health = df.apply(lambda r: (fac.get((key(r.county), key(r.payam))) or {}).get('health'), axis=1)
    schools = df.apply(lambda r: (fac.get((key(r.county), key(r.payam))) or {}).get('schools'), axis=1)
    pop = pd.to_numeric(df['pop_2020'], errors='coerce').where(lambda x: x > 0)
    parts = []
    if 'travel_min' in df:
        t = pd.to_numeric(df['travel_min'], errors='coerce')
        parts.append(scale(t, np.nanpercentile(t, LO_PCT), np.nanpercentile(t, HI_PCT)).where(t.notna()))
    for cnt in (health, schools):
        per = pd.to_numeric(cnt, errors='coerce') / pop * 1e4
        if per.notna().sum() > 10:
            parts.append(scale(per, np.nanpercentile(per, HI_PCT), np.nanpercentile(per, LO_PCT)).where(per.notna()))   # fewer = poorer
    access = pd.concat(parts, axis=1).mean(axis=1) if parts else pd.Series(np.nan, index=df.index)
    v = (0.6 * v_cty + 0.4 * access).where(access.notna(), v_cty).fillna(0.5)
    src = np.where(access.notna() & v_cty.notna(), 'county score (60%) adjusted by payam access (40%)',
                   np.where(v_cty.notna(), 'county score', 'default 0.5'))
    survey = os.path.join(HERE, 'aa_config', 'payam_vulnerability.csv')
    if os.path.exists(survey):
        sv = pd.read_csv(survey, dtype=str)
        if 'pcode' in sv:
            m = dict(zip(sv['pcode'], pd.to_numeric(sv['v'], errors='coerce')))
            sv_v = df['pcode'].map(m)
        else:
            m = {(key(a), key(b)): float(c) for a, b, c in zip(sv['county'], sv['payam'], sv['v'])}
            sv_v = df.apply(lambda r: m.get((key(r.county), key(r.payam))), axis=1)
        sv_v = pd.to_numeric(sv_v, errors='coerce')
        v = sv_v.where(sv_v.notna(), v)
        src = np.where(sv_v.notna(), 'payam survey', src)
    return v.round(3), access.round(3), health, schools, src


def main():
    df = pd.read_csv(os.path.join(SH, 'hazard_payam.csv'), dtype={'pcode': str})
    raw_cols = [c for c in df.columns if not (c.startswith(('H_', 'E_', 'R_')) or c in ('main_hazard', 'V_vulnerability', 'V_access', 'V_source', 'health_n', 'schools_n') or c.endswith('_eq'))]
    df = df[raw_cols + [c for c in ('V_county',) if c in df.columns and c not in raw_cols]].copy()
    if 'V_county' not in df:
        df['V_county'] = pd.to_numeric(pd.read_csv(os.path.join(SH, 'hazard_payam.csv'))['V_vulnerability'], errors='coerce')
    df['V_vulnerability'], df['V_access'], df['health_n'], df['schools_n'], df['V_source'] = payam_vulnerability(df)
    rng = national_ranges(df)
    eq = indices(df, EQ_NORM, log_pop=False)
    nat = indices(df, rng, log_pop=True)
    for c in eq.columns:
        df[c] = nat[c]
        df[c + '_eq'] = eq[c]
    num = df.select_dtypes('number').columns
    df[num] = df[num].round(3)
    df.to_csv(os.path.join(SH, 'hazard_payam.csv'), index=False)

    wcols = [c for c in num if c not in ('area_km2', 'pop_2020', 'pop_dens')]
    cdf = df.groupby(['state', 'county']).apply(lambda x: pd.Series({
        **{k: (x[k] * x.area_km2).sum() / x.area_km2.sum() for k in wcols},
        'area_km2': x.area_km2.sum(), 'pop_2020': x.pop_2020.sum(), 'n_payams': len(x)}), include_groups=False).reset_index()
    for sfx in ('', '_eq'):
        cdf['R_class' + sfx] = pd.cut(cdf['R_overall' + sfx], BREAKS, labels=LABELS).astype(str)
        cdf['main_hazard' + sfx] = cdf[[h + sfx for h in HAZ]].idxmax(axis=1).str.replace(sfx, '', regex=False).str.replace('H_', '').str.replace('_', ' ')
    cdf.round(3).to_csv(os.path.join(SH, 'hazard_county.csv'), index=False)

    names = ['drought / dry spells', 'flood / heavy rain', 'heat', 'fire']
    rows = []
    for r in df.itertuples():
        for vc in VC_BY_COUNTY.get(r.county, VC_BY_COUNTY['ALL']):
            s = SENS[vc]
            hz = [r.H_drought * 0.75 + r.H_future_drying * 0.25, r.H_flood, r.H_heat, r.H_fire]
            contrib = [a * b for a, b in zip(hz, s)]
            hvc = sum(contrib) / sum(s) * min(sum(s) / 4 + 0.5, 1)
            rk = (hvc * r.E_exposure * r.V_vulnerability) ** (1 / 3)
            rows.append({'county': r.county, 'payam': r.payam, 'pcode': r.pcode, 'value_chain': vc, 'H_vc': round(hvc, 3), 'risk': round(rk, 3),
                         'main_hazard': names[contrib.index(max(contrib))],
                         'crop_list': 'county list (CDRD ToR)' if r.county in VC_BY_COUNTY else 'all 12 value chains'})
    vcd = pd.DataFrame(rows)
    vcd['risk_class'] = pd.cut(vcd.risk, BREAKS, labels=LABELS).astype(str)
    vcd.to_csv(os.path.join(SH, 'hazard_value_chain_payam.csv'), index=False)

    meta_path = os.path.join(SH, 'hazard_meta.json')
    meta = json.load(open(meta_path)) if os.path.exists(meta_path) else {}
    meta.update({'scoring': f'national: absolute indicators ({", ".join(NATIONAL)}) scaled between its {LO_PCT}th and {HI_PCT}th percentile across all payams; '
                            'population density on a log10 scale; SPI-3 and NDVI frequencies and CMIP6 changes keep the fixed ranges; columns ending _eq keep the Equatoria ranges of the script',
                 'norm_national': {k: [round(a, 3), round(b, 3)] for k, (a, b) in rng.items()}, 'norm_equatoria': EQ_NORM})
    json.dump(meta, open(meta_path, 'w'), indent=1)

    print('national ranges:', {k: (round(a, 2), round(b, 2)) for k, (a, b) in rng.items()})
    print('classes  national:', df.R_class.value_counts().to_dict(), '| Equatoria ranges:', df.R_class_eq.value_counts().to_dict())
    print('main hazard national:', df.main_hazard.value_counts().to_dict(), '| Equatoria ranges:', df.main_hazard_eq.value_counts().to_dict())
    print(cdf.sort_values('R_overall', ascending=False)[['county', 'R_overall', 'R_class', 'main_hazard']].head(12).to_string(index=False))
    print('vulnerability sources:', pd.Series(df.V_source).value_counts().to_dict(), '| access filled:', int(df.V_access.notna().sum()))
    print(cdf[cdf.county.isin(['Juba', 'Torit', 'Yambio'])][['county', 'R_class', 'main_hazard', 'R_class_eq', 'main_hazard_eq',
                                                            'H_drought', 'H_flood', 'H_heat', 'H_fire']].to_string(index=False))


if __name__ == '__main__':
    main()
