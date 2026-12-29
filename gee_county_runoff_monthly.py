# -*- coding: utf-8 -*-
"""
Monthly ERA5-Land runoff per county, 2005 to now (one light job, same pattern as gee_county_climate_monthly.py).
Columns: county, month, runoff_mm (total), surface_runoff_mm, subsurface_runoff_mm, era5_precip_mm.
Output only: RUNOFF_OUT_DIR/county_runoff_monthly.csv. Env: GEE_SERVICE_ACCOUNT_KEY, RUNOFF_OUT_DIR.
"""
import os
import time

import ee
import pandas as pd

from ee_util import init_ee

OUT = os.environ.get('RUNOFF_OUT_DIR', 'runoff_out')
os.makedirs(OUT, exist_ok=True)
init_ee()
fc = ee.FeatureCollection('projects/sudan-1575919084043/assets/county_cdrd').select(['county'])
era = ee.ImageCollection('ECMWF/ERA5_LAND/MONTHLY_AGGR')


def run_month(y, m):
    s = ee.Date.fromYMD(y, m, 1)
    im = era.filterDate(s, s.advance(1, 'month')).first()
    img = ee.Image.cat([im.select('runoff_sum').multiply(1000).rename('runoff_mm'),
                        im.select('surface_runoff_sum').multiply(1000).rename('surface_runoff_mm'),
                        im.select('sub_surface_runoff_sum').multiply(1000).rename('subsurface_runoff_mm'),
                        im.select('total_precipitation_sum').multiply(1000).rename('era5_precip_mm')])
    red = img.reduceRegions(collection=fc, reducer=ee.Reducer.mean(), scale=11132, tileScale=4)
    return [dict(county=f['properties']['county'], month=f'{y}-{m:02d}', **{k: f['properties'].get(k) for k in
            ('runoff_mm', 'surface_runoff_mm', 'subsurface_runoff_mm', 'era5_precip_mm')}) for f in red.getInfo()['features']]


last = era.sort('system:time_start', False).first().date().format('YYYY-MM').getInfo()
rows = []
y, m = 2005, 1
while f'{y}-{m:02d}' <= last:
    for attempt in range(4):
        try:
            rows += run_month(y, m)
            break
        except Exception as ex:
            print(f'  {y}-{m:02d} attempt {attempt + 1} failed: {str(ex)[:150]}', flush=True)
            time.sleep(15 * (attempt + 1))
    else:
        print(f'  SKIPPED {y}-{m:02d}', flush=True)
    if m == 1:
        print('done through', y, flush=True)
    y, m = (y + 1, 1) if m == 12 else (y, m + 1)
df = pd.DataFrame(rows)
df.round(3).to_csv(os.path.join(OUT, 'county_runoff_monthly.csv'), index=False)
print('rows', len(df), 'counties', df['county'].nunique(), 'last month', last)
