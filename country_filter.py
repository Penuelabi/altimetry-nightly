# -*- coding: utf-8 -*-
"""
Keep only stations whose water flows into South Sudan (or that lie inside it).

How: HydroBASINS level 8 (HydroSHEDS, Earth Engine WWF/HydroSHEDS/v1/Basins/hybas_8). From the basin that holds the
station we follow NEXT_DOWN to the sea or sink; the station is kept when that path crosses a basin overlapping South
Sudan (>= 2 % of the basin area, which ignores sliver overlaps along the border), or when the station is inside South Sudan.
Examples: Lake Victoria, Kagera, Semliki, Lake Albert and the Baro/Sobat are kept; Blue Nile, Congo-basin rivers
(Uele, Mbomou, Kotto, Chinko), Rift Valley and Turkana lakes and everything in Sudan are left out.

station_countries.csv (station_uid, country, flows_to_ss) holds the answer for every station seen so far; only NEW
stations need an Earth Engine look-up. A station that cannot be classified is KEPT and a warning is printed.

Environment: SS_FLOW_FILTER=off switches the filter off and brings every station back.
"""
import os

import pandas as pd

KNOWN_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'station_countries.csv')
BASINS = 'WWF/HydroSHEDS/v1/Basins/hybas_8'
LSIB = 'USDOS/LSIB_SIMPLE/2017'
MIN_OVERLAP = 0.02


def filter_enabled():
    return os.environ.get('SS_FLOW_FILTER', 'on').strip().lower() not in ('off', 'none', '0', 'false')


def _lookup_new(stations):
    """Earth Engine look-up for stations missing from the known file. Returns {station_uid: (country, flows_to_ss)}."""
    import ee
    bas = ee.FeatureCollection(BASINS)
    lsib = ee.FeatureCollection(LSIB)
    ss = lsib.filter(ee.Filter.eq('country_na', 'South Sudan')).geometry()
    rows = list(stations[['station_uid', 'latitude', 'longitude']].itertuples(index=False))
    info = {}
    for i in range(0, len(rows), 250):
        fc = ee.FeatureCollection([ee.Feature(ee.Geometry.Point([float(lon), float(lat)]), {'uid': uid})
                                   for uid, lat, lon in rows[i:i + 250]])

        def tag(f):
            b = bas.filterBounds(f.geometry()).first()
            c = lsib.filterBounds(f.geometry()).first()
            return f.set({'hybas': ee.Algorithms.If(b, ee.Feature(b).get('HYBAS_ID'), -1),
                          'country': ee.Algorithms.If(c, ee.Feature(c).get('country_na'), 'none')})
        for x in fc.map(tag).getInfo()['features']:
            p = x['properties']
            info[p['uid']] = (p['country'], int(p['hybas']))
    box = ee.Geometry.Rectangle([15, -14, 46, 33])
    allb = bas.filterBounds(box)

    def with_overlap(f):
        inter = f.geometry().intersection(ss, ee.ErrorMargin(1000))
        return f.set({'ss_frac': ee.Number(inter.area(1000)).divide(f.geometry().area(1000))})
    cand = allb.filterBounds(ss).map(with_overlap).select(['HYBAS_ID', 'ss_frac'])
    overlap = {int(x['properties']['HYBAS_ID']): x['properties']['ss_frac'] for x in cand.getInfo()['features']}
    nxt = dict(zip((int(a) for a in allb.aggregate_array('HYBAS_ID').getInfo()),
                   (int(b) for b in allb.aggregate_array('NEXT_DOWN').getInfo())))
    out = {}
    for uid, (country, h) in info.items():
        if h < 0:
            raise RuntimeError(f"no HydroBASINS basin for {uid}")
        path, seen = [], set()
        while h and h in nxt and h not in seen:
            seen.add(h); path.append(h); h = nxt[h]
        frac = max((overlap.get(b, 0.0) for b in path), default=0.0)
        out[uid] = (country, bool(country == 'South Sudan' or frac >= MIN_OVERLAP))
    return out


def excluded_uids(stations, log=print):
    """station_uid set to leave out. stations: DataFrame with station_uid, latitude, longitude."""
    if not filter_enabled():
        log("Flow filter: off (SS_FLOW_FILTER=off)")
        return set()
    st = stations.drop_duplicates('station_uid')
    known = {}
    if os.path.exists(KNOWN_FILE):
        k = pd.read_csv(KNOWN_FILE)
        known = {str(u): (c, bool(f)) for u, c, f in zip(k['station_uid'], k['country'], k['flows_to_ss'])}
    unknown = st[~st['station_uid'].astype(str).isin(known)]
    if len(unknown):
        try:
            found = _lookup_new(unknown)
            known.update(found)
            n_keep = sum(1 for v in found.values() if v[1])
            log(f"Flow filter: classified {len(found)} new station(s): {n_keep} flow into South Sudan, "
                f"{len(found) - n_keep} do not")
            try:
                pd.DataFrame([(u, c, f) for u, (c, f) in sorted(known.items())],
                             columns=['station_uid', 'country', 'flows_to_ss']).to_csv(KNOWN_FILE, index=False)
            except OSError:
                pass
        except Exception as e:
            log(f"Flow filter WARNING: could not classify {len(unknown)} new station(s) "
                f"({type(e).__name__}: {str(e)[:100]}); they are kept this run")
    out = {u for u in st['station_uid'].astype(str) if u in known and not known[u][1]}
    log(f"Flow filter: leaving out {len(out)} station(s) that do not flow into South Sudan")
    return out
