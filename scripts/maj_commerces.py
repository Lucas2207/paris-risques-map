"""Commerces alimentaires : télécharge l'extrait OpenStreetMap d'Île-de-France (Geofabrik, refait chaque nuit) et recalcule data/processed/commerces.json.

Pas Google Maps : ses conditions interdisent de conserver ses lieux (sauf leur identifiant) et de les montrer sur une autre carte que la sienne.
Commerces fermés (disused:shop…) non repris. À la main : python3 scripts/maj_commerces.py [--garder] (--garder : extrait déjà téléchargé).
"""
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

import osmium

from lieux import counts, publish
from zones import Zones

PBF = Path(__file__).resolve().parent.parent / 'data' / 'raw' / 'osm' / 'idf.osm.pbf'
# Deux miroirs du même extrait : Geofabrik n'est pas joignable depuis les serveurs de GitHub
URLS = ['https://download.geofabrik.de/europe/france/ile-de-france-latest.osm.pbf',
        'https://download.openstreetmap.fr/extracts/europe/france/ile_de_france-latest.osm.pbf']
KINDS = ['super', 'superette', 'boulangerie', 'boucherie', 'primeur', 'special', 'marche']
SHOPS = {'supermarket': 'super', 'wholesale': None, 'convenience': 'superette', 'grocery': 'superette', 'bakery': 'boulangerie', 'butcher': 'boucherie',
         'seafood': 'boucherie', 'greengrocer': 'primeur', 'farm': 'primeur', 'cheese': 'special', 'deli': 'special', 'frozen_food': 'special',
         'health_food': 'special', 'dairy': 'special'}
BOX = (2.13, 48.67, 2.63, 49.03)


def download():
    PBF.parent.mkdir(parents=True, exist_ok=True)
    part = PBF.with_suffix('.part')
    for url in URLS:
        if subprocess.run(['curl', '-sSLf', '--retry', '2', '--retry-all-errors', '--connect-timeout', '20', '-o', str(part), url]).returncode == 0 and part.stat().st_size > 2e8:
            print('Extrait OpenStreetMap :', url)
            part.replace(PBF)
            return
    raise SystemExit('Aucun miroir OpenStreetMap ne répond : ancien fichier gardé')


def read():
    reader = osmium.io.Reader(str(PBF))
    stamp = reader.header().get('osmosis_replication_timestamp') or datetime.now(timezone.utc).isoformat()
    reader.close()
    rows = []
    processor = osmium.FileProcessor(str(PBF)).with_locations().with_areas().with_filter(osmium.filter.KeyFilter('shop', 'amenity'))
    for o in processor:
        tags = o.tags
        kind = 'marche' if tags.get('amenity') == 'marketplace' else SHOPS.get(tags.get('shop'))
        if not kind:
            continue
        if o.is_node():
            lon, lat, ident = o.location.lon, o.location.lat, f'node/{o.id}'
        elif o.is_area():
            points = [(n.lon, n.lat) for ring in o.outer_rings() for n in ring if n.location.valid()]
            if not points:
                continue
            lon = (min(p[0] for p in points) + max(p[0] for p in points)) / 2
            lat = (min(p[1] for p in points) + max(p[1] for p in points)) / 2
            ident = f"{'way' if o.from_way() else 'relation'}/{o.orig_id()}"
        else:
            continue
        if not (BOX[0] < lon < BOX[2] and BOX[1] < lat < BOX[3]):
            continue
        if re.search(r'click ?(&|and|et) ?collect|\bdrive\b', tags.get('name') or '', re.I):  # simple point de retrait, pas un magasin
            continue
        street = ' '.join(filter(None, (tags.get('addr:housenumber') or tags.get('contact:housenumber'), tags.get('addr:street') or tags.get('contact:street'))))
        rows.append((lon, lat, kind, tags.get('name') or tags.get('brand') or '', street, tags.get('opening_hours') or '', ident))
    return stamp[:10], rows


def main():
    if '--garder' not in sys.argv:
        download()
    stamp, rows = read()
    places = Zones().locate([r[0] for r in rows], [r[1] for r in rows])
    kept = sorted(((r, z) for r, z in zip(rows, places) if z), key=lambda x: x[0][6])
    points = [[round(r[0], 5), round(r[1], 5), KINDS.index(r[2]), r[3], r[4], r[5], r[6], z[2]] for r, z in kept]
    assert sum(p[2] < 2 for p in points) > 3000, len(points)
    publish('commerces.json', {'maj': stamp, 'types': KINDS, 'points': points, **counts(KINDS, [([r[2]], z) for r, z in kept])})


if __name__ == '__main__':
    main()
