/**
 * South Sudan Climate Risk and Adaptation Map (CDRD): 79 counties, 512 payams
 * Compact companion to the Rainfall Outlook / River Level app. One complete script for the Code Editor.
 *
 * What it shows
 *   County risk       hazard, exposure, vulnerability, lack of coping  (county_cdrd asset)
 *   Pentad rainfall   30-day rain as % of normal and running dry pentads, per payam (CHIRPS, ERA5-Land where CHIRPS is not out yet)
 *   Flood             maximum flood extent (Sentinel-1 v6) and payam flood-risk share
 *   River gauges      latest level status (station_status asset; gauges silent for more than 120 days are not in it)
 *   Crop calendar     FEWS NET livelihood-zone calendar with a marker for this month
 *   Nature-based      practices to promote for the county's hazards, with the months to do them (GCF adaptation result areas)
 *
 * Data: every table below is rebuilt by the repository (build_shared_data.py, shared_pentad_rain.py,
 * publish_shared_gee.py), so this script holds no numbers of its own.
 * Author: Penuel Abi
 */

// ---------- 0. configuration ----------
var PROJECT = 'projects/sudan-1575919084043/assets/';
var COUNTY_ASSET = PROJECT + 'county_cdrd';
var PAYAM_ASSET = PROJECT + 'payam_cdrd';
var STATION_ASSET = PROJECT + 'altimetry/station_status';
var FLOOD_ASSET = PROJECT + 'maximum_flood_extent';
var MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
var MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var NOW_MONTH = new Date().getMonth();           // 0 = January
var RISK_PALETTE = ['1a9641', 'a6d96a', 'ffffbf', 'fdae61', 'd7191c'];   // low -> very high
var RAIN_PALETTE = ['8c510a', 'd8b365', 'f6e8c3', 'c7eae5', '5ab4ac', '01665e'];
var STAGE_COLOR = {L: '#c49a6c', S: '#7bc96f', W: '#3b8f3b', H: '#e0a800', x: '#6baed6', '.': '#f1f1f1'};
var STAGE_NAME = {L: 'land preparation', S: 'sowing', W: 'weeding', H: 'harvest', x: 'on'};

// ---------- 1. data ----------
var counties = ee.FeatureCollection(COUNTY_ASSET);
var payams = ee.FeatureCollection(PAYAM_ASSET);
var stations = ee.FeatureCollection(STATION_ASSET);
var flood = ee.Image(FLOOD_ASSET).select(0).gt(0).selfMask();

function paint(fc, prop, palette, min, max) {
  // Paint a feature collection by a numeric property; features without it are skipped.
  var withProp = fc.filter(ee.Filter.notNull([prop]));
  var img = ee.Image().float().paint(withProp, prop);
  return img.visualize({min: min, max: max, palette: palette});
}

var layers = {};
layers.risk = ui.Map.Layer(paint(counties, 'risk_score', RISK_PALETTE, 2, 8), {}, 'County risk score', true, 0.75);
layers.rain = ui.Map.Layer(paint(payams, 'rain_30d_pct_normal', RAIN_PALETTE, 0, 150), {},
  'Rain, last 30 days, % of normal (payam)', false, 0.8);
layers.dry = ui.Map.Layer(paint(payams, 'dry_pentads_running', ['ffffff', 'fee08b', 'f46d43', 'a50026'], 0, 4), {},
  'Running dry pentads (payam, rainy season only)', false, 0.8);
layers.vci = ui.Map.Layer(paint(payams, 'vci_crop', ['8c510a', 'd8b365', 'ffffbf', '78c679', '006837'], 0, 100), {},
  'Crop condition, VCI on cropland (payam, 0 = worst on record, 100 = best)', false, 0.8);
layers.cdrd = ui.Map.Layer(paint(payams, 'cdrd_risk', RISK_PALETTE, 0.15, 0.65), {},
  'Climate risk, CDRD screening (payam)', false, 0.8);
layers.hot = ui.Map.Layer(paint(payams, 'flood_risk_pctile', ['f7fbff', '6baed6', '08306b'], 0, 100), {},
  'Flood rank (payam, 100 = floods most often)', false, 0.8);
