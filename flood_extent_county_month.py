# -*- coding: utf-8 -*-
"""
Monthly Sentinel-1 flooded area per county, using the same v6 masked method as export_flood_extent.py but over a calendar
month instead of the last 12 days, so it can serve as an observed flood outcome for trigger testing.

For each month of YEAR: flooded = max over the month of open water (VV < -18 dB) OR flooded vegetation (VV rise >= 4 dB and
VV-VH rise >= 1 dB vs the fixed Feb-Mar 2017-2019 dry reference), both orbit passes, HAND <= 5 m, permanent water and built-up
land removed, upland states limited to the water mask. 'covered' = imaged at least once in the month (no image is never read as
dry). Output columns: county, month, flooded_km2, covered_km2, county_km2, scenes.

Output only: FLOOD_OUT_DIR/flood_extent_county_month_<YEAR>.csv. Env: GEE_SERVICE_ACCOUNT_KEY, FLOOD_YEAR, FLOOD_OUT_DIR.
"""
import calendar
import os
import time

import ee
import pandas as pd

import ee_util

YEAR = int(os.environ['FLOOD_YEAR'])
OUT = os.environ.get('FLOOD_OUT_DIR', 'flood_out')
os.makedirs(OUT, exist_ok=True)
COUNTY_ASSET = 'projects/sudan-1575919084043/assets/county_cdrd'
DRY_REF_ASSET = 'projects/sudan-1575919084043/assets/s1_dry_ref_FebMar_2017_2019c'
BASELINE_ASSET = 'projects/sudan-1575919084043/assets/flood_baseline_s1v6_0915_0926_2017_2025'
ADMIN_ASSET = 'users/penuelabi/ssd_payam'
WATER_VV_DB, FLOODVEG_RISE_DB, RATIO_RISE_DB = -18, 4, 1
UPLAND_STATES = ['Central Equatoria', 'Eastern Equatoria', 'Western Equatoria', 'Western Bahr el Ghazal']
HAND_MAX_M, SPECKLE_M, PERM_WATER_OCC, MASK_BUFFER_M = 5, 50, 75, 1000
PASSES = [('ASCENDING', 'asc'), ('DESCENDING', 'desc')]
SCALE = 100

ee_util.init_ee()
roi = ee.Geometry.Polygon([[[23.5, 12.5], [35.5, 12.5], [35.5, 3.0], [23.5, 3.0]]])
counties = ee.FeatureCollection(COUNTY_ASSET).select(['county'])
s1 = (ee.ImageCollection('COPERNICUS/S1_GRD').filterBounds(roi).filter(ee.Filter.eq('instrumentMode', 'IW'))
      .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VV'))
      .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VH')).select(['VV', 'VH']))
dref = ee.Image(DRY_REF_ASSET)
smooth = lambda i: i.focalMedian(SPECKLE_M, 'circle', 'meters')
upland = (ee.Image(0).paint(ee.FeatureCollection(ADMIN_ASSET).filter(ee.Filter.inList('ADM1_EN', UPLAND_STATES)), 1).rename('upland'))
jrc_buf = ee.Image('JRC/GSW1_4/GlobalSurfaceWater').select('max_extent').unmask(0).eq(1).focalMax(MASK_BUFFER_M, 'circle', 'meters')
try:
    ee.data.getAsset(BASELINE_ASSET)
    water_mask = ee.Image(BASELINE_ASSET).select('water_mask').unmask(0).gt(0)
except Exception:
    water_mask = jrc_buf
veg_allowed = upland.Not().Or(water_mask)
lowland = ee.Image('MERIT/Hydro/v1_0_1').select('hnd').lte(HAND_MAX_M)
perm = ee.Image('JRC/GSW1_4/GlobalSurfaceWater').select('occurrence').unmask(0).gte(PERM_WATER_OCC)
BUILT = (ee.ImageCollection('ESA/WorldCover/v200').first().eq(50)
         .Or(ee.Image('JRC/GHSL/P2023A/GHS_BUILT_S/2025').select('built_surface').gt(500)))
area_km2 = ee.Image.pixelArea().divide(1e6)


def month_rows(y, m):
    start = ee.Date.fromYMD(y, m, 1)
    end = start.advance(1, 'month')
    n = s1.filterDate(start, end).size().getInfo()
    month = f'{y}-{m:02d}'
    if n == 0:
        return [dict(county=f['properties']['county'], month=month, flooded_km2=None, covered_km2=0.0, scenes=0)
                for f in counties.getInfo()['features']]
    fl_parts, cov_parts = [], []
    for pass_name, tag in PASSES:
        wet = s1.filter(ee.Filter.eq('orbitProperties_pass', pass_name)).filterDate(start, end)
        if wet.size().getInfo() == 0:
            continue
        d_vv, d_vh = smooth(dref.select(f'{tag}_VV')), smooth(dref.select(f'{tag}_VH'))
        w_vv, w_vh = smooth(wet.select('VV').max()), smooth(wet.select('VH').max())
        water = wet.select('VV').map(lambda i: smooth(i).lt(WATER_VV_DB)).max()
        veg = (w_vv.subtract(d_vv).gte(FLOODVEG_RISE_DB)
               .And(w_vv.subtract(w_vh).subtract(d_vv.subtract(d_vh)).gte(RATIO_RISE_DB)).And(veg_allowed))
        fl_parts.append(water.unmask(0).Or(veg.unmask(0)).toByte())
        cov_parts.append(wet.select('VV').map(lambda i: i.mask().gt(0)).max().And(d_vv.mask()).unmask(0).toByte())
    flooded = ee.ImageCollection(fl_parts).max().And(lowland).And(perm.Not()).And(BUILT.Not().unmask(1))
    covered = ee.ImageCollection(cov_parts).max()
    img = ee.Image.cat([flooded.multiply(area_km2).rename('flooded_km2'), covered.multiply(area_km2).rename('covered_km2')])
    red = img.reduceRegions(collection=counties, reducer=ee.Reducer.sum(), scale=SCALE, tileScale=8)
    rows = []
    for f in red.getInfo()['features']:
        p = f['properties']
        rows.append(dict(county=p['county'], month=month, flooded_km2=p.get('flooded_km2'), covered_km2=p.get('covered_km2'), scenes=n))
    return rows


rows = []
for m in range(1, 13):
    for attempt in range(4):
        try:
            rows += month_rows(YEAR, m)
            print(f'{YEAR}-{m:02d} done', flush=True)
            break
        except Exception as ex:
            print(f'  {YEAR}-{m:02d} attempt {attempt + 1} failed: {str(ex)[:150]}', flush=True)
            time.sleep(20 * (attempt + 1))
    else:
        print(f'  SKIPPED {YEAR}-{m:02d}', flush=True)
df = pd.DataFrame(rows)
df.round(3).to_csv(os.path.join(OUT, f'flood_extent_county_month_{YEAR}.csv'), index=False)
print('rows', len(df))
