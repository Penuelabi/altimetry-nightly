# -*- coding: utf-8 -*-
"""
ReliefWeb reports on South Sudan, 2010-2026, matching the same topics as the weekly news candidates.
Writes data/reliefweb_archive_2010_2026.csv (titles and links only). The reports are NOT verified.

    RELIEFWEB_APPNAME=xxx python3 reliefweb_archive.py
"""
import csv
import os
import sys
import time

from reliefweb_candidates import FIELDS, KEYWORDS, _get

FIRST_YEAR, LAST_YEAR = 2010, 2026
OUT = 'data/reliefweb_archive_2010_2026.csv'
COLUMNS = ['date', 'year', 'title', 'source', 'format', 'disaster_type', 'url']


def fetch_year(app, year):
    offset, rows = 0, []
    while True:
        doc = _get({'appname': app, 'limit': 1000, 'offset': offset, 'sort[]': 'date.original:asc',
                    'fields[include][]': FIELDS,
                    'query[value]': KEYWORDS, 'query[operator]': 'OR', 'query[fields][]': ['title', 'body'],
                    'filter[operator]': 'AND',
                    'filter[conditions][0][field]': 'country.name', 'filter[conditions][0][value]': 'South Sudan',
                    'filter[conditions][1][field]': 'date.original',
                    'filter[conditions][1][value][from]': f'{year}-01-01T00:00:00+00:00',
                    'filter[conditions][1][value][to]': f'{year}-12-31T23:59:59+00:00'}, timeout=90)
        data = doc.get('data', [])
        for d in data:
            f = d.get('fields', {})
            names = lambda key: ', '.join(s.get('name', '') for s in f.get(key, []) or [])
            date = (f.get('date', {}).get('original') or '')[:10]
            rows.append({'date': date, 'year': year, 'title': f.get('title', ''), 'source': names('source'),
                         'format': names('format'), 'disaster_type': names('disaster_type'),
                         'url': f.get('url_alias') or f.get('url')})
        offset += len(data)
        if not data or offset >= doc.get('totalCount', 0):
            print(f"{year}: {len(rows)} of {doc.get('totalCount', 0)} reports")
            return rows
        time.sleep(1)


def main():
    app = os.environ.get('RELIEFWEB_APPNAME', '').strip()
    if not app:
        print('RELIEFWEB_APPNAME is not set.')
        return 2
    rows = []
    for year in range(FIRST_YEAR, LAST_YEAR + 1):
        rows += fetch_year(app, year)
    with open(OUT, 'w', newline='', encoding='utf-8-sig') as fh:
        writer = csv.DictWriter(fh, fieldnames=COLUMNS)
        writer.writeheader()
        writer.writerows(rows)
    print(f'{len(rows)} reports written to {OUT}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
