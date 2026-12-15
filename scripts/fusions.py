"""Communes fusionnées dont certaines sources gardent l'ancien code, ramenées à la géographie de la carte (COG 2026).

Pierrefitte-sur-Seine (93059) a rejoint Saint-Denis (93066) le 1er janvier 2025. Le recensement 2022 et une partie des DPE
portent encore 93059 ; les contours IRIS ont été renumérotés 93059 01xx -> 93066 16xx (mêmes neuf IRIS, mêmes noms).
"""
COMMUNES = {'93059': '93066'}
IRIS = {f'9305901{i:02d}': f'9306616{i:02d}' for i in range(1, 10)}


def commune(code):
    return COMMUNES.get(code, code)


def iris(code):
    return IRIS.get(code, code)
