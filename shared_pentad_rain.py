# -*- coding: utf-8 -*-
"""
Pentad (5-day) rainfall per payam, for the shared county/payam package.

For the last N_PENTADS pentads: observed rain (mm), the 1991-2020 normal for the same pentad (mm), percent of normal,
and the current run of dry pentads. Rain comes from CHIRPS (UCSB-CHG/CHIRPS/PENTAD). Where CHIRPS has not been
published yet, ERA5-Land (ECMWF/ERA5_LAND/DAILY_AGGR) fills the newest pentads, the normal for those is also ERA5-Land,
and the row says so in `source`. Nothing is estimated: a pentad with no data in either source stays empty.

Pentads follow the CHIRPS calendar: days 1-5, 6-10, 11-15, 16-20, 21-25 and 26-end of each month (six per month).

Output (OUT_DIR, default ./shared/):
    pentad_rain_payam.csv    one row per payam; p01..pNN are the newest pentads, oldest first
    pentad_rain_meta.json    last date of each rain source, pentad dates, thresholds
It also prints a summary and writes GitHub annotations (::notice::) so a run can be read without downloading artifacts.

Run (needs GEE_SERVICE_ACCOUNT_KEY like the other GEE scripts):
    python shared_pentad_rain.py
    PENTAD_COUNTIES="Duk,Fangak" python shared_pentad_rain.py     # quick test
"""
import datetime as dt
import json
import os

import sys

import ee
import pandas as pd

import ee_util

OUT_DIR = os.environ.get('PENTAD_OUT_DIR', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'shared'))
os.makedirs(OUT_DIR, exist_ok=True)

PAYAM = 'users/penuelabi/ssd_payam'
CHIRPS_PENTAD = 'UCSB-CHG/CHIRPS/PENTAD'
ERA5 = 'ECMWF/ERA5_LAND/DAILY_AGGR'
N_PENTADS = int(os.environ.get('PENTAD_N', '12'))          # 12 pentads = 60 days
NORMAL_YEARS = (1991, 2020)
DRY_PENTAD_MM = 10.0        # a pentad under this is "dry" in the rainy season (May-Oct); documented, not tuned
RAINY_MONTHS = (5, 6, 7, 8, 9, 10)
SCALE = 5566
CHUNK = int(os.environ.get('PENTAD_CHUNK', '60'))
COUNTIES = [c.strip() for c in os.environ.get('PENTAD_COUNTIES', '').split(',') if c.strip()]


def _hook(t, v, tb):
    line = tb.tb_lineno
    while tb.tb_next:
        tb = tb.tb_next
        line = tb.tb_lineno
    print(f"::error::{t.__name__} at line {line}: {' '.join(str(v).split())[:600]}")
    sys.__excepthook__(t, v, tb)


sys.excepthook = _hook


def note(msg):
    print(msg)
    print(f'::notice::{msg}')


