/**
 * Rainfall Outlook, River Level, Flood Extent and County Hydro-climate Bulletin
 * Sudd Wetlands / Upper White Nile, South Sudan
 *
 * River levels : DAHITI & Hydroweb.Next satellite altimetry (merged pipeline asset).
 *                Latest pass classified by seasonal percentile against 2016–2025.
 * Rainfall     : NOAA GFS and ECMWF IFS 7-day outlook vs CHIRPS 1981–2025 mean for the same dates.
 *                A rainfall OUTLOOK (local pluvial flooding, ponding, access), not a river-level forecast.
 * Flood extent : current extent compared with a same-season Sentinel-1 baseline.
 * Counties     : antecedent soil moisture, soil water deficit, rain, ET, runoff and 15-day wet/dry
 *                spell outlook with certainty and advisory flags (from the Colab county bulletin).
 * Exposure     : schools, health facilities, buildings (VIDA, GHS-OBAT) and population around each station.
 * Season/risk  : the Abuk Android app's Season screen and payam card (section 8d): payam flood frequency, rain,
 *                crop condition, CDRD climate hazards, county ECMWF rain forecast, FEWS NET crop calendar by crop,
 *                crops and trees from the project guides, nature-based practices, rainfall trend.
 * Author       : Penuel Abi (penuelabi@gmail.com)
 */

// ==========================================
// 0. CONFIGURATION
// ==========================================
var OBS_ASSET = 'projects/sudan-1575919084043/assets/altimetry/merged_observations';
var CATCHMENT_ASSET = 'projects/sudan-1575919084043/assets/altimetry/station_catchments';
var COUNTY_ASSET = 'projects/sudan-1575919084043/assets/altimetry/county_hydroclimate';
var COUNTY_GAUGE_ASSET = 'projects/sudan-1575919084043/assets/altimetry/county_gauge_link'; // county -> nearest/upstream river gauge (county_station_link)
var FLOOD_EXTENT_ASSET = 'projects/sudan-1575919084043/assets/maximum_flood_extent';
var AOI_ASSET = 'users/penuelabi/ssd_payam';
var EDU_ASSET = 'projects/ee-penuelabi/assets/SDD_Schools';
var HEALTH_ASSET = 'projects/ee-penuelabi/assets/SSD_Health';
var ADM2_FIELD = 'ADM2_EN';         // county name field in the AOI asset

// Buildings: two footprint datasets, counted separately (they overlap; do not add them)
var BUILDINGS_A = 'projects/sat-io/open-datasets/VIDA_COMBINED/SSD';
var BUILDINGS_A_LABEL = 'VIDA, Google + Microsoft combined';
var BUILDINGS_B = 'projects/sat-io/open-datasets/JRC/GHS-OBAT/GHS_OBAT_GPKG_SSD_E2020_R2024A_V1_0';
var BUILDINGS_B_LABEL = 'JRC GHS-OBAT 2020';
var BUILDINGS_B_CONF_FIELD = '';    // e.g. 'confidence' for Google Open Buildings; '' = no filter
var BUILDINGS_B_MIN_CONF = 0.75;

// --- Flood baseline: same sensor (Sentinel-1), same season ---
var FLOOD_WINDOW = ['09-25', '10-29'];   // MM-DD window used to make the current extent
var DRY_WINDOW = ['02-01', '03-31'];     // dry-season reference for flooded vegetation
var BASELINE_YEARS = [2020, 2025];       // must match the years in BASELINE_ASSET (labels + export)
var S1_PASS = 'DESCENDING';              // '' to use both passes
var WATER_VV_DB = -18;                   // open water: speckle-filtered VV below this (dB)
var INCLUDE_FLOODED_VEG = true;          // add flooded vegetation (double-bounce VV rise)
var FLOODVEG_RISE_DB = 3;                // VV rise vs dry season marking flooded vegetation (dB)
var HAND_MAX_M = 15;                     // only terrain within this height above drainage can flood
var SPECKLE_RADIUS_M = 50;               // focal median radius for speckle
var MIN_FLOOD_YEARS = 3;                 // pixels with fewer baseline years have no baseline
var FREQ_NORMAL = 0.70;                  // flooded in >= 70% of years -> normal for this season
var FREQ_RECURRENT = 0.40;               // 40–70% -> recurrent
var FREQ_RARE = 0.15;                    // < 15% -> unusual
var CURRENT_SOURCE = 'asset';            // 'asset' = FLOOD_EXTENT_ASSET; 's1' = same method as baseline
var BASELINE_ASSET = 'projects/wajaras-remote-s-1565857510402/assets/flood_baseline_s1_0915_0926_2017_2025';
var EXPORT_BASELINE = false;             // true once: queues the baseline export (Tasks tab)
var BASELINE_SCALE = 30;                 // m, export resolution

// --- River-level classification from the seasonal percentile ---
var PCT_HIGH = 70;            // >= this -> Unusually high
var PCT_ABOVE = 60;           // >= this -> Above normal
var PCT_BELOW = 30;           // >= this -> Near normal; below -> Below normal
var PCT_LOW = 0;             // <  this -> Unusually low
var REF_PERIOD = '2016–2025';
var SEASON_WINDOW_DAYS = 30;
var MIN_BASE_YEARS = 2;
var MIN_BASE_OBS = 6;
var STALE_DAYS = 30;          // no pass in this many days -> grey

var SAMPLE_BUFFER_M = 25000;  // radius for flood fractions, population, facilities and buildings
var FLOOD_SAMPLE_SCALE = 30;  // m, flood-class fractions
var FLOOD_HIST_SCALE = 100;   // m, year-by-year flooded area comparison
var SEARCH_RADIUS_M = 25000;  // click search radius for the nearest station
var CHART_OBS = 15;           // passes per station loaded (CSV holds all of these)
var CHART_SHOW_N = 10;        // passes per station drawn in the chart (like the Lake Victoria chart)

// --- Forecast precipitation handling (check the diagnostic charts printed to the Console) ---
var GFS_ACCUMULATED = false;
var ECMWF_ACCUMULATED = true;
var ECMWF_TO_MM = 1000;
var SHOW_DIAGNOSTICS = true;
var DIAG_POINT = ee.Geometry.Point([31.56, 6.21]);   // Bor

var BUF_KM = SAMPLE_BUFFER_M / 1000;
var BUF_AREA_KM2 = Math.PI * BUF_KM * BUF_KM;
var CURRENT_YEAR = new Date().getFullYear();
var BASE_LABEL = FLOOD_WINDOW[0] + ' to ' + FLOOD_WINDOW[1] + ', ' + BASELINE_YEARS[0] + '–' + BASELINE_YEARS[1];
var YEAR_BAND_RE = /^w\d{4}$/;

// ==========================================
// 1. AREA, DATES, EXPOSURE DATASETS
// ==========================================
var aoi = ee.FeatureCollection(AOI_ASSET);
var roi = ee.Geometry.Polygon([[[23.5, 12.5], [35.5, 12.5], [35.5, 3.0], [23.5, 3.0]]]);
Map.centerObject(roi, 7);

var now = ee.Date(Date.now());
var forecastEnd = now.advance(7, 'day');

var schools = ee.FeatureCollection(EDU_ASSET);
var health = ee.FeatureCollection(HEALTH_ASSET);
var buildingsA = ee.FeatureCollection(BUILDINGS_A);
var buildingsB = ee.FeatureCollection(BUILDINGS_B);
if (BUILDINGS_B_CONF_FIELD) {
  buildingsB = buildingsB.filter(ee.Filter.gte(BUILDINGS_B_CONF_FIELD, BUILDINGS_B_MIN_CONF));
}

if (EDU_ASSET === HEALTH_ASSET) {
  print('WARNING: HEALTH_ASSET points to the same asset as EDU_ASSET; health counts will equal school counts.');
}
print('AOI fields (check ' + ADM2_FIELD + '):', aoi.first().propertyNames());

// ==========================================
// 2. TITLE
// ==========================================
var titlePanel = ui.Panel({
  layout: ui.Panel.Layout.flow('vertical'),
  style: {position: 'top-center', padding: '6px 12px', backgroundColor: 'rgba(255,255,255,0.9)'}
});
titlePanel.add(ui.Label('Rainfall Outlook and Observed River Level Status', {
  fontWeight: 'bold', fontSize: '23px', margin: '0 0 4px 0', textAlign: 'center'
}));
var sourceRow = ui.Panel({layout: ui.Panel.Layout.flow('horizontal')});
sourceRow.add(ui.Label('Water level sources:', {fontSize: '18px', margin: '0 4px 0 0'}));
var dahitiLink = ui.Label('DAHITI', {fontSize: '18px', color: '#1d5ede', margin: '0 4px 0 0'});
dahitiLink.setUrl('https://dahiti.dgfi.tum.de/en/map/');
var hydrowebLink = ui.Label('Hydroweb.Next ', {fontSize: '18px', color: '#1d5ede', margin: '0 4px 0 0'});
hydrowebLink.setUrl('https://hydroweb.next.theia-land.fr/map');
var email = ui.Label('Subscribe', {fontSize: '18px', color: '#1d5ede', margin: '0 4px 0 0'});
email.setUrl('https://docs.google.com/forms/d/e/1FAIpQLSeDtY-twsGL0Xx9FlK_nLjC9X_6FSt7QxzTa4NXJqztwRe5VA/viewform');
sourceRow.add(dahitiLink);
sourceRow.add(ui.Label('&', {fontSize: '18px', margin: '0 4px 0 0'}));
sourceRow.add(hydrowebLink);
sourceRow.add(ui.Label(' by', {fontSize: '18px', margin: '0 4px 0 0'}));
sourceRow.add(email);
titlePanel.add(sourceRow);

// Nightly (midnight Juba) combined county report, published by the GitHub workflow
var reportLink = ui.Label('Download latest report (PDF, all counties)', {fontSize: '18px', color: '#1d5ede', margin: '2px 0 0 0'});
reportLink.setUrl('https://raw.githubusercontent.com/Penuelabi/altimetry-nightly/main/reports/latest.pdf');
titlePanel.add(reportLink);

var forecastWindowLabel = ui.Label('Rainfall outlook window: loading...', {fontSize: '18px', margin: '2px 0 0 0'});
titlePanel.add(forecastWindowLabel);
ee.List([now.format('YYYY-MM-dd'), forecastEnd.format('YYYY-MM-dd')]).evaluate(function(d) {
  if (d) forecastWindowLabel.setValue('Rainfall outlook window: ' + d[0] + ' to ' + d[1]);
});
Map.add(titlePanel);

// ==========================================
// 3. RAINFALL OUTLOOK (GFS, ECMWF) AND CHIRPS BASELINE
// ==========================================
var forecastTotal = function(col, band, accumulated, toMm) {
  col = col.select(band);
  var total = accumulated
    ? ee.Image(col.sort('forecast_hours', false).first())
        .subtract(ee.Image(col.sort('forecast_hours').first()))
    : col.sum();
  return total.multiply(toMm).max(0).rename('precip_7d_mm');
};

var gfsRuns = ee.ImageCollection('NOAA/GFS0P25')
  .filterDate(now.advance(-1, 'day'), now)
  .sort('system:time_start', false);
var latestGfsRun = ee.Image(gfsRuns.first()).get('system:time_start');
var gfsForecasts = ee.ImageCollection('NOAA/GFS0P25')
  .filter(ee.Filter.equals('system:time_start', latestGfsRun))
  .filter(ee.Filter.gte('forecast_hours', 1))
  .filter(ee.Filter.lte('forecast_hours', 168));
var gfsTotalPrec = forecastTotal(gfsForecasts, 'total_precipitation_surface', GFS_ACCUMULATED, 1)
  .setDefaultProjection(ee.Image(gfsForecasts.first()).projection());

var ecmwfRuns = ee.ImageCollection('ECMWF/NRT_FORECAST/IFS/OPER')
  .filterDate(now.advance(-2, 'day'), now)
  .sort('system:time_start', false);
var latestEcmwfRun = ee.Image(ecmwfRuns.first()).get('system:time_start');
var ecmwfForecasts = ee.ImageCollection('ECMWF/NRT_FORECAST/IFS/OPER')
  .filter(ee.Filter.equals('system:time_start', latestEcmwfRun))
  .filter(ee.Filter.gte('forecast_hours', 0))
  .filter(ee.Filter.lte('forecast_hours', 168));
var ecmwfTotalPrec = ee.Image(ee.Algorithms.If(
  ecmwfForecasts.size().gt(0),
  forecastTotal(ecmwfForecasts, 'total_precipitation_sfc', ECMWF_ACCUMULATED, ECMWF_TO_MM)
    .setDefaultProjection(ee.Image(ecmwfForecasts.first()).projection()),
  ee.Image.constant(0).rename('precip_7d_mm')
));

var currentMonth = now.get('month');
var currentDay = now.get('day');
var chirps7DaySum = function(year) {
  var start = ee.Date.fromYMD(year, currentMonth, currentDay);
  return ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY')
    .filterDate(start, start.advance(7, 'day'))
    .select('precipitation')
    .sum();
};
var years = ee.List.sequence(1981, 2025);
var chirpsMean7Day = ee.ImageCollection(years.map(function(y) {
  return chirps7DaySum(ee.Number(y));
})).mean().rename('chirps_mean_7d_mm');

var gfsAnomaly = gfsTotalPrec.resample('bilinear').subtract(chirpsMean7Day).rename('gfs_anom_mm');

var visParams = {
  min: 0, max: 200,
  palette: ['ffffff', '99ff99', 'ffff00', 'ffaa00', 'ff0000', '800080']
};
var diffVisParams = {
  min: -40, max: 60,
  palette: ['8b4513', 'd2b48c', 'ffffff', 'add8e6', '0000ff', '008000']
};

Map.addLayer(gfsTotalPrec.clip(aoi), visParams, 'NOAA GFS: 7-day rainfall outlook (mm)', false, 0.8);
Map.addLayer(ecmwfTotalPrec.clip(aoi), visParams, 'ECMWF IFS: 7-day rainfall outlook (mm)', false, 0.8);
Map.addLayer(chirpsMean7Day.clip(aoi), visParams, 'CHIRPS: mean 7-day rainfall, same dates 1981–2025 (mm)', false, 0.8);
Map.addLayer(gfsAnomaly.clip(aoi), diffVisParams, 'Rainfall outlook anomaly: GFS − CHIRPS mean (mm)', true, 0.8);
Map.addLayer(roi, {color: 'red'}, 'ROI', false);

var regionalMean = function(img, band, scale) {
  return img.select(band).reduceRegion({
    reducer: ee.Reducer.mean(), geometry: roi, scale: scale, maxPixels: 1e9
  }).get(band);
};
var meanDifference = regionalMean(gfsAnomaly, 'gfs_anom_mm', 5000);

if (SHOW_DIAGNOSTICS) {
  var diagChart = function(col, band, label) {
    var fc = col.select(band).map(function(img) {
      return ee.Feature(null, {
        hour: img.get('forecast_hours'),
        value: img.reduceRegion({
          reducer: ee.Reducer.mean(), geometry: DIAG_POINT.buffer(50000), scale: 27830
        }).get(band)
      });
    }).sort('hour');
    print(ui.Chart.feature.byFeature(fc, 'hour', 'value').setOptions({
      title: label + ' at Bor by forecast hour (steady rise = accumulated)',
      hAxis: {title: 'Forecast hour'}, vAxis: {title: 'Raw band value'}, legend: {position: 'none'}
    }));
  };
  diagChart(gfsForecasts, 'total_precipitation_surface', 'GFS total_precipitation_surface');
  diagChart(ecmwfForecasts, 'total_precipitation_sfc', 'ECMWF total_precipitation_sfc');
}

// ==========================================
// 4. SETTLEMENT, POPULATION, FACILITIES
// ==========================================
var ghslBuilt = ee.Image('JRC/GHSL/P2023A/GHS_BUILT_S/2025').select('built_surface').clip(roi);
var settlementMasked = ghslBuilt.updateMask(ghslBuilt.gt(0));
Map.addLayer(settlementMasked.clip(aoi), {min: 100, max: 400, palette: ['#ffffbe', '#fd8d3c', 'black']},
  'GHSL Built-up Surface (2025)', true);

var worldpop = ee.ImageCollection('WorldPop/GP/100m/pop')
  .filter(ee.Filter.date('2020-01-01', '2020-12-31'))
  .filterBounds(roi)
  .mosaic()
  .select('population')
  .clip(roi);
Map.addLayer(worldpop.updateMask(worldpop.gt(5)).clip(aoi),
  {min: 5, max: 10, palette: ['blue', 'cyan', 'yellow', 'red']}, 'WorldPop population (2020)', false);

