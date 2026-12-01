# -*- coding: utf-8 -*-
"""
Countries whose stations are left out of the platform (default: Sudan and the Democratic Republic of the Congo).

Country comes from the Earth Engine LSIB boundaries (USDOS/LSIB_SIMPLE/2017). station_countries.csv holds the answer
for every station seen so far, so only NEW stations need an Earth Engine look-up. A station that cannot be classified
is kept (and a warning is printed): it is never dropped by guesswork.

Change the list with the environment variable EXCLUDE_COUNTRIES (comma separated LSIB names, e.g.
"Sudan,Dem Rep of the Congo"); set it to "none" to switch the filter off and bring every station back.
"""
import os

import pandas as pd

DEFAULT_EXCLUDED = ('Sudan', 'Dem Rep of the Congo')
KNOWN_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'station_countries.csv')
LSIB = 'USDOS/LSIB_SIMPLE/2017'


def excluded_countries():
    raw = os.environ.get('EXCLUDE_COUNTRIES')
    if raw is None or not raw.strip():
        return set(DEFAULT_EXCLUDED)
    if raw.strip().lower() in ('none', 'off', '-'):
        return set()
    return {c.strip() for c in raw.split(',') if c.strip()}


def _lookup_new(stations, log):
    """Earth Engine look-up for stations missing from the known file. Returns {station_uid: country}."""
    import ee
    out = {}
    rows = list(stations[['station_uid', 'latitude', 'longitude']].itertuples(index=False))
    lsib = ee.FeatureCollection(LSIB)
    for i in range(0, len(rows), 250):
        part = rows[i:i + 250]
        fc = ee.FeatureCollection([ee.Feature(ee.Geometry.Point([float(lon), float(lat)]), {'uid': uid})
                                   for uid, lat, lon in part])

        def tag(f):
            c = lsib.filterBounds(f.geometry()).first()
            return f.set({'country': ee.Algorithms.If(c, ee.Feature(c).get('country_na'), 'none')})
        for x in fc.map(tag).getInfo()['features']:
            out[x['properties']['uid']] = x['properties']['country']
    return out


def excluded_uids(stations, log=print):
    """station_uid set to leave out. stations: DataFrame with station_uid, latitude, longitude (one row per station)."""
    bad = excluded_countries()
    if not bad:
        log("Country filter: off (EXCLUDE_COUNTRIES=none)")
        return set()
    st = stations.drop_duplicates('station_uid')
    known = {}
    if os.path.exists(KNOWN_FILE):
        k = pd.read_csv(KNOWN_FILE)
        known = dict(zip(k['station_uid'].astype(str), k['country'].astype(str)))
    unknown = st[~st['station_uid'].astype(str).isin(known)]
    if len(unknown):
        try:
            found = _lookup_new(unknown, log)
            known.update(found)
            log(f"Country filter: classified {len(found)} new station(s): "
                f"{pd.Series(found).value_counts().to_dict()}")
            try:                                         # keep the file complete when the repo copy is writable
                pd.DataFrame(sorted(known.items()), columns=['station_uid', 'country']).to_csv(KNOWN_FILE, index=False)
            except OSError:
                pass
        except Exception as e:
            log(f"Country filter WARNING: could not classify {len(unknown)} new station(s) "
                f"({type(e).__name__}: {str(e)[:100]}); they are kept this run")
    out = {u for u in st['station_uid'].astype(str) if known.get(u) in bad}
    log(f"Country filter: leaving out {len(out)} station(s) in {sorted(bad)}")
    return out
