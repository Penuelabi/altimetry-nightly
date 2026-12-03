# -*- coding: utf-8 -*-
"""Diagnostic (no writes): how much of the current maximum flood extent sits on built-up land, in Juba Town and in
every payam, and what kind of land the flagged pixels are (ESA WorldCover 2021 classes, GHSL built-up 2025)."""
import ee
import ee_util

ee_util.init_ee()
PAYAM = ee.FeatureCollection('users/penuelabi/ssd_payam')
flood = ee.Image('projects/sudan-1575919084043/assets/maximum_flood_extent').select('flooded').gt(0).unmask(0)
wc = ee.ImageCollection('ESA/WorldCover/v200').first()
ghsl = ee.Image('JRC/GHSL/P2023A/GHS_BUILT_S/2025').select('built_surface')     # m2 built per 100 m cell
built_ghsl = ghsl.gt(500)                                                        # >= 5% of a 100 m cell built
area = ee.Image.pixelArea().divide(1e6)

def note(m):
    print(m); print(f'::notice::{m}')

juba = PAYAM.filter(ee.Filter.eq('ADM3_PCODE', 'SS010105')).geometry()
classes = {10: 'tree', 20: 'shrub', 30: 'grass', 40: 'crop', 50: 'built', 60: 'bare', 80: 'water', 90: 'wetland', 95: 'mangrove', 100: 'moss'}
fl_by_class = area.updateMask(flood).addBands(wc.rename('c')).reduceRegion(
    ee.Reducer.sum().group(groupField=1, groupName='c'), juba, 30, maxPixels=1e10, tileScale=8).getInfo()
tot = area.reduceRegion(ee.Reducer.sum(), juba, 30, maxPixels=1e10, tileScale=8).getInfo()['area']
fl = sum(g['sum'] for g in fl_by_class['groups'])
note(f'Juba Town: area {tot:.1f} km2, flagged flooded {fl:.1f} km2 ({100*fl/tot:.0f}%)')
note('Juba Town flagged by WorldCover class: ' + ', '.join(f"{classes.get(int(g['c']), g['c'])} {g['sum']:.1f} km2" for g in sorted(fl_by_class['groups'], key=lambda g: -g['sum'])))
gh = area.updateMask(flood.And(built_ghsl)).reduceRegion(ee.Reducer.sum(), juba, 30, maxPixels=1e10, tileScale=8).getInfo()['area']
note(f'Juba Town flagged on GHSL built-up (>=5% built): {gh:.1f} km2 ({100*gh/max(fl,1e-9):.0f}% of the flagged area)')

# Nationwide: flagged area on built-up land (WorldCover 50 or GHSL), total and by payam (top 12)
roi = PAYAM.geometry()
b = wc.eq(50).Or(built_ghsl)
nat = area.updateMask(flood).addBands(area.updateMask(flood.And(b)).rename('b')).reduceRegion(
    ee.Reducer.sum(), roi, 250, maxPixels=1e12, tileScale=16).getInfo()
note(f"Whole country: flagged {nat['area']:.0f} km2, of which on built-up land {nat['b']:.0f} km2 ({100*nat['b']/max(nat['area'],1e-9):.1f}%)")
per = area.updateMask(flood).rename('f').addBands(area.updateMask(flood.And(b)).rename('b')).addBands(area.updateMask(b).rename('bt')).reduceRegions(
    PAYAM, ee.Reducer.sum(), 100, tileScale=16).filter(ee.Filter.gt('b', 0.5)).sort('b', False).limit(12).getInfo()['features']
for f in per:
    p = f['properties']
    note(f"{p.get('ADM3_EN')} ({p.get('ADM2_EN')}): built-up {p.get('bt', 0):.1f} km2, flagged on it {p.get('b', 0):.1f} km2 ({100*p.get('b', 0)/max(p.get('bt', 1e-9), 1e-9):.0f}% of the built-up land)")
