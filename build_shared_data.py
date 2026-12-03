#!/usr/bin/env python3
"""
Shared county data package (CDRD, all 79 counties) for the GEE app and the Abuk app.

One build, three files in shared/, both apps read the same numbers:
  shared/crop_calendar_by_zone.json   FEWS NET livelihood-zone calendars (SS01-SS12), month index 0 = January
  shared/nbs_practices.json           hazard -> nature-based practices, ids match packages/core/src/practice.ts in Abuk
  shared/county_cdrd.json / .csv      one row per county: risk (hazard, exposure, vulnerability, lack of coping),
                                      livelihood zones, hazards, practices to promote, gauge link, calendar keys

Inputs (all already in the repo, nothing is fetched):
  shared/source/livelihood_calendars_parsed.csv   parsed from waniyesu_Livelihood_Zone_Calendars.idml
  aa_out/p1_county_risk_profile.csv               risk score and components per county
  aa_config/county_livelihood_zones.csv           FEWS NET zone shares per county
  aa_config/county_livelihood_profile.csv         hazards, lean season, flood pattern text per county
  aa_config/county_vulnerability.csv              IPC phase
  county_station_link.csv                         river gauge per county
  data/ssd_county_population_2025.csv             population

Run:  python3 build_shared_data.py        (no Earth Engine, no network; a few seconds)
"""
import json, os, re, sys
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'shared')
MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

# GCF adaptation result areas (the Fund's four adaptation outcomes), used to tag each practice for reporting.
GCF = {
    'food': 'Health, food and water security',
    'livelihoods': 'Livelihoods of people and communities',
    'infra': 'Infrastructure and built environment',
    'eco': 'Ecosystems and ecosystem services',
}
DRY = [11, 0, 1, 2]

# Hazard -> practices. ids are the Abuk practice ids (packages/core/src/practice.ts); months are 0 = January.
NBS = {
    'flood': {
        'label': 'River and flash flood',
        'practices': [
            {'id': 'raised-beds', 'label': 'Raised beds and drains', 'months': [2, 3, 4], 'gcf': ['food', 'livelihoods']},
            {'id': 'check-dams', 'label': 'Gully check dams', 'months': DRY, 'gcf': ['infra', 'eco']},
            {'id': 'live-fence', 'label': 'Live fence and riverbank planting', 'months': [4, 5, 6], 'gcf': ['eco', 'infra']},
            {'id': 'hermetic', 'label': 'Airtight (hermetic) grain storage above flood level', 'months': [8, 9, 10], 'gcf': ['food']},
        ],
        'note': 'Plant by water, not by date: sow recession crops as the flood falls.',
    },
    'drought': {
        'label': 'Dry spell and drought',
        'practices': [
            {'id': 'half-moons', 'label': 'Half-moons', 'months': DRY, 'gcf': ['food', 'eco']},
            {'id': 'zai', 'label': 'Zai pits', 'months': DRY, 'gcf': ['food', 'eco']},
            {'id': 'basins', 'label': 'Planting basins', 'months': DRY, 'gcf': ['food', 'livelihoods']},
            {'id': 'mulch', 'label': 'Mulch on the soil', 'months': [3, 4, 5], 'gcf': ['food', 'eco']},
            {'id': 'fmnr', 'label': 'Farmer-managed natural regeneration (FMNR)', 'months': DRY, 'gcf': ['eco', 'livelihoods']},
        ],
        'note': 'Catch and hold water in the dry months so the first rains are not lost.',
    },
    'erosion': {
        'label': 'Soil erosion and gullies',
        'practices': [
            {'id': 'stone-line', 'label': 'Stone lines on the contour', 'months': DRY, 'gcf': ['eco', 'infra']},
            {'id': 'swale', 'label': 'Swales', 'months': DRY, 'gcf': ['eco', 'food']},
            {'id': 'check-dams', 'label': 'Gully check dams', 'months': DRY, 'gcf': ['infra', 'eco']},
            {'id': 'trees-planted', 'label': 'Trees planted on slopes', 'months': [4, 5, 6], 'gcf': ['eco']},
        ],
        'note': 'Slow the water on the slope before it reaches the gully.',
    },
    'fire': {
        'label': 'Bush fire',
        'practices': [
            {'id': 'fire-break', 'label': 'Fire breaks cleared', 'months': [9, 10, 11], 'gcf': ['eco', 'livelihoods']},
            {'id': 'live-fence', 'label': 'Live fence', 'months': [4, 5, 6], 'gcf': ['eco']},
        ],
        'note': 'Clear breaks at the end of the rains, before the grass dries.',
    },
    'pests': {
        'label': 'Crop pests and post-harvest loss',
        'practices': [
            {'id': 'w-walk', 'label': 'Weekly W-walk pest count', 'months': [4, 5, 6, 7, 8, 9], 'gcf': ['food']},
            {'id': 'weeding', 'label': 'Early weeding', 'months': [4, 5, 6], 'gcf': ['food']},
            {'id': 'grain-dry', 'label': 'Grain dried to safe moisture', 'months': [9, 10, 11], 'gcf': ['food']},
            {'id': 'hermetic', 'label': 'Airtight (hermetic) storage', 'months': [9, 10, 11], 'gcf': ['food']},
        ],
        'note': 'Count first, act on the count.',
    },
    'fertility': {
        'label': 'Poor soil fertility',
        'practices': [
            {'id': 'compost', 'label': 'Compost or manure', 'months': DRY, 'gcf': ['food', 'eco']},
            {'id': 'mulch', 'label': 'Mulch on the soil', 'months': [3, 4, 5], 'gcf': ['food', 'eco']},
            {'id': 'small-garden', 'label': 'Sack, keyhole or container garden', 'months': list(range(12)), 'gcf': ['food', 'livelihoods']},
        ],
        'note': 'Feed the soil first; seed and labour pay back more.',
    },
}

