const DATA = 'data/processed/';
const mapElement = document.getElementById('map');
const map = L.map('map', { zoomSnap: 0.25, zoomControl: false, maxZoom: 19 }).setView([48.8566, 2.3522], 12);
L.control.zoom({ position: 'bottomright' }).addTo(map);
L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map);
map.on('zoomend', () => mapElement.classList.toggle('zoomed', map.getZoom() >= 13));

// Mobile : une fiche ouverte sur la carte (popup) s'affiche dans une section sous la carte, qui rétrécit au lieu d'être couverte
const mobileInfo = document.getElementById('mobile-info');
const mobileInfoBody = mobileInfo.querySelector('.mobile-info-body');
const isMobile = () => window.matchMedia('(max-width: 700px)').matches;
new ResizeObserver(() => map.invalidateSize({ pan: false })).observe(mapElement);
map.on('popupopen', (e) => {
  if (!isMobile()) return;
  mobileInfoBody.replaceChildren(e.popup._contentNode);
  mobileInfoBody.scrollTop = 0;
  mobileInfo.hidden = false;
  const at = e.popup.getLatLng();
  setTimeout(() => { map.invalidateSize({ pan: false }); map.panInside(at, { padding: [40, 40] }); }, 60);
});
map.on('popupclose', (e) => {
  if (!mobileInfoBody.contains(e.popup._contentNode)) return;
  mobileInfoBody.replaceChildren();
  mobileInfo.hidden = true;
});
mobileInfo.querySelector('.mobile-info-close').addEventListener('click', () => map.closePopup());

// Les limites restent sous les couches de risques
map.createPane('mask').style.zIndex = 350;
map.createPane('boundaries').style.zIndex = 390;
const highlightPane = map.createPane('highlight');
highlightPane.style.zIndex = 397;
highlightPane.style.pointerEvents = 'none';

const getJson = (file) => fetch(DATA + file).then((r) => {
  if (!r.ok) throw new Error(`${file} : ${r.status}`);
  return r.json();
});

const COMMUNE_STYLE = { color: '#34495e', weight: 1.4, fillColor: '#4a78c2', fillOpacity: 0.04 };
const HOVER_STYLE = { weight: 3, fillOpacity: 0.18 };
const checkbox = (id) => document.getElementById(id);
// Couches qui colorent des zones avec zoneLayer (logement.js)
const ZONE_LAYERS = ['show-housing', 'show-dpe', 'show-price', 'show-schools-zones', 'show-shops-zones', 'show-stations-zones', 'show-bornes-zones'];
// Lignes de légende ajoutées par d'autres fichiers : fonctions qui renvoient du HTML
const legendExtras = [];
// Remplaçable par une couche thématique (voir population.js et criminalite.js)
let styleFor = () => COMMUNE_STYLE;
// allCommunes : les 142 (20 arrondissements + 122 communes de petite couronne) ; communes : celles du territoire choisi
// (Paris seul, ou Paris et petite couronne) — toutes les moyennes et listes de la carte se calculent sur communes
const allCommunes = [];
const communes = [];
const inTerritory = (p) => petiteCouronne || (p.TERR || p.terr || 'paris') !== 'pc';
const territoryListeners = [];
const onTerritory = (listener) => territoryListeners.push(listener);
let communesLayer;
let regionBounds;
let regionOutline;
const regionReady = getJson('region.geojson');
const contactsReady = getJson('zones_police_contacts.json');
let contacts;
contactsReady.then((data) => { contacts = data; }).catch(console.error);

// Commune sélectionnée (code INS) : voir commune.js
let selectedCommune = null;
const selectionListeners = [];
document.getElementById('commune-select').addEventListener('change', (e) => selectCommune(e.target.value || null));
const onSelection = (listener) => selectionListeners.push(listener);

// Marges laissées aux encarts quand on cadre la carte
function framing() {
  if (window.innerWidth <= 700) return { padding: [15, 15] };
  return { paddingTopLeft: [330, 20], paddingBottomRight: [selectedCommune ? 360 : 20, 20] };
}

