"""Met à jour data/processed/prix.json s'il y a une nouvelle livraison : ventes (avril et octobre), loyers d'annonce et encadrement (1 fois par an)."""
import json

import build_prix
import fetch_prix
from lieux import publish


def main():
    old = json.loads(build_prix.OUT.read_text())
    url, day = fetch_prix.latest_sales()
    year, rents = fetch_prix.latest_rents()
    fetch_prix.fetch_reference()
    reference = build_prix.reference()[0]
    print('Ventes', old['ventes']['livraison'], '->', day, '· loyers', old['loyers_annee'], '->', year, '· encadrement', old['encadrement_annee'], '->', reference)
    if (day, year, reference) == (old['ventes']['livraison'], old['loyers_annee'], old['encadrement_annee']):
        print('Rien de nouveau.')
        return
    fetch_prix.fetch_sales(url)
    fetch_prix.fetch_rents(rents)
    publish('prix.json', build_prix.build(day, year), lambda d: sum(v[3] for v in d['communes'].values()))


if __name__ == '__main__':
    main()