layers.flood = ui.Map.Layer(flood, {palette: ['0b3d91']}, 'Maximum flood extent (Sentinel-1)', false, 0.85);
layers.edges = ui.Map.Layer(counties.style({color: '444444', fillColor: '00000000', width: 1}), {}, 'County boundaries', true);
layers.payamEdges = ui.Map.Layer(payams.style({color: '888888', fillColor: '00000000', width: 0.5}), {}, 'Payam boundaries', false);
layers.stations = ui.Map.Layer(stations.style({color: '000000', fillColor: '1f78b4', pointSize: 5, width: 1}), {},
  'River gauges', true);

var map = ui.Map();
map.setOptions('HYBRID');
map.setCenter(30.5, 7.2, 6);
map.style().set('cursor', 'crosshair');
['risk', 'cdrd', 'rain', 'dry', 'vci', 'hot', 'flood', 'edges', 'payamEdges', 'stations'].forEach(function(k) { map.layers().add(layers[k]); });

// ---------- 2. side panel ----------
var panel = ui.Panel({style: {width: '420px', padding: '8px'}});
panel.add(ui.Label('South Sudan climate risk and adaptation', {fontSize: '20px', fontWeight: 'bold', margin: '0 0 2px 0'}));
panel.add(ui.Label('79 counties, 512 payams. Click the map for the county and payam story.',
  {fontSize: '12px', color: '#555', margin: '0 0 8px 0'}));

var layerSelect = ui.Select({
  items: [
    {label: 'County risk score', value: 'risk'},
    {label: 'Climate risk, CDRD screening (payam)', value: 'cdrd'},
    {label: 'Rain, last 30 days, % of normal', value: 'rain'},
    {label: 'Running dry pentads', value: 'dry'},
    {label: 'Crop condition (VCI, cropland)', value: 'vci'},
    {label: 'Flood rank (how often a payam floods)', value: 'hot'}
  ],
  value: 'risk',
  onChange: function(v) {
    ['risk', 'cdrd', 'rain', 'dry', 'vci', 'hot'].forEach(function(k) { layers[k].setShown(k === v); });
    legendBox.clear();
    legendBox.add(legendFor(v));
  },
  style: {stretch: 'horizontal'}
});
panel.add(ui.Label('Main layer', {fontWeight: 'bold', margin: '4px 0 2px 0'}));
panel.add(layerSelect);

function legendFor(k) {
  var spec = {
    risk: ['Risk score (2 low, 8 very high)', RISK_PALETTE, '2', '8'],
    cdrd: ['CDRD climate risk (0.15 very low to 0.65 very high)', RISK_PALETTE, '0.15', '0.65'],
    rain: ['30-day rain, % of normal', RAIN_PALETTE, '0', '150+'],
    dry: ['Dry pentads in a row', ['ffffff', 'fee08b', 'f46d43', 'a50026'], '0', '4+'],
    vci: ['Crop condition (VCI on cropland)', ['8c510a', 'd8b365', 'ffffbf', '78c679', '006837'], '0 worst', '100 best'],
    hot: ['Flood rank among payams (how often)', ['f7fbff', '6baed6', '08306b'], '0', '100']
  }[k];
  var gradient = ee.Image.pixelLonLat().select('longitude');
  var bar = ui.Thumbnail({
    image: gradient.visualize({min: 0, max: 100, palette: spec[1]}),
    params: {bbox: '0,0,100,8', dimensions: '200x14', format: 'png'}, style: {margin: '2px 0'}
  });
  return ui.Panel([
    ui.Label(spec[0], {fontSize: '12px', margin: '6px 0 0 0'}),
    bar,
    ui.Panel([ui.Label(spec[2], {fontSize: '11px', margin: '0'}), ui.Label(spec[3], {fontSize: '11px', margin: '0 0 0 170px'})],
      ui.Panel.Layout.flow('horizontal'))
  ]);
}
var legendBox = ui.Panel([legendFor('risk')]);
panel.add(legendBox);

var toggles = ui.Panel([
  ui.Checkbox('Flood extent', false, function(v) { layers.flood.setShown(v); }),
  ui.Checkbox('Payam boundaries', false, function(v) { layers.payamEdges.setShown(v); }),
  ui.Checkbox('River gauges', true, function(v) { layers.stations.setShown(v); })
], ui.Panel.Layout.flow('horizontal'));
panel.add(toggles);

var resultBox = ui.Panel([ui.Label('Click a county or payam on the map.', {color: '#555'})]);
panel.add(resultBox);