// Règle : la carte ne change d'échelle que sur demande explicite (molette, + / −, boutons « Zoomer » et « Voir… », recherche d'adresse).
// Cocher une case ou choisir un territoire ne la bouge pas ; si ce qu'on vient de choisir est hors de l'écran, elle glisse sans changer d'échelle.
function reveal(bounds, whole = false) {
  const size = map.getSize();
  const { paddingTopLeft = [0, 0], paddingBottomRight = [0, 0] } = framing();
  const free = L.bounds(paddingTopLeft, [size.x - paddingBottomRight[0], size.y - paddingBottomRight[1]]);
  if (free.max.x - free.min.x < 100) { free.min.x = 0; free.max.x = size.x; }
  const target = L.bounds(map.latLngToContainerPoint(bounds.getNorthWest()), map.latLngToContainerPoint(bounds.getSouthEast()));
  // whole : un bout visible suffit (ligne de métro) ; sinon le milieu du territoire doit se voir
  if (whole ? free.intersects(target) : free.contains(target.getCenter()) || target.contains(free)) return;
  map.panBy(target.getCenter().subtract(free.getCenter()));
}

// view : 'zoom' (bouton « Zoomer sur… »), 'all' (tout le territoire), sinon la carte garde son échelle
function selectCommune(code, view) {
  selectedCommune = code;
  map.closePopup();
  document.getElementById('commune-select').value = code || '';
  selectionListeners.forEach((listener) => listener());
  const commune = communes.find((c) => c.properties.NISCODE === code);
  if (commune && view === 'zoom') map.fitBounds(commune.layer.getBounds(), framing());
  else if (commune) reveal(commune.layer.getBounds());
  else if (view === 'all' && regionBounds) map.fitBounds(regionBounds, framing());
}

// Point dans un polygone GeoJSON (règle pair-impair)
function inGeometry([x, y], geometry) {
  const polygons = geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates];
  return polygons.some((rings) => {
    let inside = false;
    rings.forEach((ring) => {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
    });
    return inside;
  });
}

// Commune d'un quartier, d'après son point d'étiquette
const quarterCommunes = new Map();
function communeOfQuarter(p) {
  if (!quarterCommunes.has(p.code) && communes.length) {
    const found = communes.find((c) => inGeometry([p.label_lon, p.label_lat], c.layer.feature.geometry));
    quarterCommunes.set(p.code, found ? found.properties.NISCODE : null);
  }
  return quarterCommunes.get(p.code);
}

// Quartiers qui recouvrent un arrondissement, même partiellement (à Paris, les quartiers administratifs sont inclus dans leur arrondissement) :
// échantillonnage d'une grille d'environ 60 m dans la commune
const quarterOverlaps = new Map();
function quartersOverlapping(niscode) {
  if (!quarterOverlaps.has(niscode)) {
    const commune = communes.find((c) => c.properties.NISCODE === niscode);
    const codes = new Set();
    if (commune && quartersData) {
      const b = commune.layer.getBounds();
      for (let lat = b.getSouth(); lat <= b.getNorth(); lat += 0.0005) {
        for (let lon = b.getWest(); lon <= b.getEast(); lon += 0.0008) {
          if (!inGeometry([lon, lat], commune.layer.feature.geometry)) continue;
          const q = quartersData.features.find((f) => inGeometry([lon, lat], f.geometry));
          if (q) codes.add(q.properties.code);
        }
      }
      quartersData.features.forEach((f) => { if (communeOfQuarter(f.properties) === niscode) codes.add(f.properties.code); });
      quarterOverlaps.set(niscode, codes);
    }
    return codes;
  }
  return quarterOverlaps.get(niscode);
}

// Commissariat central de l'arrondissement : adresse, numéro d'accueil national (3430) et urgences (17, 112)
function policeHtml(zoneCode) {
  const zone = contacts?.zones[zoneCode];
  if (!zone) return `${t('policeZone')} ${zoneCode}`;
  const note = zone.telephone === '3430' ? ` <small>(${t('phoneNote')})</small>` : '';
  return `${zone.nom[lang]}<br>${zone.adresse}<br>${t('phone')} : <a href="tel:${zone.telephone.replace(/\s/g, '')}">${zone.telephone}</a>${note}<br>`
    + `${t('emergency')} : <a href="tel:${contacts.urgence}">${contacts.urgence}</a> · <a href="tel:${contacts.urgence_eu}">${contacts.urgence_eu}</a>`;
}

