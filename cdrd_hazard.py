# -*- coding: utf-8 -*-
"""
CDRD climate hazard screening for all 79 counties (512 payams).

A batch port of the Code Editor script CDRD_climate_risk_screening_GEE.js (v1, 26 Nov 2026), which ran for Juba, Torit
and Yambio only. Same indicators, normalisation ranges, hazard weights, risk formula and value-chain sensitivities.
Changes, so it holds for the whole country:
  - growing season per county from its FEWS NET rainy season (v1 used March-November, right for Equatoria only);
  - flood frequency from the platform's Sentinel-1 v6 baseline (15-26 Sep 2017-2025), true 30 m means, built-up land
    excluded (v1 re-detected floods year by year with a simpler VV < -18 dB rule);
  - CMIP6 deltas per county (the model grid is about 25 km, so payams in a county share them);
  - vulnerability = the county's score from aa_out/p1_county_risk_profile.csv (0-10 -> 0-1) until the payam survey
    gives payam values (v1 put 0.5 everywhere).

Outputs (shared/): hazard_payam.csv, hazard_county.csv, hazard_value_chain_payam.csv, hazard_meta.json.
Run:  python cdrd_hazard.py            HAZARD_COUNTIES="Juba,Torit"  limits it for a test.
"""
import datetime as dt
import json
import os
import sys

import ee
import pandas as pd

import ee_util

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.environ.get('HAZARD_OUT_DIR', os.path.join(HERE, 'shared'))
os.makedirs(OUT, exist_ok=True)
COUNTIES = [c.strip() for c in os.environ.get('HAZARD_COUNTIES', '').split(',') if c.strip()]
CHUNK = int(os.environ.get('HAZARD_CHUNK', '40'))


def _hook(t, v, tb):
    while tb.tb_next:
        tb = tb.tb_next
    print(f"::error::{t.__name__} at line {tb.tb_lineno}: {' '.join(str(v).split())[:600]}")
    sys.__excepthook__(t, v, tb)


sys.excepthook = _hook


def note(m):
    print(m, flush=True)
    print(f'::notice::{m}', flush=True)


# --- configuration (v1 values) --------------------------------------------------------------------------------
BASE = (1991, 2020)
RECENT = (2001, 2025)
FIRE_END = 2024
HIST, PROJ = ('1995-01-01', '2015-01-01'), ('2041-01-01', '2061-01-01')
MODELS = ['ACCESS-CM2', 'EC-Earth3', 'GFDL-ESM4', 'MIROC6', 'MPI-ESM1-2-HR', 'MRI-ESM2-0', 'NorESM2-MM', 'UKESM1-0-LL']
HOT_K = 308.15
NORM = {'drought_freq': (0, 30), 'ndvi_freq': (0, 40), 'dry_pentads': (2, 14), 'flood_freq': (0, 50), 'r20': (2, 15),
        'hot_days': (0, 120), 'dtx_245': (1, 3), 'dpr_245': (10, -10), 'fire_freq': (0, 80), 'crop_frac': (0, 0.6),
        'pop_dens': (0, 200)}
W = {'drought': 0.30, 'flood': 0.25, 'heat': 0.20, 'fire': 0.10, 'future': 0.15}
VC_BY_COUNTY = {
    'Juba': ['maize', 'sorghum', 'groundnut', 'sesame', 'cassava', 'sweet_potato', 'yams', 'vegetables'],
    'Torit': ['maize', 'sorghum', 'millet', 'groundnut', 'sesame', 'cassava', 'sweet_potato', 'irish_potato', 'yams', 'vegetables', 'fruits'],
    'Yambio': ['maize', 'sorghum', 'rice', 'millet', 'groundnut', 'sesame', 'cassava', 'sweet_potato', 'irish_potato', 'yams'],
    'ALL': ['maize', 'sorghum', 'millet', 'rice', 'groundnut', 'sesame', 'cassava', 'sweet_potato', 'irish_potato', 'yams', 'vegetables', 'fruits']}
SENS = {'maize': [0.9, 0.6, 0.7, 0.3], 'sorghum': [0.5, 0.5, 0.4, 0.3], 'millet': [0.4, 0.4, 0.3, 0.3], 'rice': [0.8, 0.3, 0.6, 0.2],
        'groundnut': [0.7, 0.7, 0.5, 0.2], 'sesame': [0.5, 0.8, 0.4, 0.3], 'cassava': [0.3, 0.6, 0.3, 0.6], 'sweet_potato': [0.5, 0.6, 0.5, 0.3],
        'irish_potato': [0.8, 0.7, 0.9, 0.2], 'yams': [0.5, 0.5, 0.4, 0.4], 'vegetables': [0.9, 0.8, 0.9, 0.2], 'fruits': [0.6, 0.6, 0.6, 0.5]}