panel.add(ui.Label('El Nino 2026-27: see FEWS NET, FAO-WFP Joint Anticipatory Action appeal (Jun 2026 - Mar 2027), ' +
  'Hunger Hotspots (Dec 2026 - May 2027) and JRC "The Effects of El Nino on Global Food Security and Nutrition".',
  {fontSize: '11px', color: '#555', margin: '10px 0 0 0'}));
panel.add(ui.Label('Rain: CHIRPS pentads, ERA5-Land where CHIRPS is not published yet. Percent of normal is against 1991-2020 ' +
  'and is only meaningful when the normal is not near zero (blank in the dry season). Vulnerability and lack of coping are ' +
  'county measures, repeated on each payam.', {fontSize: '10px', color: '#777', margin: '4px 0 0 0'}));

ui.root.clear();
ui.root.add(ui.SplitPanel(panel, map, 'horizontal'));

// ---------- 3. click handler ----------
function fmt(v, d) {
  return (v === null || v === undefined || isNaN(v)) ? 'n/a' : Number(v).toFixed(d === undefined ? 0 : d);
}
function heading(text) {
  return ui.Label(text, {fontWeight: 'bold', fontSize: '14px', margin: '10px 0 2px 0'});
}
function line(text, extra) {
  var s = {fontSize: '12px', margin: '1px 0', whiteSpace: 'pre-wrap'};
  if (extra) { for (var k in extra) { s[k] = extra[k]; } }
  return ui.Label(text, s);
}

function calendarPanel(calJson) {
  var cal;
  try { cal = JSON.parse(calJson); } catch (e) { return line('No calendar for this zone.'); }
  var rows = Object.keys(cal).sort(function(a, b) {
    var order = {'Rainy season': 0, 'Lean season': 1};
    var oa = order[a] === undefined ? 2 : order[a], ob = order[b] === undefined ? 2 : order[b];
    return oa - ob || (a < b ? -1 : 1);
  });
  var box = ui.Panel();
  var head = ui.Panel([ui.Label('', {width: '110px', margin: '0'})], ui.Panel.Layout.flow('horizontal'));
  for (var m = 0; m < 12; m++) {
    head.add(ui.Label(MONTHS[m], {width: '18px', fontSize: '10px', margin: '0', textAlign: 'center',
      fontWeight: m === NOW_MONTH ? 'bold' : 'normal', color: m === NOW_MONTH ? '#b30000' : '#444'}));
  }
  box.add(head);
  rows.forEach(function(r) {
    var rowP = ui.Panel([ui.Label(r, {width: '110px', fontSize: '10px', margin: '1px 0', whiteSpace: 'nowrap'})],
      ui.Panel.Layout.flow('horizontal'));
    var s = cal[r];
    for (var i = 0; i < 12; i++) {
      var ch = s.charAt(i);
      rowP.add(ui.Label('', {width: '16px', height: '12px', margin: '1px',
        backgroundColor: STAGE_COLOR[ch] || '#f1f1f1',
        border: i === NOW_MONTH ? '2px solid #b30000' : '0px solid white'}));
    }
    box.add(rowP);
  });
  box.add(line('Land preparation, sowing, weeding, harvest, season on. Red frame = this month (' + MONTH_NAMES[NOW_MONTH] + ').',
    {fontSize: '10px', color: '#666'}));
  return box;
}

var trendBox = ui.Panel();
function trendButton(county) {
  return ui.Button({
    label: 'Show rainfall trend 1981-2025',
    onClick: function() { drawTrend(county); },
    style: {stretch: 'horizontal', margin: '6px 0'}
  });
}