// Fenêtre d'un quartier : population, densité et superficie 2025 (Monitoring des Quartiers)
function quarterPopup(p) {
  const commune = communes.find((c) => c.properties.NISCODE === communeOfQuarter(p));
  const value = (v) => (v === null || v === undefined ? t('notShown') : number(Math.round(v)));
  const figures = `${t('inhabitants')} (2022) : ${value(p.population)}<br>${t('density')} : ${value(p.densite)}<br>`;
  return `<b>${quarterName(p)}</b><br>${commune ? `${communeName(commune.properties)}<br>` : ''}${figures}`
    + `${t('area')} : ${number(p.superficie, 2)} km²<br>`
    + `${stopsOf('quartiers', String(p.code)) ? `${stopsLine(stopsOf('quartiers', String(p.code)))}<br>` : ''}`
    + `${commune ? `${policeHtml(commune.properties.POLICEZONE)}<br>` : ''}<small>${t('srcQuarters')}</small><br>`
    + (typeof housingDetails === 'function' ? housingDetails('quartiers', p.code) : '')
    + (typeof dpeDetails === 'function' ? dpeDetails('quartiers', p.code) : '')
    + priceDetails('quartiers', p.code) + placeDetails('quartiers', p.code)
    + `<div class="row">${compareButton(`q:${p.code}`)}`
    + `${commune ? `<button type="button" class="action" data-commune="${commune.properties.NISCODE}">${t('zoomCommune')}</button>` : ''}</div>`;
}
document.addEventListener('click', (e) => {
  const button = e.target.closest('[data-commune]');
  if (button) selectCommune(button.dataset.commune, 'zoom');
});

const compareButton = (id) => `<button type="button" class="action" data-compare-id="${id}">${t('addCompare')}</button>`;

function refreshCommunes() {
  if (communesLayer) communesLayer.setStyle((feature) => styleFor(feature));
}

// Départements, pour regrouper les communes dans le menu
const DEPARTMENTS = { 75: 'Paris', 92: 'Hauts-de-Seine', 93: 'Seine-Saint-Denis', 94: 'Val-de-Marne' };
function refreshNames() {
  // Paris d'abord (arrondissements dans l'ordre), puis les communes de chaque département par ordre alphabétique
  communes.sort((a, b) => (a.properties.DEP || '75').localeCompare(b.properties.DEP || '75')
    || communeName(a.properties).localeCompare(communeName(b.properties), lang, { numeric: true }));
  // Menu déroulant des communes (la recherche par nom reste disponible dessous)
  const select = document.getElementById('commune-select');
  const option = (c) => `<option value="${c.properties.NISCODE}">${communeName(c.properties)}</option>`;
  select.innerHTML = `<option value="">${t('chooseCommune')}</option>`
    + (petiteCouronne
      ? Object.entries(DEPARTMENTS).map(([dep, name]) => `<optgroup label="${name} (${dep})">${communes.filter((c) => (c.properties.DEP || '75') === dep).map(option).join('')}</optgroup>`).join('')
      : communes.map(option).join(''));
  select.value = selectedCommune || '';
  const list = document.getElementById('communes-list');
  list.innerHTML = '';
  communes.forEach((c) => {
    c.button.textContent = communeName(c.properties);
    list.appendChild(c.button.parentElement);
  });
}

// Case « Petite couronne » : change la liste active, les contours, puis prévient les couches (onTerritory)
function applyTerritory() {
  communes.length = 0;
  allCommunes.forEach((c) => {
    const on = inTerritory(c.properties);
    if (on) communes.push(c);
    if (communesLayer) (on ? communesLayer.addLayer(c.layer) : communesLayer.removeLayer(c.layer));
  });
  refreshNames();
  refreshPolice();
}
function setTerritory(on) {
  if (on === petiteCouronne) return;
  petiteCouronne = on;
  window.localStorage.setItem('pc', on ? '1' : '0');
  const url = new URL(window.location.href);
  if (on) url.searchParams.set('pc', '1'); else url.searchParams.delete('pc');
  window.history.replaceState(null, '', url);
  regionCache = null;
  map.closePopup();
  applyTerritory();
  translatePage();
  regionReady.then(drawRegion).catch(console.error);
  if (selectedCommune && !communes.some((c) => c.properties.NISCODE === selectedCommune)) selectCommune(null);
  territoryListeners.forEach((listener) => listener());
}
checkbox('show-pc').checked = petiteCouronne;
checkbox('show-pc').addEventListener('change', (e) => setTerritory(e.target.checked));
if (petiteCouronne) translatePage();

