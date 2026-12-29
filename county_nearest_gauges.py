# -*- coding: utf-8 -*-
"""
Every river gauge within 150 km of each county (by distance to the county polygon), nearest first, with dated levels since 2016,
so far-away timing gauges can be checked against nearer ones. No Earth Engine: Drive read + geopandas only.

Outputs (CSV only, GAUGE_OUT_DIR): county_nearest_gauges.csv (county, rank, station_uid, station_name, river, km, lat, lon)
                                   nearest_gauge_levels.csv  (station_uid, date, level_m)
Env: GEE_SERVICE_ACCOUNT_KEY (Drive access only), ALTIMETRY_OUT_DIR, BULLETIN_OUT_DIR, GAUGE_OUT_DIR.
"""
import os

import pandas as pd

import county_station_link as L

OUT = os.environ.get('GAUGE_OUT_DIR', 'gauge_out')
os.makedirs(OUT, exist_ok=True)
stations = L.load_stations()
counties = L.load_counties()
dist = L._distances_km(counties, stations)
meta = stations.set_index('station_uid')
rows = []
for c in counties.itertuples():
    d = pd.Series(dist.get(c.county, {})).sort_values()
    d = d[d <= 150].head(8)
    for rank, (uid, km) in enumerate(d.items(), 1):
        s = meta.loc[uid]
        rows.append(dict(county=c.county, rank=rank, station_uid=uid, station_name=s['station_name'], river=s['river'],
                         km=km, lat=round(float(s['latitude']), 4), lon=round(float(s['longitude']), 4)))
nb = pd.DataFrame(rows)
nb.to_csv(os.path.join(OUT, 'county_nearest_gauges.csv'), index=False)
print('county-gauge pairs', len(nb), 'counties', nb.county.nunique(), 'stations', nb.station_uid.nunique())
raw = pd.read_csv(os.path.join(L.ALT_DIR, 'merged_altimetry_stations.csv'), low_memory=False)
lvl = L.LEVEL_COL if L.LEVEL_COL in raw.columns else 'level'
raw['date'] = pd.to_datetime(raw['date'], errors='coerce')
lv = raw[raw['station_uid'].isin(set(nb.station_uid))].dropna(subset=['date', lvl])[['station_uid', 'date', lvl]]
lv.columns = ['station_uid', 'date', 'level_m']
lv['date'] = lv['date'].dt.strftime('%Y-%m-%d')
lv.sort_values(['station_uid', 'date']).round(3).to_csv(os.path.join(OUT, 'nearest_gauge_levels.csv'), index=False)
print('level rows', len(lv))
