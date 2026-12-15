"""Met à jour data/processed/dpe.json si l'ADEME a publié de nouvelles données (base renouvelée chaque semaine).

1. compare la date de la base ADEME à celle du fichier actuel (champ « maj ») : identique = rien à faire ;
2. ne télécharge que les DPE ajoutés ou modifiés depuis la dernière fois (environ 0,3 % par semaine) et les reporte dans data/raw/dpe ;
3. compare le nombre de DPE de chaque commune au total de l'ADEME : une commune qui ne tombe pas juste (DPE supprimés, par exemple)
   est retéléchargée en entier ;
4. recalcule dpe.json (build_dpe.py). Au moindre problème, l'ancien fichier est gardé et le script sort en erreur.

Tout est retéléchargé si data/raw/dpe est vide, ou une fois par mois par sécurité (une correction sans nouvelle date de modification
passerait sinon inaperçue). Lancé chaque jour par GitHub Actions dans le dépôt du site (automatisation/maj-dpe.yml).
À la main : python3 scripts/maj_dpe.py
"""
import csv
import json
import os
import shutil
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

import build_dpe
import fetch_dpe

MIN_RATIO = 0.95  # une base qui perd plus de 5 % de ses logements est suspecte : on ne publie pas
FULL_DAYS = 30    # retéléchargement complet de sécurité
MARGIN_DAYS = 14  # marge avant la dernière base connue : certains DPE y entrent avec quelques jours de retard
STATE = fetch_dpe.OUT / 'etat.json'  # {maj : base reprise, complet : jour du dernier téléchargement complet}


def output(changed):
    if os.environ.get('GITHUB_OUTPUT'):
        with open(os.environ['GITHUB_OUTPUT'], 'a') as f:
            f.write(f'change={"oui" if changed else "non"}\n')


def homes(data):
    return sum(sum(values[:7]) for values in data['communes'].values())


def read(code):
    path = fetch_dpe.OUT / f'{code}.csv'
    if not path.exists():
        return []
    with open(path, encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))


def write(code, rows):
    with open(fetch_dpe.OUT / f'{code}.csv', 'w', encoding='utf-8', newline='') as f:
        w = csv.DictWriter(f, fetch_dpe.FIELDS, lineterminator='\n')
        w.writeheader()
        w.writerows(rows)


def apply_changes(codes, since):
    changed = {r['numero_dpe']: r for r in fetch_dpe.changes(since)}
    by_code = defaultdict(list)
    for r in changed.values():
        by_code[r['code_insee_ban']].append(r)
    print(f'DPE ajoutés ou modifiés depuis le {since} : {len(changed)}')
    for code in codes:
        rows = read(code)
        kept = [r for r in rows if r['numero_dpe'] not in changed]  # ancienne version, ou adresse passée dans une autre commune
        if rows and (len(kept) < len(rows) or by_code[code]):
            write(code, kept + by_code[code])


def gaps(codes):
    with ThreadPoolExecutor(6) as pool:
        totals = list(pool.map(fetch_dpe.total, codes))
    return [(code, n, total) for code, total in zip(codes, totals) if (n := len(read(code))) != total]


def main():
    current = json.loads(build_dpe.OUT.read_text())
    latest = fetch_dpe.updated_at()
    print('Base ADEME :', latest, '· fichier actuel :', current.get('maj'))
    if latest == current.get('maj'):
        print('Rien de nouveau.')
        output(False)
        return

    codes = fetch_dpe.all_codes()
    today = date.today()
    state = json.loads(STATE.read_text()) if STATE.exists() else None
    if state and today - date.fromisoformat(state['complet']) < timedelta(days=FULL_DAYS):
        apply_changes(codes, date.fromisoformat(state['maj'][:10]) - timedelta(days=MARGIN_DAYS))
        full = state['complet']
    else:
        print('Téléchargement complet')
        shutil.rmtree(fetch_dpe.OUT, ignore_errors=True)
        fetch_dpe.OUT.mkdir(parents=True)
        fetch_dpe.fetch_all(codes)
        full = today.isoformat()
    wrong = gaps(codes)
    if wrong:
        print(f'{len(wrong)} communes à reprendre en entier (commune, lignes, attendu) : {wrong}')
        for code, _, _ in wrong:
            (fetch_dpe.OUT / f'{code}.csv').unlink(missing_ok=True)
        fetch_dpe.fetch_all([code for code, _, _ in wrong])
        wrong = gaps([code for code, _, _ in wrong])
    if wrong:
        raise SystemExit(f'Téléchargement incomplet : {wrong}')
    if fetch_dpe.updated_at() != latest:
        raise SystemExit('La base a changé pendant le téléchargement : nouvel essai au prochain passage.')

    new = build_dpe.build(latest)
    before, after = homes(current), homes(new)
    print(f'Logements : {before} -> {after}')
    if after < before * MIN_RATIO or len(new['communes']) < len(current['communes']):
        raise SystemExit('Trop de logements ou de communes en moins : ancien fichier gardé.')
    build_dpe.save(new)
    STATE.write_text(json.dumps({'maj': latest, 'complet': full}))
    output(True)


if __name__ == '__main__':
    main()
