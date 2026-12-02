# Shared county data (CDRD, 79 counties)

Built by `python3 build_shared_data.py` from files already in this repo. Both apps read these files; neither keeps its own copy.

| File | What it holds | Used by |
|---|---|---|
| `county_cdrd.json` / `.csv` | per county: risk (hazard, exposure, vulnerability, lack of coping), livelihood zones, hazards, practices to promote, gauges, what the calendar says this month | GEE app (upload the CSV as a table asset), Abuk server (raw JSON from GitHub) |
| `crop_calendar_by_zone.json` | FEWS NET calendars SS01-SS12, cells `[month 0-11, half 1|2, stage]` | both |
| `nbs_practices.json` | hazard -> nature-based practices, GCF adaptation result area tags; ids equal Abuk `PRACTICES` ids | both |

Abyei Region has no FEWS NET zone, so it has no calendar.
