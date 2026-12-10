// Logement (INSEE, recensement 2022, base infracommunale) : par arrondissement / commune, quartier administratif ou IRIS.
// Sert à la couche de carte, aux fiches (arrondissement, commune, quartier, IRIS) et au comparateur.
let housingData;
const housingReady = getJson('logement.json').then((json) => { housingData = json; return json; });
const HOUSING_YEAR = 2022;

// Valeurs d'un territoire : { log, rp, maison, … } (noms courts de scripts/build_logement.py) ; null si absent
function housingOf(level, code) {
  const values = housingData?.[level]?.[String(code)];
  if (!values) return null;
  return Object.fromEntries(housingData.champs.map((name, i) => [name, values[i]]));
}
// Moyenne de référence : somme des arrondissements (et des communes si « Paris + petite couronne »)
function housingRef() {
  if (!housingData) return null;
  const sum = {};
  refCommunes().forEach((c) => {
    const h = housingOf('communes', c.properties.NISCODE);
    if (h) Object.entries(h).forEach(([k, v]) => { sum[k] = (sum[k] || 0) + v; });
  });
  return Object.keys(sum).length ? sum : null;
}

// Surface moyenne estimée à partir des tranches de l'INSEE (milieu de chaque tranche, 140 m² pour « 120 m² ou plus »)
const SURFACE_MID = { s30: 25, s40: 35, s60: 50, s80: 70, s100: 90, s120: 110, s120p: 140 };
const share = (part, whole) => (whole > 0 ? (part / whole) * 100 : null);
const HOUSING_INDICATORS = {
  social: { value: (h) => share(h.hlm, h.rp), pct: true },
  owners: { value: (h) => share(h.prop, h.rp), pct: true },
  privateRent: { value: (h) => share(h.loc - h.hlm, h.rp), pct: true },
  houses: { value: (h) => share(h.maison, h.log), pct: true },
  rooms: { value: (h) => (h.rp > 0 ? h.pieces / h.rp : null), digits: 1 },
  big: { value: (h) => share(h.p4 + h.p5, h.rp), pct: true },
  oneRoom: { value: (h) => share(h.p1, h.rp), pct: true },
  surface: {
    value: (h) => {
      const n = Object.keys(SURFACE_MID).reduce((s, k) => s + h[k], 0);
      return n > 0 ? Object.entries(SURFACE_MID).reduce((s, [k, mid]) => s + h[k] * mid, 0) / n : null;
    },
    digits: 0,
  },
  small: { value: (h) => share(h.s30 + h.s40, h.rp), pct: true },
  vacant: { value: (h) => share(h.vac, h.log), pct: true },
  secondary: { value: (h) => share(h.rsec, h.log), pct: true },
  old: { value: (h) => share(h.a1919 + h.a1945, h.achtot), pct: true },
  recent: { value: (h) => share(h.a2005 + h.a2019, h.achtot), pct: true },
  garage: { value: (h) => share(h.garage, h.rp), pct: true },
};
// Trop peu de résidences principales (IRIS d'activité, bois, gares) : pas de pourcentage affiché sur la carte
const HOUSING_MIN_RP = 50;
const housingValue = (key, h) => (h && h.rp >= HOUSING_MIN_RP ? HOUSING_INDICATORS[key].value(h) : null);
const housingText = (key, v) => {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  const ind = HOUSING_INDICATORS[key];
  if (ind.pct) return `${number(v, v < 10 ? 1 : 0)} %`;
  return key === 'surface' ? `≈ ${number(v, 0)} m²` : number(v, ind.digits);
};

