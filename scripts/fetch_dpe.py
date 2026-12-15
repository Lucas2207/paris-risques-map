"""Télécharge les DPE des logements existants (ADEME, depuis juillet 2021) pour Paris et la petite couronne.

API data-fair de l'ADEME, jeu « DPE Logements existants (depuis juillet 2021) » (meg-83tjwtg8dyz4vv7h1dqe),
une commune (ou un arrondissement) à la fois, en CSV, 6 téléchargements en parallèle (une page de 10 000 lignes prend ~30 s).
Sortie : data/raw/dpe/{code INSEE}.csv (champs utiles seulement). Relancé, il ne refait que les communes manquantes.
Passe par curl (le Python de macOS n'a pas toujours les certificats racines).
"""
import csv
import io
import json
import re
import subprocess
import sys
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import fusions

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'data' / 'raw' / 'dpe'
OUT.mkdir(parents=True, exist_ok=True)
DATASET = 'https://data.ademe.fr/data-fair/api/v1/datasets/meg-83tjwtg8dyz4vv7h1dqe'
BASE = f'{DATASET}/lines'
FIELDS = ['numero_dpe', 'numero_dpe_remplace', 'date_etablissement_dpe', 'etiquette_dpe', 'etiquette_ges',
          'conso_5_usages_par_m2_ep', 'type_batiment', 'surface_habitable_logement', 'identifiant_ban',
          'complement_adresse_logement', 'numero_etage_appartement', 'code_insee_ban', '_geopoint']


def page(url):
    for attempt in range(10):  # l’ADEME limite le débit : on attend de plus en plus longtemps
        r = subprocess.run(['curl', '-s', '--fail', '--max-time', '300', '-D', '-', url], capture_output=True, text=True)
        if r.returncode == 0:
            head, _, body = r.stdout.partition('\n\n')  # text=True : les \r\n deviennent \n
            link = re.search(r'<([^>]+)>;\s*rel="?next"?', head, re.I)
            return body, link.group(1) if link else None
        print('  nouvel essai', attempt + 1, r.returncode, file=sys.stderr, flush=True)
        time.sleep(10 * (attempt + 1))
    raise RuntimeError(url)


def updated_at():
    return json.loads(page(DATASET)[0])['dataUpdatedAt']


def total(code):
    return json.loads(page(f'{BASE}?size=0&qs=code_insee_ban:{code}')[0])['total']


def changes(since):
    """DPE de Paris et de la petite couronne ajoutés ou modifiés depuis cette date (dictionnaires, mêmes champs que les fichiers)."""
    query = f'code_departement_ban:(75 OR 92 OR 93 OR 94) AND date_derniere_modification_dpe:[{since} TO *]'
    url = BASE + '?' + urllib.parse.urlencode({'size': 10000, 'format': 'csv', 'qs': query, 'select': ','.join(FIELDS)})
    rows = []
    while url:
        body, url = page(url)
        new = list(csv.DictReader(io.StringIO(body.lstrip('\ufeff'))))
        if not new:
            break
        rows += new
    return rows


def all_codes():
    # Codes actuels, plus les anciens codes encore présents dans la base
    return sorted({*json.loads((ROOT / 'data' / 'processed' / 'logement.json').read_text())['communes'], *fusions.COMMUNES})


def fetch(code):
    path = OUT / f'{code}.csv'
    if path.exists():
        return code, 'déjà là'
    url = BASE + '?' + urllib.parse.urlencode({'size': 10000, 'format': 'csv', 'qs': f'code_insee_ban:{code}', 'select': ','.join(FIELDS)})
    parts, first = [], True
    while url:
        body, url = page(url)
        body = body.lstrip('\ufeff')
        header, _, data = body.partition('\n')  # en-tête répété à chaque page
        if first:
            parts.append(header + '\n')
            first = False
        if not data.strip():
            break
        parts.append(data if data.endswith('\n') else data + '\n')
    path.with_suffix('.part').write_text(''.join(parts), encoding='utf-8')
    path.with_suffix('.part').rename(path)
    return code, sum(p.count('\n') for p in parts) - 1


def fetch_all(codes):
    with ThreadPoolExecutor(6) as pool:
        for i, (code, n) in enumerate(pool.map(fetch, codes), 1):
            print(f'{i}/{len(codes)} {code} : {n}', flush=True)


if __name__ == '__main__':
    fetch_all(sys.argv[1:] or all_codes())