Map.addLayer(aoi.style({color: '555555', fillColor: '00000000', width: 1}), {}, 'Administrative boundaries (AOI)', false);
Map.addLayer(schools.filterBounds(roi), {color: '6a3d9a'}, 'Schools', false);
Map.addLayer(health.filterBounds(roi), {color: 'e7298a'}, 'Health facilities', false);

// ==========================================
// 5. FLOOD EXTENT vs SAME-SEASON SENTINEL-1 BASELINE
// ==========================================
var parseMD = function(s) { var p = s.split('-'); return [parseInt(p[0], 10), parseInt(p[1], 10)]; };
var WIN_S = parseMD(FLOOD_WINDOW[0]), WIN_E = parseMD(FLOOD_WINDOW[1]);
var DRY_S = parseMD(DRY_WINDOW[0]), DRY_E = parseMD(DRY_WINDOW[1]);
var YEAR_LIST = [];
for (var yy = BASELINE_YEARS[0]; yy <= BASELINE_YEARS[1]; yy++) YEAR_LIST.push(yy);
var ANNUAL_BANDS = YEAR_LIST.map(function(y) { return 'w' + y; });   // used only for exporting

var hand = ee.Image('MERIT/Hydro/v1_0_1').select('hnd');
var lowland = hand.lte(HAND_MAX_M);

var s1vv = ee.ImageCollection('COPERNICUS/S1_GRD')
  .filterBounds(roi)
  .filter(ee.Filter.eq('instrumentMode', 'IW'))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VV'));
if (S1_PASS) s1vv = s1vv.filter(ee.Filter.eq('orbitProperties_pass', S1_PASS));
s1vv = s1vv.select('VV');

var smooth = function(img) { return img.focalMedian(SPECKLE_RADIUS_M, 'circle', 'meters'); };

// Water (open + optionally flooded vegetation) in the seasonal window of one year; masked if no scenes
var s1SeasonWater = function(year) {
  var wet = s1vv.filterDate(ee.Date.fromYMD(year, WIN_S[0], WIN_S[1]),
                            ee.Date.fromYMD(year, WIN_E[0], WIN_E[1]).advance(1, 'day'));
  var dry = s1vv.filterDate(ee.Date.fromYMD(year, DRY_S[0], DRY_S[1]),
                            ee.Date.fromYMD(year, DRY_E[0], DRY_E[1]).advance(1, 'day'));
  var water = wet.map(function(i) { return smooth(i).lt(WATER_VV_DB); }).max();
  if (INCLUDE_FLOODED_VEG) {
    var rise = smooth(wet.max()).subtract(smooth(dry.median())).gte(FLOODVEG_RISE_DB);
    water = ee.Image(ee.Algorithms.If(dry.size().gt(0), water.or(rise), water));
  }
  water = water.and(lowland).rename('water').toFloat();
  return ee.Image(ee.Algorithms.If(wet.size().gt(0), water,
    ee.Image.constant(0).toFloat().rename('water').updateMask(0)));
};

var computeBaseline = function() {
  var annual = ee.ImageCollection(YEAR_LIST.map(s1SeasonWater));
  return annual.mean().rename('freq')
    .addBands(annual.count().rename('n_years').toFloat())
    .addBands(annual.toBands().rename(ANNUAL_BANDS))
    .toFloat();
};

var hasBaselineAsset = false;
try {
  ee.data.getAsset(BASELINE_ASSET);
  hasBaselineAsset = true;
} catch (e) {
  print('Flood baseline asset not found: computing it on the fly (slow). ' +
        'Set EXPORT_BASELINE = true once and run the export task.');
}
var baseline = hasBaselineAsset ? ee.Image(BASELINE_ASSET) : computeBaseline();
print('Flood baseline bands:', baseline.bandNames());

if (EXPORT_BASELINE) {
  var exportRegion = aoi.geometry().bounds();
  Export.image.toAsset({
    image: computeBaseline().clip(exportRegion),
    description: 'flood_baseline_s1_' + FLOOD_WINDOW[0].replace('-', '') + '_' + FLOOD_WINDOW[1].replace('-', ''),
    assetId: BASELINE_ASSET,
    region: exportRegion,
    scale: BASELINE_SCALE,
    maxPixels: 1e13
  });
  print('Baseline export queued: open the Tasks tab and click RUN (delete the old asset first).');
}

var freq = baseline.select('freq').unmask(0);
var nYearsImg = baseline.select('n_years').unmask(0);
var hasBase = nYearsImg.gte(MIN_FLOOD_YEARS);

var flooded = (CURRENT_SOURCE === 's1'
  ? s1SeasonWater(CURRENT_YEAR).unmask(0).gt(0)
  : ee.Image(FLOOD_EXTENT_ASSET).select(0).gt(0).unmask(0)).rename('flooded');

var cNormal = flooded.and(hasBase).and(freq.gte(FREQ_NORMAL));
var cRecurrent = flooded.and(hasBase).and(freq.gte(FREQ_RECURRENT)).and(freq.lt(FREQ_NORMAL));
var cOccasional = flooded.and(hasBase).and(freq.gte(FREQ_RARE)).and(freq.lt(FREQ_RECURRENT));
var cUnusual = flooded.and(hasBase).and(freq.lt(FREQ_RARE));
var cDrier = flooded.not().and(hasBase).and(freq.gte(FREQ_NORMAL));   // reported in the inspector only
var cNoBase = flooded.and(hasBase.not());                              // reported in the inspector only

var floodClass = flooded.multiply(0)
  .where(cNormal, 1).where(cRecurrent, 2).where(cOccasional, 3).where(cUnusual, 4)
  .selfMask().rename('flood_class');
var FLOOD_CLASSES = [
  ['08306b', 'Normally flooded at this time of year (≥ ' + FREQ_NORMAL * 100 + '% of years)'],
  ['4292c6', 'Recurrent flooding (' + FREQ_RECURRENT * 100 + '–' + FREQ_NORMAL * 100 + '% of years)'],
  ['fdae61', 'Occasional flooding (' + FREQ_RARE * 100 + '–' + FREQ_RECURRENT * 100 + '% of years)'],
  ['e31a1c', 'Unusual flooding (< ' + FREQ_RARE * 100 + '% of years)']
];

Map.addLayer(freq.updateMask(freq.gt(0)).clip(aoi),
  {min: 0, max: 1, palette: ['f7fbff', '6baed6', '08306b']},
  'Flood frequency, same season ' + BASE_LABEL + ' (Sentinel-1)', false);
Map.addLayer(flooded.selfMask().clip(aoi), {palette: 'darkblue'}, 'Flood extent (all water)', false, 0.8);
Map.addLayer(floodClass.clip(aoi),
  {min: 1, max: FLOOD_CLASSES.length, palette: FLOOD_CLASSES.map(function(c) { return c[0]; })},
  'Current flood extent vs same-season baseline', true, 0.5);

// ==========================================
// 5c. COUNTY BULLETIN (antecedent conditions + spell outlook, from Colab)
// ==========================================
var countyFc = ee.FeatureCollection(COUNTY_ASSET);
var paintProp = function(prop) { return ee.Image().float().paint(countyFc, prop).clip(aoi); };

Map.addLayer(paintProp('sm_rootzone_pctile'),
  {min: 0, max: 100, palette: ['8c510a', 'd8b365', 'f6e8c3', 'c7eae5', '5ab4ac', '01665e']},
  'County: root-zone soil moisture percentile', false, 0.8);
Map.addLayer(paintProp('soil_deficit_mm'),
  {min: 0, max: 100, palette: ['f7f7f7', 'fdae61', 'd7191c', '67001f']},
  'County: soil water below normal, top 1 m (mm)', false, 0.8);
Map.addLayer(paintProp('rain_30d_pct_of_normal'),
  {min: 25, max: 175, palette: ['8c510a', 'd8b365', 'f7f7f7', '5ab4ac', '01665e']},
  'County: 30-day rain, % of normal', false, 0.8);
Map.addLayer(paintProp('p_dry_spell_7d_in_15d'),
  {min: 0, max: 1, palette: ['f7f7f7', 'fdae61', 'd7191c']},
  'County: chance of a 7-day dry spell (next 15 days)', false, 0.8);
Map.addLayer(paintProp('p_heavy_50mm_week1'),
  {min: 0, max: 0.6, palette: ['f7f7f7', '6baed6', '08306b']},
  'County: chance of ≥ 50 mm in week 1', false, 0.8);
Map.addLayer(countyFc.filter(ee.Filter.stringContains('advisory_flags', 'WATCH'))
  .style({color: 'd7191c', fillColor: '00000000', width: 3}), {}, 'Advisory: flood/waterlogging watch', false,0.9);
Map.addLayer(countyFc.filter(ee.Filter.stringContains('advisory_flags', 'STRESS'))
  .style({color: 'e66101', fillColor: '00000000', width: 3}), {}, 'Advisory: crop/pasture stress (severe)', false,0.9);
Map.addLayer(countyFc.filter(ee.Filter.stringContains('advisory_flags', 'deficit (moderate)'))
  .style({color: 'fdb863', fillColor: '00000000', width: 2}), {}, 'Advisory: soil moisture deficit (moderate)', false,0.9);

// ==========================================
// 6. RIVER LEVEL STATUS (LATEST PASS PER STATION)
// ==========================================
var obs = ee.FeatureCollection(OBS_ASSET).filterBounds(aoi);
//print('Observation sample:', obs.limit(2));

var CLASS_ORDER = ['Unusually high', 'Above normal', 'Near normal', 'Below normal', 'Unusually low',
                   'Insufficient record'];
var CLASS_COLORS = {
  'Unusually high': 'd7191c',
  'Above normal': 'fdae61',
  'Near normal': 'ffffbf',
  'Below normal': 'abd9e9',
  'Unusually low': '2c7bb6',
  'Insufficient record': 'd9d9d9'
};
var CLASS_NOTES = {
  'Unusually high': ' (≥ ' + PCT_HIGH + 'th percentile)',
  'Above normal': ' (' + PCT_ABOVE + 'th–' + PCT_HIGH + 'th)',
  'Near normal': ' (' + PCT_BELOW + 'th–' + PCT_ABOVE + 'th)',
  'Below normal': ' (' + PCT_LOW + 'th–' + PCT_BELOW + 'th)',
  'Unusually low': ' (< ' + PCT_LOW + 'th)',
  'Insufficient record': ' (< ' + MIN_BASE_YEARS + ' years or < ' + MIN_BASE_OBS + ' passes)'
};
var COLOR_STALE = '9e9e9e';
// Not drawn on the map or in the legend (stations still classified internally)
var HIDDEN_CLASSES = ['Unusually low', 'Insufficient record'];
var STALE_STATUS = 'No pass in last ' + STALE_DAYS + ' days';
var classColors = ee.Dictionary(CLASS_COLORS);

// Class from the seasonal percentile (server side), enforcing the minimum baseline
var classFromPct = function(p, nYears, nObs) {
  var enough = ee.Number(ee.Algorithms.If(nYears, nYears, 0)).gte(MIN_BASE_YEARS)
    .and(ee.Number(ee.Algorithms.If(nObs, nObs, 0)).gte(MIN_BASE_OBS));
  return ee.String(ee.Algorithms.If(ee.Algorithms.IsEqual(p, null), 'Insufficient record',
    ee.Algorithms.If(enough.not(), 'Insufficient record',
    ee.Algorithms.If(ee.Number(p).gte(PCT_HIGH), 'Unusually high',
    ee.Algorithms.If(ee.Number(p).gte(PCT_ABOVE), 'Above normal',
    ee.Algorithms.If(ee.Number(p).gte(PCT_BELOW), 'Near normal',
    ee.Algorithms.If(ee.Number(p).gte(PCT_LOW), 'Below normal', 'Unusually low')))))));
};
// Same rule on the client (inspector)
var pctClass = function(p, nYears, nObs) {
  if (p === null || p === undefined || typeof p !== 'number' || isNaN(p)) return 'Insufficient record';
  if (!(nYears >= MIN_BASE_YEARS) || !(nObs >= MIN_BASE_OBS)) return 'Insufficient record';
  if (p >= PCT_HIGH) return 'Unusually high';
  if (p >= PCT_ABOVE) return 'Above normal';
  if (p >= PCT_BELOW) return 'Near normal';
  if (p >= PCT_LOW) return 'Below normal';
  return 'Unusually low';
};

var uids = obs.aggregate_array('station_uid').distinct();
var latestPerStation = ee.FeatureCollection(uids.map(function(u) {
  return ee.Feature(obs.filter(ee.Filter.eq('station_uid', u))
    .sort('system:time_start', false).first());
}));

var stationsStyled = latestPerStation.map(function(f) {
  var cls = classFromPct(f.get('seasonal_pctile'), f.get('base_n_years'), f.get('base_n_obs'));
  var age = now.difference(ee.Date(f.get('system:time_start')), 'day');
  var stale = age.gt(STALE_DAYS);
  var jump = ee.Number(ee.Algorithms.If(f.get('jump_flag'), f.get('jump_flag'), 0));
  var confirmed = ee.Number(ee.Algorithms.If(f.get('neighbour_confirmed'), f.get('neighbour_confirmed'), 0));
  var highUnc = ee.Number(ee.Algorithms.If(f.get('high_uncertainty_flag'), f.get('high_uncertainty_flag'), 0));
  var qcWarn = jump.eq(1).and(confirmed.neq(1)).or(highUnc.eq(1));

  var fill = ee.String(ee.Algorithms.If(stale, COLOR_STALE, classColors.get(cls, 'd9d9d9')));
  var edge = ee.String(ee.Algorithms.If(qcWarn, '000000', '555555'));
  var width = ee.Number(ee.Algorithms.If(qcWarn, 3, 1));
  var status = ee.String(ee.Algorithms.If(stale, STALE_STATUS, cls));

  return f.set({
    level_class_app: cls,
    level_status: status,
    days_since_pass: age,
    qc_warning: qcWarn,
    style: {color: edge, fillColor: fill, pointSize: 7, pointShape: 'circle', width: width}
  });
});

// Shown stations: recent pass and a class that is not hidden (no stale, 'Unusually low' or 'Insufficient record')
var shownStations = stationsStyled
  .filter(ee.Filter.neq('level_status', STALE_STATUS))
  //.filter(ee.Filter.inList('level_class_app', HIDDEN_CLASSES).not());
Map.addLayer(shownStations.style({styleProperty: 'style'}), {}, 'Gauge stations: seasonal level status', true);

//print('Latest station status:', stationsStyled.select(  ['station_uid', 'location_river_name', 'date', 'Water_Surface_Elevation_values_m', 'seasonal_median_m', 'seasonal_pctile', 'base_n_years', 'base_n_obs', 'level_status', 'minimium', 'maxmium', 'average', 'qc_status', 'uncertainty_m', 'days_since_pass']));
print(shownStations.size())
var hasCatchments = false;
try {
  ee.data.getAsset(CATCHMENT_ASSET);
  hasCatchments = true;
} catch (e) {
  print('Station catchments asset not found; catchment rainfall is skipped. Run the pipeline with BUILD_CATCHMENTS = True.');
}
var catchments = hasCatchments ? ee.FeatureCollection(CATCHMENT_ASSET) : null;

// ==========================================
// 7. STATION-LEVEL SAMPLING (used by the click inspector)
// ==========================================
var floodBands = flooded.rename('flood_fraction')
  .addBands(cNormal.rename('ff_normal'))
  .addBands(cRecurrent.rename('ff_recurrent'))
  .addBands(cOccasional.rename('ff_occasional'))
  .addBands(cUnusual.rename('ff_unusual'))
  .addBands(cDrier.rename('ff_drier'))
  .addBands(cNoBase.rename('ff_nobase'));
var floodHistBands = flooded.and(lowland).rename('flood_fraction_lowland')
  .addBands(baseline.select('w[0-9]{4}'));                 // whichever baseline years the asset holds
var catchImage = gfsTotalPrec.rename('catch_gfs_7d_mm')
  .addBands(ecmwfTotalPrec.rename('catch_ecmwf_7d_mm'))
  .addBands(gfsAnomaly.rename('catch_gfs_anom_mm'));

