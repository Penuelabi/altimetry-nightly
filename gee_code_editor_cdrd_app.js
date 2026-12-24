/**
 * South Sudan Climate Risk, Crop Calendar and Rain Forecast (CDRD): 79 counties, 512 payams
 * The Earth Engine version of the Abuk Android app's Season screen and payam card, in one complete script.
 *
 * Choose a place with the State / County / Payam menus, or click the map. The side panel then shows, as in the app:
 *   1. Payam card      flood frequency, flooded this season, flood rank, what is on flood-prone land, rain over the
 *                      last 30 days (dated), dry pentads, crop condition, county risk, flood type, CDRD climate hazards
 *   2. Rain forecast   ECMWF ensemble from the county bulletin: week 1 and 2, dry-spell, wet-spell and heavy-rain
 *                      chances, the chance of rain each day, and advice tied to what the calendar says is due now
 *   3. Crop calendar   FEWS NET livelihood-zone calendar of the county's main zone, by crop, with this month marked
 *   4. Other crops     crops, trees, field work and hazards from the project guides (Awerial extension guide, CDRD),
 *                      only where those guides apply, and the county climate ranking of crops
 *   5. Practices       nature-based practices to promote for the county's hazards (GCF adaptation result areas)
 *   6. Rain trend      annual CHIRPS rainfall 1981-2025 on request
 *
 * Every number comes from the repository's tables (build_shared_data.py, shared_pentad_rain.py, cdrd_hazard.py,
 * county_bulletin.py, publish_shared_gee.py); the guide rows in section 0b are copied from shared/extra_calendar.json.
 * Author: Penuel Abi
 */

// ============================================================================================================
// 0. CONFIGURATION
// ============================================================================================================
var PROJECT = 'projects/sudan-1575919084043/assets/';
var COUNTY_ASSET = PROJECT + 'county_cdrd';                      // risk, zones, calendar, practices
var PAYAM_ASSET = PROJECT + 'payam_cdrd';                        // payam flood, rain, crop condition, hazards
var BULLETIN_ASSET = PROJECT + 'altimetry/county_hydroclimate';  // county bulletin: ECMWF ensemble forecast
var STATION_ASSET = PROJECT + 'altimetry/station_status';        // river gauges (silent > 120 days left out)
var FLOOD_ASSET = PROJECT + 'maximum_flood_extent';              // Sentinel-1 v6, built-up land removed

var M1 = 'JFMAMJJASOND'.split('');
var MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var NOW = new Date();
var NOW_MONTH = NOW.getMonth();                                  // 0 = January
var DRY_MONTHS = [10, 11, 0, 1, 2];                              // Nov-Mar: a dry week is normal, not news
var RISK_PALETTE = ['1a9641', 'a6d96a', 'ffffbf', 'fdae61', 'd7191c'];
var RAIN_PALETTE = ['8c510a', 'd8b365', 'f6e8c3', 'c7eae5', '5ab4ac', '01665e'];
var VCI_PALETTE = ['8c510a', 'd8b365', 'ffffbf', '78c679', '006837'];
var DRY_PALETTE = ['ffffff', 'fee08b', 'f46d43', 'a50026'];
var FREQ_PALETTE = ['f7fbff', '6baed6', '08306b'];
var STAGE = {   // FEWS NET calendar letters in county_cdrd.cal
  L: ['#c49a6c', 'land preparation'], S: ['#7bc96f', 'sowing'], W: ['#3b8f3b', 'weeding'],
  H: ['#e0a800', 'harvest'], x: ['#9ecae1', 'season on'], '.': ['#f1f1f1', '']
};
var EXTRA_STAGE = {
  Nursery: ['#8c6d31', 'nursery'], Plant: ['#2ca25f', 'plant out'], Sow: ['#7bc96f', 'sow'], Grow: ['#c7e9c0', 'growing'],
  Harvest: ['#e0a800', 'harvest'], Work: ['#9e9ac8', 'field work'], Hazard: ['#f4a582', 'hazard']
};
var RANK_COLOR = {Anchor: '#1a9641', Conditional: '#d8a100', Pilot: '#3182bd', 'Not recommended': '#b30000'};
var FLOOD_TYPE = {F: 'river flood (gauge high, local rain not)', P: 'local rain flood (rain high, gauge not)',
  B: 'river and local rain both high', N: 'neither the river nor local rain is high'};