// Contour de la région + voile sur l'extérieur
const WORLD = [[-85, -180], [85, -180], [85, 180], [-85, 180]];
const outerRings = (geometry) => (geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates])
  .map((p) => p[0].map(([lon, lat]) => [lat, lon]));

// Territoire affiché : contour et voile de Paris, ou de Paris et la petite couronne (la limite de Paris reste tracée)
let regionMask;
let parisLine;
const regionFeature = (region) => region.features.find((f) => f.properties.TERR === (petiteCouronne ? 'pc' : 'paris'));
function drawRegion(region) {
  [regionOutline, regionMask, parisLine].forEach((layer) => { if (layer) map.removeLayer(layer); });
  const feature = regionFeature(region);
  regionOutline = L.geoJSON(feature, { pane: 'boundaries', interactive: false, style: { color: '#1f2a37', weight: 3, fill: false } }).addTo(map);
  regionBounds = regionOutline.getBounds();
  regionMask = L.polygon([WORLD, ...outerRings(feature.geometry)],
    { pane: 'mask', stroke: false, fillColor: '#6b7280', fillOpacity: 0.28, interactive: false }).addTo(map);
  parisLine = petiteCouronne ? L.geoJSON(region.features[0], { pane: 'boundaries', interactive: false, style: { color: '#1f2a37', weight: 2.4, fill: false } }).addTo(map) : null;
}
regionReady.then((region) => {
  drawRegion(region);
  map.fitBounds(regionBounds, framing());
}).catch(console.error);

getJson('communes.geojson').then((data) => {
  communesLayer = L.geoJSON(data, {
    pane: 'boundaries',
    style: COMMUNE_STYLE,
    // Le clic sur le territoire donne les infos du quartier (voir population.js) ; la commune se choisit par son nom
    interactive: false,
    onEachFeature: (feature, layer) => {
      const p = feature.properties;
      const button = document.createElement('button');
      button.type = 'button';
      button.addEventListener('click', () => selectCommune(p.NISCODE));
      const item = document.createElement('li');
      item.appendChild(button);
      allCommunes.push({ properties: p, layer, button });
    },
  }).addTo(map);
  applyTerritory();
}).catch((error) => {
  console.error(error);
  document.getElementById('communes-list').textContent = t('loadError');
});

// Une couleur par commissariat central (16) ; deux zones voisines n'ont jamais la même couleur (coloriage calculé sur les limites)
const POLICE_COLORS = { centre: '#e69f00', '5-6': '#56b4e9', 7: '#009e73', 8: '#56b4e9', 9: '#009e73', 10: '#56b4e9', 11: '#009e73', 12: '#cc79a7',
  13: '#e69f00', 14: '#009e73', 15: '#e69f00', 16: '#cc79a7', 17: '#0072b2', 18: '#e69f00', 19: '#cc79a7', 20: '#e69f00' };
// Petite couronne (63 commissariats) : couleur tirée du nom, dans la même palette
const PALETTE = ['#e69f00', '#56b4e9', '#009e73', '#cc79a7', '#0072b2', '#d55e00', '#f0e442'];
const policeColor = (code) => POLICE_COLORS[code] || PALETTE[[...String(code)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 9973, 7) % PALETTE.length];
const policeLayer = L.geoJSON(null, {
  pane: 'boundaries',
  onEachFeature: (feature, layer) => layer.bindTooltip(() => contacts?.zones[feature.properties.POLICEZONE]?.nom[lang] || '', { sticky: true }),
  style: (feature) => ({ color: policeColor(feature.properties.POLICEZONE), weight: 3, fillColor: policeColor(feature.properties.POLICEZONE), fillOpacity: 0.3 }),
});
let policeData;
function refreshPolice() {
  if (!policeData) return;
  policeLayer.clearLayers();
  policeLayer.addData({ ...policeData, features: policeData.features.filter((f) => inTerritory(f.properties)) });
}
getJson('zones_police.geojson').then((data) => { policeData = data; refreshPolice(); }).catch(console.error);

const toggle = (layer, on) => { if (layer) (on ? layer.addTo(map) : map.removeLayer(layer)); };
checkbox('show-communes').addEventListener('change', (e) => toggle(communesLayer, e.target.checked));
checkbox('show-police').addEventListener('change', (e) => toggle(policeLayer, e.target.checked));
document.getElementById('reset').addEventListener('click', () => selectCommune(null, 'all'));

