// Écoles, commerces alimentaires, stations-service et bornes de recharge : points sur la carte (filtrés par type), nombre par arrondissement / commune, quartier ou IRIS, fiches, comparateur.
// Données : scripts/maj_ecoles.py, maj_commerces.py et maj_energie.py (mises à jour automatiquement chaque semaine, chaque mois pour les commerces).
const placesPane = map.createPane('places');
placesPane.style.zIndex = 398;
placesPane.style.pointerEvents = 'none'; // les clics sont cherchés ci-dessous (point le plus proche), les zones dessous restent cliquables
const placeSets = {};

// Habitants d'une zone, pour les nombres pour 10 000 habitants
const zonePeople = (() => {
  const cache = {};
  return (table, code) => {
    if (table === 'communes') return population ? getPopulation(String(code), population.annees[population.annees.length - 1]) : null;
    const data = table === 'iris' ? sectorsData : quartersData;
    if (!data) return null;
    cache[table] = cache[table] || new Map(data.features.map((f) => [String(f.properties.code), f.properties.population]));
    return cache[table].get(String(code)) ?? null;
  };
})();
const PEOPLE_MIN = 500; // zone moins peuplée : pas de nombre par habitant

// cfg : { id ('schools' | 'shops'), file, colors : { type: couleur }, shown : types affichés au départ, core : types du nombre par habitant, ramp, bits (un lieu a plusieurs types), popup(point),
//         extra : autre nombre par zone, wide : montrer aussi les lieux hors du territoire, ring(point) : couleur du contour,
//         size : rayon des points au zoom 11 (2 par défaut) }
function placeSet(cfg) {
  const box = checkbox(`show-${cfg.id}`);
  const filters = document.getElementById(`${cfg.id}-filters`);
  const renderer = L.canvas({ padding: 0.3, pane: 'places' });
  const kinds = Object.keys(cfg.colors);
  const on = new Set(cfg.shown);
  const key = (kind) => `${cfg.id}_${kind}`;
  let data = null;
  let layer = null;
  let visible = [];
  const ready = getJson(cfg.file).then((json) => { data = json; return json; });
  const typesOf = (p) => (cfg.bits ? data.types.filter((_, i) => p[2] & (1 << i)) : [data.types[p[2]]]);

  function counts(table, code) {
    if (!data) return null;
    const v = data[table][String(code)];
    return Object.fromEntries(data.champs.map((name, i) => [name, v ? v[i] : 0]));
  }
  // Quartier, IRIS, arrondissement ou commune ; « ref » : somme des communes de référence
  function refCounts() {
    if (!data) return null;
    const sum = Object.fromEntries(data.champs.map((name) => [name, 0]));
    refCommunes().forEach((c) => Object.entries(counts('communes', c.properties.NISCODE)).forEach(([k, v]) => { sum[k] += v; }));
    return sum;
  }
  const refPeople = () => refCommunes().reduce((s, c) => s + zonePeople('communes', c.properties.NISCODE), 0);
  // Nombre de lieux « core » : pour les écoles, le total (un lieu compte une fois même avec plusieurs niveaux)
  const core = (c) => (cfg.core ? cfg.core.reduce((s, k) => s + c[k], 0) : c.total);
  const rate = (table, code) => {
    const people = zonePeople(table, code);
    return people >= PEOPLE_MIN ? (core(counts(table, code)) / people) * 10000 : null;
  };

  function draw() {
    if (layer) { map.removeLayer(layer); layer = null; }
    visible = [];
    if (!box.checked || !data) { mapLegend.refresh(); return; }
    const inside = new Set(communes.map((c) => c.properties.NISCODE));
    const radius = Math.max(cfg.size ? 3 : 2, Math.min(7, (cfg.size || 2) + (map.getZoom() - 11) * 0.9));
    visible = data.points.filter((p) => (inside.has(p[p.length - 1]) || (cfg.wide && !p[p.length - 1])) && typesOf(p).some((k) => on.has(k)));
    layer = L.layerGroup(visible.map((p) => L.circleMarker([p[1], p[0]], { renderer, interactive: false, radius, color: cfg.ring?.(p) || '#fff', weight: cfg.ring?.(p) ? 3 : radius > 3 ? 1 : 0.5,
      fillColor: cfg.colors[typesOf(p).find((k) => on.has(k))], fillOpacity: 0.95 }))).addTo(map);
    mapLegend.refresh();
  }
  function fillFilters() {
    filters.innerHTML = kinds.map((k) => `<button type="button" class="chip" data-kind="${k}" aria-pressed="${on.has(k)}"><i style="background:${cfg.colors[k]}"></i>${t(key(k))}</button>`).join('');
    const updated = document.getElementById(`${cfg.id}-updated`);
    if (data) updated.textContent = `${t(cfg.monthly ? 'placesUpdatedMonthly' : 'placesUpdated')} ${new Date(`${data.maj}T12:00`).toLocaleDateString(LOCALES[lang], { day: 'numeric', month: 'long', year: 'numeric' })}.`;
  }
  filters.addEventListener('click', (e) => {
    const button = e.target.closest('[data-kind]');
    if (!button) return;
    const { kind } = button.dataset;
    if (on.has(kind)) on.delete(kind); else on.add(kind);
    fillFilters();
    if (!box.checked) { box.checked = true; box.dispatchEvent(new Event('change', { bubbles: true })); } else draw();
  });
  box.addEventListener('change', () => ready.then(draw).catch(console.error));
  map.on('zoomend', () => { if (box.checked && data) draw(); });
  onTerritory(() => { if (box.checked) ready.then(draw); });
  onLanguage(fillFilters);
  ready.then(fillFilters).catch(console.error);
  fillFilters();
  legendExtras.push(() => (box.checked ? kinds.filter((k) => on.has(k)).map((k) => `<div><i class="swatch dot" style="background:${cfg.colors[k]}"></i><span>${t(key(k))}</span></div>`).join('') : ''));

  // Tableau des fiches et fenêtres
  function html(table, code) {
    const c = counts(table, code);
    if (!c) return '';
    const ref = refCounts();
    const r = rate(table, code);
    const lines = kinds.map((k) => `<dt><i class="dot-key" style="background:${cfg.colors[k]}"></i>${t(key(k))}</dt><dd>${number(c[k])}</dd>`).join('');
    return `<dl class="facts"><dt><b>${t(`${cfg.id}All`)}</b></dt><dd>${number(c.total)}</dd>${lines}${cfg.extra ? `<dt>${t(key(cfg.extra))}</dt><dd>${number(c[cfg.extra])}</dd>` : ''}`
      + `<dt>${t(`${cfg.id}Rate`)}</dt><dd>${r === null ? '—' : `${number(r, 1)}<br>${vsRegion(r, (core(ref) / refPeople()) * 10000, 1)}`}</dd></dl>`
      + `<p class="note">${t(`${cfg.id}Note`)}</p>`;
  }
  const api = {
    redraw: draw, columns: cfg.extra ? [...kinds, cfg.extra] : kinds,
    ready, counts, refCounts, rate, html, kinds, label: (k) => t(key(k)), refRate: () => (data ? (core(refCounts()) / refPeople()) * 10000 : null),
    data: () => data,
    details: (table, code) => (data ? `<details class="housing-box"><summary>${t(cfg.id)} (${number(counts(table, code).total)})</summary>${html(table, code)}</details>` : ''),
    nearest(point, max) {
      if (!box.checked) return null;
      let best = null;
      let distance = max;
      const bounds = map.getBounds();
      visible.forEach((p) => {
        if (!bounds.contains([p[1], p[0]])) return;
        const d = map.latLngToContainerPoint([p[1], p[0]]).distanceTo(point);
        if (d <= distance) { best = p; distance = d; }
      });
      return best && { point: best, distance, name: best[3] || typesOf(best).map((k) => t(key(k))).join(', '), html: () => cfg.popup(best, typesOf(best).map((k) => t(key(k))).join(', ')) };
    },
  };
  placeSets[cfg.id] = api;

  // Nombre par zone
  const keys = ['total', ...kinds, ...(cfg.extra ? [cfg.extra] : []), 'rate'];
  const inhabited = (table, code) => (zonePeople(table, code) || 0) >= PEOPLE_MIN;
  zoneLayer({
    box: `show-${cfg.id}-zones`, prefix: `${cfg.id}-zones`,
    ready: Promise.all([ready, populationReady, quartersReady]),
    keys: () => keys, label: (k) => (k === 'total' ? t(`${cfg.id}All`) : k === 'rate' ? t(`${cfg.id}Rate`) : t(key(k))),
    text: (k, v) => (v === null ? '—' : number(v, k === 'rate' ? 1 : 0)),
    value: (table, code, k) => (k === 'rate' ? rate(table, code) : counts(table, code)[k]),
    ramp: () => cfg.ramp, period: () => new Date(`${data.maj}T12:00`).toLocaleDateString(LOCALES[lang], { month: 'long', year: 'numeric' }),
    gap: (table, code) => (inhabited(table, code) ? 'few' : 'empty'), gapLabel: () => t('peopleTooFew'), gapText: () => t('peopleTooFew'),
  });
  return api;
}

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

