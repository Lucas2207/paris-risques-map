"""Installations classées (ICPE) et sols pollués réglementés de Paris et de la petite couronne : API Géorisques v1, dans data/raw/icpe/."""
import json
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / 'data' / 'raw' / 'icpe'
API = 'https://www.georisques.gouv.fr/api/v1'


def get(url):
    for attempt in range(8):
        out = subprocess.run(['curl', '-s', '--compressed', '-m', '90', '-A', 'risk-map-research/1.0', url], capture_output=True).stdout
        try:
            data = json.loads(out)
            if 'data' in data or 'casias' in data:
                return data
        except ValueError:
            pass
        time.sleep(3 * (attempt + 1))
    raise RuntimeError(f'Géorisques ne répond pas : {url} {out[:120]!r}')


def icpe(code):
    rows, page = [], 1
    while True:
        d = get(f'{API}/installations_classees?code_insee={code}&page={page}&page_size=500')
        for r in d['data'] or []:
            r.pop('inspections', None)
            r.pop('documentsHorsInspection', None)
            rows.append(r)
        if page >= (d.get('total_pages') or 1):
            assert len(rows) == d['results'], (code, len(rows), d['results'])
            return rows
        page += 1


def codes():
    data = json.loads((ROOT / 'data/processed/communes.geojson').read_text())
    return sorted(f['properties']['NISCODE'] for f in data['features']) + ['75056', '93059']


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(4) as pool:
        result = dict(zip(codes(), pool.map(icpe, codes())))
    (RAW / 'icpe.json').write_text(json.dumps(result, ensure_ascii=False))
    print('Installations :', sum(map(len, result.values())), 'dans', sum(1 for r in result.values() if r), 'communes')


if __name__ == '__main__':
    sys.exit(main())