var getStationStats = function(geom, uid) {
  var buf = geom.buffer(SAMPLE_BUFFER_M);

  var flood = floodBands.reduceRegion({
    reducer: ee.Reducer.mean(), geometry: buf, scale: FLOOD_SAMPLE_SCALE, maxPixels: 1e10, tileScale: 4});
  var floodHist = floodHistBands.reduceRegion({
    reducer: ee.Reducer.mean(), geometry: buf, scale: FLOOD_HIST_SCALE, maxPixels: 1e10, tileScale: 4});
  var pop = worldpop.rename('worldpop_buffer').reduceRegion({
    reducer: ee.Reducer.sum(), geometry: buf, scale: 100, maxPixels: 1e9});
  var rain = gfsTotalPrec.rename('gfs_7d_mm').addBands(ecmwfTotalPrec.rename('ecmwf_7d_mm'))
    .reduceRegion({reducer: ee.Reducer.first(), geometry: geom, scale: 27830});
  var anom = gfsAnomaly.rename('gfs_minus_chirps_point_mm').reduceRegion({
    reducer: ee.Reducer.first(), geometry: geom, scale: 5000});

  var here = aoi.filterBounds(geom);
  var exposure = ee.Dictionary({
    county_at_station: ee.Algorithms.If(here.size().gt(0),
      ee.Feature(here.first()).get(ADM2_FIELD), 'Outside AOI'),
    counties_in_buffer: aoi.filterBounds(buf).aggregate_array(ADM2_FIELD).distinct().sort(),
    n_schools: schools.filterBounds(buf).size(),
    n_health: health.filterBounds(buf).size(),
    n_buildings_a: buildingsA.filterBounds(buf).size(),
    n_buildings_b: buildingsB.filterBounds(buf).size()
  });
  // At-risk figures (flooded now or in >= FREQ_RARE of baseline years) and a payam-by-payam breakdown
  var schoolsR = riskImg.reduceRegions({collection: schools.filterBounds(buf), reducer: ee.Reducer.max(), scale: 30, tileScale: 4});
  var healthR = riskImg.reduceRegions({collection: health.filterBounds(buf), reducer: ee.Reducer.max(), scale: 30, tileScale: 4});
  var popRisk = worldpop.multiply(riskImg).rename('pop_risk').reduceRegion({
    reducer: ee.Reducer.sum(), geometry: buf, scale: 100, maxPixels: 1e9, tileScale: 4});
  var bldA = buildingsA.filterBounds(buf);
  var nBldA = bldA.size();
  var bldRisk = ee.Number(ee.Algorithms.If(nBldA.lt(40000),
    riskImg.reduceRegions({collection: bldA, reducer: ee.Reducer.max(), scale: 30, tileScale: 8})
      .filter(ee.Filter.gt('max', 0)).size(), -1));
  var payamRows = aoi.filterBounds(buf).limit(16).map(function(pf) {
    var pg = pf.geometry().intersection(buf, 200);
    var pop = worldpop.rename('p').reduceRegion({reducer: ee.Reducer.sum(), geometry: pg, scale: 100, maxPixels: 1e9, tileScale: 4}).get('p');
    var popR = worldpop.multiply(riskImg).rename('p').reduceRegion({reducer: ee.Reducer.sum(), geometry: pg, scale: 100, maxPixels: 1e9, tileScale: 4}).get('p');
    return ee.Feature(null, {
      payam: pf.get(ADM3_FIELD), county: pf.get(ADM2_FIELD),
      pop: pop, pop_risk: popR,
      bld: bldA.filterBounds(pg).size(),
      sch: schoolsR.filterBounds(pg).size(), sch_r: schoolsR.filterBounds(pg).filter(ee.Filter.gt('max', 0)).size(),
      hl: healthR.filterBounds(pg).size(), hl_r: healthR.filterBounds(pg).filter(ee.Filter.gt('max', 0)).size()
    });
  });
  exposure = exposure.set('n_schools_risk', schoolsR.filter(ee.Filter.gt('max', 0)).size())
    .set('n_health_risk', healthR.filter(ee.Filter.gt('max', 0)).size())
    .set('pop_risk', popRisk.get('pop_risk'))
    .set('n_buildings_a_risk', bldRisk)
    .set('payam_rows', payamRows.toList(16).map(function(x) { return ee.Feature(x).toDictionary(); }));

  var catchFc = hasCatchments
    ? catchments.filter(ee.Filter.eq('station_uid', uid))
    : ee.FeatureCollection([]);
  var catchStats = ee.Dictionary(ee.Algorithms.If(
    catchFc.size().gt(0),
    catchImage.reduceRegion({
      reducer: ee.Reducer.mean(),
      geometry: ee.Feature(catchFc.first()).geometry(),
      scale: 10000, maxPixels: 1e10, bestEffort: true, tileScale: 4
    }).set('catchment_area_km2', ee.Feature(catchFc.first()).geometry().area(1000).divide(1e6)),
    ee.Dictionary({})
  ));

  return flood.combine(floodHist).combine(pop).combine(rain).combine(anom)
    .combine(exposure).combine(catchStats)
    .set('gfs_minus_chirps_regional_mm', meanDifference);
};

// Year-by-year comparison of flooded area in the buffer (reads whichever year bands came back)
var floodHistory = function(stats) {
  var hist = Object.keys(stats)
    .filter(function(k) { return YEAR_BAND_RE.test(k) && typeof stats[k] === 'number' && !isNaN(stats[k]); })
    .sort()
    .map(function(k) { return {year: parseInt(k.slice(1), 10), f: stats[k]}; });
  var nowF = stats.flood_fraction_lowland;
  if (!hist.length || typeof nowF !== 'number') return null;
  var fs = hist.map(function(h) { return h.f; });
  var below = fs.filter(function(f) { return f < nowF; }).length;
  var equal = fs.filter(function(f) { return f === nowF; }).length;
  var mean = fs.reduce(function(a, b) { return a + b; }, 0) / fs.length;
  return {
    n: fs.length, below: below,
    pctile: 100 * (below + 0.5 * equal) / fs.length,
    nowKm2: nowF * BUF_AREA_KM2,
    meanKm2: mean * BUF_AREA_KM2,
    minKm2: Math.min.apply(null, fs) * BUF_AREA_KM2,
    maxKm2: Math.max.apply(null, fs) * BUF_AREA_KM2,
    hist: hist
  };
};

var medianLag = function(uid) {
  var withLag = obs.filter(ee.Filter.eq('station_uid', uid)).filter(ee.Filter.notNull(['Lag_Days']));
  return ee.Algorithms.If(withLag.size().gt(0),
    withLag.reduceColumns(ee.Reducer.median(), ['Lag_Days']).get('median'), -1);
};

var STAT_KEYS = [
  'county_at_station', 'counties_in_buffer',
  'n_schools', 'n_health', 'n_buildings_a', 'n_buildings_b', 'worldpop_buffer',
  'n_schools_risk', 'n_health_risk', 'n_buildings_a_risk', 'pop_risk',
  'flood_fraction', 'ff_normal', 'ff_recurrent', 'ff_occasional', 'ff_unusual', 'ff_drier', 'ff_nobase',
  'flood_area_now_km2', 'flood_hist_mean_km2', 'flood_hist_min_km2', 'flood_hist_max_km2',
  'flood_rank_pctile', 'flood_years_used',
  'gfs_7d_mm', 'ecmwf_7d_mm', 'gfs_minus_chirps_point_mm', 'gfs_minus_chirps_regional_mm',
  'catch_gfs_7d_mm', 'catch_ecmwf_7d_mm', 'catch_gfs_anom_mm', 'catchment_area_km2'
];
var STAT_LABELS = {
  county_at_station: 'County (' + ADM2_FIELD + ') at station',
  counties_in_buffer: 'Counties within ' + BUF_KM + ' km',
  n_schools: 'Schools within ' + BUF_KM + ' km',
  n_health: 'Health facilities within ' + BUF_KM + ' km',
  n_buildings_a: 'Buildings within ' + BUF_KM + ' km (' + BUILDINGS_A_LABEL + ')',
  n_buildings_b: 'Buildings within ' + BUF_KM + ' km (' + BUILDINGS_B_LABEL + ')',
  worldpop_buffer: 'WorldPop population (2020), ' + BUF_KM + ' km radius',
  flood_fraction: 'Flooded now (share of ' + BUF_KM + ' km radius)',
  ff_normal: '  normally flooded at this time of year',
  ff_recurrent: '  recurrent flooding',
  ff_occasional: '  occasional flooding',
  ff_unusual: '  unusual flooding',
  ff_nobase: '  flooded, no baseline',
  ff_drier: 'Normally flooded but dry now (drier than usual)',
  gfs_7d_mm: 'GFS 7-day outlook at station (mm)',
  ecmwf_7d_mm: 'ECMWF 7-day outlook at station (mm)',
  gfs_minus_chirps_point_mm: 'GFS − CHIRPS mean at station (mm)',
  gfs_minus_chirps_regional_mm: 'GFS − CHIRPS mean, regional (mm)',
  catch_gfs_7d_mm: 'GFS 7-day outlook, upstream catchment mean (mm)',
  catch_ecmwf_7d_mm: 'ECMWF 7-day outlook, upstream catchment mean (mm)',
  catch_gfs_anom_mm: 'GFS − CHIRPS mean, upstream catchment (mm)',
  catchment_area_km2: 'Upstream catchment area (km²)'
};
var ADMIN_KEYS = ['county_at_station', 'counties_in_buffer'];
var EXPOSURE_KEYS = ['n_schools', 'n_health', 'n_buildings_a', 'n_buildings_b', 'worldpop_buffer'];
var RAIN_KEYS = ['gfs_7d_mm', 'ecmwf_7d_mm', 'gfs_minus_chirps_point_mm', 'gfs_minus_chirps_regional_mm'];
var CATCH_KEYS = ['catch_gfs_7d_mm', 'catch_ecmwf_7d_mm', 'catch_gfs_anom_mm', 'catchment_area_km2'];
var FLOOD_KEYS = ['flood_fraction', 'ff_normal', 'ff_recurrent', 'ff_occasional', 'ff_unusual', 'ff_nobase', 'ff_drier'];

var isNum = function(v) { return v !== null && v !== undefined && typeof v === 'number' && !isNaN(v); };
var fmtCsv = function(v) {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return '"' + v.join('; ').replace(/"/g, '""') + '"';
  if (typeof v === 'string') return '"' + v.replace(/"/g, '""') + '"';
  return v;
};
var fmtDisplay = function(v, digits) {
  if (v === null || v === undefined) return 'no data';
  if (Array.isArray(v)) return v.length ? v.join(', ') : 'none';
  return (typeof v === 'number') ? v.toFixed(digits === undefined ? 2 : digits) : String(v);
};
var fmtInt = function(v) {
  return isNum(v) ? Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',') : 'no data';
};
var fmtPctArea = function(f) {
  return isNum(f) ? (f * 100).toFixed(1) + '% (' + fmtInt(f * BUF_AREA_KM2) + ' km²)' : 'no data';
};
var addDays = function(dateStr, n) {
  var d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + Math.round(n));
  return d.toISOString().slice(0, 10);
};
var seasonalAnomaly = function(p) {
  var w = p.Water_Surface_Elevation_values_m;
  var m = p.seasonal_median_m;
  return (isNum(w) && isNum(m)) ? w - m : null;
};
var getSeries = function(uid) {
  return obs.filter(ee.Filter.eq('station_uid', uid))
    .sort('system:time_start', false)
    .limit(CHART_OBS)
    .toList(CHART_OBS);
};

// ==========================================
// 8. SIDE PANEL: LEGENDS, METHOD, COUNTY BULLETIN, INSPECTOR
// ==========================================
var smallStyle = {fontSize: '10px', color: 'gray', margin: '4px 0 0 0'};
var legendRow = function(color, text) {
  return ui.Panel({
    widgets: [
      ui.Label('', {backgroundColor: '#' + color, padding: '7px', margin: '2px 6px 2px 0', border: '1px solid #555'}),
      ui.Label(text, {fontSize: '11px', margin: '2px 0'})
    ],
    layout: ui.Panel.Layout.flow('horizontal')
  });
};

var legend = ui.Panel({style: {padding: '6px 10px', margin: '0 0 8px 0', border: '1px solid #ddd'}});
legend.add(ui.Label('River level: latest pass vs same season, ' + REF_PERIOD,
  {fontWeight: 'bold', fontSize: '12px', margin: '0 0 4px 0'}));
CLASS_ORDER.forEach(function(c) {
  if (HIDDEN_CLASSES.indexOf(c) < 0) legend.add(legendRow(CLASS_COLORS[c], c + CLASS_NOTES[c]));
});
legend.add(ui.Label('Thick black outline = quality warning (unconfirmed jump or uncertainty > 0.5 m)', smallStyle));

var floodLegend = ui.Panel({style: {padding: '6px 10px', margin: '0 0 8px 0', border: '1px solid #ddd'}});
floodLegend.add(ui.Label('Flood extent vs the same season in other years',
  {fontWeight: 'bold', fontSize: '12px', margin: '0 0 2px 0'}));
floodLegend.add(ui.Label('Sentinel-1 radar, ' + BASE_LABEL + '; share of years each place was flooded',
  {fontSize: '10px', color: 'gray', margin: '0 0 4px 0'}));
FLOOD_CLASSES.forEach(function(c) { floodLegend.add(legendRow(c[0], c[1])); });

var advisoryLegend = ui.Panel({style: {padding: '6px 10px', margin: '0 0 8px 0', border: '1px solid #ddd'}});
advisoryLegend.add(ui.Label('County advisories (outline)', {fontWeight: 'bold', fontSize: '12px', margin: '0 0 4px 0'}));
advisoryLegend.add(legendRow('d7191c', 'Flood/waterlogging watch: heavy rain likely on wet soils'));
advisoryLegend.add(legendRow('e66101', 'Crop/pasture stress (severe): 2-week rain refills < 25% of the soil deficit'));
advisoryLegend.add(legendRow('fdb863', 'Soil moisture deficit (moderate): 2-week rain refills 25–75%'));

var diffLegend = ui.Panel({style: {padding: '6px 10px', margin: '0 0 8px 0', border: '1px solid #ddd'}});
diffLegend.add(ui.Label('7-day rainfall outlook anomaly: GFS − CHIRPS mean (mm)',
  {fontWeight: 'bold', fontSize: '12px', margin: '0 0 4px 0'}));
diffLegend.add(ui.Thumbnail({
  image: ee.Image.pixelLonLat().select(0),
  params: {bbox: [0, 0, 1, 0.1], dimensions: '400x14', format: 'png',
           min: 0, max: 1, palette: diffVisParams.palette},
  style: {stretch: 'horizontal', margin: '0 8px', maxHeight: '20px'}
}));
var diffTicks = ui.Panel({layout: ui.Panel.Layout.flow('horizontal'), style: {stretch: 'horizontal', margin: '0 8px'}});
var nStops = diffVisParams.palette.length;
for (var s = 0; s < nStops; s++) {
  var v = diffVisParams.min + s * (diffVisParams.max - diffVisParams.min) / (nStops - 1);
  diffTicks.add(ui.Label(String(Math.round(v)), {
    fontSize: '10px', margin: '0', stretch: 'horizontal',
    textAlign: s === 0 ? 'left' : (s === nStops - 1 ? 'right' : 'center')
  }));
}
diffLegend.add(diffTicks);
var diffCaption = ui.Panel({layout: ui.Panel.Layout.flow('horizontal'), style: {stretch: 'horizontal', margin: '0 8px'}});
diffCaption.add(ui.Label('← Drier than usual', {fontSize: '10px', color: '#8b4513', margin: '2px 0', stretch: 'horizontal'}));
diffCaption.add(ui.Label('Wetter than usual →', {fontSize: '10px', color: '#008000', margin: '2px 0', stretch: 'horizontal', textAlign: 'right'}));
diffLegend.add(diffCaption);
diffLegend.add(ui.Label('Rainfall outlook for local pluvial flooding and access; not a river-level forecast.', smallStyle));

