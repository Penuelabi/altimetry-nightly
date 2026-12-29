# -*- coding: utf-8 -*-
"""
Monthly climate record per county, 2005 to now, for matching past hazard reports to rain and soil conditions.

For every county (county_cdrd asset) and month it writes one row:
  rain_mm            CHIRPS daily total (UCSB-CHG/CHIRPS/DAILY), county mean
  wet_days           days with >= 1 mm, mean over the county's pixels
  dry_days           days in the month minus wet_days
  heavy_days_20mm    days with >= 20 mm, mean over pixels
  max_day_mm         wettest single day, county mean of the pixel maxima
  evap_mm            actual evaporation (ERA5-Land monthly, total_evaporation_sum, as a positive depth)
  pet_mm             potential evaporation (ERA5-Land monthly, potential_evaporation_sum, positive depth)
  soil_m3m3_0_7cm    ERA5-Land volumetric_soil_water_layer_1
  soil_m3m3_7_28cm   ERA5-Land volumetric_soil_water_layer_2
  temp_c             2 m air temperature mean
plus, computed here against the 2005-2025 mean of the same calendar month:
  rain_anom_pct, soil_anom (m3/m3), wet_days_anom

Output only: CLIMATE_OUT_DIR/county_climate_monthly.csv. Nothing is committed, emailed or posted.
Env: GEE_SERVICE_ACCOUNT_KEY (as in ee_util.init_ee), CLIMATE_OUT_DIR, CLIMATE_START (YYYY-MM, default 2005-01),
     CLIMATE_COUNTIES (comma list, blank = all).
"""
import calendar
import os
import time
from datetime import date

import ee
import pandas as pd

from ee_util import init_ee

COUNTY_ASSET = 'projects/sudan-1575919084043/assets/county_cdrd'
OUT = os.environ.get('CLIMATE_OUT_DIR', 'climate_out')
START = os.environ.get('CLIMATE_START', '2005-01')
ONLY = [c.strip() for c in os.environ.get('CLIMATE_COUNTIES', '').split(',') if c.strip()]
os.makedirs(OUT, exist_ok=True)
init_ee()

fc = ee.FeatureCollection(COUNTY_ASSET).select(['county'])
if ONLY:
    fc = fc.filter(ee.Filter.inList('county', ONLY))

chirps = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY').select('precipitation')
era = ee.ImageCollection('ECMWF/ERA5_LAND/MONTHLY_AGGR')
last_chirps = ee.Date(chirps.sort('system:time_start', False).first().get('system:time_start'))
last_c = date.fromtimestamp(last_chirps.millis().getInfo() / 1000)
print('CHIRPS last day:', last_c)


def month_image(y, m):
    s = ee.Date.fromYMD(y, m, 1)
    e = s.advance(1, 'month')
    day = chirps.filterDate(s, e)
    rain = day.sum().rename('rain_mm')
    wet = day.map(lambda i: i.gte(1)).sum().rename('wet_days')
    heavy = day.map(lambda i: i.gte(20)).sum().rename('heavy_days_20mm')
    mx = day.max().rename('max_day_mm')
    em = era.filterDate(s, e).first()
    evap = em.select('total_evaporation_sum').multiply(-1000).rename('evap_mm')
    pet = em.select('potential_evaporation_sum').multiply(-1000).rename('pet_mm')
    sm1 = em.select('volumetric_soil_water_layer_1').rename('soil_m3m3_0_7cm')
    sm2 = em.select('volumetric_soil_water_layer_2').rename('soil_m3m3_7_28cm')
    t = em.select('temperature_2m').subtract(273.15).rename('temp_c')
    return rain.addBands([wet, heavy, mx, evap, pet, sm1, sm2, t])


def run_month(y, m):
    img = month_image(y, m)
    red = img.reduceRegions(collection=fc, reducer=ee.Reducer.mean(), scale=5566, tileScale=4)
    feats = red.getInfo()['features']
    rows = []
    for f in feats:
        p = f['properties']
        p['month'] = f'{y}-{m:02d}'
        rows.append(p)
    return rows


sy, sm = [int(x) for x in START.split('-')]
rows = []
y, m = sy, sm
while (y, m) <= (last_c.year, last_c.month):
    if (y, m) == (last_c.year, last_c.month) and last_c.day < calendar.monthrange(y, m)[1]:
        break  # incomplete month
    for attempt in range(4):
        try:
            rows += run_month(y, m)
            break
        except Exception as ex:
            print(f'  {y}-{m:02d} attempt {attempt + 1} failed: {str(ex)[:120]}')
            time.sleep(10 * (attempt + 1))
    else:
        print(f'  SKIPPED {y}-{m:02d}')
    if m == 1:
        print('done through', y, flush=True)
    y, m = (y + 1, 1) if m == 12 else (y, m + 1)

df = pd.DataFrame(rows)
df['days_in_month'] = df['month'].map(lambda s: calendar.monthrange(int(s[:4]), int(s[5:]))[1])
df['dry_days'] = (df['days_in_month'] - df['wet_days']).round(1)
df['cal'] = df['month'].str[5:]
base = df[(df['month'] >= '2005-01') & (df['month'] <= '2025-12')]
for col, out, rel in [('rain_mm', 'rain_anom_pct', True), ('soil_m3m3_7_28cm', 'soil_anom', False), ('wet_days', 'wet_days_anom', False)]:
    clim = base.groupby(['county', 'cal'])[col].mean().rename('clim').reset_index()
    d2 = df.merge(clim, on=['county', 'cal'], how='left')
    df[out] = ((d2[col] - d2['clim']) / d2['clim'].where(d2['clim'] > 0) * 100) if rel else (d2[col] - d2['clim'])
cols = ['county', 'month', 'rain_mm', 'rain_anom_pct', 'wet_days', 'dry_days', 'wet_days_anom', 'heavy_days_20mm', 'max_day_mm',
        'evap_mm', 'pet_mm', 'soil_m3m3_0_7cm', 'soil_m3m3_7_28cm', 'soil_anom', 'temp_c']
df[cols].round(3).to_csv(os.path.join(OUT, 'county_climate_monthly.csv'), index=False)
print('rows', len(df), 'counties', df['county'].nunique())