# Words in the county hazard text that switch a hazard on.
HAZARD_WORDS = {
    'flood': r'flood|river rise|inundat|waterlog',
    'drought': r'drought|dry spell|dry-spell',
    'erosion': r'erosion|gully|gullies|landslide',
    'fire': r'\bfire\b|bush fire|burning',
    'pests': r'pest|armyworm|locust|weevil|post-harvest',
}


def read(path, **kw):
    full = os.path.join(HERE, path)
    if not os.path.exists(full):
        sys.exit(f'Missing input: {path}')
    return pd.read_csv(full, **kw)


def key(s):
    return re.sub(r'[^a-z0-9]', '', str(s).lower())


ROW_RENAME = {'Cow peas': 'Cowpeas'}
NON_CROP = {'Agricultural labor peak', 'Wild foods'}
CROP_STAGES = {'Land prep', 'Sowing', 'Weeding', 'Harvest/Thresh.', 'Green Cons.'}


def build_calendar():
    d = read('shared/source/livelihood_calendars_parsed.csv').fillna('')
    d['m'] = d['month'].map({m: i for i, m in enumerate(MONTHS)})
    d['h'] = d['half'].map({'1st half': 1, '2nd half': 2})
    bad = d[d['m'].isna() | d['h'].isna()]
    if len(bad):
        sys.exit(f'{len(bad)} calendar rows have an unknown month or half')
    # Same crop spelled two ways in the source file; rows FEWS NET marks with stages that are not crops.
    d['row'] = d['row'].replace(ROW_RENAME)
    out = {}
    for (zone, name), g in d.groupby(['zone', 'zone_name']):
        z = {'name': name, 'seasonal': {}, 'consumption': {}}
        for (cal, row), r in g.groupby(['calendar', 'row']):
            cells = sorted({(int(a), int(b), s) for a, b, s in zip(r['m'], r['h'], r['stage_or_source'])})
            z[cal][row] = [list(c) for c in cells]
        z['kinds'] = {row: ('crop' if row not in NON_CROP and any(c[2] in CROP_STAGES for c in cells) else 'event')
                      for row, cells in z['seasonal'].items()}
        out[zone] = z
    return out


def zone_code(z):
    m = re.match(r'(SS\d{2})', str(z))
    return m.group(1) if m else ''


