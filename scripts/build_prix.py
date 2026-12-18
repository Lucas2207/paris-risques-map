"""Prix au m² (achat et location) par IRIS, quartier administratif et arrondissement / commune. Sortie : data/processed/prix.json.

Achat (DVF) : ventes d'un seul logement (appartement ou maison) existant, sans local d'activité dans la même vente.
  Prix au m² = valeur foncière / surface bâtie ; ventes hors de 1 000 à 40 000 €/m² écartées (cessions familiales, erreurs).
  Médiane des 24 derniers mois publiés, et des 24 mois précédents pour l'évolution. Commune : code INSEE de la vente ; IRIS et quartier : position de la parcelle.
Location : loyer d'annonce estimé par l'ANIL (charges comprises) pour les communes et arrondissements ;
  loyer de référence de l'encadrement (hors charges) pour les quartiers de Paris, moyenné selon le parc de logements du quartier
  (nombre de pièces × époque de construction, recensement de l'INSEE).
"""
import csv
import gzip
import json
from collections import defaultdict
from datetime import date
from statistics import median, quantiles

import fusions
from fetch_prix import RAW
from zones import PROCESSED, Zones, save

OUT = PROCESSED / 'prix.json'
FIELDS = ['app', 'app_q1', 'app_q3', 'app_n', 'app_prec', 'app_prec_n', 'mai', 'mai_n']
EPOCHS = {'Avant 1946': ('a1919', 'a1945'), '1946-1970': ('a1970',), '1971-1990': ('a1990',), 'Apres 1990': ('a2005', 'a2019')}
MIN_SALES = 10


def sales():
    groups = defaultdict(list)
    with gzip.open(RAW / 'dvf' / 'dvf_idf.csv.gz', 'rt', encoding='utf-8', newline='') as f:
        for r in csv.DictReader(f):
            if r['nature_mutation'] == 'Vente' and r['code_departement'] in ('75', '92', '93', '94'):
                groups[r['id_mutation'], r['date_mutation']].append(r)
    for rows in groups.values():
        # Une ligne par nature de terrain : le même bien revient plusieurs fois
        goods = {(r['id_parcelle'], r['type_local'], r['surface_reelle_bati'], r['nombre_pieces_principales'], r['lot1_numero'], r['lot2_numero'], r['numero_disposition']): r
                 for r in rows if r['type_local']}
        homes = [r for r in goods.values() if r['type_local'] in ('Appartement', 'Maison')]
        if len(homes) != 1 or any(r['type_local'].startswith('Local') for r in goods.values()):
            continue
        r = homes[0]
        if not r['valeur_fonciere'] or not r['surface_reelle_bati'] or float(r['surface_reelle_bati']) < 9:
            continue
        price = float(r['valeur_fonciere']) / float(r['surface_reelle_bati'])
        if 1000 <= price <= 40000:
            yield r, price