PAYAM = 'users/penuelabi/ssd_payam'
COUNTY_ASSET = 'projects/sudan-1575919084043/assets/county_cdrd'
BASELINE = 'projects/sudan-1575919084043/assets/flood_baseline_s1v6_0915_0926_2017_2025'


def key(s):
    return ''.join(ch for ch in str(s).lower() if ch.isalnum())


# --- growing season per county from the FEWS NET rainy season ---------------------------------------------------
cal = json.load(open(os.path.join(HERE, 'shared', 'crop_calendar_by_zone.json')))['zones']
cty = json.load(open(os.path.join(HERE, 'shared', 'county_cdrd.json')))['counties']
risk = pd.read_csv(os.path.join(HERE, 'aa_out', 'p1_county_risk_profile.csv'))
V_COUNTY = {key(r.county): (float(r.vulnerability) / 10 if pd.notna(r.vulnerability) else None) for r in risk.itertuples()}


def season_of(zone):
    rows = cal.get(zone, {}).get('seasonal', {}).get('Rainy season')
    if not rows:
        return None
    ms = sorted({c[0] + 1 for c in rows})
    return (ms[0], ms[-1])          # first and last rainy month (1-12); gaps inside the season are kept in it


SEASON = {}
for c in cty:
    s = season_of(c['primary_zone'])
    SEASON[key(c['county'])] = s or (4, 10)

ee_util.init_ee()
payams = ee.FeatureCollection(PAYAM)
if COUNTIES:
    payams = payams.filter(ee.Filter.inList('ADM2_EN', COUNTIES))
n = payams.size().getInfo()
if not n:
    raise SystemExit('No payams matched HAZARD_COUNTIES')
info = pd.DataFrame([f['properties'] for f in payams.map(lambda f: ee.Feature(None, {
    'pcode': f.get('ADM3_PCODE'), 'payam': f.get('ADM3_EN'), 'county': f.get('ADM2_EN'), 'state': f.get('ADM1_EN'),
    'area_km2': f.geometry().area(100).divide(1e6)})).getInfo()['features']])
info['season'] = info['county'].map(lambda c: SEASON.get(key(c), (4, 10)))
note(f'{n} payams in {info.county.nunique()} counties; {info.season.nunique()} distinct growing seasons')

# --- season-independent images -----------------------------------------------------------------------------------
chirps = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY').select('precipitation')
chirpsP = ee.ImageCollection('UCSB-CHG/CHIRPS/PENTAD').select('precipitation')


def annual_img(y):
    y = ee.Number(y)
    d0 = ee.Date.fromYMD(y, 1, 1)
    day = chirps.filterDate(d0, d0.advance(1, 'year'))
    return (day.sum().rename('rain').addBands(day.map(lambda i: i.gt(20)).sum().rename('r20'))
            .addBands(ee.Image.constant(y).float().rename('year')).set('year', y))


annual = ee.ImageCollection.fromImages(ee.List.sequence(BASE[0], RECENT[1]).map(annual_img))
base_f = ee.Filter.rangeContains('year', BASE[0], BASE[1])
rec_f = ee.Filter.rangeContains('year', RECENT[0], RECENT[1])
rain_mean = annual.filter(base_f).select('rain').mean().rename('rain_mean')
rain_cv = annual.filter(base_f).select('rain').reduce(ee.Reducer.stdDev()).divide(rain_mean).multiply(100).rename('rain_cv')
rain_trend = annual.select(['year', 'rain']).reduce(ee.Reducer.sensSlope()).select('slope').rename('rain_trend')
r20 = annual.filter(rec_f).select('r20').mean().rename('r20')

era = ee.ImageCollection('ECMWF/ERA5_LAND/DAILY_AGGR').select('temperature_2m_max')


def heat_img(y):
    y = ee.Number(y)
    c = era.filterDate(ee.Date.fromYMD(y, 1, 1), ee.Date.fromYMD(y.add(1), 1, 1))
    return (c.map(lambda i: i.gt(HOT_K)).sum().rename('hot_days').addBands(c.mean().subtract(273.15).rename('tmax'))
            .addBands(ee.Image.constant(y).float().rename('year')))


