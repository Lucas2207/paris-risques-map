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

// ---- Couches de carte par zone (logement, DPE) ------------------------------------------------
// Une couche = arrondissements / communes (couleur des communes), quartiers ou IRIS (calque à part), au choix ;
// une seule couche de couleur à la fois sur la carte.
const COLOR_LAYERS = ['show-pop', 'show-crime', 'show-air', 'show-noise', 'show-housing', 'show-dpe'];
const RECOLOR_COMMUNES = ['show-pop', 'show-crime', 'show-housing', 'show-dpe']; // couches qui colorent elles-mêmes les communes
const RAMPS = {
  // De plus en plus foncé et opaque : les valeurs basses laissent voir les rues, les fortes ressortent
  purple: ['rgba(188,189,220,0.08)', 'rgba(158,154,200,0.18)', 'rgba(128,125,186,0.28)', 'rgba(106,81,163,0.37)', 'rgba(84,39,143,0.45)', 'rgba(74,20,134,0.52)', 'rgba(63,0,125,0.60)'],
  red: ['rgba(254,224,210,0.08)', 'rgba(252,187,161,0.18)', 'rgba(252,146,114,0.28)', 'rgba(251,106,74,0.37)', 'rgba(239,59,44,0.45)', 'rgba(203,24,29,0.52)', 'rgba(153,0,13,0.60)'],
  green: ['rgba(229,245,224,0.08)', 'rgba(199,233,192,0.18)', 'rgba(161,217,155,0.28)', 'rgba(116,196,118,0.37)', 'rgba(65,171,93,0.45)', 'rgba(35,139,69,0.52)', 'rgba(0,90,50,0.60)'],
};
const RAMP_BORDER = { purple: 'rgba(63,0,125,0.35)', red: 'rgba(153,0,13,0.35)', green: 'rgba(0,90,50,0.35)' };

// Fenêtre d'un IRIS : population, logement et DPE
function sectorPopup(p) {
  const commune = communes.find((c) => c.properties.NISCODE === p.commune);
  return `<b>${p.nom[lang] || p.nom.fr}</b><br>${commune ? `${communeName(commune.properties)}<br>` : ''}`
    + `${t('inhabitants')} (2022) : ${number(p.population)}<br>${t('area')} : ${number(p.superficie, 2)} km²<br>`
    + housingDetails('iris', p.code)
    + (typeof dpeDetails === 'function' ? dpeDetails('iris', p.code) : '')
    + `<div class="row">${compareButton(`s:${p.code}`)}</div>`;
}

