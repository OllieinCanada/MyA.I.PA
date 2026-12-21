"""Offline builder for Niagara Region's public GIS layers 26 and 43.

Run this when refreshing a private session, never in the path of a phone call.
Only municipal names and public civic numbers, street names and directions
are retained. The sources do not verify units or business coverage.
"""
import concurrent.futures
import gzip
import json
import os
import time
import urllib.parse
import urllib.request

ROOT = 'https://services1.arcgis.com/WxiLK82TWf8W3O3f/arcgis/rest/services/OpenData_'
ACTIVE = "LifeCycleStatus='Active'"
ADDRESSES = 'Address_Points/FeatureServer/43'
TOWNS = 'Municipal_Boundaries/FeatureServer/26'


def query(layer, **params):
    url = ROOT + layer + '/query?' + urllib.parse.urlencode(
        dict(f='json', returnGeometry='false', **params))
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, timeout=50) as response:
                obj = json.load(response)
            if 'error' in obj:
                raise ValueError('source error')
            return obj
        except (OSError, ValueError):
            if attempt == 2:
                raise
            time.sleep(attempt + 1)


def page(offset):
    result = query(ADDRESSES, where=ACTIVE, orderByFields='OBJECTID ASC',
                   outFields='OBJECTID,Full_StreetNo,StreetName,StreetType,StreetDir,Municipality',
                   resultOffset=offset, resultRecordCount=2000)
    return [f['attributes'] for f in result['features']]


def build():
    rows = query(TOWNS, where='1=1', outFields='Name')['features']
    cities = sorted(x['attributes']['Name'] for x in rows)
    total = query(ADDRESSES, where=ACTIVE, returnCountOnly='true')['count']
    if len(set(cities)) != 12 or total <= 0:
        raise ValueError('unexpected coverage')
    seen = set()
    index = {name: {} for name in cities}
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        for batch in pool.map(page, range(0, total, 2000)):
            for row in batch:
                seen.add(row['OBJECTID'])
                name = ' '.join(row[k].strip() for k in ['StreetName', 'StreetType', 'StreetDir']
                                if (row[k] or '').strip())
                number = (row['Full_StreetNo'] or '').strip()
                if name and number:
                    index[row['Municipality']].setdefault(name, set()).add(number)
    if len(seen) != total or not all(index.values()):
        raise ValueError('incomplete or changing source, refresh again')
    data = {k: {n: '|'.join(sorted(nums)) for n, nums in m.items()} for k, m in index.items()}
    raw = json.dumps(dict(cities=cities, active=total, index=data),
                     separators=(',', ':'), ensure_ascii=False).encode()
    with open('regional.json.gz.tmp', 'wb') as f:
        f.write(gzip.compress(raw, mtime=0))
    os.replace('regional.json.gz.tmp', 'regional.json.gz')
    print(len(cities), 'municipalities,', total, 'active address records')


if __name__ == '__main__':
    build()