heat = ee.ImageCollection.fromImages(ee.List.sequence(RECENT[0], RECENT[1]).map(heat_img))
hot_days = heat.select('hot_days').mean().rename('hot_days')
tmax_trend = heat.select(['year', 'tmax']).reduce(ee.Reducer.sensSlope()).select('slope').multiply(10).rename('tmax_trend')

mcd = ee.ImageCollection('MODIS/061/MCD64A1').select('BurnDate')
fire_freq = ee.ImageCollection.fromImages(ee.List.sequence(RECENT[0], FIRE_END).map(
    lambda y: mcd.filterDate(ee.Date.fromYMD(ee.Number(y), 1, 1), ee.Date.fromYMD(ee.Number(y).add(1), 1, 1)).max().gt(0).unmask(0)
)).mean().multiply(100).rename('fire_freq')

# Access: travel time to the nearest city (Oxford/MAP 2015, minutes), a payam-level input to vulnerability
travel = ee.Image('Oxford/MAP/accessibility_to_cities_2015_v1_0').select('accessibility').rename('travel_min')
indep = ee.Image.cat([rain_mean, rain_cv, rain_trend, r20, hot_days, tmax_trend, fire_freq, travel])

# 250 m layers: flood frequency (v6 baseline, built-up excluded, true 30 m mean) and cropland share
wc = ee.ImageCollection('ESA/WorldCover/v200').first()
built = wc.eq(50).Or(ee.Image('JRC/GHSL/P2023A/GHS_BUILT_S/2025').select('built_surface').gt(500))
bimg = ee.Image(BASELINE)
proj250 = ee.Projection('EPSG:4326').atScale(250)
freq30 = (bimg.select('n_flood').unmask(0).divide(bimg.select('n_years').max(1)).multiply(built.Not().unmask(1))
          .updateMask(bimg.select('n_years').unmask(0).gte(5)).setDefaultProjection(bimg.select('n_flood').projection()))
flood_freq = freq30.reduceResolution(ee.Reducer.mean(), maxPixels=2048).reproject(proj250).multiply(100).rename('flood_freq')
crop_frac = wc.eq(40).reduceResolution(ee.Reducer.mean(), maxPixels=2048).reproject(proj250).rename('crop_frac')
fine = ee.Image.cat([flood_freq, crop_frac])

wp = ee.ImageCollection('WorldPop/GP/100m/pop').filter(ee.Filter.eq('country', 'SSD')).filter(ee.Filter.eq('year', 2020))
pop = wp.mosaic().rename('pop').setDefaultProjection(wp.first().projection())     # a mosaic has no projection of its own
pop_1km = pop.reduceResolution(ee.Reducer.sum().unweighted(), maxPixels=2048).reproject(ee.Projection('EPSG:4326').atScale(1000))

# --- season-dependent images (SPI-3 drought frequency, dry pentads, NDVI anomaly frequency) ----------------------
n_months = (RECENT[1] - BASE[0] + 1) * 12
monthly = ee.ImageCollection.fromImages(ee.List.sequence(0, n_months - 1).map(lambda m: (
    lambda d0: chirps.filterDate(d0, d0.advance(1, 'month')).sum().rename('p')
    .set('system:time_start', d0.millis(), 'month', d0.get('month'), 'year', d0.get('year')))(ee.Date.fromYMD(BASE[0], 1, 1).advance(m, 'month'))))
p3 = ee.ImageCollection.fromImages(ee.List.sequence(2, n_months - 1).map(lambda m: (
    lambda d0: monthly.filterDate(d0.advance(-2, 'month'), d0.advance(1, 'month')).sum().rename('p3')
    .set('system:time_start', d0.millis(), 'month', d0.get('month'), 'year', d0.get('year')))(ee.Date.fromYMD(BASE[0], 1, 1).advance(m, 'month'))))


def spi_month(mo):
    sub = p3.filter(ee.Filter.eq('month', mo))
    b = sub.filter(base_f)
    mu, sd = b.mean(), b.reduce(ee.Reducer.stdDev()).max(1)
    return sub.map(lambda i: i.subtract(mu).divide(sd).rename('spi3').copyProperties(i, ['system:time_start', 'month', 'year']))


spi3 = ee.ImageCollection(ee.FeatureCollection(ee.List.sequence(1, 12).map(spi_month)).flatten())
modis = ee.ImageCollection('MODIS/061/MOD13Q1').select('NDVI')


