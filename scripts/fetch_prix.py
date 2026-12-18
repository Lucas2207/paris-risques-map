"""Prix de l'immobilier : sources brutes dans data/raw/dvf/ et data/raw/loyers/.

- Ventes : « Demandes de valeurs foncières géolocalisées » (DGFiP / data.gouv.fr), fichier unique des 5 dernières années, 2 livraisons par an ;
- Loyers d'annonce par commune et arrondissement : « Carte des loyers » (ANIL, ministère du Logement), la plus récente, 1 livraison par an ;
- Loyers de référence par quartier de Paris : encadrement des loyers (Ville de Paris, arrêté préfectoral), 1 livraison par an.
"""
import csv
import gzip
import io
import json
import re
import subprocess
import urllib.parse
from pathlib import Path

RAW = Path(__file__).resolve().parent.parent / 'data' / 'raw'
DVF = '5cc1b94a634f4165e96436c1'
DEPS = ('75', '92', '93', '94')
LOYERS = {'app': 'appartement', 'app12': '1 ou 2', 'app3': '3 pi', 'mai': 'maison'}


def curl(url, *args):
    return subprocess.run(['curl', '-sSLf', '--compressed', '--retry', '5', '--retry-all-errors', '-m', '120', *args, url], capture_output=True, check=True).stdout


def api(path):
    return json.loads(curl(f'https://www.data.gouv.fr/api/1/{path}'))


def latest_sales():
    """(adresse du fichier unique, date) de la dernière livraison."""
    files = [r for r in api(f'datasets/{DVF}/')['resources'] if 'fichier unique' in r['title'].lower() and r['url'].endswith('.csv.gz')]
    best = max(files, key=lambda r: r['last_modified'])
    return best['url'], best['last_modified'][:10]


def latest_rents():
    """(année, {clé: adresse}) de la dernière carte des loyers."""
    found = api('datasets/?page_size=50&q=' + urllib.parse.quote("carte des loyers indicateurs de loyers d'annonce par commune"))['data']
    years = {}
    for d in found:
        m = re.search(r"Carte des loyers.*par commune en (\d{4})", d['title'])
        if m:
            years[int(m[1])] = d['id']
    year = max(years)
    urls = {}
    for r in api(f'datasets/{years[year]}/')['resources']:
        title = r['title'].lower()
        if not r['url'].endswith('.csv'):
            continue
        key = 'mai' if 'maison' in title else 'app12' if '1 ou 2' in title else 'app3' if '3 pi' in title else 'app'
        urls[key] = r['url']
    assert set(urls) == set(LOYERS), urls
    return year, urls


def fetch_sales(url):
    """Lit le fichier national au fil de l'eau et ne garde que Paris et la petite couronne."""
    (RAW / 'dvf').mkdir(parents=True, exist_ok=True)
    part, out = RAW / 'dvf' / 'dvf_idf.part', RAW / 'dvf' / 'dvf_idf.csv.gz'
    with subprocess.Popen(['curl', '-sSLf', '--retry', '5', url], stdout=subprocess.PIPE) as p:
        rows = csv.reader(io.TextIOWrapper(gzip.GzipFile(fileobj=p.stdout), encoding='utf-8', newline=''))
        head = next(rows)
        dep = head.index('code_departement')
        n = 0
        with gzip.open(part, 'wt', encoding='utf-8', newline='') as f:
            w = csv.writer(f, lineterminator='\n')
            w.writerow(head)
            for r in rows:
                if r[dep] in DEPS:
                    w.writerow(r)
                    n += 1
    if p.returncode or n < 100000:
        raise RuntimeError(f'Téléchargement des ventes incomplet ({n} lignes)')
    part.replace(out)
    print('Ventes : lignes gardées', n)


def fetch_rents(urls):
    (RAW / 'loyers').mkdir(parents=True, exist_ok=True)
    for key, url in urls.items():
        (RAW / 'loyers' / f'{key}.csv').write_bytes(curl(url))


def fetch_reference():
    url = ('https://opendata.paris.fr/api/explore/v2.1/catalog/datasets/logement-encadrement-des-loyers/exports/json'
           '?select=annee%2Cid_quartier%2Cpiece%2Cepoque%2Cmeuble_txt%2Cref%2Cmax%2Cmin')
    (RAW / 'loyers').mkdir(parents=True, exist_ok=True)
    (RAW / 'loyers' / 'encadrement.json').write_bytes(curl(url))


if __name__ == '__main__':
    fetch_sales(latest_sales()[0])
    fetch_rents(latest_rents()[1])
    fetch_reference()
