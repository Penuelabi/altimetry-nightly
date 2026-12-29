# -*- coding: utf-8 -*-
"""
Daily CHIRPS rain per county and over each county's UPSTREAM catchment (HydroBASINS level-6 sub-basins upstream of the
county's own basin, same tracing as county_station_link.py), one calendar year, for dry-spell, onset and headwater-rain signals.

Output only: RAIN_OUT_DIR/county_daily_rain_<YEAR>.csv  (county, date, rain_county_mm, rain_upstream_mm)
Nothing is written to Drive or main. Env: RAIN_YEAR, GEE_SERVICE_ACCOUNT_KEY, ALTIMETRY_OUT_DIR, BULLETIN_OUT_DIR, RAIN_OUT_DIR.
"""
import calendar
import os
import time

import ee
import pandas as pd

import county_station_link as L

YEAR = int(os.environ['RAIN_YEAR'])
OUT = os.environ.get('RAIN_OUT_DIR', 'rain_out')
os.makedirs(OUT, exist_ok=True)

stations = L.load_stations()
counties = L.load_counties()
sets = L.build_catchment_sets(stations, counties)
if sets is None:
    raise SystemExit('catchment sets unavailable')
county_up = sets[2]

COUNTY_ASSET = 'projects/sudan-1575919084043/assets/county_cdrd'
cfc = ee.FeatureCollection(COUNTY_ASSET).select(['county'])
hb = ee.FeatureCollection(f'WWF/HydroSHEDS/v1/Basins/hybas_{L.HYBAS_LEVEL}').filterBounds(ee.Geometry.Rectangle(L.CATCHMENT_BBOX))
names = [f['properties']['county'] for f in cfc.getInfo()['features']]
up_feats = []
for c in names:
    ids = sorted(county_up.get(c, []))
    if not ids:
        continue
    geom = hb.filter(ee.Filter.inList('HYBAS_ID', ids)).geometry(maxError=1000)
    up_feats.append(ee.Feature(geom, {'county': c, 'n_basins': len(ids)}))
ufc = ee.FeatureCollection(up_feats)
chirps = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY').select('precipitation')


def run_month(m, fc, scale, tag):
    s = ee.Date.fromYMD(YEAR, m, 1)
    e = s.advance(1, 'month')
    col = chirps.filterDate(s, e)
    n = col.size().getInfo()
    if n == 0:
        return []
    img = col.toBands()
    red = img.reduceRegions(collection=fc, reducer=ee.Reducer.mean(), scale=scale, tileScale=8)
    rows = []
    for f in red.getInfo()['features']:
        p = f['properties']
        vals = [v for k, v in sorted(p.items()) if k not in ('county', 'n_basins')]
        for i, v in enumerate(vals):
            rows.append((p['county'], f'{YEAR}-{m:02d}-{i + 1:02d}', v, tag))
    return rows


rows = []
for m in range(1, 13):
    for attempt in range(4):
        try:
            rows += run_month(m, cfc, 5566, 'c')
            rows += run_month(m, ufc, 11132, 'u')
            print(f'{YEAR}-{m:02d} done', flush=True)
            break
        except Exception as ex:
            print(f'  {YEAR}-{m:02d} attempt {attempt + 1} failed: {str(ex)[:150]}', flush=True)
            time.sleep(20 * (attempt + 1))
    else:
        print(f'  SKIPPED {YEAR}-{m:02d}', flush=True)
df = pd.DataFrame(rows, columns=['county', 'date', 'rain_mm', 'kind'])
w = df.pivot_table(index=['county', 'date'], columns='kind', values='rain_mm').reset_index()
w.columns.name = None
w = w.rename(columns={'c': 'rain_county_mm', 'u': 'rain_upstream_mm'})
w.round(2).to_csv(os.path.join(OUT, f'county_daily_rain_{YEAR}.csv'), index=False)
print('rows', len(w), 'counties', w.county.nunique())