def season_images(s0, s1):
    in_season = ee.Filter.calendarRange(s0, s1, 'month')
    drought = spi3.filter(rec_f).filter(ee.Filter.rangeContains('month', s0, s1)).map(lambda i: i.lt(-1)).mean().multiply(100).rename('drought_freq')
    dry = ee.ImageCollection.fromImages(ee.List.sequence(RECENT[0], RECENT[1]).map(
        lambda y: chirpsP.filterDate(ee.Date.fromYMD(ee.Number(y), 1, 1), ee.Date.fromYMD(ee.Number(y).add(1), 1, 1))
        .filter(in_season).map(lambda i: i.lt(5)).sum())).mean().rename('dry_pentads')
    nd = ee.ImageCollection.fromImages(ee.List.sequence(RECENT[0], RECENT[1]).map(
        lambda y: modis.filterDate(ee.Date.fromYMD(ee.Number(y), 1, 1), ee.Date.fromYMD(ee.Number(y).add(1), 1, 1))
        .filter(in_season).mean().multiply(0.0001).rename('ndvi')))
    ndvi_freq = nd.map(lambda i: i.subtract(nd.mean()).divide(nd.reduce(ee.Reducer.stdDev()).max(0.005)).lt(-1)).mean().multiply(100).rename('ndvi_freq')
    return ee.Image.cat([drought, dry, ndvi_freq])


# --- reduce to payams --------------------------------------------------------------------------------------------
def reduce(img, fc, scale, reducer=None, tile=4):
    out = []
    lst = fc.toList(fc.size())
    m = fc.size().getInfo()
    for a in range(0, m, CHUNK):
        part = ee.FeatureCollection(lst.slice(a, a + CHUNK))
        res = img.reduceRegions(part, reducer or ee.Reducer.mean(), scale, tileScale=tile).getInfo()['features']
        out += [f['properties'] for f in res]
    return pd.DataFrame(out)


slim = payams.map(lambda f: ee.Feature(f.geometry(), {'pcode': f.get('ADM3_PCODE')}))
t0 = dt.datetime.utcnow()
a = reduce(indep, slim, 5000)
note(f'rain, heat and fire indicators done ({(dt.datetime.utcnow() - t0).seconds} s)')
b = reduce(fine, slim, 250, tile=8)
note('flood frequency and cropland done')
p = reduce(pop_1km, slim, 1000, ee.Reducer.sum(), tile=8).rename(columns={'sum': 'pop_2020'})
note('population done')
parts = []
for s in sorted(info.season.unique()):
    codes = info.loc[info.season == s, 'pcode'].tolist()
    sub = slim.filter(ee.Filter.inList('pcode', codes))
    parts.append(reduce(season_images(int(s[0]), int(s[1])), sub, 5000))
    note(f'season {s[0]}-{s[1]}: {len(codes)} payams done')
c = pd.concat(parts, ignore_index=True)

df = info.merge(a, on='pcode', how='left').merge(b, on='pcode', how='left').merge(p[['pcode', 'pop_2020']], on='pcode', how='left').merge(c, on='pcode', how='left')
df['pop_dens'] = df['pop_2020'] / df['area_km2']

# --- CMIP6 per county (8 models, ensemble median), joined to payams -------------------------------------------
gddp = ee.ImageCollection('NASA/GDDP-CMIP6')
counties_fc = ee.FeatureCollection(COUNTY_ASSET).select(['county'])
if COUNTIES:
    counties_fc = counties_fc.filter(ee.Filter.inList('county', COUNTIES))


def period_mean(model, scen, period):
    c2 = gddp.filter(ee.Filter.eq('model', model)).filter(ee.Filter.eq('scenario', scen)).filterDate(*period)
    return c2.select('pr').mean().multiply(86400 * 365.25).rename('pr').addBands(c2.select('tasmax').mean().subtract(273.15).rename('tasmax'))


rows = []
for mdl in MODELS:
    for scen, period in (('historical', HIST), ('ssp245', PROJ), ('ssp585', PROJ)):
        try:
            res = period_mean(mdl, scen, period).reduceRegions(counties_fc, ee.Reducer.mean(), 25000, tileScale=4).getInfo()['features']
            rows += [{'model': mdl, 'scen': scen, **f['properties']} for f in res]
        except Exception as e:
            print(f'  CMIP6 {mdl} {scen} skipped: {str(e)[:120]}')