placeSet({
  id: 'schools', file: 'ecoles.json', bits: true, ramp: 'blue',
  colors: { mat: '#f59e0b', elem: '#e11d48', col: '#7c3aed', lyc: '#1d4ed8', sup: '#0f766e', spe: '#64748b' },
  shown: ['mat', 'elem', 'col', 'lyc', 'sup', 'spe'],
  popup: ([, , , name, isPublic, address, web, uai], types) => `<b>${escapeHtml(name)}</b><br>${types} · ${t(isPublic ? 'schoolPublic' : 'schoolPrivate')}<br>${escapeHtml(address)}`
    + `${web ? `<br><a href="${escapeHtml(web)}" target="_blank" rel="noopener">${t('website')}</a>` : ''}<br><small>UAI ${escapeHtml(uai)}</small>`,
});
placeSet({
  id: 'shops', file: 'commerces.json', monthly: true, core: ['super', 'superette'], ramp: 'orange',
  colors: { super: '#b91c1c', superette: '#f97316', boulangerie: '#ca8a04', boucherie: '#be185d', primeur: '#16a34a', special: '#7c3aed', marche: '#0891b2' },
  shown: ['super', 'superette'],
  popup: ([, , , name, address, hours, osm], types) => `<b>${escapeHtml(name || types)}</b><br>${types}${address ? `<br>${escapeHtml(address)}` : ''}${hours ? `<br>${t('openingHours')} : ${escapeHtml(hours)}` : ''}`
    + `<br><small><a href="https://www.openstreetmap.org/${osm}" target="_blank" rel="noopener">OpenStreetMap</a></small>`,
});
// Stations-service : ruptures et prix lus en direct dans le flux de l'État quand la couche est ouverte (le fichier du site ne sert que de liste)
const FUELS = ['Gazole', 'E10', 'SP95', 'SP98', 'E85', 'GPLc'];
const fuelLive = { data: null, at: 0, failed: false };
const fuelState = (p) => {
  const live = fuelLive.data?.get(p[8]);
  if (!live) return null;
  const out = (live.carburants_rupture_temporaire || '').split(';').filter(Boolean);
  const sold = live.carburants_disponibles || [];
  const petrol = ['E10', 'SP95', 'SP98'];
  // Rupture signalée sur la carte : plus de gazole, ou plus aucune essence (un seul type d'essence manquant ne bloque personne)
  return { live, out, sold, short: out.includes('Gazole') || (petrol.some((f) => out.includes(f)) && !petrol.some((f) => sold.includes(f))) };
};
placeSet({
  id: 'stations', file: 'stations.json', ramp: 'red', wide: true, size: 4.5,
  colors: { axe: '#166534', ville: '#65a30d' }, shown: ['axe', 'ville'],
  ring: (p) => (fuelState(p)?.short ? '#dc2626' : null),
  popup: (p) => {
    const [, , , name, address, always, motorway, axis] = p;
    const state = fuelState(p);
    const price = (f) => state.live[`${f.toLowerCase()}_prix`];
    return `<b>${escapeHtml(name || t('stationsOne'))}</b><br>${escapeHtml(address)}<br>${motorway ? `${t('stationsMotorway')}<br>` : ''}${axis ? `${t('nearAxis')} : <b>${escapeHtml(axis)}</b><br>` : ''}${t(always ? 'stationsAlways' : 'stationsHours')}`
      + (state ? `<table class="series"><tr>${FUELS.filter((f) => state.sold.includes(f)).map((f) => `<th>${f}</th>`).join('')}</tr><tr>${FUELS.filter((f) => state.sold.includes(f)).map((f) => `<td>${price(f) ? `${number(price(f), 3)} €` : '—'}</td>`).join('')}</tr></table>`
        + `${state.out.length ? `<b class="fuel-out">${t('stationsOut')} : ${state.out.join(', ')}</b><br>` : ''}` : `<br><small>${t('stationsNoLive')}</small>`);
  },
});
placeSet({
  id: 'bornes', file: 'bornes.json', ramp: 'green', wide: true, size: 2.8, extra: 'points',
  colors: { normale: '#0ea5e9', rapide: '#2563eb', ultra: '#4c1d95' }, shown: ['normale', 'rapide', 'ultra'],
  popup: ([, , , name, address, plugs, kw, always, ports, axis], types) => `<b>${escapeHtml(name)}</b><br>${escapeHtml(address)}<br>${types}<br>${t('bornesPlugs')} : ${number(plugs)}${kw ? ` · ${t('bornesMax')} ${number(kw)} kW` : ''}`
    + `${ports ? `<br>${escapeHtml(ports)}` : ''}${axis ? `<br>${t('nearAxis')} : <b>${escapeHtml(axis)}</b>` : ''}${always ? `<br>${t('bornesAlways')}` : ''}`,
});
(() => {
  const box = checkbox('show-stations');
  const status = document.getElementById('stations-live');
  const URL_LIVE = 'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/exports/json';
  const write = () => {
    if (!box.checked) { status.textContent = ''; return; }
    if (fuelLive.failed) { status.textContent = t('stationsNoLive'); return; }
    if (!fuelLive.data) { status.textContent = t('stationsLoading'); return; }
    const short = placeSets.stations.data().points.filter((p) => fuelState(p)?.short).length;
    status.textContent = t('stationsLive').replace('{h}', new Date(fuelLive.at).toLocaleTimeString(LOCALES[lang], { hour: '2-digit', minute: '2-digit' })).replace('{n}', number(short));
  };
  async function refresh() {
    write();
    if (!box.checked || Date.now() - fuelLive.at < 600000) return;
    try {
      const params = new URLSearchParams({ where: 'in_bbox(geom,47.8,0.8,49.9,4.2)', select: `id,carburants_disponibles,carburants_rupture_temporaire,${FUELS.map((f) => `${f.toLowerCase()}_prix`).join(',')}` });
      const response = await fetch(`${URL_LIVE}?${params}`);
      if (!response.ok) throw new Error(`carburants : ${response.status}`);
      fuelLive.data = new Map((await response.json()).map((r) => [r.id, r]));
      fuelLive.at = Date.now();
      fuelLive.failed = false;
    } catch (error) { console.error(error); fuelLive.failed = !fuelLive.data; }
    await placeSets.stations.ready;
    placeSets.stations.redraw();
    write();
  }
  box.addEventListener('change', refresh);
  onLanguage(write);
  legendExtras.push(() => (box.checked && fuelLive.data ? `<div><i class="swatch dot" style="background:transparent;border:3px solid #dc2626"></i><span>${t('stationsShort')}</span></div>` : ''));
  // Zone indicative de 75 m autour des stations du territoire (vapeurs de benzène)
  const zoneBox = checkbox('stations-zone');
  let zone = null;
  async function drawZone() {
    if (zone) { map.removeLayer(zone); zone = null; }
    if (zoneBox.checked) {
      const { points } = await placeSets.stations.ready;
      if (zone || !zoneBox.checked) return;
      const inside = new Set(communes.map((c) => c.properties.NISCODE));
      zone = L.layerGroup(points.filter((p) => inside.has(p[p.length - 1])).map((p) => L.circle([p[1], p[0]], { pane: 'riskAreas', radius: 75, color: '#ea580c', weight: 1.2, fillColor: '#ea580c', fillOpacity: 0.25, interactive: false }))).addTo(map);
    }
    mapLegend.refresh();
  }
  zoneBox.addEventListener('change', () => drawZone().catch(console.error));
  onTerritory(() => drawZone().catch(console.error));
  legendExtras.push(() => (zoneBox.checked ? `<div><i class="swatch fill" style="background:rgba(234,88,12,.35)"></i><span>${t('stationsZone')}</span></div>` : ''));
})();
const placeDetails = (table, code) => Object.values(placeSets).map((set) => set.details(table, code)).join('');

