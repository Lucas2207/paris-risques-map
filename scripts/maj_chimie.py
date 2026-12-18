"""Sites chimiques à risque notable et sols pollués : télécharge (API Géorisques) et recalcule data/processed/risques/chimie.geojson et sols.geojson.

Un site est gardé s'il est en exploitation et si au moins une de ses activités chimiques dépasse le seuil d'enregistrement ou d'autorisation
(les deux régimes que la loi réserve aux dangers notables), ou s'il est classé Seveso. Écartés : régime de simple déclaration (pressings de quartier,
petites cuves), laveries à l'eau, climatisation (1185), tours de refroidissement, entrepôts, déchets non dangereux.
Sols pollués : secteurs d'information sur les sols (SIS), pollution reconnue par arrêté préfectoral, souvent d'anciens ateliers, pressings, garages.
"""
import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date

import fetch_icpe
from fetch_icpe import API, codes, get
from lieux import publish
from zones import Zones

# Famille de danger -> numéros de rubrique de la nomenclature des installations classées
FAMILIES = {
    'toxique': r'41[1-5]\d|47(09|10|11|15|16|22|23|24|26|27|28|29|3[0-35-9]|4[0-9])|1630|4001',
    'inflammable': r'42\d\d|43\d\d|44\d\d|47(14|18|19|20|21|25|34)|1413|1414|1434|1435|1450|1436',
    'solvant': r'2345|2564|2565|2567|2562|1978|2940|3260|3670|2950',
    'chimie': r'34\d\d|2640|2630|2660',
    'dechet': r'2718|2770|2790|2792|2793|2795|2797|3510|3550|3520',
    'milieu': r'4510|4511',
}


def families(site):
    found = {}
    for x in site['rubriques'] or []:
        if x.get('regimeAutoriseAlinea') not in ('Autorisation', 'Enregistrement'):
            continue
        number = x.get('numeroRubrique') or ''
        for family, pattern in FAMILIES.items():
            # 3520 : incinération ; seulement les déchets dangereux
            if re.fullmatch(pattern, number) and not (number == '3520' and 'non dangereux' in (x.get('nature') or '')):
                found.setdefault(family, set()).add(number)
    return found


def chemical(sites):
    seen = set()
    for s in sites:
        if s['codeAIOT'] in seen or not (s['etatActivite'] or '').startswith('En exploitation') or not s['latitude']:
            continue
        seen.add(s['codeAIOT'])
        found = families(s)
        seveso = {'Seveso seuil haut': 'haut', 'Seveso seuil bas': 'bas'}.get(s['statutSeveso'])
        if found or seveso:
            yield s, found, seveso


def polluted(code):
    rows, page = [], 1
    while True:
        d = get(f'{API}/ssp?code_insee={code}&page={page}&page_size=100')
        block = d['conclusions_sis']
        rows += block['data'] or []
        if page >= (block.get('total_pages') or 0):
            assert len(rows) == block['results'], (code, len(rows), block['results'])
            return rows
        page += 1


def feature(lon, lat, **p):
    return {'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [round(lon, 5), round(lat, 5)]}, 'properties': p}


def main():
    fetch_icpe.main()
    raw = json.loads((fetch_icpe.RAW / 'icpe.json').read_text())
    zones, today = Zones(), date.today().isoformat()
    kept = list(chemical([s for rows in raw.values() for s in rows]))
    placed = zones.locate([s['longitude'] for s, *_ in kept], [s['latitude'] for s, *_ in kept])
    features = [feature(s['longitude'], s['latitude'], nom=s['raisonSociale'].strip(), adresse=' '.join(filter(None, (s['adresse1'], s['adresse2'], s['codePostal'], s['commune']))),
                        regime=s['regime'], seveso=seveso, ied=bool(s['ied']), familles=sorted(found), rubriques=sorted(set().union(*found.values())) if found else [],
                        ref=s['codeAIOT'], commune=z[2]) for (s, found, seveso), z in zip(kept, placed) if z]
    print('Sites :', len(features), '· hors contours', sum(1 for z in placed if not z))
    size = lambda d: len(d['features'])
    publish('risques/chimie.geojson', {'type': 'FeatureCollection', 'maj': today, 'features': features}, size)

    with ThreadPoolExecutor(4) as pool:
        rows = {r['identifiant_ssp']: r for rows in pool.map(polluted, codes()) for r in rows}
    from shapely.geometry import mapping, shape
    out = []
    for r in rows.values():
        if not r['geom']:
            continue
        g = shape(r['geom'])
        point = g.representative_point()
        zone = zones.locate([point.x], [point.y])[0]
        if zone:
            geometry = json.loads(json.dumps(mapping(g.simplify(0.00001))), parse_float=lambda x: round(float(x), 5))
            out.append({'type': 'Feature', 'geometry': geometry, 'properties': {'nom': r['nom'], 'adresse': r['adresse'] or r['adresse_lieudit'] or '',
                        'surface': round(float(r['superficie'] or 0)), 'fiche': r['fiche_risque'], 'id': r['id_sis'], 'commune': zone[2], 'lon': round(point.x, 5), 'lat': round(point.y, 5)}})
    publish('risques/sols.geojson', {'type': 'FeatureCollection', 'maj': today, 'features': out}, size)


if __name__ == '__main__':
    main()