// Tableau des fiches : nombre, part et part de la moyenne de référence
function housingHtml(h, ref) {
  if (!h) return `<p class="note">${t('housingNone')}</p>`;
  const pct = (part, whole) => (whole > 0 ? `${number((part / whole) * 100, (part / whole) * 100 < 10 ? 1 : 0)} %` : '—');
  const row = (label, part, whole, refPart, refWhole) => `<tr><th scope="row">${label}</th><td>${number(Math.round(part))}</td><td>${pct(part, whole)}</td>`
    + `<td class="ref">${ref ? pct(refPart, refWhole) : ''}</td></tr>`;
  const block = (title, lines, wholeKey) => `<tr class="group"><th colspan="4">${title}</th></tr>`
    + lines.map(([label, fn]) => row(label, fn(h), h[wholeKey], ref ? fn(ref) : 0, ref ? ref[wholeKey] : 0)).join('');
  const k = (key) => (x) => x[key];
  const surfaceLine = ref ? ` · ${t('regionAvg')} : ${housingText('surface', HOUSING_INDICATORS.surface.value(ref))}` : '';
  const roomsLine = ref ? ` · ${t('regionAvg')} : ${housingText('rooms', HOUSING_INDICATORS.rooms.value(ref))}` : '';
  return `<table class="housing"><tr><th></th><th>${t('housingCount')}</th><th>%</th><th class="ref">${ref ? t('regionAvg') : ''}</th></tr>`
    + `<tr><th scope="row"><b>${t('housingAll')}</b></th><td><b>${number(h.log)}</b></td><td></td><td class="ref"></td></tr>`
    + block(t('housingStock'), [[t('housingMain'), k('rp')], [t('housingSecondary'), k('rsec')], [t('housingVacant'), k('vac')]], 'log')
    + block(t('housingType'), [[t('housingFlats'), k('appart')], [t('housingHouses'), k('maison')]], 'log')
    + block(t('housingTenure'), [[t('housingOwners'), k('prop')], [t('housingPrivateRent'), (x) => x.loc - x.hlm], [t('housingSocialRent'), k('hlm')], [t('housingFree'), k('grat')]], 'rp')
    + block(t('housingRooms'), [['1', k('p1')], ['2', k('p2')], ['3', k('p3')], ['4', k('p4')], [t('housingRooms5'), k('p5')]], 'rp')
    + block(t('housingSurface'), [[t('housingS30'), k('s30')], ['30 – 40 m²', k('s40')], ['40 – 60 m²', k('s60')], ['60 – 80 m²', k('s80')], ['80 – 100 m²', k('s100')], ['100 – 120 m²', k('s120')], [t('housingS120'), k('s120p')]], 'rp')
    + block(t('housingBuilt'), [[t('housingB1919'), k('a1919')], ['1919 – 1945', k('a1945')], ['1946 – 1970', k('a1970')], ['1971 – 1990', k('a1990')], ['1991 – 2005', k('a2005')], ['2006 – 2019', k('a2019')]], 'achtot')
    + block(t('housingOther'), [[t('housingGarage'), k('garage')]], 'rp')
    + '</table>'
    + `<p>${t('housingAvgRooms')} : <b>${housingText('rooms', HOUSING_INDICATORS.rooms.value(h))}</b>${roomsLine}<br>`
    + `${t('housingAvgSurface')} : <b>${housingText('surface', HOUSING_INDICATORS.surface.value(h))}</b>${surfaceLine}</p>`
    + `<p class="note">${t('housingNote')}</p><p class="note">${t('srcHousing')}</p>`;
}

// Bloc repliable pour les fenêtres de quartier et d'IRIS
const housingDetails = (level, code) => (housingData && housingOf(level, code)
  ? `<details class="housing-box"><summary>${t('housing')} (${HOUSING_YEAR})</summary>${housingHtml(housingOf(level, code), housingRef())}</details>` : '');

