# -*- coding: utf-8 -*-
"""
For every county, the nearest UPSTREAM and nearest DOWNSTREAM river gauge (HydroBASINS network, same tracing as
county_station_link.py), plus a 'local' gauge if one sits in the county's own basin, and the dated level readings of those
gauges, so past hazard reports can be set against the river upstream and downstream of the county.

Outputs (CSV only, GAUGE_OUT_DIR): county_updown_gauges.csv  (county, role, station_uid, station_name, river, km)
                                   updown_gauge_levels.csv   (station_uid, date, level_m; every pass since 2016)
Nothing is written to Drive or main. Env: GEE_SERVICE_ACCOUNT_KEY, ALTIMETRY_OUT_DIR, BULLETIN_OUT_DIR, GAUGE_OUT_DIR.
"""
import os

import pandas as pd

import county_station_link as L

OUT = os.environ.get('GAUGE_OUT_DIR', 'gauge_out')
os.makedirs(OUT, exist_ok=True)

stations = L.load_stations()
counties = L.load_counties()
print(f'{len(stations)} river gauges, {len(counties)} counties')
sets = L.build_catchment_sets(stations, counties)
if sets is None:
    raise SystemExit('catchment sets unavailable (Earth Engine step failed); not guessing from distance')
dist = L._distances_km(counties, stations)

rows = []
for c in counties.itertuples():
    dmap = dist.get(c.county, {})
    best = {}
    for s in stations.itertuples():
        rel = L._network_relation(c.county, s.station_uid, sets)
        if rel is None:
            continue
        km = dmap.get(s.station_uid)
        if km is None:
            continue
        if rel not in best or km < best[rel][0]:
            best[rel] = (km, s)
    for rel in ('upstream', 'downstream', 'local'):
        if rel in best:
            km, s = best[rel]
            rows.append(dict(county=c.county, state=getattr(c, 'state', ''), role=rel, station_uid=s.station_uid,
                             station_name=s.station_name, river=s.river, km=km))
ud = pd.DataFrame(rows)
ud.to_csv(os.path.join(OUT, 'county_updown_gauges.csv'), index=False)
print(ud['role'].value_counts().to_dict(), 'counties with upstream', ud[ud.role == 'upstream'].county.nunique(),
      'with downstream', ud[ud.role == 'downstream'].county.nunique())

raw = pd.read_csv(os.path.join(L.ALT_DIR, 'merged_altimetry_stations.csv'), low_memory=False)
lvl = L.LEVEL_COL if L.LEVEL_COL in raw.columns else 'level'
raw['date'] = pd.to_datetime(raw['date'], errors='coerce')
keep = set(ud['station_uid'])
lv = raw[raw['station_uid'].isin(keep)].dropna(subset=['date', lvl])[['station_uid', 'date', lvl]]
lv.columns = ['station_uid', 'date', 'level_m']
lv['date'] = lv['date'].dt.strftime('%Y-%m-%d')
lv.sort_values(['station_uid', 'date']).round(3).to_csv(os.path.join(OUT, 'updown_gauge_levels.csv'), index=False)
print('level rows', len(lv), 'stations', lv.station_uid.nunique())