def now_stage(calendar, zone, month):
    """Rows of the zone's seasonal calendar that are active in a month (0 = January), for a quick 'now' line."""
    z = calendar.get(zone)
    if not z:
        return []
    out = []
    for r, cells in z['seasonal'].items():
        here = [c for c in cells if c[0] == month]
        if r in ('Rainy season', 'Lean season'):
            if here:
                out.append(r)
        else:
            stages = sorted({c[2] for c in here if c[2]})
            if stages:
                out.append(f"{r}: {'/'.join(stages)}")
    return sorted(out)


STAGE_CODE = {'land prep': 'L', 'sowing': 'S', 'weeding': 'W', 'harvest/thresh.': 'H'}
MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']


def compact_calendar(calendar, zone):
    """{row: 12-char string} for the farming rows of a zone: L land prep, S sowing, W weeding, H harvest,
    x = on (rainy / lean season), . = nothing. Used by the GEE app, which can only read table properties."""
    z = calendar.get(zone)
    if not z:
        return {}
    out = {}
    for row, cells in z['seasonal'].items():
        chars = ['.'] * 12
        staged = False
        for m, h, st in cells:
            code = STAGE_CODE.get(str(st).strip().lower())
            if code:
                chars[m] = code if chars[m] in ('.', code) else chars[m]
                staged = True
            elif row in ('Rainy season', 'Lean season'):
                chars[m] = 'x'
        if staged or row in ('Rainy season', 'Lean season'):
            out[row] = ''.join(chars)
    return out


def months_text(ms):
    ms = sorted(set(ms))
    if len(ms) >= 12:
        return 'any month'
    runs, cur = [], [ms[0]]
    for m in ms[1:]:
        if m == (cur[-1] + 1) % 12:
            cur.append(m)
        else:
            runs.append(cur)
            cur = [m]
    runs.append(cur)
    return ', '.join(MON[r[0]] if len(r) == 1 else f'{MON[r[0]]}-{MON[r[-1]]}' for r in runs)


def nbs_text(hazards):
    parts = []
    for h in hazards:
        if h in NBS:
            items = '; '.join(f"{p['label']} ({months_text(p['months'])})" for p in NBS[h]['practices'][:3])
            parts.append(f"{NBS[h]['label']}: {items}")
    return ' || '.join(parts)


def build_county(calendar):
    risk = read('aa_out/p1_county_risk_profile.csv')
    zones = read('aa_config/county_livelihood_zones.csv')
    prof = read('aa_config/county_livelihood_profile.csv')
    vul = read('aa_config/county_vulnerability.csv')
    link = read('county_station_link.csv')
    pop = read('data/ssd_county_population_2025.csv')

    for df in (risk, zones, prof, vul, link, pop):
        df['k'] = df['county'].map(key)
    zones['code'] = zones['livelihood_zone'].map(zone_code)
    pop_by = pop.set_index('k')['pop_2025'].to_dict()
    vul_by = vul.set_index('k').to_dict('index')
    prof_by = prof.set_index('k').to_dict('index')

    # best gauges per county: high confidence first, upstream before local before downstream
    order = {'upstream': 0, 'local': 1, 'audit-override': 1, 'nearest': 2, 'downstream': 3}
    conf = {'high': 0, 'medium': 1, 'indicative': 2}
    link['o'] = link['relation'].map(order).fillna(4)
    link['c'] = link['confidence'].map(conf).fillna(3)
    link = link.sort_values(['k', 'c', 'o', 'distance_km'])

    rows = []
    for _, r in risk.sort_values('risk_rank').iterrows():
        k = r['k']
        z = zones[(zones['k'] == k) & zones['code'].ne('')].sort_values('share', ascending=False)
        zlist = [{'code': c, 'name': calendar.get(c, {}).get('name', ''), 'share': round(float(s), 3)}
                 for c, s in zip(z['code'], z['share'])]
        primary = zlist[0]['code'] if zlist else ''
        p = prof_by.get(k, {})
        text = ' '.join(str(p.get(f, '')) for f in ('main_hazards', 'flood_pattern')).lower()
        hazards = [h for h, pat in HAZARD_WORDS.items() if re.search(pat, text)]
        # the county's own risk drivers decide the first hazard: strong hazard component -> flood first
        if float(r.get('hazard') or 0) >= 6 and 'flood' not in hazards:
            hazards.insert(0, 'flood')
        if not hazards:
            hazards = ['flood', 'drought']
        gauges = link[link['k'] == k].head(3)
        v = vul_by.get(k, {})
        rows.append({
            'county': r['county'], 'state': r['state'], 'pcode': r['pcode'],
            'population': int(pop_by.get(k, r.get('pop_total') or 0) or 0),
            'risk_rank': int(r['risk_rank']), 'risk_score': float(r['risk_score']), 'risk_class': r['risk_class'],
            'hazard': r.get('hazard'), 'exposure': r.get('exposure'),
            'vulnerability': r.get('vulnerability'), 'lack_of_coping': r.get('lack_of_coping'),
            'data_completeness': r.get('data_completeness'),
            'ipc_phase': v.get('v_ipc_phase'),
            'zones': zlist, 'primary_zone': primary,
            'hazards': hazards,
            'nbs': sorted({pr['id'] for h in hazards if h in NBS for pr in NBS[h]['practices']}),
            'nbs_text': nbs_text(hazards),
            'primary_zone_name': calendar.get(primary, {}).get('name', ''),
            'cal': json.dumps(compact_calendar(calendar, primary), separators=(',', ':')),
            'lean_season': p.get('lean_season', ''), 'flood_pattern': p.get('flood_pattern', ''),
            'gauges': [{'uid': g.station_uid, 'name': g.station_name, 'relation': g.relation,
                        'confidence': g.confidence, 'km': g.distance_km,
                        'seasonal_pctile': None if pd.isna(g.seasonal_pctile) else float(g.seasonal_pctile),
                        'flood_status': g.flood_status, 'last_date': g.last_date} for g in gauges.itertuples()],
        })
    return rows