// cfg : { box, prefix (ids des réglages : {prefix}-options, -level, -indicator), ready, keys(), label(key), text(key, v),
//         value(table, code, key) (table : communes | quartiers | iris), ramp(key), period(), tooFew }
function zoneLayer(cfg) {
  const NO_DATA = 'url(#no-data-hatch)'; // hachures définies dans index.html
  const toggleBox = checkbox(cfg.box);
  const options = document.getElementById(`${cfg.prefix}-options`);
  const levelSelect = document.getElementById(`${cfg.prefix}-level`);
  const indicatorSelect = document.getElementById(`${cfg.prefix}-indicator`);
  const others = COLOR_LAYERS.filter((id) => id !== cfg.box);
  let zones = null; // quartiers ou IRIS
  let coloredCommunes = false;
  let turn = 0; // numéro du dernier rendu demandé : un rendu dépassé s'arrête, sinon son calque resterait sur la carte

  const fillIndicators = () => {
    const current = indicatorSelect.value || cfg.keys()[0];
    indicatorSelect.innerHTML = cfg.keys().map((key) => `<option value="${key}">${cfg.label(key)}</option>`).join('');
    indicatorSelect.value = current;
  };
  const quantiles = (values, classes) => {
    const all = values.filter((v) => v !== null).sort((a, b) => a - b);
    return [...new Set(Array.from({ length: classes - 1 }, (_, i) => all[Math.floor(((i + 1) / classes) * (all.length - 1))]))];
  };
  const colorFor = (v, limits, colors) => (v === null ? NO_DATA : colors[Math.round((limits.filter((l) => v > l).length / Math.max(limits.length, 1)) * (colors.length - 1))]);
  const legend = (key, limits, colors, where, hatched) => {
    const bounds = [null, ...limits, null];
    const text = (v) => cfg.text(key, v).replace('≈ ', '');
    const entries = bounds.slice(0, -1).map((low, i) => [colorFor(i === 0 ? -Infinity : limits[i - 1] + 1e-9, limits, colors),
      low === null ? `≤ ${text(limits[0])}` : bounds[i + 1] === null ? `> ${text(low)}` : `${text(low)} – ${text(bounds[i + 1])}`]);
    if (hatched) entries.push(['var(--hatch)', cfg.tooFew()]);
    mapLegend.setTheme(`${cfg.label(key)}<br>${where}, ${cfg.period()}`, entries);
  };

  function clear() {
    if (zones) { map.removeLayer(zones); zones = null; }
    if (coloredCommunes) {
      coloredCommunes = false;
      if (!RECOLOR_COMMUNES.some((id) => id !== cfg.box && checkbox(id).checked)) { styleFor = () => COMMUNE_STYLE; refreshCommunes(); }
    }
    if (!others.some((id) => checkbox(id).checked)) mapLegend.setTheme();
  }

  async function render() {
    turn += 1;
    const mine = turn;
    options.hidden = !toggleBox.checked;
    clear();
    if (!toggleBox.checked) return;
    await cfg.ready;
    if (mine !== turn || !toggleBox.checked || !communesLayer) return;
    const key = indicatorSelect.value;
    const level = levelSelect.value;
    const colors = RAMPS[cfg.ramp(key)];
    if (level === 'communes') {
      const valueOf = (p) => cfg.value('communes', p.NISCODE, key);
      const values = communes.map((c) => valueOf(c.properties));
      const limits = quantiles(values, 5);
      styleFor = (feature) => ({ ...COMMUNE_STYLE, fillOpacity: 1, fillColor: colorFor(valueOf(feature.properties), limits, colors) });
      coloredCommunes = true;
      if (!checkbox('show-communes').checked) checkbox('show-communes').click();
      refreshCommunes();
      legend(key, limits, colors, t('perCommune'), values.includes(null));
      return;
    }
    const sectors = level === 'secteurs';
    const data = sectors ? await sectorsReady() : await quartersReady.then(() => quartersData);
    if (mine !== turn || !toggleBox.checked) return;
    const table = sectors ? 'iris' : 'quartiers';
    const valueOf = (p) => cfg.value(table, p.code, key);
    const keep = (p) => inTerritory(p) && (!selectedCommune || (sectors ? p.commune === selectedCommune : communeOfQuarter(p) === selectedCommune));
    const shown = data.features.filter((f) => keep(f.properties));
    const values = shown.map((f) => valueOf(f.properties));
    const limits = quantiles(values, colors.length);
    zones = L.geoJSON({ type: 'FeatureCollection', features: shown }, {
      pane: 'quarters',
      style: (f) => ({ color: RAMP_BORDER[cfg.ramp(key)], weight: 0.6, fillOpacity: 1, fillColor: colorFor(valueOf(f.properties), limits, colors) }),
      onEachFeature: (f, layer) => {
        const p = f.properties;
        const name = sectors ? (p.nom[lang] || p.nom.fr) : quarterName(p);
        layer.bindTooltip(() => `<b>${name}</b><br>${valueOf(p) === null ? cfg.tooFew() : `${cfg.label(key)} : ${cfg.text(key, valueOf(p))}`}`, { sticky: true });
        layer.bindPopup(() => (sectors ? sectorPopup(p) : quarterPopup(p)), { maxWidth: 360 });
      },
    }).addTo(map);
    legend(key, limits, colors, t(sectors ? 'perSector' : 'perQuarter'), values.includes(null));
  }

  toggleBox.addEventListener('change', () => {
    if (toggleBox.checked) others.forEach((id) => { const box = checkbox(id); if (box.checked) { box.checked = false; box.dispatchEvent(new Event('change', { bubbles: true })); } });
    render().catch(console.error);
  });
  others.forEach((id) => checkbox(id).addEventListener('change', (e) => {
    if (!e.target.checked || !toggleBox.checked) return;
    toggleBox.checked = false;
    options.hidden = true;
    if (zones) { map.removeLayer(zones); zones = null; }
    // Les couches qui colorent les communes le font elles-mêmes ; l'air et le bruit ont leur propre calque
    if (coloredCommunes && !RECOLOR_COMMUNES.includes(id)) { styleFor = () => COMMUNE_STYLE; refreshCommunes(); }
    coloredCommunes = false;
  }));
  [levelSelect, indicatorSelect].forEach((el) => el.addEventListener('change', () => render().catch(console.error)));
  onLanguage(() => { fillIndicators(); if (toggleBox.checked) render().catch(console.error); });
  onTerritory(() => { if (toggleBox.checked) render().catch(console.error); });
  onSelection(() => { if (toggleBox.checked && levelSelect.value !== 'communes') render().catch(console.error); });
  fillIndicators();
  Promise.resolve(cfg.ready).then(() => { toggleBox.disabled = false; }).catch(console.error);
}

zoneLayer({
  box: 'show-housing', prefix: 'housing', ready: housingReady,
  keys: () => Object.keys(HOUSING_INDICATORS), label: (key) => t(`hind_${key}`), text: housingText,
  value: (table, code, key) => housingValue(key, housingOf(table, code)),
  ramp: () => 'purple', period: () => HOUSING_YEAR, tooFew: () => t('housingTooFew'),
});
