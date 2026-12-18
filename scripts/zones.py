"""Rattachement d'un point (longitude, latitude) à son IRIS, son quartier administratif et sa commune (contours de la carte)."""
import json
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import shape

PROCESSED = Path(__file__).resolve().parent.parent / 'data' / 'processed'


class Zones:
    def __init__(self):
        features = json.loads((PROCESSED / 'secteurs.geojson').read_text())['features']
        self.codes = [f['properties']['code'] for f in features]
        self.commune_of = [f['properties']['commune'] for f in features]
        self.tree = shapely.STRtree([shape(f['geometry']) for f in features])

    def locate(self, lons, lats):
        """[(iris, quartier ou None, commune) ou None] : None hors de Paris et de la petite couronne."""
        points = shapely.points(np.array(lons, float), np.array(lats, float))
        found = [None] * len(points)
        for i, z in zip(*self.tree.query(points, predicate='intersects')):
            if found[i] is None:
                code, commune = self.codes[z], self.commune_of[z]
                found[i] = (code, str(int(code[5:7])) if commune.startswith('751') else None, commune)
        return found


def save(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(path.name, ':', path.stat().st_size // 1024, 'Ko')