def build_payam(counties):
    """Payam layer: pentad rain (shared_pentad_rain.py) + flood/exposure from data/exposure_cache.json.
    Hazard and exposure are payam-level; vulnerability, lack of coping and the risk class are the COUNTY's
    (no payam-level source exists) and are labelled county_* so nobody reads them as payam measurements."""
    rain_path = os.path.join(OUT, 'pentad_rain_payam.csv')
    cache_path = os.path.join(HERE, 'data', 'exposure_cache.json')
    if not os.path.exists(rain_path) or not os.path.exists(cache_path):
        print('payam layer skipped (needs shared/pentad_rain_payam.csv and data/exposure_cache.json)')
        return None
    rain = pd.read_csv(rain_path)
    cache = json.load(open(cache_path)).get('payams') or {}
    by_c = {c['county']: c for c in counties}
    kc = {key(k): k for k in by_c}
    ex = {}
    for county, plist in cache.items():
        for p in plist:
            ex[(key(county), key(p.get('payam')))] = p
    rows, unmatched = [], 0
    for r in rain.itertuples():
        ck = key(r.ADM2_EN)
        c = by_c.get(kc.get(ck, ''), {})
        p = ex.get((ck, key(r.ADM3_EN)))
        if p is None:
            unmatched += 1
        area = (p or {}).get('area_km2') or 0
        share = round((p['area_risk_km2'] / area), 3) if p and area else None
        rows.append({
            'county': r.ADM2_EN, 'state': r.ADM1_EN, 'payam': r.ADM3_EN, 'pcode': r.ADM3_PCODE,
            'area_km2': area or None, 'flood_risk_share': share,
            'schools_at_risk': (p or {}).get('schools_risk'), 'health_at_risk': (p or {}).get('health_risk'),
            'buildings_at_risk': (p or {}).get('buildings_risk'), 'roads_at_risk_km': (p or {}).get('roads_risk_km'),
            'flood_freq': getattr(r, 'flood_freq', None), 'flooded_now_share': getattr(r, 'flooded_now', None),
            'vci': getattr(r, 'vci', None), 'vci_crop': getattr(r, 'vci_crop', None), 'crop_share': getattr(r, 'crop_share', None),
            'vci_date': getattr(r, 'vci_date', None),
            'rain_30d_start': getattr(r, 'rain_30d_start', None), 'rainy_season_now': bool(getattr(r, 'rainy_season_now', False)),
            'rain_30d_mm': r.rain_30d_mm, 'rain_30d_pct_normal': r.rain_30d_pct_normal,
            'rain_last_pentad_mm': r.rain_last_pentad_mm, 'dry_pentads_running': r.dry_pentads_running,
            'rain_newest_pentad_end': r.newest_pentad_end, 'rain_source': r.sources,
            'county_risk_class': c.get('risk_class'), 'county_vulnerability': c.get('vulnerability'),
            'county_lack_of_coping': c.get('lack_of_coping'), 'primary_zone': c.get('primary_zone'),
            'hazards': ';'.join(c.get('hazards', [])), 'nbs': ';'.join(c.get('nbs', [])),
        })
    df = pd.DataFrame(rows)
    # CDRD climate hazard screening (cdrd_hazard.py), when it has run: payam hazard indices and risk class.
    hz_path = os.path.join(OUT, 'hazard_payam.csv')
    if os.path.exists(hz_path):
        hz = pd.read_csv(hz_path, dtype={'pcode': str})[['pcode', 'H_drought', 'H_flood', 'H_heat', 'H_fire', 'H_future_drying',
                                                          'H_composite', 'R_overall', 'R_class', 'main_hazard', 'V_source']]
        hz = hz.rename(columns={'R_overall': 'cdrd_risk', 'R_class': 'cdrd_risk_class', 'main_hazard': 'cdrd_main_hazard',
                                'V_source': 'cdrd_v_source'})
        df = df.merge(hz, on='pcode', how='left')
    # The cache's at-risk share is high almost everywhere in the Sudd (median ~0.8), so an absolute cut-off says
    # nothing. Rank instead: hotspot = the top fifth of payams by share (ties share a rank, so a few more can qualify).
    # Rank on flood frequency (share of the payam that floods in a typical year), not on the broad at-risk share
    # (flooded this season OR in any 2 baseline years), which is high almost everywhere. Hotspot = top fifth.
    basis = 'flood_freq' if 'flood_freq' in df and df['flood_freq'].notna().any() else 'flood_risk_share'
    df['flood_rank_basis'] = basis
    df['flood_risk_pctile'] = (pd.to_numeric(df[basis], errors='coerce').rank(pct=True, method='average') * 100).round(0)
    df['flood_hotspot'] = df['flood_risk_pctile'] >= 80
    df.to_csv(os.path.join(OUT, 'payam_cdrd.csv'), index=False)
    # county rain = mean of its payams (not area-weighted; payam sizes in one county are similar enough for a 30-day signal)
    g = df.groupby('county').agg(rain_30d_pct_normal=('rain_30d_pct_normal', 'mean'),
                                 dry_pentads_running=('dry_pentads_running', 'max'),
                                 rain_newest_pentad_end=('rain_newest_pentad_end', 'first'),
                                 vci=('vci', 'mean'), vci_crop=('vci_crop', 'mean'), flood_freq=('flood_freq', 'mean'))
    for c in counties:
        if c['county'] in g.index:
            x = g.loc[c['county']]
            c['rain_30d_pct_normal'] = None if pd.isna(x.rain_30d_pct_normal) else round(float(x.rain_30d_pct_normal))
            c['dry_pentads_running'] = int(x.dry_pentads_running)
            c['rain_newest_pentad_end'] = x.rain_newest_pentad_end
            c['vci'] = None if pd.isna(x.vci) else round(float(x.vci))
            c['vci_crop'] = None if pd.isna(x.vci_crop) else round(float(x.vci_crop))
            c['flood_freq'] = None if pd.isna(x.flood_freq) else round(float(x.flood_freq), 3)
    print(f'payam layer: {len(df)} payams, {unmatched} without an exposure-cache match, '
          f'{int(df.flood_hotspot.sum())} flood hotspots')
    return df