// Annual rain (CHIRPS pentads summed per calendar year) for a county, with a straight-line trend and the two-period means.
function drawTrend(county) {
  trendBox.clear();
  trendBox.add(ui.Label('Computing...', {color: '#555'}));
  var geom = counties.filter(ee.Filter.eq('county', county)).geometry();
  var chirps = ee.ImageCollection('UCSB-CHG/CHIRPS/PENTAD').select('precipitation');
  var years = ee.List.sequence(1981, 2025);
  var fc = ee.FeatureCollection(years.map(function(y) {
    var start = ee.Date.fromYMD(y, 1, 1);
    var total = chirps.filterDate(start, start.advance(1, 'year')).sum()
      .reduceRegion({reducer: ee.Reducer.mean(), geometry: geom, scale: 5566, maxPixels: 1e9, tileScale: 4}).get('precipitation');
    return ee.Feature(null, {year: y, rain_mm: total});
  }));
  var chart = ui.Chart.feature.byFeature(fc, 'year', 'rain_mm').setChartType('ColumnChart').setOptions({
    title: county + ': annual rain, CHIRPS 1981-2025', legend: {position: 'none'},
    hAxis: {title: 'Year', format: '####'}, vAxis: {title: 'mm per year'},
    trendlines: {0: {color: '#b30000', lineWidth: 2, showR2: false}}, colors: ['#4c78a8']
  });
  var means = ee.Dictionary({
    early: ee.Number(fc.filter(ee.Filter.lte('year', 2014)).aggregate_mean('rain_mm')),
    late: ee.Number(fc.filter(ee.Filter.gte('year', 2015)).aggregate_mean('rain_mm'))
  });
  means.evaluate(function(m, err) {
    trendBox.clear();
    trendBox.add(chart);
    if (err || !m) { trendBox.add(line('Could not compute the period means: ' + err, {color: '#b30000'})); return; }
    var d = m.late - m.early;
    trendBox.add(line('Mean 1981-2014: ' + fmt(m.early) + ' mm | 2015-2025: ' + fmt(m.late) + ' mm | change ' +
      (d >= 0 ? '+' : '') + fmt(d) + ' mm (' + (d >= 0 ? '+' : '') + fmt(100 * d / m.early, 1) + '%). ' +
      'Eleven years is a short window: read it as a signal to watch, not a proven trend.', {fontSize: '11px'}));
  });
}

function showCounty(p) {
  resultBox.clear();
  resultBox.add(ui.Label(p.county + ' County, ' + p.state, {fontSize: '16px', fontWeight: 'bold', margin: '8px 0 0 0'}));
  resultBox.add(line('Risk: ' + p.risk_class + ' (score ' + fmt(p.risk_score, 1) + ', rank ' + fmt(p.risk_rank) + ' of 79)',
    {fontWeight: 'bold'}));
  resultBox.add(line('Hazard ' + fmt(p.hazard, 1) + ' | Exposure ' + fmt(p.exposure, 1) + ' | Vulnerability ' +
    fmt(p.vulnerability, 1) + ' | Lack of coping ' + fmt(p.lack_of_coping, 1) + '   (0 to 10)'));
  resultBox.add(line('Population ' + fmt(p.population) + (p.ipc_phase ? ' | IPC phase ' + fmt(p.ipc_phase) : '')));
  resultBox.add(heading('Rain'));
  resultBox.add(line('Last 30 days: ' + fmt(p.rain_30d_pct_normal) + '% of normal | dry pentads running: ' +
    fmt(p.dry_pentads_running) + (p.rain_newest_pentad_end ? ' | to ' + p.rain_newest_pentad_end : '')));
  var FT = {F: 'River flood (gauge high, local rain not)', P: 'Local rain flood (rain high, gauge not)',
    B: 'Both river and local rain', N: 'Neither the river nor local rain is high'};
  if (p.flood_type) { resultBox.add(line('Flood type now: ' + FT[p.flood_type] + ' | ' + p.flood_type_note)); }
  else if (p.flood_type_note) { resultBox.add(line('Flood type now: not told (' + p.flood_type_note + ')')); }
  if (p.vci !== undefined && p.vci !== null) { resultBox.add(line('Vegetation condition (VCI): ' + fmt(p.vci) + ' of 100')); }
  resultBox.add(trendButton(p.county));
  resultBox.add(trendBox);
  resultBox.add(heading('Crop calendar' + (p.primary_zone_name ? ': ' + p.primary_zone + ' ' + p.primary_zone_name : '')));
  if (p.cal) { resultBox.add(calendarPanel(p.cal)); } else { resultBox.add(line('No FEWS NET livelihood zone for this area.')); }
  if (p.lean_season) { resultBox.add(line('Lean season: ' + p.lean_season)); }
  resultBox.add(heading('Nature-based practices to promote'));
  (p.nbs_text ? p.nbs_text.split(' || ') : []).forEach(function(t) { resultBox.add(line(t)); });
  resultBox.add(line('Practices follow the field guide of the Abuk app; they serve the GCF adaptation result areas: ' +
    'food and water security, livelihoods, infrastructure, ecosystems.', {fontSize: '10px', color: '#666'}));
}