const normalize = (s) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
document.getElementById('search').addEventListener('input', (e) => {
  const query = normalize(e.target.value);
  communes.forEach((c) => {
    const p = c.properties;
    const names = p.NUM ? `${p.NAMEFRE} ${p.NAMEEN} ${p.NOMOFF} ${p.NUM} 750${String(p.NUM).padStart(2, '0')}` : `${p.NAMEFRE} ${(p.CP || []).join(' ')}`;
    c.button.parentElement.hidden = !normalize(names).includes(query);
  });
});

// Couches de risques : voir risques.js (remplit riskLayers)
const riskLayers = [];

onLanguage(() => { map.closePopup(); refreshNames(); });

// Moyennes de référence (Paris, ou Paris et petite couronne : total des communes ÷ population ou superficie)
const refCommunes = () => (avgPc() ? communes : communes.filter((c) => c.properties.DEP === '75'));
const averageListeners = [];
const onAverage = (listener) => averageListeners.push(listener);
function setAverage(pc) {
  averagePc = pc;
  window.localStorage.setItem('avg', pc ? 'pc' : 'paris');
  regionCache = null;
  map.closePopup();
  document.querySelectorAll('select[data-average]').forEach((el) => { el.value = pc ? 'pc' : 'paris'; });
  translatePage();
  averageListeners.forEach((listener) => listener());
}
// Choix de la moyenne : seulement quand la petite couronne est cochée
const averageSelectHtml = () => (petiteCouronne
  ? `<label class="avg-choice">${t('averageRef')} <select data-average><option value="paris"${avgPc() ? '' : ' selected'}>${t('averageParis')}</option>`
    + `<option value="pc"${avgPc() ? ' selected' : ''}>${t('averagePc')}</option></select></label>` : '');
document.addEventListener('change', (e) => { if (e.target.matches('select[data-average]')) setAverage(e.target.value === 'pc'); });
const refreshAverageBox = () => { document.getElementById('average-box').innerHTML = averageSelectHtml(); };
refreshAverageBox();
onTerritory(refreshAverageBox);
onLanguage(refreshAverageBox);

let regionCache;
function regionFigures() {
  if (regionCache) return regionCache;
  if (!population || !crimeData || !communes.length) return null;
  const ref = refCommunes();
  const popYear = population.annees[population.annees.length - 1];
  const people = ref.reduce((sum, c) => sum + getPopulation(c.properties.NISCODE, popYear), 0);
  const area = ref.reduce((sum, c) => sum + c.properties.AREA / 1e6, 0);
  const i = crimeData.annees.length - 1;
  const crimeYear = crimeData.annees[i];
  const rate = {};
  // Population la plus récente disponible pour l'année des faits (2023 pour 2024 et 2025, comme le SSMSI)
  const residents = ref.reduce((sum, c) => sum + getPopulation(c.properties.NISCODE, crimeYear), 0);
  Object.keys(crimeData.indicateurs).forEach((key) => {
    rate[key] = (ref.reduce((sum, c) => sum + (crimeData.communes[c.properties.NISCODE][key][i] || 0), 0) / residents) * 1000;
  });
  regionCache = { density: people / area, rate, crimeYear, crimeIndex: i };
  return regionCache;
}
// « ▲ +28 % · Région : 6 005 » : écart à la moyenne régionale
function vsRegion(value, reference, digits = 0) {
  if (!reference) return '';
  const gap = Math.round((value / reference - 1) * 100);
  const arrow = gap > 0 ? '▲' : gap < 0 ? '▼' : '=';
  const side = gap > 0 ? 'up' : gap < 0 ? 'down' : 'eq';
  return `<span class="vs"><span class="arrow ${side}">${arrow}</span> ${gap > 0 ? '+' : ''}${number(gap)} % · ${t('regionAvg')} : ${number(reference, digits)}</span>`;
}