var METHOD_TEXT = [
  ['River level status', 'The latest altimetry pass is compared with the same station\'s passes within ±' +
    SEASON_WINDOW_DAYS + ' days of the same day of year in other years of ' + REF_PERIOD +
    ' (its own year left out). Classes are percentiles of that seasonal baseline: unusually high ≥ ' +
    PCT_HIGH + 'th, above normal ' + PCT_ABOVE + 'th–' + PCT_HIGH + 'th, near normal ' + PCT_BELOW + 'th–' +
    PCT_ABOVE + 'th, below normal ' + PCT_LOW + 'th–' + PCT_BELOW + 'th, unusually low < ' + PCT_LOW +
    'th. A class needs at least ' + MIN_BASE_YEARS + ' baseline years and ' + MIN_BASE_OBS +
    ' baseline passes; otherwise "Insufficient record". Chart values are anomalies from the seasonal ' +
    'median (m). Minimum, maximum and average are anchored to the station lookup where listed.'],
  ['Between passes', 'Altimetry is intermittent (typically 10–35 day revisits). No values are interpolated ' +
    'in this display. Each pass is flagged for: a jump (rate of change more than 5 robust SDs from the ' +
    'station\'s own ' + REF_PERIOD + ' rates and at least 0.5 m), checked against upstream and downstream ' +
    'stations within ±10 days; a gap longer than 45 days; and uncertainty above 0.5 m. Uncertainty bounds ' +
    'are drawn on the chart. Interpolation is used only to estimate travel times, never across gaps > 45 days.'],
  ['Rainfall and river levels', 'The 7-day GFS/ECMWF totals are a rainfall outlook for local pluvial ' +
    'flooding, ponding and access. They are not a river-level forecast: in these large, low-gradient ' +
    'systems levels respond to upstream inflow. Bahr el Jebel: equatorial lakes outflow plus the torrents ' +
    'between Nimule and Mongalla. Sobat: Baro–Akobo inflow from the Ethiopian highlands. Bahr el Ghazal: ' +
    'largely lost in the swamps. The inspector therefore shows the routed signal (upstream station status ' +
    'plus median observed travel time) and rainfall averaged over the upstream catchment (HydroBASINS).'],
  ['Flood extent', 'The current extent is compared with Sentinel-1 radar for the same calendar window (' +
    FLOOD_WINDOW[0] + ' to ' + FLOOD_WINDOW[1] + ') in the baseline years, so sensor and season match. ' +
    'Each year\'s water = speckle-filtered VV below ' + WATER_VV_DB + ' dB' +
    (INCLUDE_FLOODED_VEG ? ' or a VV rise of at least ' + FLOODVEG_RISE_DB + ' dB over the dry season ' +
      '(double bounce from flooded papyrus/Typha)' : '') + ', within ' + HAND_MAX_M + ' m of the drainage ' +
    'network (MERIT HAND). Frequency = share of years flooded at this time of year. The station inspector ' +
    'also reports places normally flooded but dry now, and ranks the flooded area around each station ' +
    'against every baseline year. Radar thresholds should be checked against field or high-resolution ' +
    'observations for the Sudd.'],
  [ 'County bulletin', 'Antecedent conditions per county: rainfall from GSMaP (gauge-corrected satellite ' +
    'rainfall) and soil moisture, ET and runoff from NASA SMAP L4, for 7/15/30-day windows, as percentiles ' +
    'against the same dates in earlier years (rain 2001–2025, SMAP 2015–2025), plus the soil water deficit ' +
    '(mm below the median in the top metre). ERA5-Land was dropped because in 2026 it missed most of the ' +
    'rainfall recorded by satellite. Spell outlook from the ECMWF ensemble (up to 51 members, 15 days): ' +
    'probabilities are the share of members showing the event; a day is wet when most of the county gets ' +
    'rain. Confidence reflects member agreement, not verified accuracy. Deficits are graded by how much of ' +
    'them the next two weeks of rain could refill: severe < 25%, moderate 25–75%, easing ≥ 75%. Local soils ' +
    'can be dry while river flooding from upstream continues: the land model does not include river overflow.'],
  ['Exposure', 'Schools, health facilities and buildings are counted within ' + BUF_KM + ' km of the station. ' +
    BUILDINGS_A_LABEL + ' and ' + BUILDINGS_B_LABEL + ' are separate footprint datasets that overlap, so the ' +
    'two building counts are alternatives, not additive. Counties come from the AOI field ' + ADM2_FIELD + '.']
];
var methodBody = ui.Panel({style: {shown: false, margin: '4px 0 0 0'}});
METHOD_TEXT.forEach(function(m) {
  methodBody.add(ui.Label(m[0], {fontWeight: 'bold', fontSize: '11px', margin: '6px 0 1px 0'}));
  methodBody.add(ui.Label(m[1], {fontSize: '11px', margin: '0 0 2px 0', whiteSpace: 'pre-wrap'}));
});
var methodButton = ui.Button({
  label: 'Method and limitations ▾',
  style: {stretch: 'horizontal', margin: '0'},
  onClick: function() {
    var show = !methodBody.style().get('shown');
    methodBody.style().set('shown', show);
    methodButton.setLabel(show ? 'Method and limitations ▴' : 'Method and limitations ▾');
  }
});
var methodPanel = ui.Panel({widgets: [methodButton, methodBody],
  style: {padding: '6px 10px', margin: '0 0 8px 0', border: '1px solid #ddd'}});

var SCENARIOS = {"Abyei Region":[723,1125,2170,313],"Juba":[13095,20369,39283,5668],"Kajo-keji":[3656,5687,10968,1583],"Lainya":[446,693,1337,193],"Morobo":[464,721,1391,201],"Terekeka":[2471,3843,7412,1069],"Yei":[1219,1896,3657,528],"Budi":[407,633,1221,176],"Ikotos":[413,643,1240,179],"Kapoeta East":[658,1023,1973,285],"Kapoeta North":[601,935,1803,260],"Kapoeta South":[433,674,1300,188],"Lafon":[622,968,1867,269],"Magwi":[1084,1686,3252,469],"Torit":[275,427,824,119],"Akobo":[10941,17020,32824,4736],"Ayod":[18552,28858,55655,8030],"Bor South":[28774,44760,86323,12455],"Canal/Pigi":[9699,15088,29098,4198],"Duk":[13231,20582,39694,5727],"Fangak":[36008,56013,108025,15586],"Nyirol":[9578,14899,28734,4146],"Pibor":[35634,55430,106901,15424],"Pochalla":[4234,6586,12702,1833],"Twic East":[23245,36159,69735,10062],"Uror":[771,1200,2314,334],"Awerial":[1999,3109,5996,865],"Cueibet":[3076,4785,9228,1332],"Rumbek Centre":[24492,38099,73477,10602],"Rumbek East":[11349,17654,34047,4913],"Rumbek North":[11215,17445,33644,4854],"Wulu":[1319,2052,3957,571],"Yirol East":[11537,17946,34610,4994],"Yirol West":[22730,35358,68191,9839],"Aweil Centre":[364,566,1092,157],"Aweil East":[1639,2549,4916,709],"Aweil North":[3727,5797,11180,1613],"Aweil South":[571,888,1713,247],"Aweil West":[864,1344,2592,374],"Abiemnhom":[1367,2127,4102,592],"Guit":[3888,6048,11664,1683],"Koch":[12999,20221,38998,5627],"Leer":[14888,23159,44664,6444],"Mayendit":[13551,21080,40654,5866],"Mayom":[7471,11622,22414,3234],"Panyijiar":[20175,31383,60524,8733],"Pariang":[3124,4860,9373,1352],"Rubkona":[28002,43558,84005,12121],"Baliet":[1960,3049,5880,848],"Fashoda":[4020,6254,12061,1740],"Longochuk":[2917,4538,8752,1263],"Luakpiny/Nasir":[11575,18005,34724,5010],"Maban":[420,654,1261,182],"Maiwut":[2369,3685,7107,1025],"Malakal":[14001,21779,42002,6060],"Manyo":[7178,11165,21533,3107],"Melut":[8403,13071,25208,3637],"Panyikang":[5059,7870,15178,2190],"Renk":[15954,24817,47861,6906],"Ulang":[5205,8096,15614,2253],"Gogrial East":[3336,5189,10007,1444],"Gogrial West":[1384,2153,4152,599],"Tonj East":[1724,2682,5172,746],"Tonj North":[6289,9783,18867,2722],"Tonj South":[472,734,1416,204],"Twic":[15501,24112,46502,6709],"Jur River":[1144,1779,3431,495],"Raja":[340,529,1020,147],"Wau":[5398,8397,16194,2337],"Ezo":[550,855,1649,238],"Ibba":[260,405,781,113],"Maridi":[429,668,1288,186],"Mundri East":[402,625,1205,174],"Mundri West":[191,297,573,83],"Mvolo":[3036,4723,9109,1314],"Nagero":[265,412,795,115],"Nzara":[319,496,957,138],"Tambura":[478,744,1435,207],"Yambio":[656,1021,1969,284]};
var SETTLE = {"Ayod":{"Ayod":{"n":2,"pop":1800,"fl":0,"hg":1000,"st":800},"Kuach-deng":{"n":3,"pop":24300,"fl":0,"hg":8300,"st":16000},"Kurwai":{"n":2,"pop":800,"fl":800,"hg":0,"st":0},"Mogok":{"n":2,"pop":3800,"fl":0,"hg":2400,"st":1400},"Pagil":{"n":6,"pop":24100,"fl":22500,"hg":0,"st":1600},"Pajiek":{"n":6,"pop":12200,"fl":8500,"hg":2000,"st":1700},"Wau":{"n":1,"pop":700,"fl":0,"hg":700,"st":0}},"Duk":{"Ageer":{"n":1,"pop":2200,"fl":0,"hg":2200,"st":0},"Dongchak":{"n":3,"pop":2600,"fl":1300,"hg":1300,"st":0},"Padiet":{"n":4,"pop":39500,"fl":1000,"hg":9600,"st":28900},"Pagak":{"n":4,"pop":12000,"fl":1800,"hg":5700,"st":4500},"Panyang":{"n":3,"pop":9100,"fl":0,"hg":6200,"st":2900},"Payuel":{"n":4,"pop":23100,"fl":0,"hg":12300,"st":10800}},"Fangak":{"Manajang":{"n":10,"pop":27300,"fl":7000,"hg":0,"st":20300},"Mareang":{"n":3,"pop":9140,"fl":600,"hg":0,"st":8540},"Old Fangak":{"n":2,"pop":3000,"fl":3000,"hg":0,"st":0},"Paguir":{"n":4,"pop":17360,"fl":1100,"hg":0,"st":16260},"Phom":{"n":1,"pop":0,"fl":0,"hg":0,"st":0}},"Guit":{"Guit":{"n":1,"pop":5600,"fl":5600,"hg":0,"st":0},"Kedad":{"n":3,"pop":3700,"fl":3700,"hg":0,"st":0},"Kuach":{"n":9,"pop":18500,"fl":2800,"hg":14200,"st":1500},"Kuerguini":{"n":7,"pop":20040,"fl":8170,"hg":11870,"st":0},"Niemni":{"n":5,"pop":13700,"fl":7900,"hg":0,"st":5800},"Nyathoar":{"n":3,"pop":3650,"fl":3650,"hg":0,"st":0},"Wathnyona":{"n":3,"pop":8800,"fl":7800,"hg":1000,"st":0}},"Koch":{"Boaw":{"n":2,"pop":15197,"fl":15197,"hg":0,"st":0},"Gany":{"n":2,"pop":7681,"fl":0,"hg":7681,"st":0},"Jaak":{"n":8,"pop":33479,"fl":19047,"hg":14432,"st":0},"Kuachlual":{"n":1,"pop":12382,"fl":12382,"hg":0,"st":0},"Ngony":{"n":3,"pop":18886,"fl":3900,"hg":14986,"st":0},"Norbor":{"n":1,"pop":4700,"fl":0,"hg":4700,"st":0},"Pakur":{"n":1,"pop":3680,"fl":0,"hg":3680,"st":0}},"Leer":{"Adok":{"n":6,"pop":15600,"fl":5000,"hg":10600,"st":0},"Bou":{"n":1,"pop":1400,"fl":1400,"hg":0,"st":0},"Guat":{"n":1,"pop":4400,"fl":0,"hg":4400,"st":0},"Juong Kang":{"n":2,"pop":20000,"fl":100,"hg":19900,"st":0},"Leer":{"n":2,"pop":12900,"fl":0,"hg":12900,"st":0},"Padeah":{"n":3,"pop":2900,"fl":0,"hg":2900,"st":0},"Pilieny":{"n":3,"pop":13100,"fl":2800,"hg":10300,"st":0},"Yang":{"n":3,"pop":9400,"fl":0,"hg":9400,"st":0}},"Mayendit":{"Bor 2":{"n":2,"pop":4700,"fl":0,"hg":4700,"st":0},"Dablual":{"n":5,"pop":13300,"fl":7000,"hg":6300,"st":0},"Rubkuay":{"n":9,"pop":25700,"fl":0,"hg":25700,"st":0},"Tutnyang":{"n":4,"pop":11800,"fl":2500,"hg":9300,"st":0}},"Panyijiar":{"Ganyliel":{"n":2,"pop":4100,"fl":2300,"hg":1800,"st":0},"Kol":{"n":2,"pop":27600,"fl":27600,"hg":0,"st":0},"Mayom 2":{"n":1,"pop":4800,"fl":4800,"hg":0,"st":0},"Nyal":{"n":5,"pop":22100,"fl":3200,"hg":15000,"st":3900},"Pachaar":{"n":3,"pop":7900,"fl":1200,"hg":2600,"st":4100},"Pachak":{"n":3,"pop":14300,"fl":10100,"hg":4200,"st":0},"Pachienjok":{"n":3,"pop":8900,"fl":5700,"hg":3200,"st":0},"Panyijiar":{"n":1,"pop":1800,"fl":0,"hg":1800,"st":0},"Thoarnhoum":{"n":2,"pop":9700,"fl":2200,"hg":0,"st":7500},"Tiap":{"n":1,"pop":6100,"fl":6100,"hg":0,"st":0}},"Twic East":{"Ajuong":{"n":1,"pop":11100,"fl":0,"hg":0,"st":11100},"Kongor":{"n":2,"pop":21300,"fl":0,"hg":0,"st":21300},"Lith":{"n":3,"pop":10950,"fl":9200,"hg":0,"st":1750},"Nyuak":{"n":3,"pop":16800,"fl":1600,"hg":2200,"st":13000},"Pakeer":{"n":2,"pop":14900,"fl":1300,"hg":0,"st":13600}}};
var FLOOD_HISTORY = {"Abyei Region":{"a":{"2024":24468}},"Akobo":{"a":{"2021":13986,"2024":97730,"2025":17652}},"Aweil Centre":{"a":{"2021":1800,"2022":45288,"2024":48864}},"Aweil East":{"a":{"2021":40000,"2022":135030,"2024":91128}},"Aweil North":{"a":{"2022":14041,"2024":30846,"2025":16820}},"Aweil South":{"a":{"2021":23000,"2022":45246,"2024":85302}},"Aweil West":{"a":{"2022":12158,"2024":30168}},"Awerial":{"a":{"2025":8130}},"Ayod":{"a":{"2021":55000,"2024":26700,"2025":57270},"d":{"2021-07":39292,"2021-08":420,"2022-10":23400,"2024-11":8951,"2025-09":34586}},"Baliet":{"a":{"2022":13152}},"Bor South":{"a":{"2021":42051,"2024":2946,"2025":76000},"d":{"2021-09":574,"2023-11":5672,"2024-08":4233}},"Canal/Pigi":{"a":{"2021":35462,"2024":39971,"2025":25500},"d":{"2021-09":4496,"2025-09":3488}},"Cueibet":{"a":{"2021":33000,"2022":68988,"2024":52395,"2025":13655}},"Duk":{"a":{"2021":45000,"2024":16771,"2025":22548},"d":{"2022-10":8566}},"Ezo":{"a":{"2022":600}},"Fangak":{"a":{"2021":73191,"2022":17669,"2024":154005,"2025":145316},"d":{"2020-12":50000,"2021-02":38457,"2021-03":32286,"2021-07":15000,"2024-07":6987,"2024-08":7270,"2024-09":6500,"2025-08":4470,"2025-11":38199}},"Fashoda":{"a":{"2021":13476,"2024":2620,"2025":8690},"d":{"2021-04":8172,"2024-11":3619}},"Gogrial East":{"a":{"2022":46583,"2024":25218}},"Gogrial West":{"a":{"2021":13000,"2022":71821,"2024":48828}},"Guit":{"a":{"2021":8000,"2024":5010,"2025":3336},"d":{"2020-08":3082,"2021-08":395,"2021-11":7818,"2024-10":1575,"2025-11":2311}},"Ibba":{"a":{"2022":7524}},"Juba":{"a":{"2021":10000,"2024":13320,"2025":16000},"d":{"2021-11":340}},"Jur River":{"a":{"2021":10000,"2022":8767,"2024":26850}},"Koch":{"a":{"2021":2898,"2024":36278,"2025":47984},"d":{"2021-08":162,"2021-09":2895,"2021-10":3504,"2021-11":306,"2024-11":14142}},"Lafon":{"a":{"2024":18178}},"Leer":{"a":{"2021":41000,"2022":48295,"2024":6611,"2025":62796},"d":{"2020-10":19717,"2021-06":933,"2021-07":1391,"2021-08":1070,"2021-10":2556,"2022-02":364,"2024-11":4223,"2025-08":3981}},"Longochuk":{"a":{"2021":31000,"2025":15000}},"Luakpiny/Nasir":{"a":{"2021":20000,"2022":3402,"2024":13800}},"Maban":{"a":{"2022":31452}},"Magwi":{"a":{"2022":2537}},"Maiwut":{"a":{"2021":18000,"2024":24213,"2025":10416}},"Malakal":{"a":{"2021":5000,"2025":5784},"d":{"2021-03":924,"2021-08":4119,"2021-09":3672,"2021-10":1962,"2021-11":384,"2024-10":6156,"2025-09":11090,"2025-10":740}},"Manyo":{"a":{"2022":24540,"2024":19236,"2025":18540},"d":{"2021-04":2532,"2022-09":9563}},"Mayendit":{"a":{"2021":31000,"2022":17004,"2024":23963,"2025":58438},"d":{"2024-11":1682,"2024-12":1413}},"Mayom":{"a":{"2021":60000,"2024":42844}},"Melut":{"a":{"2021":14872,"2025":21135},"d":{"2021-01":1500,"2021-10":14597,"2022-11":8590}},"Mundri East":{"a":{"2022":29946}},"Mundri West":{"a":{"2022":41374,"2024":1530}},"Mvolo":{"a":{"2022":31959,"2025":15780}},"Nyirol":{"a":{"2022":8832,"2024":0,"2025":16500}},"Nzara":{"a":{"2024":1125}},"Panyijiar":{"a":{"2021":44836,"2022":6420,"2024":56318,"2025":82548},"d":{"2021-08":180,"2021-09":25084,"2022-09":6876,"2024-06":4476,"2024-07":468,"2024-08":402,"2024-11":14764,"2025-08":26496,"2025-10":10652}},"Panyikang":{"a":{"2021":31000,"2024":39680,"2025":15140},"d":{"2021-01":13400,"2021-10":23299,"2025-09":2948}},"Pariang":{"d":{"2022-02":330}},"Pibor":{"a":{"2024":0,"2025":146851}},"Pochalla":{"a":{"2022":31326,"2024":15335,"2025":22477}},"Renk":{"a":{"2021":8000,"2022":18581,"2025":1500},"d":{"2022-02":10243,"2022-09":16036,"2023-09":4256,"2024-08":39736}},"Rubkona":{"a":{"2021":32648,"2022":52247,"2024":28000,"2025":1000},"d":{"2021-03":285,"2021-04":364,"2021-06":169,"2021-08":14962,"2021-09":3054,"2021-10":3418,"2021-11":3355,"2021-12":537,"2022-01":3883,"2022-02":416,"2022-03":5734,"2022-04":921,"2022-05":5388,"2022-10":2414,"2022-11":934,"2022-12":1573,"2023-01":587,"2023-03":1178,"2023-04":258,"2023-05":125,"2024-07":458,"2024-11":4844,"2024-12":1597}},"Rumbek Centre":{"a":{"2025":88865}},"Rumbek East":{"a":{"2021":15000,"2024":93459,"2025":22655}},"Rumbek North":{"a":{"2021":12000,"2025":45225}},"Terekeka":{"a":{"2024":8503,"2025":8505}},"Tonj East":{"a":{"2021":10000,"2022":31785,"2024":15000,"2025":5634}},"Tonj North":{"a":{"2022":12207,"2024":30000}},"Tonj South":{"a":{"2022":16693,"2024":15600}},"Twic":{"a":{"2022":29044,"2024":24000,"2025":4944}},"Twic East":{"a":{"2021":58069,"2024":55349,"2025":101675},"d":{"2025-08":11516}},"Uror":{"a":{"2024":24516}},"Wulu":{"a":{"2025":5570}},"Yirol East":{"a":{"2021":1398,"2025":26155},"d":{"2021-08":431,"2024-11":1683}},"Yirol West":{"a":{"2025":87830}}};
var HIST_MONTHS = [];
for (var hy = 2020; hy <= 2025; hy++) { for (var hm = 1; hm <= 12; hm++) { HIST_MONTHS.push(hy + '-' + (hm < 10 ? '0' : '') + hm); } }
var normName = function(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); };
var byNorm = function(obj) { var o = {}; Object.keys(obj).forEach(function(k) { o[normName(k)] = obj[k]; }); return o; };
var SCEN_N = byNorm(SCENARIOS), SETTLE_N = byNorm(SETTLE), HIST_N = byNorm(FLOOD_HISTORY);
var COUNTY_ALIAS = {abyeiadministrativearea: 'abyeiregion', panyijar: 'panyijiar', mayiendit: 'mayendit',
                    pariangruweng: 'pariang', kajokeji: 'kajokeji'};