function showPayam(p) {
  resultBox.add(heading('Payam: ' + p.payam));
  if (p.flood_freq !== undefined && p.flood_freq !== null) {
    resultBox.add(line('Floods in a typical year: ' + fmt(100 * p.flood_freq) + '% of the payam | flooded this season: ' +
      fmt(100 * p.flooded_now_share) + '%'));
  }
  resultBox.add(line('Flood rank: ' + fmt(p.flood_risk_pctile) + ' of 100 (how often it floods; the top fifth are hotspots)' +
    (p.flood_hotspot ? '  HOTSPOT' : '')));
  resultBox.add(line('On flood-prone land: ' + fmt(p.schools_at_risk) + ' schools, ' + fmt(p.health_at_risk) + ' health facilities, ' +
    (p.buildings_at_risk < 0 ? 'buildings not counted' : fmt(p.buildings_at_risk) + ' buildings') + ', ' + fmt(p.roads_at_risk_km) + ' km of road'));
  resultBox.add(line('Rain ' + (p.rain_30d_start ? p.rain_30d_start + ' to ' + p.rain_newest_pentad_end : 'last 30 days') + ': ' +
    fmt(p.rain_30d_mm) + ' mm (' + (p.rain_30d_pct_normal === null || p.rain_30d_pct_normal === undefined ? 'normal near zero' : fmt(p.rain_30d_pct_normal) + '% of normal') +
    '); dry pentads: ' + (p.rainy_season_now === false ? 'dry season, not counted' : fmt(p.dry_pentads_running))));
  resultBox.add(line(p.vci_crop !== null && p.vci_crop !== undefined
    ? 'Crop condition (VCI on cropland, ' + p.vci_date + '): ' + fmt(p.vci_crop) + ' of 100'
    : 'Vegetation (no cropland mapped, ' + p.vci_date + '): ' + fmt(p.vci) + ' of 100'));
  if (p.H_composite !== undefined && p.H_composite !== null) {
    resultBox.add(line('Climate hazards (CDRD, 0 low to 1 high): drought ' + fmt(p.H_drought, 2) + ' | flood ' + fmt(p.H_flood, 2) +
      ' | heat ' + fmt(p.H_heat, 2) + ' | fire ' + fmt(p.H_fire, 2) + ' | future drying ' + fmt(p.H_future_drying, 2)));
    resultBox.add(line('Climate risk: ' + p.cdrd_risk_class + ' (' + fmt(p.cdrd_risk, 2) + '), mainly ' + p.cdrd_main_hazard +
      '. Vulnerability: ' + p.cdrd_v_source + '.', {fontWeight: 'bold'}));
  }
}

function showStation(p) {
  resultBox.add(heading('River gauge: ' + (p.station_name || p.name || p.station_uid)));
  var bits = [];
  if (p.flood_status) { bits.push(p.flood_status); }
  if (p.last_level_m !== undefined) { bits.push('level ' + fmt(p.last_level_m, 2) + ' m'); }
  if (p.last_date) { bits.push('on ' + p.last_date); }
  if (p.seasonal_pctile !== undefined) { bits.push('seasonal percentile ' + fmt(p.seasonal_pctile)); }
  resultBox.add(line(bits.join(' | ')));
}

var selected = ui.Map.Layer(ee.Image(0).selfMask(), {palette: 'ff00ff'}, 'Selected county', true);
map.layers().add(selected);

function first(fc) {
  // The first feature's properties as a dictionary, or null when nothing is there.
  var list = fc.toList(1);
  return ee.Algorithms.If(list.size().gt(0), ee.Feature(list.get(0)).toDictionary(), null);
}

map.onClick(function(c) {
  var pt = ee.Geometry.Point([c.lon, c.lat]);
  resultBox.clear();
  resultBox.add(ui.Label('Loading...', {color: '#555'}));
  var hitCounty = counties.filterBounds(pt);
  selected.setEeObject(ee.Image().paint(hitCounty, 0, 3).visualize({palette: 'ff00ff'}));
  ee.Dictionary({
    county: first(hitCounty),
    payam: first(payams.filterBounds(pt)),
    station: first(stations.filterBounds(pt.buffer(15000)))
  }).evaluate(function(res, err) {
    if (err || !res) { resultBox.clear(); resultBox.add(line('Could not read the tables: ' + err, {color: '#b30000'})); return; }
    if (!res.county) { resultBox.clear(); resultBox.add(line('Outside South Sudan counties.')); return; }
    resultBox.clear();
    showCounty(res.county);
    if (res.payam) { showPayam(res.payam); }
    if (res.station) { showStation(res.station); }
  });
});

print('Tables: counties', counties.size(), '| payams', payams.size(), '| gauges', stations.size());
