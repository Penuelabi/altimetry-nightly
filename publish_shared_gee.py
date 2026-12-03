# -*- coding: utf-8 -*-
"""
Publish the shared county/payam tables as public Earth Engine table assets, so the GEE app can read them.

  projects/sudan-1575919084043/assets/payam_cdrd    payam polygons + shared/payam_cdrd.csv columns
  projects/sudan-1575919084043/assets/county_cdrd   county polygons (payams dissolved) + shared/county_cdrd.csv columns

New assets only; existing assets (county_hydroclimate, station_status, ...) are not touched.
Run after build_shared_data.py.  Env: PUBLISH_DRY=1 builds and checks the tables without exporting.
"""
import os

import ee
import pandas as pd

import ee_util

HERE = os.path.dirname(os.path.abspath(__file__))
SH = os.path.join(HERE, 'shared')
BASE = f'projects/{ee_util.PROJECT_ID}/assets'
PAYAM = 'users/penuelabi/ssd_payam'
DRY = os.environ.get('PUBLISH_DRY') == '1'


def note(m):
    print(m)
    print(f'::notice::{m}')


def props(row):
    return {k: ee_util.clean(v) for k, v in row.items() if ee_util.clean(v) is not None}


ee_util.init_ee()
payams = ee.FeatureCollection(PAYAM)

# --- payam table -----------------------------------------------------------------------------------------------
pdf = pd.read_csv(os.path.join(SH, 'payam_cdrd.csv'), dtype={'pcode': str})
by = {r['pcode']: props(r) for r in pdf.to_dict('records')}
n_poly = payams.size().getInfo()
lookup = ee.Dictionary(by)
joined = payams.map(lambda f: ee.Feature(f.geometry(), ee.Dictionary(lookup.get(f.get('ADM3_PCODE'), ee.Dictionary({})))))
joined = joined.filter(ee.Filter.notNull(['payam']))
out_p = joined
n_match = joined.size().getInfo()
note(f'payam table: {n_match} of {n_poly} payam polygons matched shared/payam_cdrd.csv ({len(pdf)} rows)')
if n_match < 0.95 * len(pdf):
    raise SystemExit('Too few payam polygons matched the CSV; not publishing.')

# --- county table (payams dissolved per county) --------------------------------------------------------------
cdf = pd.read_csv(os.path.join(SH, 'county_cdrd.csv'), dtype={'pcode': str})
out_c = []
present = set(payams.aggregate_array('ADM2_EN').distinct().getInfo())
for r in cdf.to_dict('records'):
    if r['county'] not in present:
        print(f"  no payam polygons for county {r['county']} (name differs in the payam asset)")
        continue
    sub = payams.filter(ee.Filter.eq('ADM2_EN', r['county']))
    out_c.append(ee.Feature(sub.geometry(100), props(r)))
note(f'county table: {len(out_c)} of {len(cdf)} counties have polygons')
if len(out_c) < 70:
    raise SystemExit('Too few county polygons built; not publishing.')

if DRY:
    note('PUBLISH_DRY=1: tables built, nothing exported')
else:
    ok1 = ee_util.export_table(out_p, f'{BASE}/payam_cdrd', 'payam_cdrd')
    ok2 = ee_util.export_table(ee.FeatureCollection(out_c), f'{BASE}/county_cdrd', 'county_cdrd')
    note(f'exports: payam_cdrd {"ok" if ok1 else "FAILED"}, county_cdrd {"ok" if ok2 else "FAILED"}')
    if not (ok1 and ok2):
        raise SystemExit(1)