// Survol et clic : point le plus proche, avant les zones placées dessous
(() => {
  const container = map.getContainer();
  const closest = (e, max) => {
    const point = map.mouseEventToContainerPoint(e);
    return Object.values(placeSets).map((s) => s.nearest(point, max)).filter(Boolean).sort((a, b) => a.distance - b.distance)[0];
  };
  // Un nom de lieu (étiquette) garde son clic, sauf si on vise précisément un point placé dessous
  const onLabel = (e) => Boolean(e.target.closest('.map-label'));
  const onMap = (e) => onLabel(e) || !e.target.closest('.leaflet-control, .leaflet-popup, .leaflet-marker-icon');
  let tip = null;
  let waiting = false;
  const hide = () => { if (tip) { map.removeLayer(tip); tip = null; } container.classList.remove('on-place'); };
  container.addEventListener('mousemove', (e) => {
    if (waiting) return;
    waiting = true;
    requestAnimationFrame(() => {
      waiting = false;
      const found = onMap(e) ? closest(e, onLabel(e) ? 4 : 7) : null;
      if (!found) { hide(); return; }
      container.classList.add('on-place');
      const at = [found.point[1], found.point[0]];
      if (tip && tip.getLatLng().equals(at)) return;
      hide();
      container.classList.add('on-place');
      tip = L.tooltip({ direction: 'top', offset: [0, -6] }).setLatLng(at).setContent(escapeHtml(found.name)).addTo(map);
    });
  });
  container.addEventListener('mouseleave', hide);
  Object.keys(placeSets).map((id) => `show-${id}`).forEach((id) => checkbox(id).addEventListener('change', hide));
  container.addEventListener('click', (e) => {
    if (!onMap(e) || map.dragging.moved()) return;
    const found = closest(e, (isMobile() ? 16 : 8) / (onLabel(e) ? 2 : 1));
    if (!found) return;
    e.stopPropagation();
    hide();
    L.popup({ maxWidth: 300 }).setLatLng([found.point[1], found.point[0]]).setContent(found.html()).openOn(map);
  }, true);
})();