def pentad_start(d):
    """First day of the CHIRPS pentad that contains date d."""
    day = min(((d.day - 1) // 5) * 5 + 1, 26)
    return dt.date(d.year, d.month, day)


def pentad_end(s):
    if s.day == 26:
        nxt = dt.date(s.year + (s.month == 12), s.month % 12 + 1, 1)
        return nxt - dt.timedelta(days=1)
    return s + dt.timedelta(days=4)


def prev_pentad(s):
    return pentad_start(s - dt.timedelta(days=1))


def last_date(coll):
    t = coll.aggregate_max('system:time_start').getInfo()
    return dt.datetime.utcfromtimestamp(t / 1000).date()


ee_util.init_ee()

# --- which pentads, and which source covers them ---------------------------------------------------------------
chirps = ee.ImageCollection(CHIRPS_PENTAD)
era5 = ee.ImageCollection(ERA5)
c_last = last_date(chirps)
e_last = last_date(era5)
note(f'CHIRPS pentad last start date: {c_last} | ERA5-Land daily last date: {e_last}')

# newest complete pentad: ends on or before the last ERA5 day (ERA5 is the more current source)
newest = pentad_start(e_last)
if pentad_end(newest) > e_last:
    newest = prev_pentad(newest)
starts = [newest]
for _ in range(N_PENTADS - 1):
    starts.append(prev_pentad(starts[-1]))
starts = starts[::-1]
src = ['CHIRPS' if s <= c_last else 'ERA5-Land' for s in starts]
note(f'pentads {starts[0]} .. {starts[-1]}; CHIRPS {src.count("CHIRPS")}, ERA5-Land {src.count("ERA5-Land")}')


def era5_pentad(s, year=None):
    """Sum of ERA5-Land daily precipitation (m -> mm) over the pentad starting at s (same month/day in `year`)."""
    s0 = dt.date(year or s.year, s.month, s.day)
    e0 = pentad_end(s0) + dt.timedelta(days=1)
    return (era5.filterDate(s0.isoformat(), e0.isoformat()).select('total_precipitation_sum')
            .sum().multiply(1000))


def chirps_pentad(s, year=None):
    s0 = dt.date(year or s.year, s.month, s.day)
    return chirps.filterDate(s0.isoformat(), (s0 + dt.timedelta(days=1)).isoformat()).select('precipitation').sum()


def normal(s, source):
    fn = chirps_pentad if source == 'CHIRPS' else era5_pentad
    imgs = [fn(s, y) for y in range(NORMAL_YEARS[0], NORMAL_YEARS[1] + 1)]
    return ee.ImageCollection(imgs).mean()


bands = []
for i, (s, so) in enumerate(zip(starts, src), 1):
    obs = chirps_pentad(s) if so == 'CHIRPS' else era5_pentad(s)
    bands.append(obs.rename(f'p{i:02d}'))
for i, (s, so) in enumerate(zip(starts, src), 1):
    bands.append(normal(s, so).rename(f'n{i:02d}'))

# --- vegetation condition: VCI of the newest MODIS 16-day NDVI composite against the same composite in 2001..last year ---
MODIS = 'MODIS/061/MOD13Q1'
modis = ee.ImageCollection(MODIS).select('NDVI')
m_last = modis.sort('system:time_start', False).first()
m_date = ee.Date(m_last.get('system:time_start'))
m_doy = m_date.getRelative('day', 'year').add(1)
m_year = m_date.get('year')
hist = (modis.filter(ee.Filter.calendarRange(m_doy, m_doy, 'day_of_year'))
        .filter(ee.Filter.calendarRange(2001, ee.Number(m_year).subtract(1), 'year')))
nmin, nmax = hist.min(), hist.max()
vci = m_last.subtract(nmin).divide(nmax.subtract(nmin).max(300)).multiply(100).clamp(0, 100).rename('vci')
VCI_DATE = dt.datetime.utcfromtimestamp(m_date.millis().getInfo() / 1000).date()
note(f'VCI composite: {VCI_DATE} (MODIS MOD13Q1, history 2001..{VCI_DATE.year - 1}, same day of year)')
stack = ee.Image.cat(bands)

# --- 250 m layers: flood frequency, flooded this season, vegetation condition (all land and cropland only) ---
# Flood frequency = share of the baseline years (Sentinel-1, 15-26 Sep, 2017-2025) in which a pixel was flooded,
# counted only where at least MIN_VALID_YEARS years were seen. Its payam mean is the share of the payam that floods
# in a typical year. "Flooded this season" is the share inside this year's maximum flood extent.
BASELINE = 'projects/sudan-1575919084043/assets/flood_baseline_s1v6_0915_0926_2017_2025'
FLOOD_NOW = 'projects/sudan-1575919084043/assets/maximum_flood_extent'
MIN_VALID_YEARS = 5
FINE_SCALE_M = 250
base = ee.Image(BASELINE)
# Built-up land: radar cannot see floods between buildings, and new buildings since the 2017-2019 dry reference
# look like "flooded vegetation" while tarmac and runways look like open water. Built-up land counts as not flooded.
WC = ee.ImageCollection('ESA/WorldCover/v200').first()
BUILT = WC.eq(50).Or(ee.Image('JRC/GHSL/P2023A/GHS_BUILT_S/2025').select('built_surface').gt(500))   # >= 5% of a 100 m cell
not_built = BUILT.Not().unmask(1)
# The flood assets were exported with a MAX pyramiding policy: a coarse cell is "flooded" if any 30 m pixel in it is.
# Averaging at 250 m from those pyramids inflates the shares, so take the true mean of the 30 m pixels instead.
OUT_PROJ = ee.Projection('EPSG:4326').atScale(FINE_SCALE_M)


def share_250m(img, native):
    return (img.setDefaultProjection(native).reduceResolution(ee.Reducer.mean(), maxPixels=2048)
            .reproject(OUT_PROJ))


valid = base.select('n_years').unmask(0).gte(MIN_VALID_YEARS)
freq30 = base.select('n_flood').unmask(0).divide(base.select('n_years').max(1)).multiply(not_built).updateMask(valid)
freq = share_250m(freq30, base.select('n_flood').projection()).rename('flood_freq')
now_img = ee.Image(FLOOD_NOW).select(0)
flooded_now = share_250m(now_img.gt(0).unmask(0).And(not_built), now_img.projection()).rename('flooded_now')
crop = WC.eq(40)          # WorldCover 2021 class 40 = cropland
vci_crop = vci.updateMask(crop.reduceResolution(ee.Reducer.mean(), maxPixels=1024).reproject(vci.projection()).gte(0.3)).rename('vci_crop')
crop_share = crop.rename('crop_share')
fine = ee.Image.cat([freq, flooded_now, vci, vci_crop, crop_share])
FINE_SCALE = FINE_SCALE_M

payam = ee.FeatureCollection(PAYAM)
if COUNTIES:
    payam = payam.filter(ee.Filter.inList('ADM2_EN', COUNTIES))
n = payam.size().getInfo()
if n == 0:
    raise SystemExit('No payams matched -- check PENTAD_COUNTIES spelling.')
print(f'{n} payams')

keep = ['ADM1_EN', 'ADM2_EN', 'ADM3_EN', 'ADM3_PCODE']
rows = []
lst = payam.toList(n)
for a in range(0, n, CHUNK):
    part = ee.FeatureCollection(lst.slice(a, a + CHUNK))
    res = stack.reduceRegions(part, ee.Reducer.mean(), SCALE, tileScale=4).getInfo()['features']
    fin = fine.reduceRegions(part, ee.Reducer.mean(), FINE_SCALE, tileScale=8).getInfo()['features']
    extra = {f['properties'].get('ADM3_PCODE'): f['properties'] for f in fin}
    for f in res:
        pr = f['properties']
        e = extra.get(pr.get('ADM3_PCODE'), {})
        for k in ('flood_freq', 'flooded_now', 'vci', 'vci_crop', 'crop_share'):
            pr[k] = e.get(k)
        rows.append(pr)
    print(f'  {min(a + CHUNK, n)}/{n} payams done')

df = pd.DataFrame(rows)
for c in keep:
    if c not in df:
        df[c] = ''
pc = [f'p{i:02d}' for i in range(1, N_PENTADS + 1)]
nc = [f'n{i:02d}' for i in range(1, N_PENTADS + 1)]
for c in pc + nc:
    df[c] = pd.to_numeric(df.get(c), errors='coerce').round(1)

# percent of normal for the last 6 pentads (30 days) and the last pentad; dry run counted back from the newest
last6 = pc[-6:], nc[-6:]
df['rain_30d_mm'] = df[last6[0]].sum(axis=1, min_count=6).round(1)
df['normal_30d_mm'] = df[last6[1]].sum(axis=1, min_count=6).round(1)
df['rain_30d_pct_normal'] = (100 * df['rain_30d_mm'] / df['normal_30d_mm'].where(df['normal_30d_mm'] > 5)).round(0)
df['rain_last_pentad_mm'] = df[pc[-1]]
df['rain_last_pentad_pct_normal'] = (100 * df[pc[-1]] / df[nc[-1]].where(df[nc[-1]] > 3)).round(0)

rainy_now = starts[-1].month in RAINY_MONTHS


def dry_run(r):
    k = 0
    for i, c in enumerate(reversed(pc)):
        v = r[c]
        if pd.isna(v) or v >= DRY_PENTAD_MM:
            break
        if starts[-1 - i].month not in RAINY_MONTHS:
            break
        k += 1
    return k


df['dry_pentads_running'] = df.apply(dry_run, axis=1) if rainy_now else 0
df['rainy_season_now'] = rainy_now
df['newest_pentad_start'] = starts[-1].isoformat()
df['newest_pentad_end'] = pentad_end(starts[-1]).isoformat()
df['newest_source'] = src[-1]
df['sources'] = ';'.join(sorted(set(src)))
for k in ('vci', 'vci_crop'):
    df[k] = pd.to_numeric(df.get(k), errors='coerce').round(0)
for k in ('flood_freq', 'flooded_now', 'crop_share'):
    df[k] = pd.to_numeric(df.get(k), errors='coerce').round(3)
df['rain_30d_start'] = starts[-6].isoformat()
df['vci_date'] = VCI_DATE.isoformat()

out = df[keep + ['rain_30d_mm', 'normal_30d_mm', 'rain_30d_pct_normal', 'rain_last_pentad_mm',
                 'rain_last_pentad_pct_normal', 'dry_pentads_running', 'rainy_season_now',
                 'newest_pentad_start', 'newest_pentad_end', 'rain_30d_start', 'newest_source', 'sources', 'vci', 'vci_crop', 'crop_share', 'vci_date', 'flood_freq', 'flooded_now'] + pc + nc]
out.to_csv(os.path.join(OUT_DIR, 'pentad_rain_payam.csv'), index=False)
with open(os.path.join(OUT_DIR, 'pentad_rain_meta.json'), 'w') as f:
    json.dump({'generated': dt.datetime.utcnow().strftime('%Y-%m-%d %H:%M UTC'),
               'chirps_last': c_last.isoformat(), 'era5_last': e_last.isoformat(),
               'pentad_starts': [s.isoformat() for s in starts], 'pentad_source': src,
               'normal_years': NORMAL_YEARS, 'dry_pentad_mm': DRY_PENTAD_MM, 'rainy_months': RAINY_MONTHS}, f, indent=1)

empty = int(out[pc[-1]].isna().sum())
note(f'flood frequency: median payam {out["flood_freq"].median():.0%} of area floods in a typical year; '
     f'flooded this season median {out["flooded_now"].median():.0%}; payams with no cropland mapped: {int((out["vci_crop"].isna()).sum())}')
jt = out[out['ADM3_PCODE'] == 'SS010105']
if len(jt):
    note(f"Juba Town check: floods in a typical year {jt['flood_freq'].iloc[0]:.1%}, flooded this season {jt['flooded_now'].iloc[0]:.1%}")
note(f'{len(out)} payams; empty newest pentad: {empty}; median 30-day rain {out["rain_30d_pct_normal"].median():.0f}% of normal; '
     f'payams with a dry run >=2 pentads: {int((out["dry_pentads_running"] >= 2).sum())}')
