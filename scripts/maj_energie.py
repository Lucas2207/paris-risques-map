"""Stations-service et bornes de recharge publiques : risque local et ravitaillement. Sorties : data/processed/stations.json et bornes.json.

- Stations : prix des carburants en France, flux instantané (ministère de l'Économie ; chaque station déclare ses prix et ses ruptures).
  La carte relit ce flux en direct pour les ruptures ; ce fichier donne la liste, l'enseigne (OpenStreetMap) et le grand axe le plus proche.
- Bornes : base nationale des IRVE (data.gouv.fr, chaque jour). Accès réservé écarté. Hors de Paris et de la petite couronne : 50 kW et plus.
Emprise : environ 120 km autour de Paris, comme les grands axes.
"""
import csv
import json
import re
import subprocess
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import shape

from lieux import counts, publish
from zones import PROCESSED, Zones

RAW = Path(__file__).resolve().parent.parent / 'data' / 'raw' / 'energie'
PBF = RAW.parent / 'osm' / 'idf.osm.pbf'
S, W, N, E = 47.8, 0.8, 49.9, 4.2
FUEL = 'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/exports/json'
IRVE = 'https://www.data.gouv.fr/api/1/datasets/r/eb76d20a-8501-400e-b336-d85724de5435'  # dernière consolidation, adresse stable
AXIS_M = 1000  # « près d'un grand axe »
KX, KY = 73.2, 111.2  # km par degré à la latitude de Paris
SCALE = np.array([KX, KY])


def curl(url, out, *args):
    RAW.mkdir(parents=True, exist_ok=True)
    subprocess.run(['curl', '-sSLf', '--compressed', '--retry', '4', '--retry-all-errors', '-m', '600', '-o', str(out), *args, url], check=True)


class Axes:
    """Grand axe routier (autoroute, voie rapide, périphérique) à moins d'1 km : son numéro, sinon ''."""

    def __init__(self):
        data = json.loads((PROCESSED / 'transport' / 'axes.geojson').read_text())['features']
        roads = [f for f in data if f['properties']['genre'] == 'route' and f['properties']['ref']]
        self.refs = [f['properties']['ref'] for f in roads]
        self.lines = [shapely.transform(shape(f['geometry']), lambda c: c * SCALE) for f in roads]

    def near(self, lon, lat):
        point = shapely.Point(lon * KX, lat * KY)
        distance, ref = min((line.distance(point), ref) for line, ref in zip(self.lines, self.refs))
        return ref if distance * 1000 <= AXIS_M else ''


def brands():
    """Enseignes OpenStreetMap : le flux officiel ne les donne pas. Sans extrait téléchargé, on garde celles du fichier précédent."""
    if not PBF.exists():
        return None
    import osmium
    found = []
    for o in osmium.FileProcessor(str(PBF)).with_locations().with_filter(osmium.filter.TagFilter(('amenity', 'fuel'))):
        name = o.tags.get('brand') or o.tags.get('name') or o.tags.get('operator')
        points = [o.location] if o.is_node() else [n.location for n in o.nodes if n.location.valid()] if o.is_way() else []
        if name and points:
            found.append((sum(p.lon for p in points) / len(points) * KX, sum(p.lat for p in points) / len(points) * KY, name))
    return found


def clean(text):
    return ' '.join((text or '').split()).strip(' ,')