RIVER_HIGH_PCTILE = 75      # best gauge at or above this percentile of its own season = river high
RAIN_HIGH_PCT = 120         # 30-day rain at or above this % of normal = local rain high
STALE_GAUGE_DAYS = 45


def flood_type(c):
    """F river (fluvial), P local rain (pluvial), B both, N neither, '' when it cannot be told.
    A transparent rule from the county's best gauge (seasonal percentile of its own record) and its 30-day rain
    against normal. It is a screening label, not the full water-balance classification of the flood simulation."""
    g = c['gauges'][0] if c.get('gauges') else None
    pct = g.get('seasonal_pctile') if g else None
    stale = False
    if g and g.get('last_date'):
        try:
            stale = (pd.Timestamp.utcnow().tz_localize(None) - pd.Timestamp(g['last_date'])).days > STALE_GAUGE_DAYS
        except Exception:
            stale = True
    rain = c.get('rain_30d_pct_normal')
    if pct is None or stale or rain is None:
        return '', 'gauge or rain missing or stale'
    river, wet = pct >= RIVER_HIGH_PCTILE, rain >= RAIN_HIGH_PCT
    t = 'B' if river and wet else 'F' if river else 'P' if wet else 'N'
    return t, f'gauge at {pct:.0f}th percentile of its season, 30-day rain {rain:.0f}% of normal'


