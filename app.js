const DATA = 'data/processed/';
const mapElement = document.getElementById('map');
const map = L.map('map', { zoomSnap: 0.25, zoomControl: false, maxZoom: 19 }).setView([48.8566, 2.3522], 12);
L.control.zoom({ position: 'bottomright' }).addTo(map);
L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map);
map.on('zoomend', () => mapElement.classList.toggle('zoomed', map.getZoom() >= 13));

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
// Remplaçable par une couche thématique (voir population.js et criminalite.js)
let styleFor = () => COMMUNE_STYLE;
const communes = [];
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

function selectCommune(code) {
  selectedCommune = code;
  map.closePopup();
  document.getElementById('commune-select').value = code || '';
  selectionListeners.forEach((listener) => listener());
  const commune = communes.find((c) => c.properties.NISCODE === code);
  if (commune) map.fitBounds(commune.layer.getBounds(), framing());
  else if (regionBounds) map.fitBounds(regionBounds, framing());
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
  return `${zone.nom[lang]}<br>${zone.adresse}<br>${t('phone')} : <a href="tel:${zone.telephone}">${zone.telephone}</a> <small>(${t('phoneNote')})</small><br>`
    + `${t('emergency')} : <a href="tel:${contacts.urgence}">${contacts.urgence}</a> · <a href="tel:${contacts.urgence_eu}">${contacts.urgence_eu}</a>`;
}

// Fenêtre d'un quartier : population, densité et superficie 2025 (Monitoring des Quartiers)
function quarterPopup(p) {
  const commune = communes.find((c) => c.properties.NISCODE === communeOfQuarter(p));
  const value = (v) => (v === null || v === undefined ? t('notShown') : number(Math.round(v)));
  const figures = `${t('inhabitants')} (2022) : ${value(p.population)}<br>${t('density')} : ${value(p.densite)}<br>`;
  return `<b>${quarterName(p)}</b><br>${commune ? `${communeName(commune.properties)}<br>` : ''}${figures}`
    + `${t('area')} : ${number(p.superficie, 2)} km²<br>`
    + `${commune ? `${policeHtml(commune.properties.POLICEZONE)}<br>` : ''}<small>${t('srcQuarters')}</small><br>`
    + `<div class="row">${compareButton(`q:${p.code}`)}`
    + `${commune ? `<button type="button" class="action" data-commune="${commune.properties.NISCODE}">${t('zoomCommune')}</button>` : ''}</div>`;
}
document.addEventListener('click', (e) => {
  const button = e.target.closest('[data-commune]');
  if (button) selectCommune(button.dataset.commune);
});

const compareButton = (id) => `<button type="button" class="action" data-compare-id="${id}">${t('addCompare')}</button>`;

function refreshCommunes() {
  if (communesLayer) communesLayer.setStyle((feature) => styleFor(feature));
}

function refreshNames() {
  communes.sort((a, b) => communeName(a.properties).localeCompare(communeName(b.properties), lang, { numeric: true }));
  // Menu déroulant des communes (la recherche par nom reste disponible dessous)
  const select = document.getElementById('commune-select');
  select.innerHTML = `<option value="">${t('chooseCommune')}</option>`
    + communes.map((c) => `<option value="${c.properties.NISCODE}">${communeName(c.properties)}</option>`).join('');
  select.value = selectedCommune || '';
  const list = document.getElementById('communes-list');
  communes.forEach((c) => {
    c.button.textContent = communeName(c.properties);
    list.appendChild(c.button.parentElement);
  });
}

// Contour de la région + voile sur l'extérieur
const WORLD = [[-85, -180], [85, -180], [85, 180], [-85, 180]];
const outerRings = (geometry) => (geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates])
  .map((p) => p[0].map(([lon, lat]) => [lat, lon]));

regionReady.then((region) => {
  regionOutline = L.geoJSON(region, { pane: 'boundaries', interactive: false, style: { color: '#1f2a37', weight: 3, fill: false } }).addTo(map);
  regionBounds = regionOutline.getBounds();
  L.polygon([WORLD, ...outerRings(region.features[0].geometry)],
    { pane: 'mask', stroke: false, fillColor: '#6b7280', fillOpacity: 0.28, interactive: false }).addTo(map);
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
      communes.push({ properties: p, layer, button });
    },
  }).addTo(map);
  refreshNames();
}).catch((error) => {
  console.error(error);
  document.getElementById('communes-list').textContent = t('loadError');
});