var cKey = function(c) { var k = normName(c); return COUNTY_ALIAS[k] || k; };
var ADM3_FIELD = 'ADM3_EN';

// "At risk" = flooded now OR flooded in at least FREQ_RARE of baseline years (same season)
var riskImg = flooded.max(freq.gte(FREQ_RARE).and(hasBase)).rename('risk');
var GRIP_ROADS = 'projects/sat-io/open-datasets/GRIP4/Africa';

var fmtN = function(v) { return (typeof v === 'number' && !isNaN(v)) ? Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',') : 'n/a'; };
var fmtK = function(v, d) { return (typeof v === 'number' && !isNaN(v)) ? v.toFixed(d === undefined ? 1 : d) : 'n/a'; };

var infraPanel = ui.Panel({style: {padding: '6px 10px', margin: '0 0 8px 0', border: '1px solid #ddd'}});
infraPanel.add(ui.Label('Click the map to see flood-affected figures, scenarios and infrastructure at risk by payam.',
  {fontSize: '11px', color: 'gray'}));

var showPayam = function(point) {
  infraPanel.clear();
  infraPanel.add(ui.Label('Loading payam figures...', {fontSize: '11px', color: 'gray'}));
  var feat = aoi.filterBounds(point).first();
  feat.evaluate(function(f, err) {
    infraPanel.clear();
    if (err || !f) { infraPanel.add(ui.Label('No payam at this point.', {fontSize: '11px', color: 'gray'})); return; }
    var pr = f.properties;
    var payamName = pr[ADM3_FIELD] || pr.Payam || pr.payam || pr.NAME || 'Payam';
    var county = pr[ADM2_FIELD];
    var ck = cKey(county);
    var H = function(t) { infraPanel.add(ui.Label(t, {fontSize: '12px', fontWeight: 'bold', margin: '6px 4px 1px 4px'})); };
    var T = function(t, color) { infraPanel.add(ui.Label(t, {fontSize: '12px', margin: '1px 4px', color: color || 'black'})); };
    H(payamName + ' payam, ' + county + ' County' + (pr.ADM1_EN ? ', ' + pr.ADM1_EN : ''));

    // --- previous assessments (flood-affected people) ---
    var h = HIST_N[ck];
    H('People affected by floods, previous assessments (county)');
    if (h && h.a) {
      var parts = [];
      [2021, 2022, 2024, 2025].forEach(function(y) {
        parts.push(y + ': ' + (h.a[y] !== undefined ? fmtN(h.a[y]) : 'not listed'));
      });
      T(parts.join(' | '));
    } else { T('No assessed flood-affected figures for this county in the source files.', 'gray'); }
    // --- 2026 plan scenarios ---
    var sc = SCEN_N[ck];
    H('Flood scenarios, 2026 Floods & Drought Plan (county, people affected)');
    if (sc) {
      T('Scenario 1 (lower): ' + fmtN(sc[0]));
      T('Scenario 2 (planning): ' + fmtN(sc[1]));
      T('Scenario 3 (severe): ' + fmtN(sc[2]));
      T('Displaced in the planning case: ' + fmtN(sc[3]));
      infraPanel.add(ui.Label('Planning figures, not forecasts or probabilities. Scenarios 1 and 3 apply the plan\'s state coefficients to the county planning case.',
        {fontSize: '10px', color: 'gray', margin: '1px 4px'}));
    } else { T('Not available for this county.', 'gray'); }

    // --- settlements assessed Sept 2025 ---
    var st = SETTLE_N[ck];
    H('Settlements assessed Sept 2025 (' + payamName + ')');
    var sp = null;
    if (st) { Object.keys(st).forEach(function(k) { if (normName(k) === normName(payamName)) sp = st[k]; }); }
    if (sp) {
      T(sp.n + ' settlements, ' + fmtN(sp.pop) + ' people: flooded settlements ' + fmtN(sp.fl) +
        ', high ground ' + fmtN(sp.hg) + ', small towns ' + fmtN(sp.st));
    } else if (st) {
      T('No assessed settlement in this payam.', 'gray');
    }
    if (st) {
      var cn = 0, cp = 0, cf = 0, ch = 0, cs = 0;
      Object.keys(st).forEach(function(k) { cn += st[k].n; cp += st[k].pop; cf += st[k].fl; ch += st[k].hg; cs += st[k].st; });
      T('Settlements assessed Sept 2025, ' + county + ' County: ' + cn + ' settlements; ' + fmtN(cp) + ' people; ' +
        fmtN(cf) + ' flooded / ' + fmtN(ch) + ' high ground / ' + fmtN(cs) + ' small towns');
    } else { T('County not covered by the settlement assessment.', 'gray'); }

    // --- infrastructure at risk (live, this payam) ---
    H('Infrastructure at risk of flooding (flooded now or in >= ' + (FREQ_RARE * 100) + '% of years)');
    var lbl1 = ui.Label('Settlement area, schools, health facilities: loading...', {fontSize: '12px', margin: '1px 4px'});
    var lbl2 = ui.Label('Buildings and roads: loading...', {fontSize: '12px', margin: '1px 4px'});
    infraPanel.add(lbl1); infraPanel.add(lbl2);
    var g = ee.Feature(feat).geometry();
    var cnt = function(fc) {
      var s = riskImg.reduceRegions({collection: fc.filterBounds(g), reducer: ee.Reducer.max(), scale: 30, tileScale: 4});
      return {total: s.size(), risk: s.filter(ee.Filter.gt('max', 0)).size()};
    };
    var sch = cnt(schools), hl = cnt(health);
    var area = ee.Image.pixelArea().divide(1e6);
    var aRes = area.rename('a').addBands(area.multiply(riskImg).rename('a_risk'))
      .addBands(ghslBuilt.divide(1e6).rename('b')).addBands(ghslBuilt.divide(1e6).multiply(riskImg).rename('b_risk'))
      .reduceRegion({reducer: ee.Reducer.sum(), geometry: g, scale: 100, maxPixels: 1e10, tileScale: 8});
    ee.Dictionary({sch_t: sch.total, sch_r: sch.risk, hl_t: hl.total, hl_r: hl.risk, a: aRes}).evaluate(function(d, e1) {
      if (e1 || !d) { lbl1.setValue('Settlement area, schools, health facilities: not available (' + e1 + ')'); return; }
      lbl1.setValue('Built-up (settlement) area: ' + fmtK(d.a.b) + ' km2, of which ' + fmtK(d.a.b_risk) + ' km2 at risk | ' +
        'payam area ' + fmtN(d.a.a) + ' km2, ' + fmtN(d.a.a_risk) + ' km2 at risk | ' +
        'schools: ' + fmtN(d.sch_t) + ' (' + fmtN(d.sch_r) + ' at risk) | ' +
        'health facilities: ' + fmtN(d.hl_t) + ' (' + fmtN(d.hl_r) + ' at risk)');
    });
    var lblC = ui.Label('Health facilities and schools (counts), county: loading...', {fontSize: '12px', margin: '1px 4px'});
    infraPanel.add(lblC);
    var cg = aoi.filter(ee.Filter.eq(ADM2_FIELD, county)).geometry();
    var cnt2 = function(fc) {
      var s2 = riskImg.reduceRegions({collection: fc.filterBounds(cg), reducer: ee.Reducer.max(), scale: 30, tileScale: 4});
      return {total: s2.size(), risk: s2.filter(ee.Filter.gt('max', 0)).size()};
    };
    var hc = cnt2(health), sc2 = cnt2(schools);
    ee.Dictionary({ht: hc.total, hr: hc.risk, st: sc2.total, sr: sc2.risk}).evaluate(function(d, e3) {
      if (e3 || !d) { lblC.setValue('Health facilities and schools, county: not available (' + e3 + ')'); return; }
      lblC.setValue('Health facilities (counts): ' + fmtN(d.ht) + ' in the county, ' + fmtN(d.hr) + ' on flood-prone ground | ' +
        'Schools (counts): ' + fmtN(d.st) + ' in the county, ' + fmtN(d.sr) + ' on flood-prone ground');
    });
    var bA = buildingsA.filterBounds(g);
    var nB = bA.size();
    var bRisk = ee.Number(ee.Algorithms.If(nB.lt(40000),
      riskImg.reduceRegions({collection: bA, reducer: ee.Reducer.max(), scale: 30, tileScale: 8})
        .filter(ee.Filter.gt('max', 0)).size(), -1));
    var rd = ee.FeatureCollection(GRIP_ROADS).filterBounds(g);
    var roadKm = rd.map(function(r) { return r.set('len_m', r.geometry().length(10)); }).aggregate_sum('len_m').divide(1000);
    var roadRisk = ee.Image().byte().paint(rd, 1, 1).unmask(0).multiply(riskImg)
      .reduceRegion({reducer: ee.Reducer.sum(), geometry: g, scale: 100, maxPixels: 1e10, tileScale: 8}).values().get(0);
    ee.Dictionary({nb: nB, br: bRisk, km: roadKm, kr: roadRisk}).evaluate(function(d, e2) {
      if (e2 || !d) { lbl2.setValue('Buildings and roads: not available (' + e2 + ')'); return; }
      lbl2.setValue('Buildings (' + BUILDINGS_A_LABEL + '): ' + fmtN(d.nb) + ' (' +
        (d.br >= 0 ? fmtN(d.br) + ' at risk' : 'at-risk count skipped, too many') + ') | ' +
        'roads (GRIP4): ' + fmtK(d.km) + ' km, about ' + fmtK((d.kr || 0) * 0.1) + ' km at risk');
    });
  });
};

// County bulletin panel
var countyPanel = ui.Panel({style: {padding: '6px 10px', margin: '0 0 8px 0', border: '1px solid #ddd'}});
countyPanel.add(ui.Label('Click the map to see the county bulletin.', {fontSize: '11px', color: 'gray'}));

var r0 = function(v) { return (typeof v === 'number') ? Math.round(v) : 'n/a'; };
var pc = function(v) { return (typeof v === 'number') ? Math.round(v * 100) + '%' : 'n/a'; };

// County -> nearest / upstream river gauge (from county_station_link, refreshed each nightly run)
var gaugeByCounty = {};
ee.FeatureCollection(COUNTY_GAUGE_ASSET).evaluate(function (fc, err) {
  if (!err && fc && fc.features) {
    fc.features.forEach(function (f) { gaugeByCounty[f.properties.county] = f.properties; });
  }
});
var RELATION_TXT = {upstream: 'upstream', downstream: 'downstream', local: 'in the county\u2019s sub-basin',
                   'same-river': 'same river', nearest: 'nearest gauge, off-basin'};