note(f'CMIP6: {len({(r["model"], r["scen"]) for r in rows})} of {len(MODELS) * 3} model-scenario runs read')
cm = pd.DataFrame(rows)
proj_rows = []
for (cname, mdl), g in cm.groupby(['county', 'model']):
    h = g[g.scen == 'historical']
    if h.empty:
        continue
    for scen in ('ssp245', 'ssp585'):
        f = g[g.scen == scen]
        if f.empty:
            continue
        proj_rows.append({'county': cname, 'model': mdl, 'scen': scen,
                          'dpr': 100 * (f.pr.iloc[0] - h.pr.iloc[0]) / h.pr.iloc[0], 'dtx': f.tasmax.iloc[0] - h.tasmax.iloc[0]})
pj = pd.DataFrame(proj_rows)
proj = pj.groupby(['county', 'scen']).agg(dpr=('dpr', 'median'), dtx=('dtx', 'median'), wet_share=('dpr', lambda x: (x > 0).mean()),
                                         n_models=('model', 'nunique')).reset_index()
pw = proj.pivot(index='county', columns='scen')
pw.columns = [f'{a}_{b[3:]}' for a, b in pw.columns]
pw = pw.reset_index()
pw['k'] = pw['county'].map(key)
df['k'] = df['county'].map(key)
df = df.merge(pw.drop(columns=['county']), on='k', how='left')


# --- indices (v1 formulas) ---------------------------------------------------------------------------------------
def nrm(col):
    lo, hi = NORM[col]
    a_, b_ = min(lo, hi), max(lo, hi)
    s = ((pd.to_numeric(df[col], errors='coerce').fillna(a_).clip(a_, b_)) - a_) / (b_ - a_)
    return 1 - s if lo > hi else s


df['H_drought'] = (nrm('drought_freq') + nrm('ndvi_freq') + nrm('dry_pentads')) / 3
df['H_flood'] = 0.6 * nrm('flood_freq') + 0.4 * nrm('r20')
df['H_heat'] = 0.6 * nrm('hot_days') + 0.4 * nrm('dtx_245')
df['H_fire'] = nrm('fire_freq')
df['H_future_drying'] = nrm('dpr_245')
df['H_composite'] = (W['drought'] * df.H_drought + W['flood'] * df.H_flood + W['heat'] * df.H_heat
                     + W['fire'] * df.H_fire + W['future'] * df.H_future_drying)
df['E_exposure'] = (0.5 * nrm('crop_frac') + 0.5 * nrm('pop_dens')).clip(lower=0.01)
df['V_county'] = df['k'].map(V_COUNTY)
df['V_vulnerability'] = df['V_county']
df['V_source'] = df['V_vulnerability'].map(lambda v: 'county (risk profile)' if pd.notna(v) else 'default 0.5')
df['V_vulnerability'] = df['V_vulnerability'].fillna(0.5)
df['R_overall'] = (df.H_composite * df.E_exposure * df.V_vulnerability) ** (1 / 3)
df['R_class'] = pd.cut(df.R_overall, [-1, 0.2, 0.35, 0.5, 0.65, 9], labels=['Very low', 'Low', 'Medium', 'High', 'Very high']).astype(str)
df['main_hazard'] = df[['H_drought', 'H_flood', 'H_heat', 'H_fire', 'H_future_drying']].idxmax(axis=1).str.replace('H_', '').str.replace('_', ' ')
df['season'] = df['season'].map(lambda s: f'{s[0]}-{s[1]}')

cols = ['state', 'county', 'payam', 'pcode', 'area_km2', 'season', 'rain_mean', 'rain_cv', 'rain_trend', 'r20', 'dry_pentads',
        'drought_freq', 'ndvi_freq', 'hot_days', 'tmax_trend', 'fire_freq', 'flood_freq', 'crop_frac', 'pop_2020', 'pop_dens', 'travel_min',
        'dpr_245', 'dtx_245', 'wet_share_245', 'dpr_585', 'dtx_585', 'wet_share_585', 'n_models_245',
        'H_drought', 'H_flood', 'H_heat', 'H_fire', 'H_future_drying', 'H_composite', 'E_exposure', 'V_county', 'V_vulnerability', 'V_source',
        'R_overall', 'R_class', 'main_hazard']
for col in cols:
    if col not in df:
        df[col] = None
out = df[cols].copy()
num = out.select_dtypes('number').columns
out[num] = out[num].round(3)
out.to_csv(os.path.join(OUT, 'hazard_payam.csv'), index=False)

