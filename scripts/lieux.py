"""Commun aux écoles et aux commerces : nombre de lieux par zone, et écriture du fichier seulement si le contenu a changé."""
import json
import os
from collections import defaultdict

from zones import PROCESSED, save

MIN_RATIO = 0.9  # plus de 10 % de lieux en moins d'un coup : suspect, on garde l'ancien fichier


def counts(kinds, items):
    """items : [(liste de types, (iris, quartier, commune))]. Champs : total, puis un nombre par type."""
    tables = {level: defaultdict(lambda: [0] * (len(kinds) + 1)) for level in ('iris', 'quartiers', 'communes')}
    for own, zone in items:
        for level, code in zip(('iris', 'quartiers', 'communes'), zone):
            if code:
                tables[level][code][0] += 1
                for k in own:
                    tables[level][code][1 + kinds.index(k)] += 1
    return {'champs': ['total', *kinds], **{level: dict(sorted(t.items())) for level, t in tables.items()}}


def output(changed):
    if changed and os.environ.get('GITHUB_OUTPUT'):
        with open(os.environ['GITHUB_OUTPUT'], 'a') as f:
            f.write('change=oui\n')


def publish(name, data, size=lambda d: len(d['points'])):
    """Écrit data/processed/<name>, sauf si c'est le même contenu vérifié le même jour."""
    path = PROCESSED / name
    old = json.loads(path.read_text()) if path.exists() else None
    if old is not None:
        if size(data) < size(old) * MIN_RATIO:
            raise SystemExit(f'{name} : {size(old)} -> {size(data)}, ancien fichier gardé')
        if json.loads(json.dumps(data)) == old:
            print(name, ': rien de nouveau')
            return False
    save(path, data)
    print(name, ':', size(old) if old else 0, '->', size(data))
    output(True)
    return True