var showCounty = function(point) {
  countyPanel.clear();
  countyPanel.add(ui.Label('Loading county bulletin...', {fontSize: '11px', color: 'gray'}));
  countyFc.filterBounds(point).first().evaluate(function(f, err) {
    countyPanel.clear();
    if (err || !f) {
      countyPanel.add(ui.Label('No county bulletin at this point.', {fontSize: '11px', color: 'gray'}));
      return;
    }
    var q = f.properties;
    var L = function(t, color, bold) {
      countyPanel.add(ui.Label(t, {fontSize: '12px', margin: '1px 4px', color: color || 'black',
                                   fontWeight: bold ? 'bold' : 'normal'}));
    };
    L(q.county + ' County, ' + q.state, null, true);
    if (q.data_end_date) {
      L('Antecedent conditions to ' + q.data_end_date + ' (' + (q.data_source || 'ERA5-Land') + ')', 'gray');
      L('Root-zone soil: ' + (q.soil_rootzone_class || 'n/a') + ' (percentile ' + r0(q.sm_rootzone_pctile) + ')');
      if (typeof q.soil_deficit_mm === 'number') {
        L('Soil water below normal (top 1 m): ' + r0(q.soil_deficit_mm) + ' mm');
      }
      L('30-day rain: ' + r0(q.rain_30d_mm) + ' mm, ' + r0(q.rain_30d_pct_of_normal) + '% of normal');
      L('30-day ET ' + r0(q.et_30d_mm) + ' mm; runoff ' + r0(q.runoff_30d_mm) + ' mm; water balance ' +
        r0(q.wb_30d_mm) + ' mm');
    } else {
      L('Antecedent conditions not available in this bulletin.', 'gray');
    }
    if (q.run_utc) {
      L('Outlook: ECMWF ensemble (' + r0(q.n_members) + ' members), run ' + q.run_utc + ' UTC', 'gray');
      L('Week 1 rain: ' + r0(q.week1_rain_median_mm) + ' mm (likely ' + r0(q.week1_rain_p20_mm) + '–' +
        r0(q.week1_rain_p80_mm) + ' mm)');
      L('Week 2 rain: ' + r0(q.week2_rain_median_mm) + ' mm (likely ' + r0(q.week2_rain_p20_mm) + '–' +
        r0(q.week2_rain_p80_mm) + ' mm)');
      L('Chance of a 7-day dry spell in 15 days: ' + pc(q.p_dry_spell_7d_in_15d));
      L('Chance of a 3-day wet spell in week 1: ' + pc(q.p_wet_spell_3d_week1));
      L('Chance of ≥ 50 mm in week 1: ' + pc(q.p_heavy_50mm_week1));
      L('Windows: ' + (q.spell_windows || 'n/a'));
    } else {
      L('Spell outlook not available in this bulletin.', 'gray');
    }
    var adv = q.advisory_flags || 'no flag';
    L('Advisory: ' + adv, adv.indexOf('WATCH') >= 0 ? '#d7191c' : (adv.indexOf('STRESS') >= 0 ? '#e66101' : 'black'), true);
    // nearest / upstream river gauge for this county (even when no station is within 25 km)
    var g = gaugeByCounty[q.county];
    if (g && g.station_uid) {
      var gname = g.river || g.station_name || g.station_uid;
      var rel = RELATION_TXT[g.relation] || g.relation;
      var where = (typeof g.distance_km === 'number') ? Math.round(g.distance_km) + ' km ' + rel : rel;
      L('River gauge: ' + gname + ' (' + where + ', ' + (g.confidence || 'indicative') + ')', '#0b6a3c', true);
      var lvl = (typeof g.last_level_m === 'number') ? g.last_level_m.toFixed(2) + ' m' : 'n/a';
      var detail = lvl + ' \u00b7 ' + (g.flood_status || '') +
        ((typeof g.seasonal_pctile === 'number') ? ' \u00b7 ' + Math.round(g.seasonal_pctile) + 'th pct' : '') +
        ((typeof g.rate_m_per_day === 'number') ? ' \u00b7 ' + (g.rate_m_per_day >= 0 ? '+' : '') + g.rate_m_per_day.toFixed(3) + ' m/day' : '') +
        (g.last_date ? ' \u00b7 last pass ' + g.last_date : '');
      L('  ' + detail, 'gray');
    } else if (g) {
      L('River gauge: no gauge matched to this county.', 'gray');
    }

  });
};


// ==========================================
// 8b. WATCH LISTS (top of the side panel): drought and flood
// ==========================================
var watchPanel = ui.Panel({style: {padding: '6px 10px', margin: '0 0 8px 0', border: '1px solid #ddd'}});
watchPanel.add(ui.Label('Watch lists', {fontWeight: 'bold', fontSize: '13px', margin: '0 0 2px 0'}));
var watchDrought = ui.Label('Top 3 drought-watch counties: loading...', {fontSize: '12px', margin: '3px 0', color: '#c62828', fontWeight: 'bold'});
var watchFlood = ui.Label('Top 3 flood-watch counties: loading...', {fontSize: '12px', margin: '3px 0', color: '#1565c0', fontWeight: 'bold'});
watchPanel.add(watchDrought); watchPanel.add(watchFlood);

countyFc.select(['county', 'state', 'sm_rootzone_pctile', 'soil_deficit_mm', 'wb_30d_mm', 'week1_rain_median_mm',
                 'week2_rain_median_mm', 'p_heavy_50mm_week1'], null, false).evaluate(function(fc, err) {
  if (err || !fc) {
    watchDrought.setValue('Top 3 drought-watch counties: not available'); watchFlood.setValue('Top 3 flood-watch counties: not available');
    return;
  }
  var rows = fc.features.map(function(f) { return f.properties; }).filter(function(p) { return p.county; });
  rows.forEach(function(p) {
    p.rain2 = (isNum(p.week1_rain_median_mm) ? p.week1_rain_median_mm : 0) + (isNum(p.week2_rain_median_mm) ? p.week2_rain_median_mm : 0);
    p.left = (isNum(p.soil_deficit_mm) ? p.soil_deficit_mm : 0) - p.rain2;
  });
  var rank = function(key, desc) {
    var sorted = rows.slice().sort(function(a, b) {
      var x = isNum(a[key]) ? a[key] : -1e9, y = isNum(b[key]) ? b[key] : -1e9;
      return desc ? y - x : x - y;
    });
    sorted.forEach(function(p, i) { p['r_' + key + (desc ? 'd' : 'a')] = i; });
  };
  rank('sm_rootzone_pctile', false); rank('rain2', false); rank('left', true);
  var dr = rows.slice().sort(function(a, b) {
    return (a.r_sm_rootzone_pctilea + a.r_rain2a + a.r_leftd) - (b.r_sm_rootzone_pctilea + b.r_rain2a + b.r_leftd);
  }).slice(0, 3);
  watchDrought.setValue('Top 3 drought-watch counties (' + dr.map(function(p) {
    return p.county + ' (' + p.state + ')';
  }).join('; ') + ')');
  rank('sm_rootzone_pctile', true); rank('wb_30d_mm', true); rank('rain2', true);
  var fl = rows.slice().sort(function(a, b) {
    return (a.r_sm_rootzone_pctiled + a.r_wb_30d_mmd + a.r_rain2d) - (b.r_sm_rootzone_pctiled + b.r_wb_30d_mmd + b.r_rain2d);
  }).slice(0, 3);
  watchFlood.setValue('Top 3 flood-watch counties (' + fl.map(function(p) {
    return p.county + ' (' + p.state + ')';
  }).join('; ') + ')');
});

// ==========================================
// 8c. NILE PULSE COUNTDOWN FROM LAKE VICTORIA (top of the side panel)
//   Clock 1: travel time from a start date (103 days to Nimule, 9 more to Rejaf, 112 to Juba).
//   Clock 2: when Lake Victoria reaches the May 2023 mean level (Hydroweb), a new 30-day countdown to Juba starts
//            (double alert). Read automatically from the observation asset; LEVEL_TRIGGER_DATE overrides it by hand.
//   Keep SIGNAL and the levels in step with data/lake_victoria_pulse.json in the GitHub repo.
// ==========================================
var NILE_SIGNAL = '2026-09-20';          // clock 1 start
var NILE_TO_NIMULE = 103;                // days, Lake Victoria to Nimule
var NILE_TO_JUBA = 112;                  // days, Lake Victoria to Rejaf (Juba): 103 + 9
var LV_UID = 'hydroweb:1300000000016';   // Hydroweb Lake Victoria
var LV_TRIGGER_M = 1136.43;              // May 2023 mean level, Hydroweb (DAHITI 2 equivalent: 1136.12 m)
var LV_LABEL = 'May 2023 mean level';
var LV_COUNTDOWN = 30;                   // days to Juba after the level trigger
var LEVEL_TRIGGER_DATE = null;           // manual override, e.g. '2026-10-10'; null = automatic

var nilePanel = ui.Panel({style: {padding: '6px 10px', margin: '0 0 8px 0', border: '1px solid #ddd'}});
//nilePanel.add(ui.Label('Nile pulse countdown from Lake Victoria', {fontWeight: 'bold', fontSize: '13px', margin: '0 0 2px 0'}));
var nileBanner = ui.Label('', {fontSize: '12px', fontWeight: 'bold', color: '#ffffff', backgroundColor: '#b00020',
  margin: '2px 0', padding: '3px 6px', shown: false});
var nileNimule = ui.Label('', {fontSize: '12px', fontWeight: 'bold', margin: '2px 0'});
var nileJuba = ui.Label('', {fontSize: '12px', fontWeight: 'bold', margin: '2px 0'});
var nileJuba2 = ui.Label('', {fontSize: '12px', fontWeight: 'bold', margin: '2px 0', shown: false});
var nileLevel = ui.Label('Lake Victoria level: loading...', {fontSize: '11px', margin: '2px 0', color: '#444444'});
//nilePanel.add(nileBanner); 
//nilePanel.add(nileNimule); 
//nilePanel.add(nileJuba); 
//nilePanel.add(nileJuba2); 
//nilePanel.add(nileLevel);
// chart of the last 10 Lake Victoria observations (filled in below once the data arrive)
var nileChartPanel = ui.Panel({style: {margin: '4px 0 0 0'}});
nilePanel.add(nileChartPanel);

var DAY_MS = 86400000;
var isoDay = function(ms) { return new Date(ms).toISOString().slice(0, 10); };
var clockColor = function(left) { return left < 0 ? '#555555' : left <= 10 ? '#b00020' : left <= 30 ? '#b36b00' : '#1a6e3c'; };
var clockText = function(name, whenMs) {
  var left = Math.ceil((whenMs - Date.now()) / DAY_MS);
  return {left: left, text: name + ': ' + (left < 0 ? 'expected ' + isoDay(whenMs) + ' (' + (-left) + ' days ago)'
                                                   : left + ' days left, expected ' + isoDay(whenMs))};
};
var nileStart = new Date(NILE_SIGNAL + 'T00:00:00Z').getTime();
var c1 = clockText('Nimule', nileStart + NILE_TO_NIMULE * DAY_MS);
var c2 = clockText('Juba (Rejaf)', nileStart + NILE_TO_JUBA * DAY_MS);
nileNimule.setValue(c1.text); nileNimule.style().set('color', clockColor(c1.left));
nileJuba.setValue(c2.text); nileJuba.style().set('color', clockColor(c2.left));

var showDouble = function(triggerMs) {
  var c3 = clockText('Juba (new ' + LV_COUNTDOWN + '-day clock)', triggerMs + LV_COUNTDOWN * DAY_MS);
  nileBanner.setValue('DOUBLE ALERT: Lake Victoria reached the ' + LV_LABEL + ' on ' + isoDay(triggerMs) +
    '; a second ' + LV_COUNTDOWN + '-day countdown to Juba is running');
  nileBanner.style().set('shown', true);
  nileJuba2.setValue(c3.text); nileJuba2.style().set('color', clockColor(c3.left)); nileJuba2.style().set('shown', true);
};

// Last 10 observations of Lake Victoria. Line is blue while the level is below the trigger and turns red once
// it is at or above it (same test as the double alert: running median of the last 3 passes; or the manual date).
var NILE_CHART_N = 10;
var NILE_BLUE = '#1d5ede', NILE_RED = '#b00020';
var drawNileChart = function(rows, forceReached) {
  nileChartPanel.clear();
  if (!rows.length) {
    nileChartPanel.add(ui.Label('Lake Victoria chart: no observations found for ' + LV_UID + ' in the observation asset' +
      (nileFetchError ? ' (' + nileFetchError + ')' : '') + '.', smallStyle));
    return;
  }
  var recent = rows.slice(-NILE_CHART_N);
  var tail = rows.slice(-3).map(function(x) { return x.w; }).sort(function(a, b) { return a - b; });
  var reached = !!forceReached || tail[Math.floor(tail.length / 2)] >= LV_TRIGGER_M;
  // y axis runs from the lowest to the highest of these observations, so a rise or fall is visible;
  // the minimum and maximum points are labelled.
  var vals = recent.map(function(r) { return r.w; });
  var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
  var pad = (hi - lo) > 0 ? (hi - lo) * 0.12 : 0.05;
  var yMin = lo - pad, yMax = hi + pad;
  var iMin = vals.indexOf(lo), iMax = vals.indexOf(hi);
  var showTh = LV_TRIGGER_M >= yMin && LV_TRIGGER_M <= yMax;     // dashed trigger line only when it falls inside the range
  var cols = [{id: 'd', label: 'Date', type: 'string'},
              {id: 'w', label: 'Lake Victoria level (m)', type: 'number'},
              {id: 'a', label: 'label', type: 'string', role: 'annotation'}];
  if (showTh) cols.push({id: 'th', label: LV_LABEL, type: 'number'});
  var table = {
    cols: cols,
    rows: recent.map(function(r, i) {
      var cells = [{v: isoDay(r.t).slice(5)}, {v: r.w},
                   {v: i === iMax ? 'max ' + r.w.toFixed(2) : (i === iMin ? 'min ' + r.w.toFixed(2) : null)}];
      if (showTh) cells.push({v: LV_TRIGGER_M});
      return {c: cells};
    })
  };
  var lineColor = reached ? NILE_RED : NILE_BLUE;
  var chart = ui.Chart(table, 'LineChart', {
    title: 'Lake Victoria, last ' + recent.length + ' observations (m)',
    titleTextStyle: {fontSize: 10, bold: true},
    hAxis: {slantedText: true, slantedTextAngle: 45, textStyle: {fontSize: 8}},
    vAxis: {viewWindow: {min: yMin, max: yMax}, ticks: [{v: lo, f: lo.toFixed(2)}, {v: hi, f: hi.toFixed(2)}],
            format: '0.00', textStyle: {fontSize: 8}},
    legend: {position: 'none'},
    chartArea: {left: 44, right: 10, top: 22, bottom: 38},
    colors: [lineColor, '#888888'],
    series: {0: {lineWidth: 3, pointSize: 4}, 1: {lineWidth: 1, pointSize: 0, lineDashStyle: [4, 4]}},
    annotations: {textStyle: {fontSize: 9, color: lineColor}},
    interpolateNulls: false
  });
  chart.style().set({height: '130px', margin: '0'});
  nileChartPanel.add(chart);
  nileChartPanel.add(ui.Label((reached ? 'Red: at or above ' : 'Blue: below ') + LV_LABEL + ' (' + LV_TRIGGER_M.toFixed(2) +
                              ' m' + (showTh ? ', dashed line).' : ', outside the range shown).'), {fontSize: '9px', color: 'gray', margin: '0'}));
};
var nileFetchError = '';
nileChartPanel.add(ui.Label('Lake Victoria chart: loading...', smallStyle));
var fetchNileRows = function(cb) {
  ee.FeatureCollection(OBS_ASSET).filter(ee.Filter.eq('station_uid', LV_UID))
    .sort('system:time_start', false).limit(60)
    .map(function(f) {
      return ee.Feature(null, {t: f.get('system:time_start'), w: f.get('Water_Surface_Elevation_values_m')});
    })
    .evaluate(function(fc, err) {
      nileFetchError = err ? String(err).slice(0, 120) : '';
      cb((!err && fc && fc.features) ? fc.features.map(function(f) { return f.properties; })
        .filter(function(p) { return isNum(p.t) && isNum(p.w); }).sort(function(a, b) { return a.t - b.t; }) : []);
    });
};

if (LEVEL_TRIGGER_DATE) {
  showDouble(new Date(LEVEL_TRIGGER_DATE + 'T00:00:00Z').getTime());
  nileLevel.setValue('Level trigger date set by hand: ' + LEVEL_TRIGGER_DATE + '.');
  fetchNileRows(function(rows) { drawNileChart(rows, true); });
} else {
  fetchNileRows(function(rows) {
      drawNileChart(rows, false);
      if (!rows.length) {
        nileLevel.setValue('Lake Victoria level: not in the observation asset. Set LEVEL_TRIGGER_DATE by hand when a report shows a double alert.');
        return;
      }
      // running median of the last 3 passes, so one noisy pass does not start or stop the alert
      var sm = rows.map(function(r, i) {
        var w = rows.slice(Math.max(0, i - 2), i + 1).map(function(x) { return x.w; }).sort(function(a, b) { return a - b; });
        return {t: r.t, w: w[Math.floor(w.length / 2)]};
      });
      var last = sm[sm.length - 1], diff = last.w - LV_TRIGGER_M;
      nileLevel.setValue('Lake Victoria ' + last.w.toFixed(2) + ' m on ' + isoDay(last.t) + ' (' + Math.abs(diff).toFixed(2) + ' m ' +
        (diff >= 0 ? 'above' : 'below') + ' the ' + LV_LABEL + ' of ' + LV_TRIGGER_M.toFixed(2) + ' m).');
      if (last.w >= LV_TRIGGER_M) {
        var i = sm.length - 1;
        while (i > 0 && sm[i - 1].w >= LV_TRIGGER_M) i--;
        showDouble(sm[i].t);
      }
  });
}

