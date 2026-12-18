// Transports en commun (Île-de-France Mobilités) : lignes, arrêts, choix d'une ligne ; gares, aéroports et ports.
const hubs = { stations: [], airports: [], ports: [] }; // utilisé aussi par labels.js
const hubsReady = Promise.all([getJson('transport/gares.geojson'), getJson('transport/aeroports_fr.geojson'), getJson('transport/ports.geojson')])
  .then(([stations, airports, ports]) => { hubs.stations = stations.features; hubs.airports = airports.features; hubs.ports = ports.features; });
// Piste la plus longue : [longueur en m, 'dur' | 'herbe' | '', 1 si contrôlée avec l'IGN, nombre de pistes] (scripts/pistes.py)
const runwayText = (r) => (r ? `${t('runway')} : <b>${number(r[0])} m</b>${r[1] ? ` (${t(`surface_${r[1]}`)})` : ''}${r[2] ? '' : ` – ${t('toConfirm')}`}<br>` : '');
let transportLegend = () => [];

(() => {
  // Un seul jeu de données (IDFM), un réseau par mode ; chaque ligne garde sa couleur officielle
  const NETWORKS = {
    metro: { operator: 'idfm', modes: ['Metro', 'Funicular'], weight: 4, color: '#7b2d8e' },
    rer: { operator: 'idfm', modes: ['RER'], weight: 4.5, color: '#e3051c' },
    train: { operator: 'idfm', modes: ['Train'], weight: 3, color: '#6e491e' },
    tram: { operator: 'idfm', modes: ['Tram'], weight: 2.8, color: '#2a7fb8' },
    bus: { operator: 'idfm', modes: ['Bus'], weight: 1.6, color: '#d9541e' },
  };
  const OPERATORS = { idfm: 'Île-de-France Mobilités' };
  const STOP_ZOOM = 14; // arrêts affichés à partir de ce zoom quand aucune ligne n'est choisie
  map.createPane('transport').style.zIndex = 398;
  const lineGroup = L.layerGroup().addTo(map);
  const stopGroup = L.layerGroup().addTo(map);
  const hubGroup = L.layerGroup().addTo(map);
  const cache = {};
  const select = document.getElementById('line-select');
  const stopsBox = document.getElementById('show-stops');
  const load = (file) => { cache[file] = cache[file] || getJson(`transport/${file}.geojson`); return cache[file]; };
  const chosen = () => (select.value ? select.value.split('|') : null); // [opérateur, ligne]
  const enabled = () => Object.keys(NETWORKS).filter((key) => checkbox(`net-${key}`).checked);
  const networkOf = (operator, mode) => Object.keys(NETWORKS)
    .find((key) => NETWORKS[key].operator === operator && NETWORKS[key].modes.includes(mode));
  const lineLabel = (p) => `${t(`mode_${p.mode}`)} ${p.code}`;

  const stopName = (names) => names[lang] || names.fr;
  // Fenêtre d'un arrêt : toutes les lignes de la station (arrêts de même nom à moins de 250 m : quais du métro, du RER, arrêts de bus),
  // rangées par mode ; chacune est cliquable pour l'afficher seule
  const MODE_ORDER = ['Metro', 'RER', 'Train', 'Tram', 'Funicular', 'Bus'];
  const naturalCode = (a, b) => a.localeCompare(b, 'fr', { numeric: true });
  function stopPopup(operator, p, byCode) {
    const chip = (code) => {
      const info = byCode.get(code);
      const color = info ? (info.color || NETWORKS[networkOf(operator, info.mode)].color) : '#555';
      const title = info ? `${lineLabel(info)}${info.titre ? ` – ${info.titre}` : ''}` : '';
      return `<button type="button" class="line-chip" data-line="${operator}|${code}" style="border-color:${color};color:${color}" title="${title}">${info ? info.code : code}</button>`;
    };
    const codes = p.station || p.lines;
    const rows = MODE_ORDER.map((mode) => {
      const list = codes.filter((code) => byCode.get(code)?.mode === mode).sort((a, b) => naturalCode(byCode.get(a).code, byCode.get(b).code));
      return list.length ? `<div class="stop-mode"><small>${t(`mode_${mode}`)}</small><div class="chips">${list.map(chip).join(' ')}</div></div>` : '';
    }).join('');
    return `<b>${stopName(p.names)}</b><br>${t('linesAtStop')} :${rows}`
      + `<small>${t('clickLineHint')}</small>`;
  }

  async function render() {
    const single = chosen();
    const active = enabled();
    const operators = single ? [single[0]] : [...new Set(active.map((key) => NETWORKS[key].operator))];
    const data = await Promise.all(operators.map(async (op) => [op, await load(`${op}_lignes`), await load(`${op}_arrets`)]));
    lineGroup.clearLayers();
    stopGroup.clearLayers();
    let focus;
    data.forEach(([operator, lines, stops]) => {
      const shown = lines.features.filter(({ properties: p }) => (single
        ? p.line === single[1] : active.includes(networkOf(operator, p.mode))));
      const codes = new Set(shown.map((f) => f.properties.line));
      const byCode = new Map(lines.features.map((f) => [f.properties.line, f.properties]));
      const colorOf = (p) => p.color || NETWORKS[networkOf(operator, p.mode)].color;
      // Métro dessiné en dernier, au-dessus
      const order = { Bus: 0, Tram: 1, Train: 2, Funicular: 3, Metro: 3, RER: 4 };
      const layer = L.geoJSON([...shown].sort((a, b) => order[a.properties.mode] - order[b.properties.mode]), {
        pane: 'transport',
        style: ({ properties: p }) => ({ color: colorOf(p), weight: single ? 5 : NETWORKS[networkOf(operator, p.mode)].weight, opacity: 0.9 }),
        onEachFeature: ({ properties: p }, line) => line.bindPopup(() => `<b>${lineLabel(p)}</b><br>`
          + `${p.titre ? `${p.titre}<br>` : ''}`
          + `<button type="button" class="action" data-line="${operator}|${p.line}">${t('onlyThisLine')}</button>`),
      }).addTo(lineGroup);
      if (single && shown.length) focus = layer.getBounds();

      if (!stopsBox.checked || (!single && map.getZoom() < STOP_ZOOM)) return;
      const bounds = map.getBounds().pad(0.1);
      stops.features.forEach(({ geometry, properties: p }) => {
        const [lon, lat] = geometry.coordinates;
        if (!p.lines.some((code) => codes.has(code)) || (!single && !bounds.contains([lat, lon]))) return;
        L.circleMarker([lat, lon], { pane: 'transport', radius: single ? 5 : 3.5, color: '#1f2430', weight: 1.2, fillColor: '#fff', fillOpacity: 1, interactive: false })
          .addTo(stopGroup);
        // Zone de clic plus large que le point visible
        L.circleMarker([lat, lon], { pane: 'transport', radius: 11, opacity: 0, fillOpacity: 0 })
          .bindPopup(() => stopPopup(operator, p, byCode))
          .addTo(stopGroup);
      });
    });
    return focus;
  }

  function drawHubs() {
    hubGroup.clearLayers();
    if (!checkbox('show-hubs').checked) return;
    const icon = (kind, glyph, size) => L.divIcon({ className: `hub ${kind}`, iconSize: [size, size], html: `<span>${glyph}</span>` });
    const add = (feature, options, kindLabel) => {
      const [lon, lat] = feature.geometry.coordinates;
      L.marker([lat, lon], { icon: options, title: feature.properties.names[lang], zIndexOffset: 500 })
        .bindPopup(() => `<b>${feature.properties.names[lang]}</b><br>${t(kindLabel)}${feature.properties.icao ? ` (${feature.properties.icao})` : ''}${feature.properties.usage ? `<br>${feature.properties.usage[lang]}` : ''}${feature.properties.piste ? `<br>${runwayText(feature.properties.piste)}` : ''}${feature.properties.type === 'maritime' || feature.properties.type === 'intérieur' ? `<br><small>${t('portPoint')}</small>` : ''}`).addTo(hubGroup);
    };
    if (map.getZoom() >= 10.5) hubs.stations.forEach((f) => add(f, icon('station', '🚆︎', map.getZoom() >= 13 ? 20 : 15), 'station'));
    // Aéroports de toute la France : les aérodromes légers seulement à partir de l'échelle régionale
    const AIR = { civil: ['civil', 30, 'airport'], militaire: ['militaire', 26, 'militaryAirport'], 'aérodrome': ['aerodrome', 16, 'aerodrome'] };
    hubs.airports.forEach((f) => {
      const [cls, size, label] = AIR[f.properties.type];
      if (cls === 'aerodrome' && map.getZoom() < 10) return;
      add(f, icon(`airport ${cls}`, '✈︎', size), label);
    });
    hubs.ports.forEach((f) => add(f, icon(`port ${f.properties.type === 'maritime' ? 'maritime' : 'inland'}`, '⚓︎', f.properties.type === 'maritime' ? 26 : 22),
      f.properties.type === 'maritime' ? 'seaport' : 'inlandPort'));
  }

  async function fillSelect() {
    const value = select.value;
    const all = await Promise.all(Object.keys(OPERATORS).map(async (op) => [op, await load(`${op}_lignes`)]));
    // Un groupe par mode (métro, RER, Transilien, tram, bus)
    select.innerHTML = `<option value="">${t('allLines')}</option>` + all.map(([op, lines]) => Object.keys(NETWORKS).map((key) => `<optgroup label="${t(`net_${key}`)}">`
      + lines.features.filter(({ properties: p }) => NETWORKS[key].modes.includes(p.mode))
        .map(({ properties: p }) => `<option value="${op}|${p.line}">${lineLabel(p)}${p.titre && p.mode === 'Bus' ? ` – ${p.titre}` : ''}</option>`).join('')
      + '</optgroup>').join('')).join('');
    select.value = value;
  }

  const update = () => render().then(() => mapLegend.refresh()).catch(console.error);

  async function showLine(value) {
    select.value = value;
    const focus = await render();
    if (focus) map.fitBounds(focus, framing());
    mapLegend.refresh();
  }

  transportLegend = () => {
    const single = chosen();
    const keys = single ? [] : enabled();
    return [
      // Les lignes ont chacune leur couleur officielle : la légende le dit au lieu d'en montrer une seule
      ...keys.map((key) => ['transparent', `${t(`net_${key}`)} : ${t('lineColours')}`, 'multi']),
      ...(single ? [['#1f2430', t('oneLine')]] : []),
    ];
  };

  Object.keys(NETWORKS).forEach((key) => checkbox(`net-${key}`).addEventListener('change', () => { select.value = ''; update(); }));
  stopsBox.addEventListener('change', update);
  select.addEventListener('change', () => showLine(select.value).catch(console.error));
  document.addEventListener('click', (e) => {
    const button = e.target.closest('[data-line]');
    if (!button) return;
    map.closePopup();
    showLine(button.dataset.line).catch(console.error);
  }, true);
  map.on('moveend', () => { if (stopsBox.checked && !chosen() && enabled().length) update(); });
  map.on('zoomend', drawHubs);
  checkbox('show-hubs').addEventListener('change', drawHubs);
  onLanguage(() => { fillSelect(); drawHubs(); update(); });

  fillSelect().catch(console.error);
  // Première vue : la Région et les aéroports
  Promise.all([hubsReady, regionReady]).then(([, region]) => {
    drawHubs();
    const bounds = L.geoJSON(region).getBounds();
    // Première vue : Paris seul (Orly et Roissy sont à 13 et 23 km)
    setTimeout(() => { if (!selectedCommune) map.fitBounds(bounds, framing()); }, 300);
  }).catch(console.error);
  getJson('transport/info.json').then((info) => {
    const note = document.getElementById('transport-note');
    const write = () => { note.textContent = `${t('stibValidity')} ${new Date(info.traces_maj).toLocaleDateString(LOCALES[lang])}.`; };
    onLanguage(write);
    write();
  }).catch(console.error);
})();
