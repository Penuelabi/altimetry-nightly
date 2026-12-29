# -*- coding: utf-8 -*-
"""
Monthly river and lake levels per altimetry station, straight from the merged DAHITI + Hydroweb file.

Pulls merged_altimetry_stations.csv from the project's Drive folder (read only, same service account as the nightly run),
then for every station and month writes: mean, min and max level (m), number of passes, and the difference from that
station's own average for the same calendar month. All stations in the merged file are kept, with location, latitude, longitude and river key in gauge_coverage.csv.

Output only: GAUGE_OUT_DIR/gauge_monthly_levels.csv. Nothing is committed, pushed back to Drive, emailed or posted.
Env: GEE_SERVICE_ACCOUNT_KEY, DRIVE_FOLDER_ID, GAUGE_OUT_DIR.
"""
import os

import pandas as pd

import drive_sync

OUT = os.environ.get('GAUGE_OUT_DIR', 'gauge_out')
WORK = os.path.join(OUT, 'work')
LEVEL_COL = 'Water Surface Elevation - values(m)'
os.makedirs(WORK, exist_ok=True)

svc = drive_sync.drive_service()
drive_sync.pull(svc, os.environ['DRIVE_FOLDER_ID'], WORK, sync_files=['merged_altimetry_stations.csv'], pull_only=[])
path = os.path.join(WORK, 'merged_altimetry_stations.csv')
raw = pd.read_csv(path, low_memory=False)
print('columns:', list(raw.columns)[:20])
print('rows', len(raw), 'stations', raw['station_uid'].nunique())

lvl = LEVEL_COL if LEVEL_COL in raw.columns else ('level' if 'level' in raw.columns else None)
if lvl is None:
    raise SystemExit('no level column found in merged file')
raw['date'] = pd.to_datetime(raw['date'], errors='coerce')
raw = raw.dropna(subset=['date', lvl])

link = pd.read_csv('county_station_link.csv')
df = raw.copy()  # all stations in the merged file, so upstream and downstream neighbours can be found
df['month'] = df['date'].dt.strftime('%Y-%m')
g = df.groupby(['station_uid', 'month'])[lvl].agg(['mean', 'min', 'max', 'count']).reset_index()
g.columns = ['station_uid', 'month', 'mean_level_m', 'min_level_m', 'max_level_m', 'n_passes']
g['cal'] = g['month'].str[5:]
clim = g.groupby(['station_uid', 'cal'])['mean_level_m'].mean().rename('clim').reset_index()
g = g.merge(clim, on=['station_uid', 'cal'], how='left')
g['anom_vs_same_month_m'] = g['mean_level_m'] - g['clim']
names = raw.drop_duplicates('station_uid').set_index('station_uid')
for c in ('location', 'type', 'latitude', 'longitude', 'river_key'):
    if c in names.columns:
        g[c] = g['station_uid'].map(names[c])
g = g.drop(columns=['cal', 'clim']).round(3)
g.to_csv(os.path.join(OUT, 'gauge_monthly_levels.csv'), index=False)
first = df.groupby('station_uid')['date'].min().dt.strftime('%Y-%m-%d').rename('first_obs')
cnt = df.groupby('station_uid')['date'].count().rename('n_obs')
meta = names[[c for c in ('source', 'location', 'type', 'latitude', 'longitude', 'river_key') if c in names.columns]]
pd.concat([first, cnt, meta], axis=1).to_csv(os.path.join(OUT, 'gauge_coverage.csv'))
print('station-months', len(g), 'stations', g['station_uid'].nunique())
os.remove(path)