// ============================================================================================================
// 0b. ROWS FROM THE PROJECT GUIDES (copied from shared/extra_calendar.json; not FEWS NET)
// A row shows in the counties its guide covers; months are starting points to confirm each season.
// seg: [stage, months (0 = January), label]
// ============================================================================================================
var EXTRA_ROWS = [{"row": "Tree nursery (moringa; desert date; tamarind)", "kind": "tree", "counties": ["Awerial"], "zones": [], "note": "", "ref": "6B.8 Calendar", "src": "Agribusiness & Extension Guide - Awerial County", "seg": [["Nursery", [0, 1, 2], ""]]}, {"row": "Plant out trees and moringa beds", "kind": "tree", "counties": ["Awerial"], "zones": [], "note": "", "ref": "6B.8 Calendar", "src": "Agribusiness & Extension Guide - Awerial County", "seg": [["Plant", [4, 5, 6], ""]]}, {"row": "Roselle (karkade)", "kind": "crop", "counties": ["Awerial"], "zones": [], "note": "Harvest and dry the calyces", "ref": "6B.8 Calendar", "src": "Agribusiness & Extension Guide - Awerial County", "seg": [["Sow", [4, 5], ""], ["Harvest", [9, 10, 11], ""]]}, {"row": "Moringa leaf", "kind": "tree", "counties": ["Awerial"], "zones": [], "note": "Water the beds in the dry season", "ref": "6B.8 Calendar", "src": "Agribusiness & Extension Guide - Awerial County", "seg": [["Harvest", [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], ""]]}, {"row": "Desert date (lalob) fruit and oil", "kind": "tree", "counties": ["Awerial"], "zones": [], "note": "Collect fruit; crack and press", "ref": "6B.8 Calendar", "src": "Agribusiness & Extension Guide - Awerial County", "seg": [["Harvest", [1, 2, 3, 4], ""]]}, {"row": "Fire breaks around trees", "kind": "activity", "counties": ["Awerial"], "zones": [], "note": "", "ref": "6B.8 Calendar", "src": "Agribusiness & Extension Guide - Awerial County", "seg": [["Work", [9, 10, 11], ""]]}, {"row": "Watermelon (flood recession)", "kind": "crop", "counties": ["Awerial"], "zones": [], "note": "Plant as the flood water drops; Nile and Alel I payams", "ref": "4.9 Practice notes", "src": "Agribusiness & Extension Guide - Awerial County", "seg": [["Sow", [10, 11], ""]]}, {"row": "Sweet potato vine plot", "kind": "activity", "counties": ["Awerial"], "zones": [], "note": "Keep vines alive near water; water once or twice a week", "ref": "4.9 Practice notes", "src": "Agribusiness & Extension Guide - Awerial County", "seg": [["Work", [0, 1, 2, 3], ""]]}, {"row": "Dry-season vegetables (irrigated)", "kind": "crop", "counties": ["Juba", "Torit", "Yambio"], "zones": [], "note": "", "ref": "Hazards across the calendar", "src": "Climate Risk & Vulnerability Assessment - CDRD Juba Torit Yambio", "seg": [["Sow", [10], ""], ["Grow", [11, 0, 1], ""], ["Harvest", [2], ""]]}, {"row": "Main hazards", "kind": "hazard", "counties": ["Juba", "Torit", "Yambio"], "zones": [], "note": "", "ref": "Hazards across the calendar", "src": "Climate Risk & Vulnerability Assessment - CDRD Juba Torit Yambio", "seg": [["Hazard", [0], "Heat; fire"], ["Hazard", [1], "Heat; fire; late onset"], ["Hazard", [2], "False start"], ["Hazard", [3], "Dry spell"], ["Hazard", [4], "Dry spell; pests"], ["Hazard", [5], "Dry spell"], ["Hazard", [6], "Heavy rain at harvest"], ["Hazard", [7], "Floods"], ["Hazard", [8], "Floods; waterlogging"], ["Hazard", [9], "Floods"], ["Hazard", [10], "Early cessation"], ["Hazard", [11], "Fire"]]}];
var CLIMATE_RANK = {"Awerial": [["Millet", "Anchor", 0.33, "Most climate-safe cereal; promote for dry-spell years and sandy soils"], ["Cassava", "Anchor", 0.34, "Reserve food crop; plant on higher ground and protect with fire breaks"], ["Sesame", "Anchor", 0.35, "Cash crop; plant on higher ground because floods damage it"], ["Sorghum", "Anchor", 0.36, "Main staple; early-maturing varieties"], ["Groundnut", "Anchor", 0.38, "Plant with the first reliable rains to avoid mid-season dry spells"], ["Fish", "Anchor", 0.39, "Cool handling; drying and smoking to cut spoilage"], ["Sweet potato", "Conditional", 0.38, "Plant on ridges after the rains settle; keep vines alive near water in the dry season"], ["Watermelon", "Conditional", 0.4, "Short-season crop on flood-recession land after the water drops"], ["Vegetables", "Conditional", 0.41, "Dry-season riverside plots with irrigation; shade and mulch only"], ["Maize", "Conditional", 0.42, "Early varieties at the first rains; harvested before the September flood peak; never as the only cereal"], ["Yams", "Pilot", 0.37, "Small trials on fertile higher ground only"], ["Rice", "Pilot", 0.45, "Only in toic basins or riverside fields where water can be controlled"], ["Irish potato", "Not recommended", 0.42, "A highland crop; Awerial has about 144 days a year above 35 C"], ["Pineapple", "Not recommended", 0.4, "Needs more rain than Awerial's 900 mm"]]};

// ============================================================================================================
// 1. DATA AND MAP LAYERS
// ============================================================================================================
var counties = ee.FeatureCollection(COUNTY_ASSET);
var payams = ee.FeatureCollection(PAYAM_ASSET);
var bulletin = ee.FeatureCollection(BULLETIN_ASSET);
var stations = ee.FeatureCollection(STATION_ASSET);
var flood = ee.Image(FLOOD_ASSET).select(0).gt(0).selfMask();

function paint(fc, prop, palette, min, max) {
  // Paint a feature collection by a numeric property; features without it are left out.
  return ee.Image().float().paint(fc.filter(ee.Filter.notNull([prop])), prop).visualize({min: min, max: max, palette: palette});
}