// ==========================================
// 8d. SEASON, RISK AND RAIN FORECAST (the same as the Abuk Android app)
//   Choose a state, county and payam, or click the map. Shows the payam card (flood frequency, flooded this season,
//   flood rank, what is on flood-prone land, dated 30-day rain, dry pentads, crop condition, county risk, flood type,
//   CDRD climate hazards), the county's ECMWF ensemble rain forecast with advice, the FEWS NET crop calendar by crop,
//   other crops and trees from the project guides, the climate ranking of crops, nature-based practices and the
//   1981-2025 rainfall trend. Tables: county_cdrd and payam_cdrd (publish_shared_gee.py), county_hydroclimate.
//   Everything lives inside one function so its names cannot clash with the rest of the app.
// ==========================================
var CDRD_COUNTY_ASSET = 'projects/sudan-1575919084043/assets/county_cdrd';
var CDRD_PAYAM_ASSET = 'projects/sudan-1575919084043/assets/payam_cdrd';
var cdrdCounties = ee.FeatureCollection(CDRD_COUNTY_ASSET);
var cdrdPayams = ee.FeatureCollection(CDRD_PAYAM_ASSET);
var abPaint = function(fc, prop, palette, min, max) {
  return ee.Image().float().paint(fc.filter(ee.Filter.notNull([prop])), prop).visualize({min: min, max: max, palette: palette});
};
Map.addLayer(abPaint(cdrdCounties, 'risk_score', ['1a9641', 'a6d96a', 'ffffbf', 'fdae61', 'd7191c'], 2, 8), {}, 'Season & risk: county risk score', false, 0.75);
Map.addLayer(abPaint(cdrdPayams, 'cdrd_risk', ['1a9641', 'a6d96a', 'ffffbf', 'fdae61', 'd7191c'], 0.15, 0.65), {}, 'Season & risk: CDRD climate risk (payam)', false, 0.75);
Map.addLayer(abPaint(cdrdPayams, 'flood_freq', ['f7fbff', '6baed6', '08306b'], 0, 0.3), {}, 'Season & risk: how often a payam floods', false, 0.75);
Map.addLayer(abPaint(cdrdPayams, 'rain_30d_pct_normal', ['8c510a', 'd8b365', 'f6e8c3', 'c7eae5', '5ab4ac', '01665e'], 0, 150), {}, 'Season & risk: 30-day rain, % of normal (payam)', false, 0.75);
Map.addLayer(abPaint(cdrdPayams, 'dry_pentads_running', ['ffffff', 'fee08b', 'f46d43', 'a50026'], 0, 4), {}, 'Season & risk: dry pentads in a row (payam)', false, 0.75);
Map.addLayer(abPaint(cdrdPayams, 'vci_crop', ['8c510a', 'd8b365', 'ffffbf', '78c679', '006837'], 0, 100), {}, 'Season & risk: crop condition, VCI on cropland', false, 0.75);
var abSelected = ui.Map.Layer(ee.Image(0).selfMask(), {}, 'Season & risk: selected place', true);
Map.layers().add(abSelected);

var abuk = (function() {
  var counties = cdrdCounties, payams = cdrdPayams, bulletin = countyFc;
  var stations = ee.FeatureCollection('projects/sudan-1575919084043/assets/altimetry/station_status');
  var layers = {selected: abSelected};
  var stateSel = ui.Select({placeholder: 'State', style: {stretch: 'horizontal'}});
  var countySel = ui.Select({placeholder: 'County', style: {stretch: 'horizontal'}});
  var payamSel = ui.Select({placeholder: 'Payam (or whole county)', style: {stretch: 'horizontal'}});
  var abBox = ui.Panel([ui.Label('Choose a state, county and payam, or click the map.', {fontSize: '12px', color: '#555'})]);
var M1 = 'JFMAMJJASOND'.split('');
var MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var NOW = new Date();
var NOW_MONTH = NOW.getMonth();                                  // 0 = January
var DRY_MONTHS = [10, 11, 0, 1, 2];                              // Nov-Mar: a dry week is normal, not news
var AB_AB_RISK_PALETTE = ['1a9641', 'a6d96a', 'ffffbf', 'fdae61', 'd7191c'];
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

var EXTRA_ROWS = [{"row": "Tree nursery (moringa; desert date; tamarind)", "kind": "tree", "counties": ["Awerial"], "zones": [], "note": "", "ref": "6B.8 Calendar", "src": "Agribusiness & Extension Guide - Awerial County", "seg": [["Nursery", [0, 1, 2], ""]]}, {"row": "Plant out trees and moringa beds", "kind": "tree", "counties": ["Awerial"], "zones": [], "note": "", "ref": "6B.8 Calendar", "src": "Agribusiness & Extension Guide - Awerial County", "seg": [["Plant", [4, 5, 6], ""]]}, {"row": "Roselle (karkade)", "kind": "crop", "counties": ["Awerial"], "zones": [], "note": "Harvest and dry the calyces", "ref": "6B.8 Calendar", "src": "Agribusiness & Extension Guide - Awerial County", "seg": [["Sow", [4, 5], ""], ["Harvest", [9, 10, 11], ""]]}, {"row": "Moringa leaf", "kind": "tree", "counties": ["Awerial"], "zones": [], "note": "Water the beds in the dry season", "ref": "6B.8 Calendar", "src": "Agribusiness & Extension Guide - Awerial County", "seg": [["Harvest", [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], ""]]}, {"row": "Desert date (lalob) fruit and oil", "kind": "tree", "counties": ["Awerial"], "zones": [], "note": "Collect fruit; crack and press", "ref": "6B.8 Calendar", "src": "Agribusiness & Extension Guide - Awerial County", "seg": [["Harvest", [1, 2, 3, 4], ""]]}, {"row": "Fire breaks around trees", "kind": "activity", "counties": ["Awerial"], "zones": [], "note": "", "ref": "6B.8 Calendar", "src": "Agribusiness & Extension Guide - Awerial County", "seg": [["Work", [9, 10, 11], ""]]}, {"row": "Watermelon (flood recession)", "kind": "crop", "counties": ["Awerial"], "zones": [], "note": "Plant as the flood water drops; Nile and Alel I payams", "ref": "4.9 Practice notes", "src": "Agribusiness & Extension Guide - Awerial County", "seg": [["Sow", [10, 11], ""]]}, {"row": "Sweet potato vine plot", "kind": "activity", "counties": ["Awerial"], "zones": [], "note": "Keep vines alive near water; water once or twice a week", "ref": "4.9 Practice notes", "src": "Agribusiness & Extension Guide - Awerial County", "seg": [["Work", [0, 1, 2, 3], ""]]}, {"row": "Dry-season vegetables (irrigated)", "kind": "crop", "counties": ["Juba", "Torit", "Yambio"], "zones": [], "note": "", "ref": "Hazards across the calendar", "src": "Climate Risk & Vulnerability Assessment - CDRD Juba Torit Yambio", "seg": [["Sow", [10], ""], ["Grow", [11, 0, 1], ""], ["Harvest", [2], ""]]}, {"row": "Main hazards", "kind": "hazard", "counties": ["Juba", "Torit", "Yambio"], "zones": [], "note": "", "ref": "Hazards across the calendar", "src": "Climate Risk & Vulnerability Assessment - CDRD Juba Torit Yambio", "seg": [["Hazard", [0], "Heat; fire"], ["Hazard", [1], "Heat; fire; late onset"], ["Hazard", [2], "False start"], ["Hazard", [3], "Dry spell"], ["Hazard", [4], "Dry spell; pests"], ["Hazard", [5], "Dry spell"], ["Hazard", [6], "Heavy rain at harvest"], ["Hazard", [7], "Floods"], ["Hazard", [8], "Floods; waterlogging"], ["Hazard", [9], "Floods"], ["Hazard", [10], "Early cessation"], ["Hazard", [11], "Fire"]]}];
var CLIMATE_RANK = {"Awerial": [["Millet", "Anchor", 0.33, "Most climate-safe cereal; promote for dry-spell years and sandy soils"], ["Cassava", "Anchor", 0.34, "Reserve food crop; plant on higher ground and protect with fire breaks"], ["Sesame", "Anchor", 0.35, "Cash crop; plant on higher ground because floods damage it"], ["Sorghum", "Anchor", 0.36, "Main staple; early-maturing varieties"], ["Groundnut", "Anchor", 0.38, "Plant with the first reliable rains to avoid mid-season dry spells"], ["Fish", "Anchor", 0.39, "Cool handling; drying and smoking to cut spoilage"], ["Sweet potato", "Conditional", 0.38, "Plant on ridges after the rains settle; keep vines alive near water in the dry season"], ["Watermelon", "Conditional", 0.4, "Short-season crop on flood-recession land after the water drops"], ["Vegetables", "Conditional", 0.41, "Dry-season riverside plots with irrigation; shade and mulch only"], ["Maize", "Conditional", 0.42, "Early varieties at the first rains; harvested before the September flood peak; never as the only cereal"], ["Yams", "Pilot", 0.37, "Small trials on fertile higher ground only"], ["Rice", "Pilot", 0.45, "Only in toic basins or riverside fields where water can be controlled"], ["Irish potato", "Not recommended", 0.42, "A highland crop; Awerial has about 144 days a year above 35 C"], ["Pineapple", "Not recommended", 0.4, "Needs more rain than Awerial's 900 mm"]]};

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

function first(fc) {
  var l = fc.toList(1);
  return ee.Algorithms.If(l.size().gt(0), ee.Feature(l.get(0)).toDictionary(), null);
}
var busy = 0;
function show(countyName, payamPcode, payamName, clickPoint) {
  var token = ++busy;
  abBox.clear();
  abBox.add(line('Loading…', {color: '#555'}));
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
    abBox.clear();
    if (err || !r || !r.county) { abBox.add(line('Could not read the tables' + (err ? ': ' + err : '.'), {color: '#b30000'})); return; }
    var c = r.county, p = r.payam, cal = parseCal(c);
    abBox.add(ui.Label(p ? p.payam + ' payam, ' + c.county + ' County' : c.county + ' County, ' + c.state,
                           {fontSize: '16px', fontWeight: 'bold', margin: '8px 0 0 0'}));
    abBox.add(payamCard(p, c, payamName));
    abBox.add(heading('Rain forecast'));
    abBox.add(forecastCard(r.bulletin, cal, c.county));
    abBox.add(heading('FEWS NET crop calendar'));
    abBox.add(calendarCard(c));
    var x = extraCard(c);
    if (x) { abBox.add(heading('Other crops and trees · from project guides')); abBox.add(x); }
    abBox.add(heading('Nature-based practices to promote'));
    abBox.add(practicesCard(c));
    if (r.station) { abBox.add(heading('River gauge')); abBox.add(gaugeCard(r.station)); }
    trendBox.clear();
    abBox.add(ui.Button({label: 'Show rainfall trend 1981–2025', style: {stretch: 'horizontal', margin: '8px 0 2px 0'},
                             onClick: function() { drawTrend(c.county); }}));
    abBox.add(trendBox);
  });
}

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
  Map.centerObject(payams.filter(ee.Filter.eq('county', c)), 8);
});
payamSel.onChange(function(code) {
  if (quiet) { return; }
  var c = countySel.getValue();
  if (!c) { return; }
  var hit = PLACES.filter(function(p) { return p.pcode === code; })[0];
  show(c, code || null, hit ? hit.payam : null, null);
  if (code) { Map.centerObject(payams.filter(ee.Filter.eq('pcode', code)), 10); }
});

payams.map(function(f) { return ee.Feature(null, {s: f.get('state'), c: f.get('county'), p: f.get('payam'), k: f.get('pcode')}); })
  .reduceColumns(ee.Reducer.toList(4), ['s', 'c', 'p', 'k']).get('list').evaluate(function(list, err) {
    if (err || !list) { abBox.clear(); abBox.add(line('Could not load the place list: ' + err, {color: '#b30000'})); return; }
    PLACES = list.map(function(r) { return {state: r[0], county: r[1], payam: r[2], pcode: r[3]}; });
    quiet = true;
    stateSel.items().reset(unique(PLACES.map(function(p) { return p.state; })));
    quiet = false;
  });


  var panel = ui.Panel({style: {padding: '6px 10px', margin: '0 0 8px 0', border: '1px solid #ddd'}});
  panel.add(ui.Label('Season, risk and rain forecast (as in the Abuk app)', {fontWeight: 'bold', fontSize: '13px', margin: '0 0 2px 0'}));
  panel.add(ui.Label('Choose a place, or click the map. 79 counties, 512 payams.', {fontSize: '11px', color: 'gray', margin: '0 0 4px 0'}));
  panel.add(ui.Panel([ui.Panel([ui.Label('State', {fontSize: '11px', margin: '0'}), stateSel], null, {width: '205px'}),
                      ui.Panel([ui.Label('County', {fontSize: '11px', margin: '0'}), countySel], null, {width: '205px'})],
                     ui.Panel.Layout.flow('horizontal')));
  panel.add(ui.Label('Payam', {fontSize: '11px', margin: '0 8px'}));
  panel.add(payamSel);
  panel.add(abBox);
  panel.add(note('El Niño 2026–27: see FEWS NET, the FAO–WFP Joint Anticipatory Action appeal (Jun 2026 – Mar 2027), Hunger Hotspots ' +
    '(Dec 2026 – May 2027) and JRC "The Effects of El Niño on Global Food Security and Nutrition". Rain: CHIRPS pentads, ERA5-Land where ' +
    'CHIRPS is not out yet. Floods: Sentinel-1, built-up land not counted. Crop condition: MODIS on ESA WorldCover cropland. ' +
    'Vulnerability, coping and risk class are county measures unless a payam survey replaced them. Calendar months are typical, not a forecast.'));

  var showAt = function(g) {
    ee.Dictionary({c: first(counties.filterBounds(g)), p: first(payams.filterBounds(g))}).evaluate(function(r) {
      if (!r || !r.c) { abBox.clear(); abBox.add(line('Outside South Sudan counties.')); return; }
      quiet = true; stateSel.setValue(r.c.state, false); quiet = false;
      setCounties(r.c.state, r.p ? r.p.county : r.c.county);
      setPayams(r.p ? r.p.county : r.c.county, r.p ? r.p.pcode : '');
      show(r.p ? r.p.county : r.c.county, r.p ? r.p.pcode : null, r.p ? r.p.payam : null, g);
    });
  };
  return {panel: panel, showAt: showAt};
})();

var inspectorPanel = ui.Panel();
inspectorPanel.add(ui.Label('Click a station on the map to view its status and chart.',
  {fontWeight: 'bold', fontSize: '12px', color: 'gray'}));

var sidePanel = ui.Panel({style: {width: '460px', padding: '8px'}});
sidePanel.add(watchPanel);
sidePanel.add(nilePanel);
sidePanel.add(legend);
sidePanel.add(floodLegend);
//sidePanel.add(advisoryLegend);
sidePanel.add(diffLegend);
sidePanel.add(abuk.panel);
sidePanel.add(countyPanel);
sidePanel.add(infraPanel);
sidePanel.add(inspectorPanel);
sidePanel.add(methodPanel);
ui.root.add(sidePanel);

