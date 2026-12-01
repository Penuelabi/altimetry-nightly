# -*- coding: utf-8 -*-
"""
River discharge outlook for the altimetry stations, from the GEOGLOWS ECMWF Streamflow model.

Each river station is snapped to the nearest GEOGLOWS river reach. From the latest 51-member
ensemble forecast (15 days) we take the current flow, the expected peak, and the share of
members that exceed the model's 2 / 5 / 10 / 25-year return-period flows. This sits next to the
observed altimetry level: the altimetry tells you what the river IS doing, the model tells you
what upstream rain is likely to make it do.

Data: GEOGLOWS v2 forecasts and return periods, open data on AWS (s3://geoglows-v2*), no key.
Everything here is optional: any failure returns an empty table and the nightly run carries on.

Needs: pip install geoglows   (brings xarray, zarr, s3fs, pyarrow)
"""
import datetime
import os

import numpy as np
import pandas as pd

FORECAST_BUCKET = 's3://geoglows-v2-forecasts'
RETURN_PERIODS_URI = 's3://geoglows-v2/retrospective/return-periods.zarr'
RIVERID_API = 'https://geoglows.ecmwf.int/api/v2/getriverid'   # lat/lon -> GEOGLOWS reach id (LINKNO)
API_WORKERS = 4
RP_LIST = (2, 5, 10, 25)
TREND_PCT = 15.0                        # peak vs now beyond +/- this share = rising / falling


# --------------------------------------------------------------------------- #
# reach lookup                                                                #
# --------------------------------------------------------------------------- #
def _reach_for(lat, lon, tries=3):
    """GEOGLOWS reach id for one coordinate from the GEOGLOWS web service, or None."""
    import time
    import requests
    for k in range(tries):
        try:
            r = requests.get(RIVERID_API, params={'lat': round(float(lat), 5), 'lon': round(float(lon), 5)}, timeout=30)
            if r.status_code == 200:
                rid = r.json().get('river_id')
                return int(rid) if rid is not None else None
        except Exception:
            pass
        time.sleep(2 * (k + 1))
    return None


def snap_stations(stations, lookup=_reach_for, workers=API_WORKERS):
    """Reach id per station. GEOGLOWS no longer publishes lat/lon in its model table, so each coordinate is matched by
    the GEOGLOWS web service (getriverid). Stations with no match are dropped. snap_km is not provided any more."""
    from concurrent.futures import ThreadPoolExecutor
    st = stations.reset_index(drop=True).copy()
    with ThreadPoolExecutor(max_workers=workers) as ex:
        ids = list(ex.map(lambda t: lookup(t[0], t[1]), zip(st['latitude'], st['longitude'])))
    st['river_id'] = ids
    n_ok = int(st['river_id'].notna().sum())
    if n_ok == 0 or n_ok < 0.5 * len(st):
        raise RuntimeError(f'GEOGLOWS reach lookup answered for only {n_ok} of {len(st)} stations')
    st = st[st['river_id'].notna()].copy()
    st['river_id'] = st['river_id'].astype('int64')
    st['snap_km'] = np.nan
    return st


# --------------------------------------------------------------------------- #
# data access                                                                 #
# --------------------------------------------------------------------------- #
def open_latest_forecast(xr, today=None, tries=5):
    today = today or datetime.datetime.utcnow().date()
    last_err = None
    for k in range(tries):
        day = today - datetime.timedelta(days=k)
        uri = f'{FORECAST_BUCKET}/{day:%Y%m%d}00.zarr'
        try:
            ds = xr.open_zarr(uri, zarr_format=2, storage_options={'anon': True})
            return ds, day
        except Exception as e:
            last_err = e
    raise RuntimeError(f'no GEOGLOWS forecast found in the last {tries} days ({last_err})')