var MAIN = [   // [key, menu label, image, legend title, palette, low label, high label]
  ['risk', 'County risk score', paint(counties, 'risk_score', RISK_PALETTE, 2, 8), 'County risk (2 low, 8 very high)', RISK_PALETTE, '2', '8'],
  ['cdrd', 'Climate risk, CDRD screening (payam)', paint(payams, 'cdrd_risk', RISK_PALETTE, 0.15, 0.65), 'CDRD climate risk', RISK_PALETTE, 'very low', 'very high'],
  ['freq', 'How often a payam floods', paint(payams, 'flood_freq', FREQ_PALETTE, 0, 0.3), 'Share of the payam flooded in a typical year', FREQ_PALETTE, '0%', '30%+'],
  ['rain', 'Rain, last 30 days, % of normal', paint(payams, 'rain_30d_pct_normal', RAIN_PALETTE, 0, 150), '30-day rain, % of normal', RAIN_PALETTE, '0', '150+'],
  ['dry', 'Dry pentads in a row (rainy season)', paint(payams, 'dry_pentads_running', DRY_PALETTE, 0, 4), 'Dry pentads in a row', DRY_PALETTE, '0', '4+'],
  ['vci', 'Crop condition (VCI on cropland)', paint(payams, 'vci_crop', VCI_PALETTE, 0, 100), 'Crop condition, VCI', VCI_PALETTE, '0 worst', '100 best']
];
var layers = {};
MAIN.forEach(function(m, i) { layers[m[0]] = ui.Map.Layer(m[2], {}, m[1], i === 0, 0.75); });
layers.flood = ui.Map.Layer(flood, {palette: ['0b3d91']}, 'Maximum flood extent (Sentinel-1)', false, 0.85);
layers.payamEdges = ui.Map.Layer(payams.style({color: '888888', fillColor: '00000000', width: 0.5}), {}, 'Payam boundaries', false);
layers.edges = ui.Map.Layer(counties.style({color: '444444', fillColor: '00000000', width: 1}), {}, 'County boundaries', true);
layers.stations = ui.Map.Layer(stations.style({color: '000000', fillColor: '1f78b4', pointSize: 5, width: 1}), {}, 'River gauges', true);
layers.selected = ui.Map.Layer(ee.Image(0).selfMask(), {}, 'Selected place', true);

var map = ui.Map();
map.setOptions('HYBRID');
map.setCenter(30.5, 7.2, 6);
map.style().set('cursor', 'crosshair');
MAIN.forEach(function(m) { map.layers().add(layers[m[0]]); });
['flood', 'payamEdges', 'edges', 'stations', 'selected'].forEach(function(k) { map.layers().add(layers[k]); });