// ==========================================
// 9. CLICK INSPECTOR (county bulletin + nearest station)
// ==========================================
Map.onClick(function(coords) {
  showCounty(ee.Geometry.Point([coords.lon, coords.lat]));
  showPayam(ee.Geometry.Point([coords.lon, coords.lat]));
  abuk.showAt(ee.Geometry.Point([coords.lon, coords.lat]));

  inspectorPanel.clear();
  inspectorPanel.add(ui.Label('Clicked [Lon: ' + coords.lon.toFixed(2) + ', Lat: ' + coords.lat.toFixed(2) +
    ']. Finding nearest station...', {color: 'blue'}));

  var clickPoint = ee.Geometry.Point([coords.lon, coords.lat]);
  var nearest = shownStations.filterBounds(clickPoint.buffer(SEARCH_RADIUS_M))
    .map(function(f) { return f.set('click_dist_m', f.geometry().distance(clickPoint, 10)); })
    .sort('click_dist_m')
    .first();

  nearest.evaluate(function(feature, error) {
    inspectorPanel.clear();
    if (error) {
      inspectorPanel.add(ui.Label('Evaluation error: ' + error, {color: 'red'}));
      return;
    }
    if (!feature || !feature.properties) {
      inspectorPanel.add(ui.Label('No gauge station within ' + SEARCH_RADIUS_M / 1000 + ' km of this point.',
        {color: 'gray'}));
      return;
    }

    var p = feature.properties;
    var uid = p.station_uid;
    var stationName = p.location_river_name || uid;
    var ups = String(p.Station_Before_this_Station || '').split(',')
      .map(function(x) { return x.trim(); })
      .filter(function(x) { return x.length > 0; })
      .slice(0, 2);
    var down = p.Station_After_this_station || null;

    var seriesDefs = [{uid: uid, label: 'This station', col: 'current_anom_m'}];
    ups.forEach(function(u, k) {
      seriesDefs.push({uid: u, label: 'Upstream ' + (k + 1) + ' (' + u + ')', col: 'upstream' + (k + 1) + '_anom_m'});
    });
    if (down) seriesDefs.push({uid: down, label: 'Downstream (' + down + ')', col: 'downstream_anom_m'});

    inspectorPanel.add(ui.Label(stationName, {fontWeight: 'bold', fontSize: '16px'}));
    inspectorPanel.add(ui.Label(uid + ' — sampling layers and counting facilities...', {fontSize: '10px', color: 'gray'}));

    var request = {stats: getStationStats(ee.Geometry(feature.geometry), uid)};
    seriesDefs.forEach(function(sd, k) { request['s' + k] = getSeries(sd.uid); });
    ups.forEach(function(u, k) { request['lag' + k] = medianLag(u); });
    if (down) request['lagDown'] = medianLag(uid);   // this station's own travel time to the next station downstream

    ee.Dictionary(request).evaluate(function(res, err) {
      inspectorPanel.clear();
      if (err) {
        inspectorPanel.add(ui.Label('Data fetch error: ' + err, {color: 'red'}));
        return;
      }
      var hdr = function(t) {
        inspectorPanel.add(ui.Label(t, {fontWeight: 'bold', fontSize: '13px', margin: '8px 0 2px 0'}));
      };
      var line = function(t, color) {
        inspectorPanel.add(ui.Label(t, {fontSize: '12px', margin: '1px 8px', color: color || 'black'}));
      };
      var stats = res.stats || {};

      var fh = floodHistory(stats);
      if (fh) {
        stats.flood_area_now_km2 = fh.nowKm2;
        stats.flood_hist_mean_km2 = fh.meanKm2;
        stats.flood_hist_min_km2 = fh.minKm2;
        stats.flood_hist_max_km2 = fh.maxKm2;
        stats.flood_rank_pctile = fh.pctile;
        stats.flood_years_used = fh.n;
      }

      inspectorPanel.add(ui.Label(stationName, {fontWeight: 'bold', fontSize: '16px'}));
      inspectorPanel.add(ui.Label(uid + ' · ' + fmtDisplay(stats.county_at_station) + ' County',
        {fontSize: '11px', color: 'gray', margin: '0 8px'}));

      // --- Level status ---
      var cur = res.s0 || [];
      hdr('River level status');
      if (!cur.length) {
        line('No observations found for ' + uid + '.', 'orange');
        return;
      }
      var lp = cur[0].properties;
      var pct = lp.seasonal_pctile;
      line('Latest pass ' + lp.date + ': ' + pctClass(pct, lp.base_n_years, lp.base_n_obs) +
        (isNum(pct) ? ' (percentile ' + Math.round(pct) + ')' : ''));
      line('Level ' + fmtDisplay(lp.Water_Surface_Elevation_values_m) + ' m; seasonal median ' +
        fmtDisplay(lp.seasonal_median_m) + ' m');
      var anomNow = seasonalAnomaly(lp);
      if (anomNow !== null) line('Anomaly from seasonal median: ' + (anomNow >= 0 ? '+' : '') + anomNow.toFixed(2) + ' m');
      line('Record: min ' + fmtDisplay(lp.minimium) + ' m, max ' + fmtDisplay(lp.maxmium) +
        ' m, average ' + fmtDisplay(lp.average) + ' m', 'gray');
      line('Baseline: ' + fmtDisplay(lp.base_n_years, 0) + ' years, ' + fmtDisplay(lp.base_n_obs, 0) +
        ' passes within ±' + SEASON_WINDOW_DAYS + ' days, ' + REF_PERIOD, 'gray');
      line('Quality: ' + (lp.qc_status || 'ok') +
        (isNum(lp.uncertainty_m) ? '; uncertainty ±' + lp.uncertainty_m.toFixed(2) + ' m' : '') +
        (isNum(lp.days_since_prev) ? '; ' + lp.days_since_prev + ' days since previous pass' : ''),
        (lp.qc_status && lp.qc_status !== 'ok') ? '#b35900' : 'black');

      // --- Routed upstream signal ---
      hdr('Routed upstream signal');
      if (!ups.length) line('No upstream station linked.', 'gray');
      ups.forEach(function(u, k) {
        var recs = res['s' + (k + 1)] || [];
        var lag = res['lag' + k];
        if (!recs.length) {
          line(u + ': no observations', 'gray');
          return;
        }
        var up = recs[0].properties;
        line(u + ': ' + pctClass(up.seasonal_pctile, up.base_n_years, up.base_n_obs) +
          (isNum(up.seasonal_pctile) ? ' (percentile ' + Math.round(up.seasonal_pctile) + ')' : '') +
          ' on ' + up.date);
        if (isNum(lag) && lag >= 0) {
          line('   median travel time ' + Math.round(lag) + ' days → expected here around ' + addDays(up.date, lag), '#1d5ede');
        } else {
          line('   travel time not established (too few overlapping passes)', 'gray');
        }
      });

      // --- Routed downstream signal ---
      hdr('Routed downstream signal');
      if (!down) {
        line('No downstream station linked.', 'gray');
      } else {
        var drecs = res['s' + (ups.length + 1)] || [];
        var dlag = res.lagDown;
        if (!drecs.length) {
          line(down + ': no observations', 'gray');
        } else {
          var dn = drecs[0].properties;
          line(down + ': ' + pctClass(dn.seasonal_pctile, dn.base_n_years, dn.base_n_obs) +
            (isNum(dn.seasonal_pctile) ? ' (percentile ' + Math.round(dn.seasonal_pctile) + ')' : '') +
            ' on ' + dn.date);
        }
        if (isNum(dlag) && dlag >= 0) {
          line('   median travel time from here ' + Math.round(dlag) + ' days → this station\'s ' +
            (pctClass(pct, lp.base_n_years, lp.base_n_obs)).toLowerCase() + ' signal expected there around ' + addDays(lp.date, dlag), '#1d5ede');
        } else {
          line('   travel time not established (too few overlapping passes)', 'gray');
        }
      }

      // --- Flood extent vs same season ---
      hdr('Flooding vs the same season, ' + BASE_LABEL);
      FLOOD_KEYS.forEach(function(k) { line(STAT_LABELS[k] + ': ' + fmtPctArea(stats[k]), k === 'ff_unusual' ? '#c0392b' : null); });
      if (fh) {
        line('Flooded lowland now: ' + fmtInt(fh.nowKm2) + ' km²; baseline mean ' + fmtInt(fh.meanKm2) +
          ' km² (range ' + fmtInt(fh.minKm2) + '–' + fmtInt(fh.maxKm2) + ')');
        line('Wetter than ' + fh.below + ' of ' + fh.n + ' baseline years (percentile ' + Math.round(fh.pctile) + ')',
          fh.pctile >= 70 ? '#c0392b' : (fh.pctile <= 30 ? '#8b4513' : 'black'));
        line('By year (km²): ' + fh.hist.map(function(h) { return h.year + ' ' + fmtInt(h.f * BUF_AREA_KM2); }).join(', '), 'gray');
      } else {
        line('No baseline years available for this area.', 'gray');
      }

      // --- Administrative area and exposure ---
      hdr('Exposure and infrastructure at risk of flooding (' + BUF_KM + ' km radius; at risk = flooded now or in >= ' +
        (FREQ_RARE * 100) + '% of years)');
      line(STAT_LABELS.county_at_station + ': ' + fmtDisplay(stats.county_at_station));
      line('WorldPop population (2020): ' + fmtInt(stats.worldpop_buffer) + ', of which ' + fmtInt(stats.pop_risk) + ' at risk');
      line('Schools: ' + fmtInt(stats.n_schools) + ' (' + fmtInt(stats.n_schools_risk) + ' at risk) | Health facilities: ' +
        fmtInt(stats.n_health) + ' (' + fmtInt(stats.n_health_risk) + ' at risk)');
      line('Buildings (' + BUILDINGS_A_LABEL + '): ' + fmtInt(stats.n_buildings_a) + ' (' +
        (isNum(stats.n_buildings_a_risk) && stats.n_buildings_a_risk >= 0 ? fmtInt(stats.n_buildings_a_risk) + ' at risk' : 'at-risk count skipped, too many') + ')');
      line('Buildings (' + BUILDINGS_B_LABEL + '): ' + fmtInt(stats.n_buildings_b));
      line('Counties within ' + BUF_KM + ' km: ' + fmtDisplay(stats.counties_in_buffer));
      var prow = stats.payam_rows || [];
      if (prow.length) {
        line('Payams within ' + BUF_KM + ' km (part inside the radius): population (at risk) | buildings | schools (at risk) | health (at risk)', 'gray');
        prow.sort(function(a, b) { return (b.pop || 0) - (a.pop || 0); }).forEach(function(r) {
          line('  ' + r.payam + ' (' + r.county + '): ' + fmtInt(r.pop) + ' (' + fmtInt(r.pop_risk) + ') | ' + fmtInt(r.bld) + ' | ' +
            fmtInt(r.sch) + ' (' + fmtInt(r.sch_r) + ') | ' + fmtInt(r.hl) + ' (' + fmtInt(r.hl_r) + ')', 'black');
        });
      }

      // --- Rainfall outlook ---
      hdr('Rainfall outlook (next 7 days)');
      RAIN_KEYS.forEach(function(k) { line(STAT_LABELS[k] + ': ' + fmtDisplay(stats[k])); });
      if (stats.catch_gfs_7d_mm !== undefined) {
        CATCH_KEYS.forEach(function(k) { line(STAT_LABELS[k] + ': ' + fmtDisplay(stats[k], k === 'catchment_area_km2' ? 0 : 2)); });
      } else {
        line('Upstream catchment not available for this station.', 'gray');
      }
      if (isNum(lp.last_15_days_Rainfall_mm)) {
        line('Observed rainfall, last 15 days before this pass (local): ' +
          lp.last_15_days_Rainfall_mm.toFixed(1) + ' mm', 'gray');
      }

      // --- Chart + CSV ---
      var seriesMaps = seriesDefs.map(function(sd, k) {
        var m = {};
        (res['s' + k] || []).forEach(function(f) {
          var pr = f.properties;
          if (pr && pr.date) m[pr.date] = {a: seasonalAnomaly(pr), u: pr.uncertainty_m, pr: pr};
        });
        return m;
      });
      var dateSet = {};
      seriesMaps.forEach(function(m) { Object.keys(m).forEach(function(d) { dateSet[d] = true; }); });
      var allDates = Object.keys(dateSet).sort();

      // ---- chart data: last CHART_SHOW_N passes, styled like the Lake Victoria chart ----
      var chartDates = allDates.slice(-CHART_SHOW_N);
      var inChart = {};
      chartDates.forEach(function(d) { inChart[d] = true; });

      // min / max of this station's anomaly in the window (labelled on the line)
      var ownLo = null, ownHi = null;
      chartDates.forEach(function(d) {
        var r = seriesMaps[0][d];
        if (r && isNum(r.a)) {
          if (ownLo === null || r.a < ownLo.a) ownLo = {d: d, a: r.a};
          if (ownHi === null || r.a > ownHi.a) ownHi = {d: d, a: r.a};
        }
      });
      // y-axis window also covers upstream/downstream lines and the uncertainty bars
      var allV = [];
      chartDates.forEach(function(d) {
        seriesMaps.forEach(function(m, k) {
          var r = m[d];
          if (r && isNum(r.a)) {
            allV.push(r.a);
            if (k === 0 && isNum(r.u)) { allV.push(r.a - r.u); allV.push(r.a + r.u); }
          }
        });
      });
      var yLo = allV.length ? Math.min.apply(null, allV) : -1;
      var yHi = allV.length ? Math.max.apply(null, allV) : 1;
      var yPad = (yHi - yLo) > 0 ? (yHi - yLo) * 0.12 : 0.05;

      var cols = [{id: 'date', label: 'Date', type: 'string'}];
      seriesDefs.forEach(function(sd, k) {
        cols.push({id: 'c' + k, label: sd.label, type: 'number'});
        if (k === 0) {
          cols.push({id: 'a0', label: 'label', type: 'string', role: 'annotation'});
          cols.push({id: 'lo', type: 'number', role: 'interval'});
          cols.push({id: 'hi', type: 'number', role: 'interval'});
        }
      });
      var dataTable = {cols: cols, rows: []};

      var statKeys = STAT_KEYS.concat(Object.keys(stats).filter(function(k) { return YEAR_BAND_RE.test(k); }).sort());
      var statValues = statKeys.map(function(k) { return fmtCsv(stats[k]); });
      var csvHeader = ['station_uid', 'station_name', 'date']
        .concat(seriesDefs.map(function(sd) { return sd.col; }))
        .concat(['current_wse_m', 'current_uncertainty_m', 'current_seasonal_pctile',
                 'current_level_class', 'current_qc_status'])
        .concat(statKeys);
      var csvRows = [csvHeader.join(',')];

      allDates.forEach(function(d) {
        var row = [{v: d.slice(5)}];                       // MM-DD, like the Lake Victoria chart
        var csv = [uid, fmtCsv(String(stationName)), d];
        seriesMaps.forEach(function(m, k) {
          var rec = m[d];
          var a = rec ? rec.a : null;
          row.push({v: a});
          if (k === 0) {
            var lab = null;
            if (ownHi && d === ownHi.d) lab = 'max ' + ownHi.a.toFixed(2);
            else if (ownLo && d === ownLo.d) lab = 'min ' + ownLo.a.toFixed(2);
            row.push({v: lab});
            var u = rec ? rec.u : null;
            var hasU = a !== null && isNum(u);
            row.push({v: hasU ? a - u : null});
            row.push({v: hasU ? a + u : null});
          }
          csv.push(fmtCsv(a));
        });
        var c = seriesMaps[0][d];
        csv.push(fmtCsv(c ? c.pr.Water_Surface_Elevation_values_m : null));
        csv.push(fmtCsv(c ? c.u : null));
        csv.push(fmtCsv(c ? c.pr.seasonal_pctile : null));
        csv.push(c ? fmtCsv(pctClass(c.pr.seasonal_pctile, c.pr.base_n_years, c.pr.base_n_obs)) : '');
        csv.push(c ? fmtCsv(c.pr.qc_status || 'ok') : '');
        if (inChart[d]) dataTable.rows.push({c: row});     // chart: last CHART_SHOW_N passes only
        csvRows.push(csv.concat(statValues).join(','));    // CSV: all passes loaded
      });

      var downloadLink = ui.Label({
        value: '📥 Download chart + layer data as CSV',
        style: {fontWeight: 'bold', color: '#1d5ede', fontSize: '12px', margin: '8px 0 6px 0'}
      });
      downloadLink.setUrl('data:text/csv;charset=utf-8,' + encodeURIComponent(csvRows.join('\n')));
      inspectorPanel.add(downloadLink);

      var palette = ['#1d5ede', '#ffaa00', '#e377c2', '#00aa00'];
      var seriesOpts = {};
      seriesDefs.forEach(function(sd, k) {
        seriesOpts[k] = k === 0 ? {lineWidth: 3, pointSize: 4}
                                : {lineWidth: 2, pointSize: 3, lineDashStyle: [4, 4]};
      });
      var stChart = ui.Chart(dataTable, 'LineChart', {
        title: 'Level anomaly from seasonal median, last ' + chartDates.length + ' passes (m)',
        titleTextStyle: {fontSize: 10, bold: true},
        hAxis: {slantedText: true, slantedTextAngle: 45, textStyle: {fontSize: 8}},
        vAxis: {
          viewWindow: {min: yLo - yPad, max: yHi + yPad},
          ticks: ownLo ? [{v: ownLo.a, f: ownLo.a.toFixed(2)}, {v: ownHi.a, f: ownHi.a.toFixed(2)}] : null,
          format: '0.00', textStyle: {fontSize: 8}
        },
        legend: {position: 'bottom', textStyle: {fontSize: 9}},
        chartArea: {left: 44, right: 10, top: 22, bottom: 60},
        colors: palette.slice(0, seriesDefs.length),
        intervals: {style: 'bars', lineWidth: 1, barWidth: 0.3},
        annotations: {textStyle: {fontSize: 9, color: '#1d5ede'}},
        interpolateNulls: false,
        series: seriesOpts
      });
      stChart.style().set({height: '170px', margin: '0'});
      inspectorPanel.add(stChart);
      inspectorPanel.add(ui.Label('Bars on this station = ± altimetry uncertainty. Passes are not interpolated. ' +
        'Stations with an insufficient baseline have no anomaly. Chart shows the last ' + CHART_SHOW_N +
        ' passes; the CSV holds all loaded passes.', smallStyle));
    });
  });
});