def fetch(river_ids, chunk=100):
    """(forecast array [reach, member, time], times, return-period frame) for the given reaches."""
    import xarray as xr
    ids = sorted(set(int(i) for i in river_ids))
    ds, day = open_latest_forecast(xr)
    have = set(ds['rivid'].to_numpy().tolist())
    ids = [i for i in ids if i in have]                       # drop reaches the forecast lacks
    if not ids:
        raise RuntimeError('none of the matched reaches are in the GEOGLOWS forecast')
    q_all, times = [], None
    for k in range(0, len(ids), chunk):
        part = ids[k:k + chunk]
        q = ds['Qout'].sel(rivid=part).transpose('rivid', 'ensemble', 'time').load()
        q_all.append(q.to_numpy())
        times = pd.to_datetime(q['time'].to_numpy())
    q_arr = np.concatenate(q_all, axis=0)
    members = ds['ensemble'].to_numpy()
    keep = np.array([int(m) <= 51 for m in members])       # member 52 is the high-resolution run
    q_arr = q_arr[:, keep, :]

    rp = xr.open_zarr(RETURN_PERIODS_URI, zarr_format=2, storage_options={'anon': True})
    rps = {}
    rp_ids = set(rp['river_id'].to_numpy().tolist())
    ids_rp = [i for i in ids if i in rp_ids]
    for dist in ('logpearson3', 'gumbel'):
        if dist in rp:
            frame = rp[dist].sel(river_id=ids_rp).to_dataframe().reset_index() \
                .pivot(columns='river_id', index='return_period', values=dist)
            rps[dist] = frame
    return ids, q_arr, times, rps, day


# --------------------------------------------------------------------------- #
# metrics (pure, testable)                                                    #
# --------------------------------------------------------------------------- #
def summarise(ids, q_arr, times, rps):
    """One row per reach from forecast members [reach, member, time] and return-period flows."""
    rows = []
    for r, rid in enumerate(ids):
        q = q_arr[r]                                   # member x time
        if not np.isfinite(q).any():
            continue
        med = np.nanmedian(q, axis=0)
        now = float(med[0])
        pk_i = int(np.nanargmax(med))
        peak = float(med[pk_i])
        member_max = np.nanmax(q, axis=1)
        rec = {'river_id': rid,
               'forecast_start': pd.Timestamp(times[0]).strftime('%Y-%m-%d %H:%M'),
               'flow_now_m3s': round(now, 1),
               'peak_median_m3s': round(peak, 1),
               'peak_date': pd.Timestamp(times[pk_i]).strftime('%Y-%m-%d'),
               'peak_p80_m3s': round(float(np.nanpercentile(member_max, 80)), 1),
               'n_members': int(q.shape[0])}
        change = (peak - now) / now * 100 if now > 0 else np.nan
        rec['flow_trend'] = ('rising' if change > TREND_PCT else 'falling' if change < -TREND_PCT else 'steady') \
            if np.isfinite(change) else 'unknown'
        flows = None
        for dist in ('logpearson3', 'gumbel'):
            frame = rps.get(dist)
            if frame is not None and rid in frame.columns and frame[rid].notna().any():
                flows, rec['rp_method'] = frame[rid], dist
                break
        if flows is not None:
            for T in RP_LIST:
                if T in flows.index and np.isfinite(flows.loc[T]):
                    rec[f'rp{T}_m3s'] = round(float(flows.loc[T]), 1)
                    rec[f'p_exceed_{T}yr'] = round(float(np.mean(member_max >= flows.loc[T])), 2)
        rec['river_alert'] = river_alert(rec)
        rows.append(rec)
    return pd.DataFrame(rows)


def river_alert(rec):
    p5, p2 = rec.get('p_exceed_5yr'), rec.get('p_exceed_2yr')
    if p5 is not None and p5 >= 0.3:
        return 'High flood signal (5-yr flow likely)'
    if p2 is not None and p2 >= 0.5:
        return 'Elevated (2-yr flow likely)'
    if p2 is not None and p2 >= 0.2:
        return 'Watch (2-yr flow possible)'
    if p2 is None:
        return 'no return-period data'
    return 'Normal'


# --------------------------------------------------------------------------- #
# entry point                                                                 #
# --------------------------------------------------------------------------- #
def build(stations, cache_dir):
    """stations: DataFrame with station_uid, latitude, longitude (river stations only).
    Returns (table, message). Never raises."""
    try:
        st = stations.dropna(subset=['latitude', 'longitude']).copy()
        st = snap_stations(st)
        if st.empty:
            return pd.DataFrame(), 'no station could be matched to a GEOGLOWS reach'
        ids, q_arr, times, rps, day = fetch(st['river_id'])
        summ = summarise(ids, q_arr, times, rps)
        out = st[['station_uid', 'river_id', 'snap_km']].merge(summ, on='river_id', how='inner')
        return out, f'GEOGLOWS forecast {day:%Y-%m-%d} 00 UTC: {len(out)} stations on {out["river_id"].nunique()} reaches'
    except Exception as e:                                                    # optional product
        return pd.DataFrame(), f'river outlook skipped: {type(e).__name__}: {str(e)[:200]}'