def stations(zones, axes):
    curl(FUEL, RAW / 'carburants.json', '-G', '--data-urlencode', f'where=in_bbox(geom,{S},{W},{N},{E})')
    rows = json.loads((RAW / 'carburants.json').read_text())
    limit = (date.today() - timedelta(days=60)).isoformat()
    path = PROCESSED / 'stations.json'
    previous = {p[8]: p[3] for p in json.loads(path.read_text())['points']} if path.exists() else {}
    known = brands()
    tree = shapely.STRtree(shapely.points([b[:2] for b in known])) if known else None
    kept = []
    for r in rows:
        # Plus aucun prix déclaré depuis 60 jours : station fermée ou abandonnée
        if not r['geom'] or max([r[k] or '' for k in r if k.endswith('_maj')]) < limit:
            continue
        lon, lat = r['geom']['lon'], r['geom']['lat']
        name = previous.get(r['id'], '')
        if tree is not None:
            i, d = tree.query_nearest(shapely.Point(lon * KX, lat * KY), return_distance=True, all_matches=False)
            if len(i) and d[0] <= 0.15:
                name = known[i[0]][2]
        kept.append((r, name, axes.near(lon, lat)))
    placed = zones.locate([r['geom']['lon'] for r, *_ in kept], [r['geom']['lat'] for r, *_ in kept])
    points, items = [], []
    for (r, name, axis), zone in sorted(zip(kept, placed), key=lambda x: x[0][0]['id']):
        kind = 'axe' if axis else 'ville'
        points.append([round(r['geom']['lon'], 5), round(r['geom']['lat'], 5), ['axe', 'ville'].index(kind), name, f"{clean(r['adresse'])}, {clean(r['ville'])}",
                       int(r['horaires_automate_24_24'] == 'Oui'), int(r['pop'] == 'A'), axis, r['id'], zone[2] if zone else ''])
        if zone:
            items.append(([kind], zone))
    print('Stations', len(rows), '->', len(points), '· sans enseigne', sum(1 for p in points if not p[3]))
    publish('stations.json', {'maj': date.today().isoformat(), 'types': ['axe', 'ville'], 'points': points, **counts(['axe', 'ville'], items)})


def power(text):
    v = float(text or 0)
    return v / 1000 if v > 1000 else v  # quelques exploitants déclarent des watts


def chargers(zones, axes):
    curl(IRVE, RAW / 'irve.csv')
    sites, seen, reserved = defaultdict(list), set(), 0
    with open(RAW / 'irve.csv', encoding='utf-8', newline='') as f:
        for r in csv.DictReader(f):
            if not r['consolidated_latitude'] or not r['consolidated_longitude']:
                continue
            lon, lat = float(r['consolidated_longitude']), float(r['consolidated_latitude'])
            if not (W < lon < E and S < lat < N) or r['id_pdc_itinerance'] in seen:
                continue
            seen.add(r['id_pdc_itinerance'])
            if 'serv' in r['condition_acces']:  # « Accès réservé »
                reserved += 1
                continue
            sites[round(lon, 4), round(lat, 4)].append(r)
    keys = sorted(sites)
    placed = zones.locate([k[0] for k in keys], [k[1] for k in keys])
    kinds = ['normale', 'rapide', 'ultra']
    points, items, plugs = [], [], defaultdict(int)
    for (lon, lat), zone in zip(keys, placed):
        rows = sites[lon, lat]
        best = round(max(power(r['puissance_nominale']) for r in rows))
        kind = 2 if best >= 150 else 1 if best >= 50 else 0
        if not zone and kind == 0:
            continue
        r = rows[0]
        ports = [label for label, field in (('T2', 'prise_type_2'), ('CCS', 'prise_type_combo_ccs'), ('CHAdeMO', 'prise_type_chademo'), ('E/F', 'prise_type_ef'))
                 if any(x[field].lower() in ('true', '1') for x in rows)]
        always = all(re.search(r'24/7|00:00-(23:5|24)', x['horaires']) for x in rows)
        points.append([lon, lat, kind, clean(r['nom_enseigne'] or r['nom_station']), clean(r['adresse_station']), len(rows), best, int(always), ' · '.join(ports), axes.near(lon, lat), zone[2] if zone else ''])
        if zone:
            items.append(([kinds[kind]], zone))
            for level, code in zip(('iris', 'quartiers', 'communes'), zone):
                if code:
                    plugs[level, code] += len(rows)
    table = counts(kinds, items)
    table['champs'].append('points')
    for level in ('iris', 'quartiers', 'communes'):
        for code, line in table[level].items():
            line.append(plugs[level, code])
    print('Points de charge', len(seen), '· accès réservé écarté', reserved, '· lieux', len(points))
    publish('bornes.json', {'maj': date.today().isoformat(), 'types': kinds, 'points': points, **table})


if __name__ == '__main__':
    both = Zones(), Axes()
    stations(*both)
    chargers(*both)