// Une couleur par commissariat central (16) ; deux zones voisines n'ont jamais la même couleur (coloriage calculé sur les limites)
const POLICE_COLORS = { centre: '#e69f00', '5-6': '#56b4e9', 7: '#009e73', 8: '#56b4e9', 9: '#009e73', 10: '#56b4e9', 11: '#009e73', 12: '#cc79a7',
  13: '#e69f00', 14: '#009e73', 15: '#e69f00', 16: '#cc79a7', 17: '#0072b2', 18: '#e69f00', 19: '#cc79a7', 20: '#e69f00' };
const policeColor = (code) => POLICE_COLORS[code] || '#c0392b';
const policeLayer = L.geoJSON(null, {
  pane: 'boundaries',
  onEachFeature: (feature, layer) => layer.bindTooltip(() => contacts?.zones[feature.properties.POLICEZONE]?.nom[lang] || '', { sticky: true }),
  style: (feature) => ({ color: policeColor(feature.properties.POLICEZONE), weight: 3, fillColor: policeColor(feature.properties.POLICEZONE), fillOpacity: 0.3 }),
});
getJson('zones_police.geojson').then((data) => policeLayer.addData(data)).catch(console.error);

const toggle = (layer, on) => { if (layer) (on ? layer.addTo(map) : map.removeLayer(layer)); };
checkbox('show-communes').addEventListener('change', (e) => toggle(communesLayer, e.target.checked));
checkbox('show-police').addEventListener('change', (e) => toggle(policeLayer, e.target.checked));
document.getElementById('reset').addEventListener('click', () => selectCommune(null));

const normalize = (s) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
document.getElementById('search').addEventListener('input', (e) => {
  const query = normalize(e.target.value);
  communes.forEach((c) => {
    const names = `${c.properties.NAMEFRE} ${c.properties.NAMEEN} ${c.properties.NOMOFF} ${c.properties.NUM} 750${String(c.properties.NUM).padStart(2, '0')}`;
    c.button.parentElement.hidden = !normalize(names).includes(query);
  });
});

// Couches de risques : voir risques.js (remplit riskLayers)
const riskLayers = [];

onLanguage(() => { map.closePopup(); refreshNames(); });

// Moyennes de Paris (total des 20 arrondissements ÷ population ou superficie), pour situer une zone par rapport à Paris
let regionCache;
function regionFigures() {
  if (regionCache) return regionCache;
  if (!population || !crimeData || !communes.length) return null;
  const popYear = population.annees[population.annees.length - 1];
  const people = communes.reduce((sum, c) => sum + getPopulation(c.properties.NISCODE, popYear), 0);
  const area = communes.reduce((sum, c) => sum + c.properties.AREA / 1e6, 0);
  const i = crimeData.annees.length - 1;
  const crimeYear = crimeData.annees[i];
  const rate = {};
  // Population la plus récente disponible pour l'année des faits (2023 pour 2024 et 2025, comme le SSMSI)
  const residents = communes.reduce((sum, c) => sum + getPopulation(c.properties.NISCODE, crimeYear), 0);
  Object.keys(crimeData.indicateurs).forEach((key) => {
    rate[key] = (communes.reduce((sum, c) => sum + (crimeData.communes[c.properties.NISCODE][key][i] || 0), 0) / residents) * 1000;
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
const waterLinksHtml = () => `<p><a class="action link" href="${WATER_LINKS.sante}" target="_blank" rel="noopener">${t('addressWaterLink')}</a></p>`
  + `<p><a class="action link" href="${WATER_LINKS.eauDeParis}" target="_blank" rel="noopener">${t('addressWaterLink2')}</a></p>`;
// Codes postaux : 75001 à 75020, plus 75116 pour une partie du 16e
const POSTCODES = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [String(75101 + i), `750${String(i + 1).padStart(2, '0')}${i === 15 ? ', 75116' : ''}`]));