def json_safe(o):
    """NaN / numpy values -> plain JSON (NaN is not valid JSON; the Abuk server and browsers refuse it)."""
    import math
    import numpy as np
    if isinstance(o, dict):
        return {k: json_safe(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [json_safe(v) for v in o]
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (float, np.floating)):
        return None if not math.isfinite(float(o)) else float(o)
    if isinstance(o, np.bool_):
        return bool(o)
    if o is pd.NaT:
        return None
    return o


# Rows from the project's own guides that FEWS NET does not carry (other crops, trees, field work, hazards).
# A row covers the counties its source covers. It is extended to a whole livelihood zone only when that is certain:
# the source county lies at least ZONE_CERTAIN_SHARE in one zone, the row is rain-fed (not flood recession, riverside
# or irrigated, which depend on the site), it is not a hazard row, and FEWS NET has no row for that crop in the zone.
ZONE_CERTAIN_SHARE = 0.75


def month_list(spec):
    a, _, b = str(spec).partition('-')
    a, b = int(a), int(b or a)
    return [(m - 1) % 12 for m in (range(a, b + 1) if b >= a else list(range(a, 13)) + list(range(1, b + 1)))]


def build_extra(calendar, counties):
    src = read('shared/source/extra_calendar.csv').fillna('')
    ranks = read('shared/source/crop_climate_rank.csv').fillna('')
    zones_of = {key(c['county']): c['zones'] for c in counties}
    rows = []
    merged = {}
    for r in src.itertuples():
        k = (r.row, r.counties, r.source)
        e = merged.setdefault(k, {'row': r.row, 'kind': r.kind, 'site': r.site, 'counties': [c.strip() for c in r.counties.split(';') if c.strip()],
                                  'notes': [], 'source': r.source, 'source_ref': r.source_ref, 'segments': []})
        e['segments'].append({'months': month_list(r.months), 'stage': r.stage, 'label': r.label})
        if r.note and r.note not in e['notes']:
            e['notes'].append(r.note)
    extended = []
    for e in merged.values():
        zones = set()
        if e['site'] == 'rainfed' and e['kind'] != 'hazard':
            for c in e['counties']:
                zs = zones_of.get(key(c), [])
                if zs and zs[0]['share'] >= ZONE_CERTAIN_SHARE:
                    z = zs[0]['code']
                    fews_rows = ' '.join(calendar.get(z, {}).get('seasonal', {}).keys()).lower()
                    first_word = e['row'].split(' (')[0].split()[0].lower()
                    if first_word not in fews_rows:
                        zones.add(z)
        e['zones'] = sorted(zones)
        e['note'] = '; '.join(e.pop('notes'))
        if zones:
            extended.append(f"{e['row']} -> {', '.join(sorted(zones))}")
        rows.append(e)
    rank = {}
    for r in ranks.itertuples():
        rank.setdefault(r.county, []).append({'crop': r.crop, 'pressure': float(r.pressure), 'threat': r.threat, 'group': r.group, 'advice': r.advice, 'source': r.source})
    return {'rule': f'A row covers its source counties; it extends to a whole livelihood zone only when the source county is at least {int(ZONE_CERTAIN_SHARE*100)}% in that zone, the row is rain-fed, not a hazard, and FEWS NET has no row for that crop there.',
            'rows': rows, 'climate_rank': rank}, extended


def main():
    os.makedirs(OUT, exist_ok=True)
    calendar = build_calendar()
    counties = build_county(calendar)

    missing_zone = [c['county'] for c in counties if not c['primary_zone']]
    unknown_zone = sorted({z['code'] for c in counties for z in c['zones'] if z['code'] not in calendar})
    if len(counties) != 79:
        sys.exit(f'Expected 79 counties, got {len(counties)}')

    m = pd.Timestamp.utcnow().month - 1
    for c in counties:
        c['now'] = now_stage(calendar, c['primary_zone'], m)

    build_payam(counties)
    for c in counties:
        c['flood_type'], c['flood_type_note'] = flood_type(c)
    extra, extended = build_extra(calendar, counties)
    stamp = pd.Timestamp.utcnow().strftime('%Y-%m-%d %H:%M UTC')
    with open(os.path.join(OUT, 'crop_calendar_by_zone.json'), 'w') as f:
        json.dump(json_safe({'months': MONTHS, 'source': 'FEWS NET livelihood zone calendars (waniyesu_Livelihood_Zone_Calendars.idml)',
                   'cell': '[month index 0=Jan, half 1|2, stage or food source]', 'zones': calendar}), f, indent=1, allow_nan=False)
    with open(os.path.join(OUT, 'extra_calendar.json'), 'w') as f:
        json.dump(json_safe(extra), f, indent=1, allow_nan=False)
    with open(os.path.join(OUT, 'nbs_practices.json'), 'w') as f:
        json.dump(json_safe({'gcf_result_areas': GCF, 'hazards': NBS,
                   'practice_ids': 'match PRACTICES in packages/core/src/practice.ts (Abuk app)'}), f, indent=1, allow_nan=False)
    with open(os.path.join(OUT, 'county_cdrd.json'), 'w') as f:
        json.dump(json_safe({'generated': stamp, 'n': len(counties), 'counties': counties}), f, indent=1, allow_nan=False)

    flat = pd.DataFrame([{
        'county': c['county'], 'state': c['state'], 'pcode': c['pcode'], 'population': c['population'],
        'risk_rank': c['risk_rank'], 'risk_score': c['risk_score'], 'risk_class': c['risk_class'],
        'hazard': c['hazard'], 'exposure': c['exposure'], 'vulnerability': c['vulnerability'],
        'lack_of_coping': c['lack_of_coping'], 'ipc_phase': c['ipc_phase'],
        'primary_zone': c['primary_zone'], 'zones': ';'.join(f"{z['code']}:{z['share']}" for z in c['zones']),
        'hazards': ';'.join(c['hazards']), 'nbs': ';'.join(c['nbs']),
        'gauge_uid': c['gauges'][0]['uid'] if c['gauges'] else '',
        'gauge_relation': c['gauges'][0]['relation'] if c['gauges'] else '',
        'lean_season': c['lean_season'], 'primary_zone_name': c['primary_zone_name'],
        'nbs_text': c['nbs_text'], 'cal': c['cal'],
        'rain_30d_pct_normal': c.get('rain_30d_pct_normal'), 'dry_pentads_running': c.get('dry_pentads_running'),
        'rain_newest_pentad_end': c.get('rain_newest_pentad_end'), 'vci': c.get('vci'), 'vci_crop': c.get('vci_crop'), 'flood_freq': c.get('flood_freq'),
        'flood_type': c.get('flood_type'), 'flood_type_note': c.get('flood_type_note'),
        'gauge_pctile': c['gauges'][0]['seasonal_pctile'] if c['gauges'] else None,
        'gauge_status': c['gauges'][0]['flood_status'] if c['gauges'] else None,
    } for c in counties])
    flat.to_csv(os.path.join(OUT, 'county_cdrd.csv'), index=False)

    print(f'{len(counties)} counties, {len(calendar)} zone calendars, {sum(len(c["nbs"]) for c in counties)} county-practice links')
    print('risk classes:', flat['risk_class'].value_counts().to_dict())
    print('counties without a livelihood zone:', missing_zone or 'none')
    print('zones used but missing a calendar:', unknown_zone or 'none')
    print(f"extra calendar: {len(extra['rows'])} rows; extended to a whole zone: {extended or 'none (no row met the certainty rule)'}")
    print('counties without a gauge:', [c['county'] for c in counties if not c['gauges']] or 'none')


if __name__ == '__main__':
    main()