// ---- Couche de carte -------------------------------------------------------------------------
(() => {
  // Violet de plus en plus foncé et opaque : les valeurs basses laissent voir les rues, les fortes ressortent
  const COLORS = ['rgba(188,189,220,0.08)', 'rgba(158,154,200,0.18)', 'rgba(128,125,186,0.28)', 'rgba(106,81,163,0.37)',
    'rgba(84,39,143,0.45)', 'rgba(74,20,134,0.52)', 'rgba(63,0,125,0.60)'];
  const NO_DATA = 'rgba(156,163,175,0.30)';
  const toggleBox = checkbox('show-housing');
  const options = document.getElementById('housing-options');
  const levelSelect = document.getElementById('housing-level');
  const indicatorSelect = document.getElementById('housing-indicator');
  const OTHERS = ['show-pop', 'show-crime', 'show-air', 'show-noise'];
  let zones = null; // quartiers ou IRIS
  let coloredCommunes = false;

  const fillIndicators = () => {
    const current = indicatorSelect.value || 'social';
    indicatorSelect.innerHTML = Object.keys(HOUSING_INDICATORS).map((key) => `<option value="${key}">${t(`hind_${key}`)}</option>`).join('');
    indicatorSelect.value = current;
  };

  const quantiles = (values, classes) => {
    const all = values.filter((v) => v !== null).sort((a, b) => a - b);
    return [...new Set(Array.from({ length: classes - 1 }, (_, i) => all[Math.floor(((i + 1) / classes) * (all.length - 1))]))];
  };
  const colorFor = (v, limits) => (v === null ? NO_DATA : COLORS[Math.round((limits.filter((l) => v > l).length / limits.length) * (COLORS.length - 1))]);
  const legend = (key, limits, where) => {
    const bounds = [null, ...limits, null];
    const text = (v) => housingText(key, v).replace('≈ ', '');
    const entries = bounds.slice(0, -1).map((low, i) => [colorFor(i === 0 ? -Infinity : limits[i - 1] + 1e-9, limits),
      low === null ? `≤ ${text(limits[0])}` : bounds[i + 1] === null ? `> ${text(low)}` : `${text(low)} – ${text(bounds[i + 1])}`]);
    entries.push([NO_DATA, t('housingTooFew')]);
    mapLegend.setTheme(`${t(`hind_${key}`)}<br>${where}, ${HOUSING_YEAR}`, entries);
  };

  function clear() {
    if (zones) { map.removeLayer(zones); zones = null; }
    if (coloredCommunes) {
      coloredCommunes = false;
      if (!OTHERS.slice(0, 2).some((id) => checkbox(id).checked)) { styleFor = () => COMMUNE_STYLE; refreshCommunes(); }
    }
    if (!OTHERS.some((id) => checkbox(id).checked)) mapLegend.setTheme();
  }

  async function render() {
    options.hidden = !toggleBox.checked;
    clear();
    if (!toggleBox.checked) return;
    await housingReady;
    if (!toggleBox.checked || !communesLayer) return;
    const key = indicatorSelect.value;
    const level = levelSelect.value;
    if (level === 'communes') {
      const valueOf = (p) => housingValue(key, housingOf('communes', p.NISCODE));
      const limits = quantiles(communes.map((c) => valueOf(c.properties)), 5);
      styleFor = (feature) => ({ ...COMMUNE_STYLE, fillOpacity: 1, fillColor: colorFor(valueOf(feature.properties), limits) });
      coloredCommunes = true;
      if (!checkbox('show-communes').checked) checkbox('show-communes').click();
      refreshCommunes();
      legend(key, limits, t('perCommune'));
      return;
    }
    const sectors = level === 'secteurs';
    const data = sectors ? await sectorsReady() : await quartersReady.then(() => quartersData);
    if (!toggleBox.checked || levelSelect.value !== level || indicatorSelect.value !== key) return;
    const table = sectors ? 'iris' : 'quartiers';
    const valueOf = (p) => housingValue(key, housingOf(table, p.code));
    const keep = (p) => inTerritory(p) && (!selectedCommune || (sectors ? p.commune === selectedCommune : communeOfQuarter(p) === selectedCommune));
    const shown = data.features.filter((f) => keep(f.properties));
    const limits = quantiles(shown.map((f) => valueOf(f.properties)), COLORS.length);
    zones = L.geoJSON({ type: 'FeatureCollection', features: shown }, {
      pane: 'quarters',
      style: (f) => ({ color: 'rgba(63,0,125,0.35)', weight: 0.6, fillOpacity: 1, fillColor: colorFor(valueOf(f.properties), limits) }),
      onEachFeature: (f, layer) => {
        const p = f.properties;
        const name = sectors ? (p.nom[lang] || p.nom.fr) : quarterName(p);
        layer.bindTooltip(() => `<b>${name}</b><br>${t(`hind_${key}`)} : ${housingText(key, valueOf(p))}`, { sticky: true });
        layer.bindPopup(() => (sectors ? sectorPopup(p) : quarterPopup(p)), { maxWidth: 360 });
      },
    }).addTo(map);
    legend(key, limits, t(sectors ? 'perSector' : 'perQuarter'));
  }

  // Fenêtre d'un IRIS : population et logement
  function sectorPopup(p) {
    const commune = communes.find((c) => c.properties.NISCODE === p.commune);
    return `<b>${p.nom[lang] || p.nom.fr}</b><br>${commune ? `${communeName(commune.properties)}<br>` : ''}`
      + `${t('inhabitants')} (2022) : ${number(p.population)}<br>${t('area')} : ${number(p.superficie, 2)} km²<br>`
      + housingDetails('iris', p.code)
      + `<div class="row">${compareButton(`s:${p.code}`)}</div>`;
  }

  toggleBox.addEventListener('change', () => {
    // Une seule couche de couleur à la fois
    if (toggleBox.checked) OTHERS.forEach((id) => { const box = checkbox(id); if (box.checked) { box.checked = false; box.dispatchEvent(new Event('change', { bubbles: true })); } });
    render().catch(console.error);
  });
  OTHERS.forEach((id) => checkbox(id).addEventListener('change', (e) => {
    if (!e.target.checked || !toggleBox.checked) return;
    toggleBox.checked = false;
    options.hidden = true;
    if (zones) { map.removeLayer(zones); zones = null; }
    // Population et criminalité recolorent elles-mêmes les communes ; l'air et le bruit ont leur propre calque
    if (coloredCommunes && (id === 'show-air' || id === 'show-noise')) { styleFor = () => COMMUNE_STYLE; refreshCommunes(); }
    coloredCommunes = false;
  }));
  [levelSelect, indicatorSelect].forEach((el) => el.addEventListener('change', () => render().catch(console.error)));
  onLanguage(() => { fillIndicators(); if (toggleBox.checked) render().catch(console.error); });
  onTerritory(() => { if (toggleBox.checked) render().catch(console.error); });
  onSelection(() => { if (toggleBox.checked && levelSelect.value !== 'communes') render().catch(console.error); });
  fillIndicators();
  housingReady.then(() => { toggleBox.disabled = false; }).catch(console.error);
})();