def months_before(day, n):
    m = day.year * 12 + day.month - 1 - n
    return date(m // 12, m % 12 + 1, 1)


def rents():
    out = {}
    for key in ('app', 'app12', 'app3', 'mai'):
        with open(RAW / 'loyers' / f'{key}.csv', encoding='latin1', newline='') as f:
            for r in csv.DictReader(f, delimiter=';'):
                code = r['INSEE_C'].zfill(5)
                if code[:2] in ('75', '92', '93', '94') and code not in fusions.COMMUNES:
                    v = lambda k: round(float(r[k].replace(',', '.')), 1)
                    out.setdefault(code, {})[key] = [v('loypredm2'), v('lwr.IPm2'), v('upr.IPm2'), int(r['nbobs_com']), int(r['TYPPRED'] == 'commune')]
    return out


def reference():
    rows = json.loads((RAW / 'loyers' / 'encadrement.json').read_text())
    year = max(r['annee'] for r in rows)
    housing = json.loads((PROCESSED / 'logement.json').read_text())
    table = defaultdict(dict)
    for r in rows:
        if r['annee'] == year:
            table[str(r['id_quartier'])][r['meuble_txt'], int(r['piece']), r['epoque']] = (r['ref'], r['min'], r['max'])
    out = {}
    for code, grid in table.items():
        h = dict(zip(housing['champs'], housing['quartiers'][code]))
        assert len(grid) == 32, (code, len(grid))
        line = {}
        for furnished, key in (('non meublé', 'vide'), ('meublé', 'meuble')):
            total = [0, 0, 0]
            weight = 0
            by_room = {p: [0, 0] for p in (1, 2, 3, 4)}
            for p in (1, 2, 3, 4):
                rooms = h[f'p{p}'] + (h['p5'] if p == 4 else 0)
                for epoch, cols in EPOCHS.items():
                    w = rooms * sum(h[c] for c in cols)
                    for i, v in enumerate(grid[furnished, p, epoch]):
                        total[i] += v * w
                    by_room[p][0] += grid[furnished, p, epoch][0] * sum(h[c] for c in cols)
                    by_room[p][1] += sum(h[c] for c in cols)
                    weight += w
            line[key] = [round(x / weight, 1) for x in total]
            line[f'{key}_pieces'] = [round(a / b, 1) for a, b in by_room.values()]
        out[code] = line
    assert len(out) == 80
    return int(year), out


def build(sales_date, rent_year):
    data = list(sales())
    last = max(date.fromisoformat(r['date_mutation']) for r, _ in data)
    end = months_before(last, -1)  # premier jour du mois qui suit la dernière vente
    start, before = months_before(end, 24), months_before(end, 48)
    zones = Zones()
    placed = zones.locate([float(r['longitude'] or 0) for r, _ in data], [float(r['latitude'] or 0) for r, _ in data])
    buckets = {level: defaultdict(lambda: defaultdict(list)) for level in ('iris', 'quartiers', 'communes', 'ensembles')}
    years = {level: defaultdict(lambda: defaultdict(list)) for level in ('quartiers', 'communes', 'ensembles')}
    lost = 0
    for (r, price), where in zip(data, placed):
        day = date.fromisoformat(r['date_mutation'])
        commune = fusions.commune(r['code_commune'])
        keys = {'communes': [commune], 'ensembles': ['pc'] + (['paris'] if commune.startswith('75') else [])}
        if where and where[2] == commune:
            keys['iris'] = [where[0]]
            if where[1]:
                keys['quartiers'] = [where[1]]
        else:
            lost += 1
        kind = 'app' if r['type_local'] == 'Appartement' else 'mai'
        period = kind if day >= start else f'{kind}_prec' if day >= before else None
        for level, codes in keys.items():
            for code in codes:
                if period:
                    buckets[level][code][period].append(price)
                if kind == 'app' and level in years:
                    years[level][code][day.year].append(price)

    def line(b):
        app, prev, houses = b['app'], b['app_prec'], b['mai']
        ok = len(app) >= MIN_SALES
        q = quantiles(app, n=4) if ok else [None] * 3
        rnd = lambda v: None if v is None else round(v)
        return [rnd(median(app)) if ok else None, rnd(q[0]), rnd(q[2]), len(app), rnd(median(prev)) if len(prev) >= MIN_SALES else None, len(prev),
                rnd(median(houses)) if len(houses) >= MIN_SALES else None, len(houses)]

    all_years = sorted({y for v in years['ensembles'].values() for y in v})
    ref_year, ref = reference()
    result = {
        'ventes': {'livraison': sales_date, 'debut': start.isoformat(), 'fin': last.isoformat(), 'avant': before.isoformat()},
        'loyers_annee': rent_year, 'encadrement_annee': ref_year, 'min': MIN_SALES, 'champs': FIELDS,
        **{level: {k: line(v) for k, v in sorted(buckets[level].items())} for level in buckets},
        'annees': all_years,
        'series': {level: {k: [round(median(v[y])) if len(v[y]) >= MIN_SALES else None for y in all_years] for k, v in sorted(years[level].items())} for level in years},
        'loyers': rents(), 'encadrement': ref}
    n = sum(v[3] for v in result['communes'].values())
    print(f'Ventes gardées {len(data)} · hors IRIS ou commune différente {lost} · {start} → {last} · appartements sur 24 mois {n}')
    print('Paris', result['ensembles']['paris'], '· série', dict(zip(all_years, result['series']['ensembles']['paris'])))
    print('IRIS avec médiane', sum(1 for v in result['iris'].values() if v[0]), '/', len(zones.codes), '· communes', len(result['communes']), '· loyers', len(result['loyers']))
    return result


if __name__ == '__main__':
    from fetch_prix import latest_rents, latest_sales
    save(OUT, build(latest_sales()[1], latest_rents()[0]))