# county = area-weighted mean of its payams (population summed)
wcols = [x for x in num if x not in ('area_km2', 'pop_2020', 'pop_dens')]
g = out.groupby(['state', 'county'])
cdf = g.apply(lambda x: pd.Series({**{k: (x[k] * x.area_km2).sum() / x.area_km2.sum() for k in wcols},
                                    'area_km2': x.area_km2.sum(), 'pop_2020': x.pop_2020.sum(), 'n_payams': len(x)}), include_groups=False).reset_index()
cdf['R_class'] = pd.cut(cdf.R_overall, [-1, 0.2, 0.35, 0.5, 0.65, 9], labels=['Very low', 'Low', 'Medium', 'High', 'Very high']).astype(str)
cdf['main_hazard'] = cdf[['H_drought', 'H_flood', 'H_heat', 'H_fire', 'H_future_drying']].idxmax(axis=1).str.replace('H_', '').str.replace('_', ' ')
cdf.round(3).to_csv(os.path.join(OUT, 'hazard_county.csv'), index=False)

# value-chain risk by payam (v1 overlay)
names = ['drought / dry spells', 'flood / heavy rain', 'heat', 'fire']
vc_rows = []
for r in out.itertuples():
    for vc in VC_BY_COUNTY.get(r.county, VC_BY_COUNTY['ALL']):
        s = SENS[vc]
        hd = r.H_drought * 0.75 + r.H_future_drying * 0.25
        hz = [hd, r.H_flood, r.H_heat, r.H_fire]
        contrib = [h * w for h, w in zip(hz, s)]
        den = sum(s)
        hvc = sum(contrib) / den * min(den / 4 + 0.5, 1)
        risk_v = (hvc * r.E_exposure * r.V_vulnerability) ** (1 / 3)
        vc_rows.append({'county': r.county, 'payam': r.payam, 'pcode': r.pcode, 'value_chain': vc, 'H_vc': round(hvc, 3),
                        'risk': round(risk_v, 3), 'main_hazard': names[contrib.index(max(contrib))],
                        'crop_list': 'county list (CDRD ToR)' if r.county in VC_BY_COUNTY else 'all 12 value chains'})
vcd = pd.DataFrame(vc_rows)
vcd['risk_class'] = pd.cut(vcd.risk, [-1, 0.2, 0.35, 0.5, 0.65, 9], labels=['Very low', 'Low', 'Medium', 'High', 'Very high']).astype(str)
vcd.to_csv(os.path.join(OUT, 'hazard_value_chain_payam.csv'), index=False)

json.dump({'generated': dt.datetime.utcnow().strftime('%Y-%m-%d %H:%M UTC'), 'method': 'CDRD_climate_risk_screening_GEE.js v1, batch port',
           'baseline': BASE, 'recent': RECENT, 'norm': NORM, 'weights': W, 'season_source': 'FEWS NET rainy season of the county primary zone',
           'flood_source': 'Sentinel-1 v6 baseline 15-26 Sep 2017-2025, built-up excluded, 30 m means',
           'vulnerability_source': 'county vulnerability from aa_out/p1_county_risk_profile.csv (0-10 scaled to 0-1); default 0.5 where missing',
           'cmip6': {'models': MODELS, 'hist': HIST, 'proj': PROJ, 'scale_m': 25000}},
          open(os.path.join(OUT, 'hazard_meta.json'), 'w'), indent=1)

note(f'{len(out)} payams: risk classes {out.R_class.value_counts().to_dict()}; main hazards {out.main_hazard.value_counts().to_dict()}')
note(f'{len(cdf)} counties; empty indicator cells: ' + ', '.join(f'{k} {int(out[k].isna().sum())}' for k in
     ['drought_freq', 'ndvi_freq', 'dry_pentads', 'hot_days', 'fire_freq', 'flood_freq', 'dpr_245']))
for nm in ('Juba', 'Torit', 'Yambio'):
    x = cdf[cdf.county == nm]
    if len(x):
        note(f'{nm}: H {x.H_composite.iloc[0]:.2f}, risk {x.R_overall.iloc[0]:.2f} ({x.R_class.iloc[0]}), main hazard {x.main_hazard.iloc[0]}, '
             f'drought {x.drought_freq.iloc[0]:.0f}%, hot days {x.hot_days.iloc[0]:.0f}, flood {x.flood_freq.iloc[0]:.1f}%')