// Eau du robinet : résultats officiels du contrôle sanitaire (ministère de la Santé, ARS) et page qualité d'Eau de Paris
const WATER_LINKS = {
  sante: 'https://orobnat.sante.gouv.fr/orobnat/afficherPage.do?methode=menu&usd=AEP&idRegion=11',
  eauDeParis: 'https://www.eaudeparis.fr/la-qualite-de-leau',
};
const pfasHtml = () => `<p class="sub">${t('pfasTitle')}</p><p class="note">${t('pfasText')}</p>`;
// dep : département de la commune (le lien d'Eau de Paris ne vaut que pour Paris) ; absent : texte général
const waterLinksHtml = (dep) => `<p><a class="action link" href="${WATER_LINKS.sante}" target="_blank" rel="noopener">${t('addressWaterLink')}</a></p>`
  + (!dep || dep === '75' ? `<p><a class="action link" href="${WATER_LINKS.eauDeParis}" target="_blank" rel="noopener">${t('addressWaterLink2')}</a></p>` : '');
// Texte et indication pour l'outil du ministère (département · commune) selon le département
const waterTextHtml = (dep, postcodes) => `<p class="note">${dep && dep !== '75' ? t('addressWaterTextOut') : STRINGS.addressWaterText[LANGS.indexOf(lang)]}</p>`
  + `<p class="note">${t('addressWaterHint')} : <b>${DEPARTMENTS[dep]} (${dep})</b> · <b>${postcodes}</b></p>`;
// Codes postaux : 75001 à 75020, plus 75116 pour une partie du 16e
const POSTCODES = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [String(75101 + i), `750${String(i + 1).padStart(2, '0')}${i === 15 ? ', 75116' : ''}`]));
const postcodesOf = (p) => POSTCODES[p.NISCODE] || (p.CP || []).join(', ');

// Arrêts de transport par commune et par quartier (scripts/analyse_arrets.py, réseau IDFM relevé le 6 décembre 2026).
// Métro, RER, Transilien : une station sur une limite compte des deux côtés ; les ensembles (Paris, Paris + petite couronne) sans doublon.
let stopStats = null;
const stopsReady = getJson('transport/arrets_stats.json').then((d) => { stopStats = d; return d; }).catch((e) => { console.error(e); return null; });
const STOP_KEYS = ['total', 'metro', 'rer', 'transilien', 'tram', 'bus', 'lignes'];
const stopsOf = (kind, code) => {
  const v = stopStats?.[kind]?.[code];
  return v ? Object.fromEntries(STOP_KEYS.map((k, i) => [k, v[i]])) : null;
};
const regionStops = () => stopsOf('ensembles', avgPc() ? 'pc' : 'paris');
const regionArea = () => refCommunes().reduce((sum, c) => sum + c.properties.AREA / 1e6, 0);
// Tableaux complets (CSV) : publiés avec le site, dans analyses/
const analysesUrl = (file) => `${DATA.replace('data/processed/', '')}analyses/${file}`;
// Fiche : arrêts par mode, densité au km² comparée à l'ensemble du territoire
function stopsHtml(s, km2, csvFile) {
  if (!s) return `<p class="note">${t('stopsNone')}</p>`;
  const ref = regionStops();
  const row = (label, v) => `<dt>${label}</dt><dd>${number(v)}</dd>`;
  return `<dl class="facts">${row(t('stopsAll'), s.total)}${row(t('stopsMetro'), s.metro)}${row(t('stopsRer'), s.rer)}${row(t('stopsTransilien'), s.transilien)}`
    + `${row(t('stopsTram'), s.tram)}${row(t('stopsBus'), s.bus)}${row(t('stopsLines'), s.lignes)}`
    + `<dt>${t('stopsPerKm2')}</dt><dd>${number(s.total / km2, 1)}<br>${ref ? vsRegion(s.total / km2, ref.total / regionArea(), 1) : ''}</dd></dl>`
    + `<p class="note">${t('stopsMethod')} <a href="${analysesUrl(csvFile)}" target="_blank" rel="noopener">${t('stopsCsv')}</a></p>`;
}
// Une ligne pour la fenêtre d'un quartier ou d'une adresse
const stopsLine = (s) => (s ? `${t('stopsAll')} : ${number(s.total)} (${[['metro', 'stopsMetro'], ['rer', 'stopsRer'], ['transilien', 'stopsTransilien'], ['tram', 'stopsTram'], ['bus', 'stopsBus']]
  .filter(([k]) => s[k]).map(([k, key]) => `${t(key).toLowerCase()} ${number(s[k])}`).join(', ')})` : '');
