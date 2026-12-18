"""Établissements scolaires et supérieurs : points, et nombre par IRIS, quartier et commune. Télécharge et recalcule data/processed/ecoles.json.

Sources : Annuaire de l'éducation (ministère de l'Éducation nationale, mis à jour chaque jour) ; établissements supérieurs et implantations
des établissements supérieurs publics (ministère de l'Enseignement supérieur).
Un établissement = un code UAI. Sections rattachées (SEGPA, sections professionnelles d'un lycée), services administratifs et centres d'orientation écartés.
Une école primaire (maternelle + élémentaire) compte dans les deux niveaux, mais une seule fois dans le total.
"""
import json
import subprocess
import urllib.parse
from datetime import date

from lieux import counts, publish
from zones import Zones

EDU = 'https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets/fr-en-annuaire-education/exports/json'
SUP = 'https://data.enseignementsup-recherche.gouv.fr/api/explore/v2.1/catalog/datasets'
KINDS = ['mat', 'elem', 'col', 'lyc', 'sup', 'spe']


def get(url, where, minimum):
    out = subprocess.run(['curl', '-sSLf', '--compressed', '--retry', '5', '--retry-all-errors', '-m', '600', f'{url}?where={urllib.parse.quote(where)}'], capture_output=True, check=True).stdout
    rows = json.loads(out)
    assert len(rows) >= minimum, (url, len(rows))
    return rows


def schools():
    for r in get(EDU, 'code_departement in ("075","092","093","094")', 4000):
        nature, kind = r['libelle_nature'] or '', r['type_etablissement']
        if r['etat'] != 'OUVERT' or nature.startswith('SECTION'):
            continue
        if kind == 'Ecole':
            kinds = [k for k, f in (('mat', 'ecole_maternelle'), ('elem', 'ecole_elementaire')) if r[f]] or ['elem']
        elif kind in ('Collège', 'Lycée'):
            kinds = ['col' if kind == 'Collège' else 'lyc']
        elif kind in ('Médico-social', 'EREA'):
            kinds = ['spe']
        elif nature.startswith('ECOLES COMPOSEES UNIQT DE STS'):
            kinds = ['sup']
        else:
            continue
        if r['latitude']:
            yield r['identifiant_de_l_etablissement'], r['longitude'], r['latitude'], kinds, r['nom_etablissement'], r['statut_public_prive'], r['adresse_1'], r['web']


def higher():
    deps = 'dep_id in ("D075","D092","D093","D094")'
    for r in get(f'{SUP}/fr-esr-principaux-etablissements-enseignement-superieur/exports/json', deps, 40):
        c = r['coordonnees']
        if c:
            yield r['uai'], c['lon'], c['lat'], ['sup'], r['uo_lib'], 'Public' if r['secteur_d_etablissement'] == 'public' else 'Privé', r['adresse_uai'], r['url']
    for r in get(f'{SUP}/fr-esr-implantations_etablissements_d_enseignement_superieur_publics/exports/json', deps, 200):
        c = r['coordonnees']
        if c and not r['services'] and r['type_uai'] != 'SERV' and 'ommunauté' not in r['type_d_etablissement'] and 'Pôle' not in r['type_d_etablissement']:
            # bibliothèques, médecine préventive, sports, regroupements administratifs… écartés
            yield r['uai'], c['lon'], c['lat'], ['sup'], r['implantation_lib'], 'Public', r['adresse_uai'], None


def main():
    seen, rows = set(), []
    for row in [*schools(), *higher()]:
        if row[0] not in seen:
            seen.add(row[0])
            rows.append(row)
    places = Zones().locate([r[1] for r in rows], [r[2] for r in rows])
    kept = [(r, z) for r, z in zip(rows, places) if z]
    points = []
    for (uai, lon, lat, kinds, name, status, address, web), zone in kept:
        web = web if web and web.startswith('http') else None
        points.append([round(lon, 5), round(lat, 5), sum(1 << KINDS.index(k) for k in kinds), ' '.join((name or '').split()), int(status == 'Public'), address or '', web or '', uai, zone[2]])
    publish('ecoles.json', {'maj': date.today().isoformat(), 'types': KINDS, 'points': points, **counts(KINDS, [(r[3], z) for r, z in kept])})


if __name__ == '__main__':
    main()
