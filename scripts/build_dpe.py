"""DPE des logements existants par IRIS, quartier administratif et arrondissement / commune.

Entrées (data/raw/, non versionné) :
  dpe/{code INSEE}.csv     ADEME, DPE logements existants depuis juillet 2021 (scripts/fetch_dpe.py)
Contours IRIS : data/processed/secteurs.geojson (build_base.py).

Règles :
  - un DPE remplacé par un DPE plus récent (numero_dpe_remplace) est retiré ;
  - les DPE d'immeuble entier sont retirés (on compte des logements) ;
  - un même logement (adresse BAN, complément d'adresse, étage, surface) ne compte qu'une fois : le DPE le plus récent ;
  - IRIS et quartier : position de l'adresse (point dans le contour) ; commune : code INSEE de l'adresse.
Sortie : data/processed/dpe.json, champs = nombre de logements par étiquette énergie (A-G), par étiquette climat (A-G),
somme et nombre des consommations (kWh d'énergie primaire / m² / an, bornées à 1 000).
"""
import csv
import json
from collections import defaultdict
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import shape

import fusions

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / 'data' / 'raw'
OUT = ROOT / 'data' / 'processed' / 'dpe.json'
LABELS = 'ABCDEFG'
FIELDS = [f'e{l}' for l in LABELS] + [f'g{l}' for l in LABELS] + ['conso_sum', 'conso_n']


def load():
    rows = []
    for path in sorted((RAW / 'dpe').glob('*.csv')):
        with open(path, encoding='utf-8-sig', newline='') as f:
            rows.extend(csv.DictReader(f))
    return rows


def build(maj):
    rows = load()
    replaced = {r['numero_dpe_remplace'] for r in rows if r['numero_dpe_remplace']}
    kept = {}
    dropped = defaultdict(int)
    for r in rows:
        if r['numero_dpe'] in replaced:
            dropped['remplacés'] += 1
            continue
        if r['type_batiment'] == 'immeuble':
            dropped['immeubles'] += 1
            continue
        if r['etiquette_dpe'] not in LABELS:
            dropped['sans étiquette'] += 1
            continue
        surface = r['surface_habitable_logement']
        key = (r['identifiant_ban'], r['complement_adresse_logement'].strip().lower(), r['numero_etage_appartement'],
               round(float(surface)) if surface else '') if r['identifiant_ban'] else r['numero_dpe']
        if key in kept and kept[key]['date_etablissement_dpe'] >= r['date_etablissement_dpe']:
            dropped['doublons'] += 1
            continue
        if key in kept:
            dropped['doublons'] += 1
        kept[key] = r
    dpe = list(kept.values())
    dates = sorted(r['date_etablissement_dpe'] for r in dpe)
    print(f'{len(rows)} DPE lus · {len(dpe)} logements gardés · retirés : {dict(dropped)} · {dates[0]} → {dates[-1]}')

    # IRIS de chaque DPE : point dans le contour
    iris = json.loads((OUT.parent / 'secteurs.geojson').read_text())['features']
    shapes = [shape(f['geometry']) for f in iris]
    codes = [f['properties']['code'] for f in iris]
    tree = shapely.STRtree(shapes)
    coords = [(float(r['_geopoint'].split(',')[1]), float(r['_geopoint'].split(',')[0])) if r['_geopoint'] else (np.nan, np.nan) for r in dpe]
    points = shapely.points(coords)
    pt_idx, poly_idx = tree.query(points, predicate='within')
    where = {}
    for p, g in zip(pt_idx, poly_idx):
        where.setdefault(int(p), codes[g])
    print('DPE placés dans un IRIS :', len(where), '/', len(dpe))

    tables = {'iris': defaultdict(lambda: [0] * len(FIELDS)), 'quartiers': defaultdict(lambda: [0] * len(FIELDS)), 'communes': defaultdict(lambda: [0] * len(FIELDS))}

    def add(values, r):
        values[LABELS.index(r['etiquette_dpe'])] += 1
        if r['etiquette_ges'] in LABELS:
            values[7 + LABELS.index(r['etiquette_ges'])] += 1
        if r['conso_5_usages_par_m2_ep']:
            values[14] += min(float(r['conso_5_usages_par_m2_ep']), 1000)
            values[15] += 1

    for i, r in enumerate(dpe):
        add(tables['communes'][fusions.commune(r['code_insee_ban'])], r)
        code = where.get(i)
        if code:
            add(tables['iris'][code], r)
            if code.startswith('751'):
                add(tables['quartiers'][str(int(code[5:7]))], r)
    out = {k: {code: [round(v) for v in values] for code, values in sorted(t.items())} for k, t in tables.items()}
    paris = [v for c, v in out['communes'].items() if c.startswith('751')]
    n = sum(sum(v[:7]) for v in paris)
    print(f"Paris : {n} logements diagnostiqués · F+G {sum(v[5] + v[6] for v in paris) / n:.1%}")
    return {
        'source': 'ADEME, DPE logements existants (depuis juillet 2021)',
        'url': 'https://data.ademe.fr/datasets/meg-83tjwtg8dyz4vv7h1dqe', 'maj': maj,
        'debut': dates[0], 'fin': dates[-1], 'champs': FIELDS, **out}


def save(data):
    OUT.write_text(json.dumps(data, separators=(',', ':')))
    print(f'{OUT.name} : {OUT.stat().st_size // 1024} Ko')


if __name__ == '__main__':
    # Sans date connue : maj_dpe.py refera une mise à jour complète
    save(build(None))
