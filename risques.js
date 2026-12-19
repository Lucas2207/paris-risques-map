// Risques naturels et géologiques (crues de la Seine, carrières, gypse, séismes) et industriels (Seveso, PPRT, canalisations, électricité, eau, nucléaire).
// Données : data/processed/risques/ (voir scripts/build_risques.py).
let riskLegend = () => '';
const riskApi = {};

(() => {
  const FRANCE = L.latLngBounds([41.3, -5.2], [51.1, 9.6]);
  const AROUND = L.latLngBounds([47.8, 0.8], [49.9, 4.2]); // emprise des couches OpenStreetMap et des canalisations (~120 km)
  // Scénarios du TRI : fréquent (10-30 ans), moyen (100-300 ans), extrême (~1 000 ans) ; mêmes clés que la carte de Bruxelles
  const FLOOD = { 25: ['#08519c', 'T_freq'], 100: ['#3182bd', 'T_moy'], 1000: ['#9ecae1', 'T_ext'] };
  const UNDERGROUND = { carriere: ['#8c510a', 'quarries'], gypse: ['#bf812d', 'gypsum'] };
  const PIPES = { gaz: '#1b9e77', hydrocarbures: '#7570b3', chimie: '#d95f02' };
  const LEVEL = { haut: '#c0392b', bas: '#f59e0b', inconnu: '#7f8c8d' };
  // Périmètre du plan particulier d'intervention (PPI) : rayon publié par Géorisques
  const NUC = { ppi: { color: '#c2410c', weight: 1.4, dashArray: '6 5', fillColor: '#f97316', fillOpacity: 0.15 } };
  // Sites chimiques : famille de danger principale (la première trouvée dans cet ordre donne la couleur)
  const CHEM = { toxique: '#7e22ce', chimie: '#be185d', solvant: '#0f766e', inflammable: '#ea580c', dechet: '#78350f', milieu: '#2563eb' };
  const chemKind = (p) => Object.keys(CHEM).find((k) => p.familles.includes(k)) || 'toxique';
  const SOIL = '#a16207';
  const FUEL = '#dc2626';
  const VOLT = (kv) => (kv >= 380 ? '#5b21b6' : kv >= 220 ? '#8b5cf6' : '#c4b5fd');
  // Couches nationales (cadrage sur la France) et régionales (cadrage sur ~120 km autour de Paris)
  const NATIONAL = ['chk-seveso', 'chk-seveso-zones', 'chk-nuclear', 'chk-nuclear-zones'];
  const REGIONAL = ['chk-power', 'chk-subs', 'chk-lines', 'chk-water', 'chk-pipelines'];
  const WIDE = [...NATIONAL, ...REGIONAL, 'chk-quake', 'show-air', 'axes-road', 'axes-rail', 'axes-air', 'show-stations', 'show-bornes'];
  // [identifiant de case, groupe, clé du libellé]
  const DEFS = [
    ['chk-flood25', 'naturalRisks', 'flood25'], ['chk-flood100', 'naturalRisks', 'flood100'], ['chk-flood1000', 'naturalRisks', 'flood1000'],
    ['chk-quarries', 'naturalRisks', 'quarries'], ['chk-gypsum', 'naturalRisks', 'gypsum'],
    ['chk-quake', 'naturalRisks', 'quake'],
    ['chk-seveso', 'industrialRisks', 'seveso'], ['chk-seveso-zones', 'industrialRisks', 'sevesoZones'], ['chk-pipelines', 'industrialRisks', 'pipelines'],
    ['chk-chemical', 'industrialRisks', 'chemical'], ['chk-soil', 'industrialRisks', 'soil'], ['chk-fuel', 'industrialRisks', 'fuelRisk'],
    ['chk-power', 'industrialRisks', 'power'], ['chk-subs', 'industrialRisks', 'subs'], ['chk-lines', 'industrialRisks', 'lines'], ['chk-water', 'industrialRisks', 'waterSites'],
    ['chk-nuclear', 'industrialRisks', 'nuclear'], ['chk-nuclear-zones', 'industrialRisks', 'nuclearZones'],
  ];
  DEFS.forEach(([id, group, label]) => riskLayers.push({ id, group, label }));

  map.createPane('riskAreas').style.zIndex = 360;
  map.createPane('riskMarkers').style.zIndex = 399;

  const files = {};
  const data = {};
  const load = (name) => {
    files[name] = files[name] || getJson(`risques/${name}.geojson`).then((d) => { data[name] = d.features; return d.features; });
    return files[name];
  };
  const layers = {};
  const row = (label, value) => (value || value === 0 ? `${label} : ${value}<br>` : '');
  const km = (p) => `<small>${number(p.km)} km ${t('kmFrom')}</small>`;
  const icon = (cls, html, size) => L.divIcon({ className: `risk-icon ${cls}`, html: `<span>${html}</span>`, iconSize: [size, size] });

  const georisques = (ref) => `https://www.georisques.gouv.fr/risques/installations/donnees/details/${ref}`;

  // Petite couronne : périmètres dont la nature n'est pas précisée (« mixte »), montrés avec les carrières comme avec le gypse
  const MIXED = '#7f6a4f';
  const underground = async (kind) => L.geoJSON((await load('sous_sol')).filter((f) => inTerritory(f.properties) && [kind, 'mixte'].includes(f.properties.kind)), { pane: 'riskAreas', interactive: false,
    style: (f) => {
      const color = f.properties.kind === 'mixte' ? MIXED : UNDERGROUND[kind][0];
      return { color, weight: 1, fillColor: color, fillOpacity: 0.35, dashArray: f.properties.kind === 'gypse' ? '4 3' : f.properties.kind === 'mixte' ? '2 3' : null };
    } });

  const territoryOf = (code) => ({ TERR: String(code).startsWith('75') ? 'paris' : 'pc' });

  const builders = {
    async flood(level) {
      const features = (await load('inondations')).filter((f) => f.properties.class === FLOOD[level][1]);
      return L.geoJSON(features, { pane: 'riskAreas', interactive: false,
        style: { color: FLOOD[level][0], weight: 0.4, fillColor: FLOOD[level][0], fillOpacity: 0.55 } });
    },
    async quake() {
      const min = Number(document.getElementById('quake-min').value);
      return L.layerGroup((await load('seismes')).filter((f) => f.properties.mag >= min).map(({ geometry, properties: p }) => L.circleMarker(
        [geometry.coordinates[1], geometry.coordinates[0]], { pane: 'riskMarkers', radius: 3 + (p.mag - 2.5) * 3.2, color: '#0f4c5c', weight: 1,
          fillColor: '#2aa198', fillOpacity: 0.55 },
      ).bindPopup(() => `<b>${t('magnitude')} ${number(p.mag, 1)}</b> <small>(${p.mtype})</small> – ${new Date(p.date).toLocaleDateString(LOCALES[lang], { year: 'numeric', month: 'long', day: 'numeric' })}<br>${p.place}<br>`
        + `${row(t('maxIntensity'), p.intensite)}${km(p)}<br><small><a href="${p.url}" target="_blank" rel="noopener">${t('quakeSheet')}</a></small>`)));
    },
    async seveso() {
      return L.layerGroup((await load('seveso_sites')).map(({ geometry, properties: p }) => L.circleMarker(
        [geometry.coordinates[1], geometry.coordinates[0]], { pane: 'riskMarkers', radius: p.seuil === 'haut' ? 7 : 5, color: '#fff', weight: 1.2,
          fillColor: LEVEL[p.seuil], fillOpacity: 0.95 },
      ).bindPopup(() => `<b>${p.nom}</b><br>${t(`seuil_${p.seuil}`)} – ${t('region_dep')} ${p.departement}<br>${row(t('address'), p.adresse)}`
        + `${row(t('activity'), p.activite)}${km(p)}<br><small><a href="${georisques(p.ref)}" target="_blank" rel="noopener">${t('georisquesSheet')}</a></small>`)));
    },
    // Installations classées où une activité chimique dépasse le seuil d'enregistrement ou d'autorisation (scripts/maj_chimie.py)
    async chemical() {
      return L.layerGroup((await load('chimie')).filter((f) => inTerritory(territoryOf(f.properties.commune))).map(({ geometry, properties: p }) => L.circleMarker(
        [geometry.coordinates[1], geometry.coordinates[0]], { pane: 'riskMarkers', radius: p.seveso ? 8 : 6, color: p.seveso ? '#111' : '#fff', weight: p.seveso ? 2 : 1.2, fillColor: CHEM[chemKind(p)], fillOpacity: 0.95 },
      ).bindTooltip(p.nom).bindPopup(() => `<b>${p.nom}</b><br>${p.adresse}<br>${p.familles.map((k) => `<span class="dot-key" style="background:${CHEM[k]}"></span>${t(`chem_${k}`)}`).join('<br>')}<br>`
        + `${row(t('chemRegime'), t(p.regime === 'Autorisation' ? 'chemAuth' : 'chemReg'))}${p.seveso ? `${t(`seuil_${p.seveso}`)}<br>` : ''}`
        + `${p.rubriques.length ? `<small>${t('chemCodes')} : ${p.rubriques.join(', ')}</small><br>` : ''}<small><a href="${georisques(p.ref)}" target="_blank" rel="noopener">${t('georisquesSheet')}</a></small>`)));
    },
    // Sols pollués réglementés (SIS) : contour, et un point pour rester visibles de loin
    async soil() {
      const features = (await load('sols')).filter((f) => inTerritory(territoryOf(f.properties.commune)));
      const popup = (p) => `<b>${p.nom}</b><br>${t('soilOne')}<br>${p.adresse}<br>${row(t('area'), p.surface ? `${number(p.surface)} m²` : '')}<small><a href="${p.fiche}" target="_blank" rel="noopener">${t('georisquesSheet')}</a></small>`;
      return L.layerGroup([
        L.geoJSON(features, { pane: 'riskAreas', style: { color: SOIL, weight: 1.5, fillColor: SOIL, fillOpacity: 0.35 }, onEachFeature: (f, layer) => layer.bindPopup(() => popup(f.properties)) }),
        ...features.map(({ properties: p }) => L.circleMarker([p.lat, p.lon], { pane: 'riskMarkers', radius: 4.5, color: '#fff', weight: 1, fillColor: SOIL, fillOpacity: 0.95 }).bindTooltip(p.nom).bindPopup(() => popup(p))),
      ]);
    },
    async 'seveso-zones'() {
      return L.geoJSON(await load('seveso_zones'), { pane: 'riskAreas',
        style: ({ properties: p }) => ({ color: LEVEL[p.seuil], weight: 1, fillColor: LEVEL[p.seuil], fillOpacity: 0.16 }),
        onEachFeature: ({ properties: p }, layer) => layer.bindTooltip(`${p.nom || 'PPRT'}${p.etat ? ` (${p.etat})` : ''}`, { sticky: true }) });
    },
    // Anciennes carrières et gypse (secteurs du PLU de Paris)
    async quarries() { return underground('carriere'); },
    async gypsum() { return underground('gypse'); },
    // Canalisations de transport de matières dangereuses (Géorisques, Île-de-France) : la fiche liste tous les ouvrages dont la bande couvre le point cliqué
    async pipelines() {
      const features = await load('canalisations');
      const one = ({ properties: p }) => `<b>${t(`pipe_${p.fluide}`)}</b>${p.nom ? `<br>${escapeHtml(p.nom)}` : ''}<br>`
        + `${p.poste ? `${t('pipeSite')}<br>` : ''}${row(t('pipeDiameter'), p.dn ? `${p.dn.join(' / ')} mm` : '')}${row(t('pipeYear'), p.annee)}${row(t('transporteur'), p.transporteur)}${row(t('pipeBand'), p.largeur ? `≈ ${number(p.largeur)} m` : '')}`;
      const layer = L.geoJSON(features, { pane: 'riskAreas',
        style: ({ properties: p }) => ({ color: PIPES[p.fluide], weight: 1.5, opacity: 0.9, fillOpacity: 0.2 }),
        onEachFeature: ({ properties: p }, item) => item.bindTooltip(() => `${t(`pipe_${p.fluide}`)}${p.nom ? ` – ${escapeHtml(p.nom)}` : ''}`, { sticky: true }) });
      return layer.on('click', (e) => {
        const here = features.filter((f) => inGeometry([e.latlng.lng, e.latlng.lat], f.geometry));
        const list = (here.length ? here : [e.layer.feature]).sort((x, y) => (y.properties.dn?.[0] || 0) - (x.properties.dn?.[0] || 0));
        L.popup({ maxWidth: 300, maxHeight: 280 }).setLatLng(e.latlng).setContent(`${list.slice(0, 6).map(one).join('<hr>')}${list.length > 6 ? `<hr>+ ${list.length - 6}` : ''}<small>${t('pipePopupNote')}</small>`).openOn(map);
      });
    },
    // Stations-service du territoire, côté risque (prix et ruptures : lieux.js), avec la zone indicative de 75 m
    async fuel() {
      const { points } = await getJson('stations.json');
      const codes = new Set(communes.map((c) => c.properties.NISCODE));
      return L.layerGroup(points.filter((p) => codes.has(p[p.length - 1])).flatMap(([lon, lat, , name, address]) => {
        const popup = () => `<b>${escapeHtml(name || t('stationsOne'))}</b><br>${escapeHtml(address)}<br><br>${t('fuelRiskPopup')}`;
        return [
          L.circle([lat, lon], { pane: 'riskAreas', radius: 75, color: FUEL, weight: 1, fillColor: FUEL, fillOpacity: 0.2, interactive: false }),
          L.circleMarker([lat, lon], { pane: 'riskMarkers', radius: 5.5, color: '#fff', weight: 1.2, fillColor: FUEL, fillOpacity: 0.95 }).bindTooltip(escapeHtml(name || t('stationsOne'))).bindPopup(popup),
        ];
      }));
    },
    async power() {
      return L.layerGroup((await load('electricite')).filter((f) => f.properties.kind === 'centrale' && f.properties.source !== 'nucléaire').map(({ geometry, properties: p }) => L.marker(
        [geometry.coordinates[1], geometry.coordinates[0]], { pane: 'riskMarkers', icon: icon('power', '⚡︎', 20) },
      ).bindPopup(() => `<b>${p.nom || t('power')}</b><br>${row(t('fuel'), t(`src_${p.source}`))}${row(t('output'), p.puissance ? `${number(p.puissance)} MW` : '')}`
        + `${row(t('operator'), p.exploitant)}${km(p)}`)));
    },
    async subs() {
      return L.layerGroup((await load('electricite')).filter((f) => f.properties.kind === 'poste').map(({ geometry, properties: p }) => L.marker(
        [geometry.coordinates[1], geometry.coordinates[0]], { pane: 'riskMarkers', icon: icon('sub', '', 12) },
      ).on('add', (e) => { e.target.getElement().firstChild.style.background = VOLT(p.kv); })
        .bindPopup(() => `<b>${p.nom || t('subs')}</b><br>${row(t('voltage'), `${p.kv} kV`)}${row(t('operator'), p.exploitant)}${km(p)}`)));
    },
    // Lignes de 150 kV et plus : trait plus épais aux tensions élevées, pointillés pour les câbles souterrains
    async lines() {
      return L.geoJSON(await load('lignes_ht'), { pane: 'riskAreas', interactive: false,
        style: ({ properties: p }) => ({ color: VOLT(p.kv), weight: p.kv >= 380 ? 2.6 : p.kv >= 220 ? 1.9 : 1.3, opacity: 0.95, dashArray: p.souterrain ? '3 4' : null }) });
    },
    // Châteaux d'eau, réservoirs, cuves et stations d'eau (OpenStreetMap, incomplet)
    async water() {
      const size = { tour: 20, reservoir: 18, cuve: 14, station: 18 };
      return L.layerGroup((await load('reservoirs_eau')).map(({ geometry, properties: p }) => L.marker(
        [geometry.coordinates[1], geometry.coordinates[0]], { pane: 'riskMarkers', icon: icon(`water ${p.kind}`, p.kind === 'station' ? '⚙︎' : '≋', size[p.kind]) },
      ).bindPopup(() => `<b>${p.nom || t(`water_${p.kind}`)}</b>${p.nom ? `<br>${t(`water_${p.kind}`)}` : ''}<br>${row(t('operator'), p.exploitant)}`
        + `${row(t('capacity'), p.capacite ? `${number(p.capacite)} m³` : '')}${row(t('heightLabel'), p.hauteur ? `${p.hauteur} m` : '')}${row(t('since'), p.depuis)}${km(p)}`
        + `<small><a href="https://www.openstreetmap.org/${p.osm}" target="_blank" rel="noopener">OpenStreetMap</a></small>`)));
    },
    async nuclear() {
      return L.layerGroup((await load('nucleaire_sites')).map(({ geometry, properties: p }) => L.marker(
        [geometry.coordinates[1], geometry.coordinates[0]], { pane: 'riskMarkers', icon: icon('nuclear', '☢︎', p.kind === 'centrale' ? 28 : 20) },
      ).bindTooltip(() => p.site, { permanent: p.kind === 'centrale' || p.km < 40, direction: 'right', offset: [14, 0], className: 'risk-tip' })
        .bindPopup(() => `<b>${p.noms[lang]}</b><br>${t(`nk_${p.kind}`)}${p.exploitant ? ` – ${p.exploitant}` : ''}<br>`
          + `${p.ppi_km ? `${t('nz_ppi')} : ${number(p.ppi_km, 1)} km${p.iode ? ` · ${t('iodine')}` : ''}<br>` : ''}${km(p)}`
          + `${p.texte ? `<p class="note">${p.texte}</p>` : ''}${p.installations.length > 1 ? `<small>${t('installations')} : ${p.installations.join(' ; ')}</small>` : ''}`, { maxWidth: 340 })));
    },
    async 'nuclear-zones'() {
      return L.geoJSON(await load('nucleaire_zones'), { pane: 'riskAreas', interactive: false, style: ({ properties: p }) => NUC[p.zone] });
    },
  };
  const builderOf = (id) => {
    const key = id.replace('chk-', '');
    return key.startsWith('flood') ? () => builders.flood(Number(key.slice(5))) : builders[key];
  };

  // Une seule construction par couche, même si plusieurs cases la demandent en même temps (« Tout cocher »)
  const building = {};
  const buildOnce = (id) => { building[id] = building[id] || builderOf(id)(); return building[id]; };

  riskApi.mask = () => { map.getPane('mask').style.opacity = WIDE.some((key) => checkbox(key).checked) ? 0 : 1; };
  ['show-stations', 'show-bornes'].forEach((id) => checkbox(id).addEventListener('change', () => riskApi.mask()));
  const fitted = {};
  async function apply(id) {
    const on = checkbox(id).checked;
    if (on && !layers[id]) layers[id] = await buildOnce(id);
    if (layers[id]) toggle(layers[id], checkbox(id).checked);
    // Les zones partent des sites : le symbole de la centrale reste affiché tant qu'une zone l'est, même si la case des sites est décochée
    if (['chk-nuclear', 'chk-nuclear-zones'].includes(id)) {
      const zonesOn = checkbox('chk-nuclear-zones').checked;
      if (on && id !== 'chk-nuclear' && !checkbox('chk-nuclear').checked) checkbox('chk-nuclear').checked = true;
      const show = checkbox('chk-nuclear').checked || zonesOn;
      if (show && !layers['chk-nuclear']) layers['chk-nuclear'] = await buildOnce('chk-nuclear');
      toggle(layers['chk-nuclear'], show);
    }
    // Étendues dans l'ordre : les aléas faibles dessous, les élevés dessus
    [1000, 100, 25].forEach((level) => { const layer = layers[`chk-flood${level}`]; if (layer && map.hasLayer(layer)) layer.bringToFront(); });
    if (on && NATIONAL.includes(id) && !fitted.france && !selectedCommune) { fitted.france = true; map.fitBounds(FRANCE, { padding: [20, 20] }); }
    if (on && REGIONAL.includes(id) && !fitted.around && !selectedCommune) { fitted.around = true; map.fitBounds(AROUND, { padding: [20, 20] }); }
    // Hors de Paris, le voile qui grise l'extérieur de la ville serait gênant
    riskApi.mask();
    mapLegend.refresh();
    document.dispatchEvent(new Event('risks-changed'));
  }
  DEFS.forEach(([id]) => checkbox(id).addEventListener('change', () => apply(id).catch(console.error)));
  const quakeMin = document.getElementById('quake-min');
  quakeMin.addEventListener('change', async () => {
    if (!layers['chk-quake']) return;
    map.removeLayer(layers['chk-quake']);
    layers['chk-quake'] = null;
    delete building['chk-quake'];
    if (checkbox('chk-quake').checked) await apply('chk-quake');
  });
  checkbox('chk-quake').addEventListener('change', (e) => { quakeMin.hidden = !e.target.checked; });
  document.getElementById('see-belgium').addEventListener('click', () => map.fitBounds(FRANCE, { padding: [20, 20] }));

  // Légende : seulement les couches affichées
  riskLegend = () => {
    const on = (id) => checkbox(id).checked;
    const dot = (color, label, shape = 'dot') => `<div><i class="swatch ${shape}" style="background:${color}"></i><span>${label}</span></div>`;
    const sym = (cls, text, label) => `<div><i class="swatch sym ${cls}">${text}</i><span>${label}</span></div>`;
    return [
      ...[25, 100, 1000].filter((level) => on(`chk-flood${level}`)).map((level) => dot(FLOOD[level][0], t(`flood${level}`), 'fill')),
      on('chk-quake') ? `<div><i class="swatch dot" style="background:rgba(42,161,152,.55);border-color:#0f4c5c"></i><span>${t('quakeLegend')}</span></div>` : '',
      on('chk-seveso') ? dot(LEVEL.haut, t('seuil_haut')) + dot(LEVEL.bas, t('seuil_bas')) : '',
      ...Object.entries(UNDERGROUND).filter(([, [, key]]) => on(`chk-${key}`)).map(([, [color, key]]) => dot(color, t(key), 'fill')),
      petiteCouronne && (on('chk-quarries') || on('chk-gypsum')) ? dot(MIXED, t('undergroundMixed'), 'fill') : '',
      on('chk-seveso-zones') ? dot('rgba(192,57,43,.2)', t('sevesoZones'), 'fill') : '',
      on('chk-pipelines') ? Object.entries(PIPES).map(([k, color]) => `<div><i class="swatch line" style="background:${color}"></i><span>${t(`pipe_${k}`)}</span></div>`).join('') : '',
      on('chk-chemical') ? Object.entries(CHEM).map(([k, color]) => dot(color, t(`chem_${k}`))).join('') : '',
      on('chk-soil') ? dot(SOIL, t('soil')) : '',
      on('chk-fuel') ? dot(FUEL, t('fuelRisk')) + dot('rgba(220,38,38,.3)', t('fuelRiskZone'), 'fill') : '',
      on('chk-power') ? sym('power', '⚡︎', t('power')) : '',
      on('chk-subs') ? dot(VOLT(400), '400 kV', 'sq') + dot(VOLT(225), '225 kV', 'sq') : '',
      on('chk-lines') ? `<div><i class="swatch line" style="background:${VOLT(400)}"></i><span>400 kV</span></div><div><i class="swatch line" style="background:${VOLT(225)}"></i><span>225 kV</span></div>` : '',
      on('chk-water') ? sym('water', '≋', t('water_tour')) + sym('water', '≋', t('water_reservoir')) + sym('water', '≋', t('water_cuve')) + sym('water', '⚙︎', t('water_station')) : '',
      on('chk-nuclear') ? sym('nuclear', '☢︎', t('nuclear')) : '',
      on('chk-nuclear-zones') ? dot('rgba(249,115,22,.35)', t('nz_ppi'), 'fill zone') : '',
    ].join('');
  };

  // Fiche d'une commune : cases reliées à celles de l'encart, et nombre de sites situés sur son territoire
  // Un secteur du PLU touche-t-il l'arrondissement ? (un sommet de l'un dans l'autre suffit à ces échelles)
  const intersects = (a, b) => {
    const pts = (g) => (g.type === 'MultiPolygon' ? g.coordinates.flat(2) : g.coordinates.flat(1));
    return pts(a).some((pt) => inGeometry(pt, b)) || pts(b).some((pt) => inGeometry(pt, a));
  };
  const count = (name, geometry, test) => (data[name] || []).filter((f) => inGeometry(f.geometry.coordinates, geometry) && test(f.properties)).length;
  riskApi.sectionHtml = (commune) => {
    const geometry = (commune.layer ? commune.layer.feature : commune).geometry;
    load('seveso_sites').then(() => load('chimie')).then(() => load('sols')).then(() => load('electricite')).then(() => load('sous_sol')).then(() => { if (!riskApi.counted) { riskApi.counted = true; document.dispatchEvent(new Event('risks-changed')); } });
    const box = ([id, , label]) => `<label><input type="checkbox" data-risk="${id}"${checkbox(id).checked ? ' checked' : ''}> ${t(label)}</label>`;
    const own = (name) => (data[name] || []).filter((f) => f.properties.commune === commune.properties?.NISCODE).length;
    const here = data.seveso_sites && data.electricite
      ? `<p class="note">${t('sevesoIn')} : ${count('seveso_sites', geometry, () => true)} · ${t('chemicalShort')} : ${own('chimie')} · ${t('soilShort')} : ${own('sols')} · ${t('stations')} : ${placeSets.stations.counts('communes', commune.properties?.NISCODE)?.total ?? '—'} · ${t('subs')} : ${count('electricite', geometry, (p) => p.kind === 'poste')}`
        + ` · ${t('power')} : ${count('electricite', geometry, (p) => p.kind === 'centrale')}`
        + ` · ${t('quarries')} / ${t('gypsum')} : ${(data.sous_sol || []).some((f) => intersects(f.geometry, geometry)) ? '✓' : '—'}</p>` : '';
    return `<p class="note">${t('riskScope')}</p>${here}<h4>${t('naturalRisks')}</h4>${DEFS.filter((d) => d[1] === 'naturalRisks').map(box).join('')}`
      + `<h4>${t('industrialRisks')}</h4>${DEFS.filter((d) => d[1] === 'industrialRisks').map(box).join('')}`;
  };
  riskApi.set = (id, on) => { checkbox(id).checked = on; checkbox(id).dispatchEvent(new Event('change')); };
  onLanguage(() => mapLegend.refresh());
  // Carrières, gypse, sites chimiques et sols pollués dépendent du territoire : couches reconstruites
  onTerritory(() => {
    ['chk-quarries', 'chk-gypsum', 'chk-chemical', 'chk-soil', 'chk-fuel'].forEach((id) => {
      if (layers[id]) map.removeLayer(layers[id]);
      delete layers[id];
      delete building[id];
      if (checkbox(id).checked) apply(id).catch(console.error);
    });
    mapLegend.refresh();
  });
})();