// ============================================================================================================
// 2. SMALL HELPERS
// ============================================================================================================
function fmt(v, d) { return (v === null || v === undefined || v === '' || isNaN(v)) ? '—' : Number(v).toFixed(d === undefined ? 0 : d); }
function cnt(v) { return (v === null || v === undefined || v < 0) ? '—' : fmt(v); }           // -1 = too many to count
function pct(v) { return (v === null || v === undefined || isNaN(v)) ? '—' : Math.round(100 * v) + '%'; }
function day(iso) {
  if (!iso) { return '—'; }
  var p = String(iso).slice(0, 10).split('-');
  return Number(p[2]) + ' ' + MONTH_NAMES[Number(p[1]) - 1];
}
function isTrue(v) { return v === true || v === 'True' || v === 'true' || v === 1; }
function isFalse(v) { return v === false || v === 'False' || v === 'false' || v === 0; }
function heading(t) { return ui.Label(t, {fontWeight: 'bold', fontSize: '14px', margin: '12px 0 3px 0', color: '#7a5c12'}); }
function line(t, extra) {
  var s = {fontSize: '12px', margin: '1px 0', whiteSpace: 'pre-wrap'};
  if (extra) { for (var k in extra) { s[k] = extra[k]; } }
  return ui.Label(t, s);
}
function note(t) { return line(t, {fontSize: '10px', color: '#666'}); }
function kick(t) { return ui.Label(t, {fontSize: '11px', fontWeight: 'bold', color: '#7a5c12', margin: '6px 0 2px 0'}); }
function row(k, v) {
  return ui.Panel([ui.Label(k, {fontSize: '12px', margin: '1px 0', color: '#555', width: '225px'}),
                   ui.Label(v, {fontSize: '12px', margin: '1px 0'})], ui.Panel.Layout.flow('horizontal'));
}
function card(widgets) { return ui.Panel(widgets, null, {border: '1px solid #ddd', padding: '6px 8px', margin: '4px 0'}); }
function bar(label, v) {
  var w = Math.max(1, Math.round(150 * (v || 0)));
  var col = (v || 0) >= 0.65 ? '#b30000' : (v || 0) >= 0.35 ? '#e08a00' : '#4c9a2a';
  return ui.Panel([
    ui.Label(label, {fontSize: '11px', width: '150px', margin: '1px 0', color: '#555'}),
    ui.Label('', {backgroundColor: col, width: w + 'px', height: '9px', margin: '4px 0 0 0'}),
    ui.Label(fmt(v, 2), {fontSize: '11px', margin: '1px 0 0 6px'})
  ], ui.Panel.Layout.flow('horizontal'));
}
function cell(color, isNow) {
  return ui.Label('', {width: '16px', height: '12px', margin: '1px', backgroundColor: color,
                       border: isNow ? '2px solid #b30000' : '0px solid white'});
}
function monthHeader(labelWidth) {
  var head = ui.Panel([ui.Label('', {width: labelWidth, margin: '0'})], ui.Panel.Layout.flow('horizontal'));
  for (var m = 0; m < 12; m++) {
    head.add(ui.Label(M1[m], {width: '18px', fontSize: '10px', margin: '0', textAlign: 'center',
      fontWeight: m === NOW_MONTH ? 'bold' : 'normal', color: m === NOW_MONTH ? '#b30000' : '#444'}));
  }
  return head;
}
function key(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
function parseCal(c) { try { return c.cal ? JSON.parse(c.cal) : null; } catch (e) { return null; } }

// ============================================================================================================
// 3. SIDE PANEL: title, place menus, layer menu, legend
// ============================================================================================================
var panel = ui.Panel({style: {width: '440px', padding: '8px'}});
panel.add(ui.Label('South Sudan climate risk, crops and rain', {fontSize: '20px', fontWeight: 'bold', margin: '0 0 2px 0'}));
panel.add(ui.Label('79 counties, 512 payams. The same data as the Abuk app. Choose a place or click the map.',
  {fontSize: '12px', color: '#555', margin: '0 0 6px 0'}));

var stateSel = ui.Select({placeholder: 'State', style: {stretch: 'horizontal'}});
var countySel = ui.Select({placeholder: 'County', style: {stretch: 'horizontal'}});
var payamSel = ui.Select({placeholder: 'Payam (or whole county)', style: {stretch: 'horizontal'}});
panel.add(ui.Panel([ui.Panel([ui.Label('State', {fontSize: '11px', margin: '0'}), stateSel], null, {width: '200px'}),
                    ui.Panel([ui.Label('County', {fontSize: '11px', margin: '0'}), countySel], null, {width: '200px'})],
                   ui.Panel.Layout.flow('horizontal')));
panel.add(ui.Label('Payam', {fontSize: '11px', margin: '0 8px'}));
panel.add(payamSel);

var legendBox = ui.Panel();
function legendFor(m) {
  var gradient = ee.Image.pixelLonLat().select('longitude');
  return ui.Panel([
    ui.Label(m[3], {fontSize: '12px', margin: '6px 0 0 0'}),
    ui.Thumbnail({image: gradient.visualize({min: 0, max: 100, palette: m[4]}),
                  params: {bbox: '0,0,100,8', dimensions: '200x14', format: 'png'}, style: {margin: '2px 0'}}),
    ui.Panel([ui.Label(m[5], {fontSize: '11px', margin: '0'}), ui.Label(m[6], {fontSize: '11px', margin: '0 0 0 150px'})],
             ui.Panel.Layout.flow('horizontal'))
  ]);
}
var layerSel = ui.Select({
  items: MAIN.map(function(m) { return {label: m[1], value: m[0]}; }), value: 'risk', style: {stretch: 'horizontal'},
  onChange: function(v) {
    MAIN.forEach(function(m) {
      layers[m[0]].setShown(m[0] === v);
      if (m[0] === v) { legendBox.clear(); legendBox.add(legendFor(m)); }
    });
  }
});
panel.add(ui.Label('Map layer', {fontWeight: 'bold', margin: '8px 8px 0 8px'}));
panel.add(layerSel);
legendBox.add(legendFor(MAIN[0]));
panel.add(legendBox);
panel.add(ui.Panel([
  ui.Checkbox('Flood extent', false, function(v) { layers.flood.setShown(v); }),
  ui.Checkbox('Payam lines', false, function(v) { layers.payamEdges.setShown(v); }),
  ui.Checkbox('River gauges', true, function(v) { layers.stations.setShown(v); })
], ui.Panel.Layout.flow('horizontal')));

var resultBox = ui.Panel([line('Choose a state, county and payam, or click the map.', {color: '#555'})]);
panel.add(resultBox);

panel.add(note('El Niño 2026–27: see FEWS NET, the FAO–WFP Joint Anticipatory Action appeal (Jun 2026 – Mar 2027), Hunger Hotspots ' +
  '(Dec 2026 – May 2027) and JRC "The Effects of El Niño on Global Food Security and Nutrition".'));
panel.add(note('Rain: CHIRPS pentads, ERA5-Land where CHIRPS is not out yet. Floods: Sentinel-1 radar, built-up land not counted. ' +
  'Crop condition: MODIS on ESA WorldCover cropland. Vulnerability, lack of coping and risk class are county measures unless ' +
  'a payam survey replaced them. Calendar months are typical, not a forecast.'));

ui.root.clear();
ui.root.add(ui.SplitPanel(panel, map, 'horizontal'));

// ============================================================================================================
// 4. SECTIONS (same order as the Abuk Season screen)
// ============================================================================================================
// 4.1 Payam card ----------------------------------------------------------------------------------------------
function payamCard(p, c, payamName) {
  var w = [kick((p ? p.payam + ', ' + p.county : c.county + ' county') + ' · shared risk data')];
  if (!p && payamName) { w.push(line('No payam-level figures for ' + payamName + '; showing the county.')); }
  if (p) {
    if (isTrue(p.flood_hotspot)) { w.push(line('Flood hotspot: among the fifth of payams that flood most often.', {fontWeight: 'bold'})); }
    if (p.flood_freq !== undefined && p.flood_freq !== null) { w.push(row('Floods in a typical year', pct(p.flood_freq) + ' of the payam')); }
    if (p.flooded_now_share !== undefined && p.flooded_now_share !== null) { w.push(row('Flooded this season', pct(p.flooded_now_share) + ' of the payam')); }
    w.push(row('Flood rank among 512 payams (100 = most often)', fmt(p.flood_risk_pctile)));
    w.push(row('On flood-prone land: schools / health / buildings', cnt(p.schools_at_risk) + ' / ' + cnt(p.health_at_risk) + ' / ' + cnt(p.buildings_at_risk)));
    w.push(row('Rain ' + (p.rain_30d_start ? day(p.rain_30d_start) + '–' + day(p.rain_newest_pentad_end) : 'last 30 days'),
               p.rain_30d_mm === undefined || p.rain_30d_mm === null ? '—' : fmt(p.rain_30d_mm) + ' mm' +
               (p.rain_30d_pct_normal === undefined || p.rain_30d_pct_normal === null ? ' (normal near zero)' : ' (' + fmt(p.rain_30d_pct_normal) + '% of normal)')));
    var dry = p.dry_pentads_running || 0;
    w.push(row('Dry pentads in a row', isFalse(p.rainy_season_now) ? 'dry season, not counted' : dry ? dry + ' (' + (dry * 5) + ' days)' : 'none'));
    if (p.vci_crop !== undefined && p.vci_crop !== null) {
      w.push(row('Crop condition' + (p.vci_date ? ', ' + day(p.vci_date) : '') + ' (0 worst – 100 best)', fmt(p.vci_crop)));
    } else {
      w.push(row('Vegetation' + (p.vci_date ? ', ' + day(p.vci_date) : '') + ' (no cropland mapped)', fmt(p.vci)));
    }
  }
  w.push(row('County risk', c.risk_class + ' (rank ' + fmt(c.risk_rank) + ' of 79)'));
  w.push(line('Hazard ' + fmt(c.hazard, 1) + ' | Exposure ' + fmt(c.exposure, 1) + ' | Vulnerability ' + fmt(c.vulnerability, 1) +
              ' | Lack of coping ' + fmt(c.lack_of_coping, 1) + '   (0–10)', {fontSize: '11px', color: '#555'}));
  if (c.flood_type) { w.push(row('Flood type now', FLOOD_TYPE[c.flood_type] || c.flood_type)); }
  else if (c.flood_type_note) { w.push(row('Flood type now', 'not told (' + c.flood_type_note + ')')); }
  if (p && p.H_composite !== undefined && p.H_composite !== null) {
    w.push(kick('Climate hazards (CDRD screening)'));
    w.push(bar('Drought and dry spells', p.H_drought));
    w.push(bar('Flood and heavy rain', p.H_flood));
    w.push(bar('Heat', p.H_heat));
    w.push(bar('Fire', p.H_fire));
    w.push(bar('Future drying (2041–2060)', p.H_future_drying));
    w.push(row('Overall climate risk', (p.cdrd_risk_class || '—') + (p.cdrd_main_hazard ? ' · mainly ' + p.cdrd_main_hazard : '')));
    w.push(note('0 = lowest, 1 = highest across South Sudan (1991–2025 records, CMIP6 for the future). Risk = hazard × exposure × ' +
                'vulnerability. Vulnerability: ' + (p.cdrd_v_source || 'not available') + '.'));
  }
  return card(w);
}

// 4.2 Rain forecast -------------------------------------------------------------------------------------------
function forecastCard(b, cal, county) {
  var w = [kick(county + ' · rain forecast')];
  if (!b) { return card(w.concat([line('No forecast for this county in the bulletin table.')])); }
  function wk(m, a, z) {
    if (m === undefined || m === null) { return '—'; }
    return fmt(m) + ' mm' + (a !== undefined && a !== null && z !== undefined && z !== null ? ' (likely ' + fmt(a) + '–' + fmt(z) + ')' : '');
  }
  var pDry = b.p_dry_spell_7d_in_15d, pWet = b.p_wet_spell_3d_week1, pHeavy = b.p_heavy_50mm_week1;
  w.push(row('Next 7 days', wk(b.week1_rain_median_mm, b.week1_rain_p20_mm, b.week1_rain_p80_mm)));
  w.push(row('Days 8–14', wk(b.week2_rain_median_mm, b.week2_rain_p20_mm, b.week2_rain_p80_mm)));
  w.push(row('Chance of a 7-day dry spell (15 days)', pct(pDry)));
  w.push(row('Chance of 3 wet days in a row (week 1)', pct(pWet)));
  w.push(row('Chance of 50 mm or more (week 1)', pct(pHeavy)));
  var days = Object.keys(b).filter(function(k) { return /^p_wet_\d{4}$/.test(k); }).sort();   // p_wet_MMDD
  if (days.length) {
    w.push(ui.Label('Chance of rain each day', {fontSize: '11px', color: '#555', margin: '6px 0 1px 0'}));
    var strip = ui.Panel([], ui.Panel.Layout.flow('horizontal'), {margin: '0'});
    days.forEach(function(k) {
      var v = Math.max(0, Math.min(1, b[k] || 0));
      strip.add(ui.Panel([ui.Label('', {height: Math.round(40 * (1 - v)) + 'px', width: '14px', margin: '0'}),
                          ui.Label('', {height: Math.max(2, Math.round(40 * v)) + 'px', width: '14px', backgroundColor: '#4c78a8', margin: '0'})],
                         null, {margin: '0 1px'}));
    });
    w.push(strip);
    var d0 = days[0].slice(6), d1 = days[days.length - 1].slice(6);
    w.push(note(Number(d0.slice(2)) + ' ' + MONTH_NAMES[Number(d0.slice(0, 2)) - 1] + '  to  ' +
                Number(d1.slice(2)) + ' ' + MONTH_NAMES[Number(d1.slice(0, 2)) - 1]));
  }
  var sow = cal ? Object.keys(cal).filter(function(r) { return cal[r].charAt(NOW_MONTH) === 'S'; }) : [];
  var drySeason = DRY_MONTHS.indexOf(NOW_MONTH) >= 0, advice = [];
  if (pDry !== undefined && pDry !== null && pDry >= 0.6) {
    advice.push(drySeason ? 'A dry week is likely, as is normal at this time of year.'
      : 'A 7-day dry spell is likely in the next 15 days' + (sow.length ? ': hold sowing of ' + sow.join(', ') + ' until the rain returns' : '') +
        '. Mulch and keep water in basins.');
  }
  if (pHeavy !== undefined && pHeavy !== null && pHeavy >= 0.3) {
    advice.push('Heavy rain (50 mm or more) is possible in week 1: clear drains, keep grain and seed off the floor.');
  }
  if (pWet !== undefined && pWet !== null && pWet >= 0.5 && !drySeason) {
    advice.push('Several wet days in a row are likely in week 1' + (sow.length ? ': a good window to sow ' + sow.join(', ') + ' if the land is ready' : '') + '.');
  }
  advice.forEach(function(a) { w.push(line(a, {margin: '5px 0 0 0'})); });
  w.push(note('ECMWF ensemble forecast, run ' + (b.run_utc || '—') + '; county average from the county bulletin. A forecast, not a ' +
              'promise: chances are the share of forecast runs showing it.'));
  return card(w);
}

// 4.3 FEWS NET calendar ---------------------------------------------------------------------------------------
function calendarCard(c) {
  var cal = parseCal(c);
  if (!cal || !Object.keys(cal).length) { return card([line(c.county + ' has no FEWS NET livelihood zone, so there is no calendar.')]); }
  var w = [line(c.county + ' is mainly in livelihood zone ' + c.primary_zone + ' ' + (c.primary_zone_name || '') +
                '. These are the zone\'s typical months, not a forecast: when the rains come early or late, so does the work.')];
  if (c.zones && String(c.zones).indexOf(';') >= 0) {
    w.push(note('Zones in this county (code:share): ' + String(c.zones).replace(/;/g, ', ') + '. The calendar is the main zone\'s.'));
  }
  var order = {'Rainy season': 0, 'Lean season': 1};
  var rows = Object.keys(cal).sort(function(a, b) {
    var oa = order[a] === undefined ? 2 : order[a], ob = order[b] === undefined ? 2 : order[b];
    return oa - ob || (a < b ? -1 : 1);
  });
  w.push(monthHeader('120px'));
  rows.forEach(function(r) {
    var p = ui.Panel([ui.Label(r, {width: '120px', fontSize: '11px', margin: '1px 0'})], ui.Panel.Layout.flow('horizontal'));
    for (var i = 0; i < 12; i++) { p.add(cell((STAGE[cal[r].charAt(i)] || STAGE['.'])[0], i === NOW_MONTH)); }
    w.push(p);
  });
  var now = rows.filter(function(r) { return cal[r].charAt(NOW_MONTH) !== '.'; })
                .map(function(r) { var ch = cal[r].charAt(NOW_MONTH); return ch === 'x' ? r : r + ': ' + STAGE[ch][1]; });
  if (now.length) { w.push(line('On the calendar now (' + MONTH_NAMES[NOW_MONTH] + '): ' + now.join('; ') + '.', {margin: '4px 0 0 0'})); }
  w.push(note('Colours: land preparation, sowing, weeding, harvest, season on. Red frame = this month. Source: FEWS NET livelihood zone calendars.'));
  if (c.lean_season) { w.push(line('Lean season: ' + c.lean_season, {fontSize: '11px'})); }
  return card(w);
}

// 4.4 Other crops and trees from the project guides -----------------------------------------------------------
function extraCard(c) {
  var mine = EXTRA_ROWS.filter(function(r) {
    return r.counties.some(function(k) { return key(k) === key(c.county); }) ||
           r.zones.some(function(z) { return String(c.zones || '').indexOf(z) >= 0; });
  });
  var rankKey = Object.keys(CLIMATE_RANK).filter(function(k) { return key(k) === key(c.county); })[0];
  if (!mine.length && !rankKey) { return null; }
  var w = [];
  if (mine.length) {
    w.push(monthHeader('150px'));
    [['crop', 'Other crops'], ['tree', 'Trees and agroforestry'], ['activity', 'Field work'], ['hazard', 'Hazards by month']].forEach(function(g) {
      var rs = mine.filter(function(r) { return r.kind === g[0]; });
      if (!rs.length) { return; }
      w.push(kick(g[1]));
      rs.forEach(function(r) {
        var colors = [], labels = [];
        for (var i = 0; i < 12; i++) { colors.push(STAGE['.'][0]); labels.push(''); }
        r.seg.forEach(function(s) { s[1].forEach(function(m) { colors[m] = (EXTRA_STAGE[s[0]] || ['#ccc'])[0]; labels[m] = s[2]; }); });
        var p = ui.Panel([ui.Label(r.row, {width: '150px', fontSize: '11px', margin: '1px 0'})], ui.Panel.Layout.flow('horizontal'));
        for (var j = 0; j < 12; j++) { p.add(cell(colors[j], j === NOW_MONTH)); }
        w.push(p);
        if (r.kind === 'hazard') { w.push(note('Now (' + MONTH_NAMES[NOW_MONTH] + '): ' + (labels[NOW_MONTH] || '—'))); }
        if (r.note) { w.push(note(r.note)); }
        w.push(note((r.zones.length ? 'Zone ' + r.zones.join(', ') + ' (from ' + r.counties.join(', ') + ')' : r.counties.join(', ') + ' only') + ' · ' + r.ref));
      });
    });
    w.push(note('Colours: nursery, plant out, sow, growing, harvest, field work, hazard. Source: ' +
      mine.map(function(r) { return r.src; }).filter(function(s, i, a) { return a.indexOf(s) === i; }).join('; ') +
      '. Months are starting points: confirm each season with the County Agriculture Department and experienced farmers.'));
  }
  if (rankKey) {
    w.push(kick('Which crops suit this county\'s climate'));
    CLIMATE_RANK[rankKey].slice().sort(function(a, b) { return a[2] - b[2]; }).forEach(function(r) {
      w.push(ui.Panel([ui.Label(r[0], {width: '90px', fontSize: '11px', margin: '1px 0'}),
                       ui.Label(r[1], {width: '100px', fontSize: '11px', margin: '1px 0', fontWeight: 'bold', color: RANK_COLOR[r[1]] || '#333'}),
                       ui.Label(r[3], {width: '210px', fontSize: '11px', margin: '1px 0', color: '#555', whiteSpace: 'pre-wrap'})],
                      ui.Panel.Layout.flow('horizontal')));
    });
    w.push(note('Climate pressure 0–1, lower is safer; Agribusiness & Extension Guide - Awerial County 4.3a.'));
  }
  return card(w);
}

// 4.5 Practices, gauge and rain trend -------------------------------------------------------------------------
function practicesCard(c) {
  var w = [];
  (c.nbs_text ? String(c.nbs_text).split(' || ') : []).forEach(function(t) { w.push(line(t)); });
  if (!w.length) { w.push(line('No practice list for this county.')); }
  w.push(note('Practices follow the Abuk app\'s field guide and serve the GCF adaptation result areas: food and water security, ' +
              'livelihoods, infrastructure, ecosystems.'));
  return card(w);
}
function gaugeCard(s) {
  var bits = [];
  if (s.flood_status) { bits.push(s.flood_status); }
  if (s.last_level_m !== undefined) { bits.push('level ' + fmt(s.last_level_m, 2) + ' m'); }
  if (s.last_date) { bits.push('on ' + s.last_date); }
  if (s.seasonal_pctile !== undefined) { bits.push('seasonal percentile ' + fmt(s.seasonal_pctile)); }
  return card([line((s.station_name || s.name || s.station_uid) + ': ' + bits.join(' | '))]);
}
var trendBox = ui.Panel();
function drawTrend(county) {
  trendBox.clear();
  trendBox.add(line('Computing…', {color: '#555'}));
  var geom = counties.filter(ee.Filter.eq('county', county)).geometry();
  var chirps = ee.ImageCollection('UCSB-CHG/CHIRPS/PENTAD').select('precipitation');
  var fc = ee.FeatureCollection(ee.List.sequence(1981, 2025).map(function(y) {
    var s = ee.Date.fromYMD(y, 1, 1);
    var total = chirps.filterDate(s, s.advance(1, 'year')).sum()
      .reduceRegion({reducer: ee.Reducer.mean(), geometry: geom, scale: 5566, maxPixels: 1e9, tileScale: 4}).get('precipitation');
    return ee.Feature(null, {year: y, rain_mm: total});
  }));
  var chart = ui.Chart.feature.byFeature(fc, 'year', 'rain_mm').setChartType('ColumnChart').setOptions({
    title: county + ': annual rain, CHIRPS 1981–2025', legend: {position: 'none'}, hAxis: {title: 'Year', format: '####'},
    vAxis: {title: 'mm per year'}, trendlines: {0: {color: '#b30000', lineWidth: 2}}, colors: ['#4c78a8']});
  ee.Dictionary({early: fc.filter(ee.Filter.lte('year', 2014)).aggregate_mean('rain_mm'),
                 late: fc.filter(ee.Filter.gte('year', 2015)).aggregate_mean('rain_mm')}).evaluate(function(m, err) {
    trendBox.clear();
    trendBox.add(chart);
    if (err || !m) { trendBox.add(line('Could not compute the period means: ' + err, {color: '#b30000'})); return; }
    var d = m.late - m.early;
    trendBox.add(note('Mean 1981–2014: ' + fmt(m.early) + ' mm | 2015–2025: ' + fmt(m.late) + ' mm | change ' + (d >= 0 ? '+' : '') +
      fmt(d) + ' mm (' + (d >= 0 ? '+' : '') + fmt(100 * d / m.early, 1) + '%). Eleven years is short: a signal to watch, not a proven trend.'));
  });
}

// ============================================================================================================
// 5. SHOWING A PLACE
// ============================================================================================================
function first(fc) {
  var l = fc.toList(1);
  return ee.Algorithms.If(l.size().gt(0), ee.Feature(l.get(0)).toDictionary(), null);
}
var busy = 0;
function show(countyName, payamPcode, payamName, clickPoint) {
  var token = ++busy;
  resultBox.clear();
  resultBox.add(line('Loading…', {color: '#555'}));
  // The payam table and the county tables spell a few counties differently (Mayiendit / Mayendit): fall back on location.
  var here = payams.filter(ee.Filter.eq('county', countyName)).geometry().centroid(1000);
  function byNameOrPlace(fc) {
    var byName = fc.filter(ee.Filter.eq('county', countyName));
    return ee.FeatureCollection(ee.Algorithms.If(byName.size().gt(0), byName, fc.filterBounds(here)));
  }
  var cFC = byNameOrPlace(counties);
  var pFC = payamPcode ? payams.filter(ee.Filter.eq('pcode', payamPcode)) : ee.FeatureCollection([]);
  var bFC = byNameOrPlace(bulletin);
  var near = clickPoint ? stations.filterBounds(clickPoint.buffer(15000)) : stations.filterBounds(cFC.geometry());
  layers.selected.setEeObject(ee.Image().paint(payamPcode ? pFC : cFC, 0, 3).visualize({palette: 'ff00ff'}));
  ee.Dictionary({county: first(cFC), payam: first(pFC), bulletin: first(bFC), station: first(near)}).evaluate(function(r, err) {
    if (token !== busy) { return; }                       // a newer choice came in meanwhile
    resultBox.clear();
    if (err || !r || !r.county) { resultBox.add(line('Could not read the tables' + (err ? ': ' + err : '.'), {color: '#b30000'})); return; }
    var c = r.county, p = r.payam, cal = parseCal(c);
    resultBox.add(ui.Label(p ? p.payam + ' payam, ' + c.county + ' County' : c.county + ' County, ' + c.state,
                           {fontSize: '16px', fontWeight: 'bold', margin: '8px 0 0 0'}));
    resultBox.add(payamCard(p, c, payamName));
    resultBox.add(heading('Rain forecast'));
    resultBox.add(forecastCard(r.bulletin, cal, c.county));
    resultBox.add(heading('FEWS NET crop calendar'));
    resultBox.add(calendarCard(c));
    var x = extraCard(c);
    if (x) { resultBox.add(heading('Other crops and trees · from project guides')); resultBox.add(x); }
    resultBox.add(heading('Nature-based practices to promote'));
    resultBox.add(practicesCard(c));
    if (r.station) { resultBox.add(heading('River gauge')); resultBox.add(gaugeCard(r.station)); }
    trendBox.clear();
    resultBox.add(ui.Button({label: 'Show rainfall trend 1981–2025', style: {stretch: 'horizontal', margin: '8px 0 2px 0'},
                             onClick: function() { drawTrend(c.county); }}));
    resultBox.add(trendBox);
  });
}

// ============================================================================================================
// 6. PLACE MENUS (filled once from the payam table) AND MAP CLICKS
// ============================================================================================================
var PLACES = [];                                          // [{state, county, payam, pcode}]
var quiet = false;                                        // true while the code itself sets the menus
function unique(a) { return a.filter(function(v, i) { return a.indexOf(v) === i; }).sort(); }
function setCounties(state, keepCounty) {
  quiet = true;
  countySel.items().reset(unique(PLACES.filter(function(p) { return p.state === state; }).map(function(p) { return p.county; })));
  countySel.setValue(keepCounty || null, false);
  quiet = false;
}
function setPayams(county, keepPcode) {
  quiet = true;
  var items = [{label: 'Whole county', value: ''}].concat(PLACES.filter(function(p) { return p.county === county; })
    .sort(function(a, b) { return a.payam < b.payam ? -1 : 1; }).map(function(p) { return {label: p.payam, value: p.pcode}; }));
  payamSel.items().reset(items);
  payamSel.setValue(keepPcode === undefined ? '' : keepPcode, false);
  quiet = false;
}
stateSel.onChange(function(s) {
  if (quiet) { return; }
  setCounties(s);
  quiet = true; payamSel.items().reset([]); quiet = false;
});
countySel.onChange(function(c) {
  if (quiet || !c) { return; }
  setPayams(c, '');
  show(c, null, null, null);
  map.centerObject(payams.filter(ee.Filter.eq('county', c)), 8);
});
payamSel.onChange(function(code) {
  if (quiet) { return; }
  var c = countySel.getValue();
  if (!c) { return; }
  var hit = PLACES.filter(function(p) { return p.pcode === code; })[0];
  show(c, code || null, hit ? hit.payam : null, null);
  if (code) { map.centerObject(payams.filter(ee.Filter.eq('pcode', code)), 10); }
});

payams.map(function(f) { return ee.Feature(null, {s: f.get('state'), c: f.get('county'), p: f.get('payam'), k: f.get('pcode')}); })
  .reduceColumns(ee.Reducer.toList(4), ['s', 'c', 'p', 'k']).get('list').evaluate(function(list, err) {
    if (err || !list) { resultBox.clear(); resultBox.add(line('Could not load the place list: ' + err, {color: '#b30000'})); return; }
    PLACES = list.map(function(r) { return {state: r[0], county: r[1], payam: r[2], pcode: r[3]}; });
    quiet = true;
    stateSel.items().reset(unique(PLACES.map(function(p) { return p.state; })));
    quiet = false;
  });

map.onClick(function(pt) {
  var g = ee.Geometry.Point([pt.lon, pt.lat]);
  ee.Dictionary({c: first(counties.filterBounds(g)), p: first(payams.filterBounds(g))}).evaluate(function(r) {
    if (!r || !r.c) { resultBox.clear(); resultBox.add(line('Outside South Sudan counties.')); return; }
    quiet = true; stateSel.setValue(r.c.state, false); quiet = false;
    setCounties(r.c.state, r.c.county);
    setPayams(r.c.county, r.p ? r.p.pcode : '');
    show(r.c.county, r.p ? r.p.pcode : null, r.p ? r.p.payam : null, g);
  });
});
