# -*- coding: utf-8 -*-
"""
Monthly Nino-3.4 sea-surface temperature (5N-5S, 170W-120W) from NOAA OISST v2.1 in Earth Engine, with anomaly against the
1991-2020 mean of the same calendar month. Output only: ENSO_OUT_DIR/nino34_monthly.csv (month, sst_c, anom_c).
This is an OISST-based index, so it differs slightly from NOAA's ERSST-based ONI.
"""
import os

import ee
import pandas as pd

import ee_util

OUT = os.environ.get('ENSO_OUT_DIR', 'enso_out')
os.makedirs(OUT, exist_ok=True)
ee_util.init_ee()
box = ee.Geometry.Rectangle([-170, -5, -120, 5])
col = ee.ImageCollection('NOAA/CDR/OISST/V2_1').select('sst')
rows = []
for y in range(1991, 2027):
    for m in range(1, 13):
        s = ee.Date.fromYMD(y, m, 1)
        c = col.filterDate(s, s.advance(1, 'month'))
        if c.size().getInfo() == 0:
            continue
        v = c.mean().multiply(0.01).reduceRegion(ee.Reducer.mean(), box, 27830, maxPixels=1e9).get('sst').getInfo()
        rows.append(dict(month=f'{y}-{m:02d}', sst_c=v))
    print(y, flush=True)
df = pd.DataFrame(rows)
df['cal'] = df['month'].str[5:]
base = df[(df['month'] >= '1991-01') & (df['month'] <= '2020-12')].groupby('cal')['sst_c'].mean()
df['anom_c'] = df['sst_c'] - df['cal'].map(base)
df.drop(columns='cal').round(3).to_csv(os.path.join(OUT, 'nino34_monthly.csv'), index=False)
print('months', len(df))
