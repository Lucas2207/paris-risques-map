// Grands axes de France métropolitaine : routes, voies ferrées, aéroports et bases aériennes, avec les destinations desservies.
// Données : data/processed/transport/axes.geojson (scripts/build_axes.py).
(() => {
  const IDS = { route: 'axes-road', rail: 'axes-rail', air: 'axes-air' };
  const STYLE = {
    route: { 1: { color: '#b91c1c', weight: 3.6 }, 2: { color: '#ea580c', weight: 2.8 }, 3: { color: '#ea580c', weight: 1.1, opacity: 0.6 } },
    rail: { 1: { color: '#1d4ed8', weight: 3.4 }, 2: { color: '#334155', weight: 2.4, dashArray: '7 4' }, 3: { color: '#64748b', weight: 1, opacity: 0.6 } },
  };
  map.createPane('axes').style.zIndex = 397;
  const lines = L.layerGroup().addTo(map);
  const labels = L.layerGroup().addTo(map);
  const container = map.getContainer();
  let features = null;
  let loading;
  const load = () => { loading = loading || getJson('transport/axes.geojson').then((d) => { features = d.features; return features; }); return loading; };
  const on = (genre) => checkbox(IDS[genre]).checked;
  const any = () => Object.keys(IDS).some(on);
  // Les destinations sont des noms de lieux français ; les mots courants sont traduits
  const EN = { Belgique: 'Belgium', Londres: 'London', Bruxelles: 'Brussels', Allemagne: 'Germany', Suisse: 'Switzerland', Italie: 'Italy', rocade: 'ring', 'périphérique': 'ring',
    'Rocade : ': 'Ring: ', 'aéroport': 'airport', embranchement: 'branch', 'Ceinture de Paris : relie toutes les autoroutes': 'Paris ring road: links all motorways',
    'Rocade de ': 'Ring road of ', 'rocade de ': 'ring road of ', 'Rocade est de ': 'Eastern ring road of ', 'Rocade ouest de ': 'Western ring road of ', 'Périphérique de ': 'Ring road of ', 'Périphérique ouest de ': 'Western ring road of ',
    'Bretagne centrale': 'Central Brittany', 'Tunnel sous la Manche': 'Channel Tunnel', 'tunnel sous la Manche': 'Channel Tunnel', 'tunnel du': 'tunnel:', 'fret surtout': 'mostly freight', 'au-delà': 'beyond', Barcelone: 'Barcelona', Turin: 'Turin',
    'relie les lignes TGV Nord, Est, Sud-Est et Atlantique sans passer par Paris': 'links the North, East, South-East and Atlantic TGV lines without going through Paris', 'Ligne TGV': 'TGV line:', 'Raccordement TGV': 'TGV connection',
    'Rocade ferroviaire autour de Paris : relie les lignes entre elles (fret surtout)': 'Rail ring around Paris: links the lines together (mostly freight)' };
  const place = (text) => (lang === 'en' ? Object.entries(EN).sort((a, b) => b[0].length - a[0].length).reduce((s, [fr, en]) => s.replaceAll(fr, en), text) : text);
  const title = (p) => (p.genre === 'route' ? `${p.ref}${p.nom && p.nom !== 'Boulevard périphérique' ? ` – ${p.nom}` : ''}` : place(p.nom));
  const kind = (p) => t(p.genre === 'route' ? (p.rang === 1 ? 'axesMotorway' : 'axesExpress') : p.rang === 1 ? 'axesLgv' : p.ref ? 'axesMain' : 'axesOther');
  const popup = (p) => `<b>${title(p) || kind(p)}</b><br>${title(p) ? `${kind(p)}<br>` : ''}${p.gare ? `${t('axesStation')} : ${p.gare}<br>` : ''}`
    + `${p.dest.length ? `${t('axesTo')} : ${p.dest.map(place).join(' → ')}` : t('axesNoDest')}`;

  function drawLabels() {
    labels.clearLayers();
    if (!features || !any()) return;
    const zoom = map.getZoom();
    const bounds = map.getBounds();
    const size = map.getSize();
    const left = window.innerWidth > 700 ? 390 : 60;
    // Parties de l'axe visibles à l'écran (marge aux bords, et à gauche pour l'encart)
    const visible = (f) => f.geometry.coordinates.flat().filter(([lon, lat]) => {
      if (!bounds.contains([lat, lon])) return false;
      const point = map.latLngToContainerPoint([lat, lon]);
      return point.x > left && point.x < size.x - 90 && point.y > 25 && point.y < size.y - 40;
    });
    // Place de l'étiquette : près de Paris, à 17 km du centre ; axe qui part de Paris, au point visible le plus lointain (au-delà de 40 km) ;
    // axe de province, vers le milieu de sa partie visible
    // Renvoie plusieurs places possibles, la meilleure d'abord
    const spots = (f) => {
      const { pres } = f.properties;
      if (zoom >= 10 && pres && bounds.contains([pres[1], pres[0]])) return [pres];
      const points = visible(f);
      if (!points.length) return [];
      const others = [0.5, 0.3, 0.7, 0.15, 0.85].map((share) => points[Math.floor(share * (points.length - 1))]);
      if (pres) {
        const [far, distance] = points.reduce((best, p) => { const d = map.distance([p[1], p[0]], [48.853, 2.35]); return d > best[1] ? [p, d] : best; }, [null, 0]);
        return distance > 40000 || zoom >= 10 ? [far, ...(zoom < 10 ? others.filter((p) => map.distance([p[1], p[0]], [48.853, 2.35]) > 40000) : [])] : [];
      }
      const middle = points.reduce((m, p) => [m[0] + p[0] / points.length, m[1] + p[1] / points.length], [0, 0]);
      return [points.reduce((best, p) => (Math.hypot(p[0] - middle[0], p[1] - middle[1]) < Math.hypot(best[0] - middle[0], best[1] - middle[1]) ? p : best)), ...others];
    };
    // De loin, seulement les lignes TGV et les autoroutes assez longues à l'écran
    const metresPerPixel = map.distance(map.containerPointToLatLng([0, size.y / 2]), map.containerPointToLatLng([100, size.y / 2])) / 100;
    const placed = [];
    // Les avions gardent leur place : une étiquette ne passe pas dessous
    const far = zoom < 7;
    container.classList.toggle('axes-far', far);
    if (on('air')) features.filter((f) => f.properties.genre === 'air' && (!far || f.properties.pax >= 1e6)).forEach((f) => {
      const [lon, lat] = f.geometry.coordinates;
      if (!bounds.contains([lat, lon])) return;
      const point = map.latLngToContainerPoint([lat, lon]);
      const half = far ? 8 : 11;
      placed.push({ x: point.x - half, y: point.y - half, w: 2 * half, h: 2 * half });
    });
    // Les lignes TGV (peu nombreuses), puis les autoroutes, puis le reste ; les plus longues d'abord
    const rank = (p) => (p.rang === 1 ? (p.genre === 'rail' ? 0 : 1) : p.genre === 'rail' ? 3 : 2) * 10000 - p.km;
    features.filter((f) => f.properties.court && on(f.properties.genre) && (zoom >= 9 || (f.properties.km * 1000 > (far ? 125 : 70) * metresPerPixel && (!far || f.properties.rang === 1)))).sort((a, b) => rank(a.properties) - rank(b.properties)).forEach((f) => {
      const p = f.properties;
      const ring = p.court === 'rocade' || p.court === 'périphérique';
      // « Lyon – Marseille » : axe entre deux villes, sans flèche ; « Lille » : direction
      const way = /–|rocade|centrale/.test(p.court) ? place(p.court) : `→ ${place(p.court)}`;
      const html = p.genre === 'route' ? `<b>${p.ref}</b>${ring ? '' : ` ${way}`}` : `<b>${p.rang === 1 ? 'TGV' : t('axesTrain')}</b> ${ring ? place(p.nom) : way}`;
      const w = html.replace(/<[^>]+>/g, '').length * 6.2 + 12;
      const free = (b) => !placed.some((a) => b.x < a.x + a.w && b.x + b.w > a.x && b.y < a.y + a.h && b.y + b.h > a.y);
      let point;
      let dy;
      spots(f).some((at) => {
        point = map.latLngToContainerPoint([at[1], at[0]]);
        dy = [0, 20, -20, 40, -40].find((d) => free({ x: point.x - w / 2, y: point.y + d - 10, w, h: 20 }));
        return dy !== undefined;
      });
      if (dy === undefined) return;
      placed.push({ x: point.x - w / 2, y: point.y + dy - 10, w, h: 20 });
      L.marker(map.containerPointToLatLng(point.add([0, dy])), { icon: L.divIcon({ className: `axis-label ${p.genre} r${p.rang}`, iconSize: [w, 20], html: `<span>${html}</span>` }), zIndexOffset: far ? 600 : 300 })
        .bindPopup(() => popup(p)).addTo(labels);
    });
  }

  async function render() {
    if (any()) await load();
    lines.clearLayers();
    if (features) {
      features.filter((f) => on(f.properties.genre)).sort((a, b) => (b.properties.rang || 0) - (a.properties.rang || 0)).forEach((f) => {
        const p = f.properties;
        if (p.genre === 'air') {
          const [lon, lat] = f.geometry.coordinates;
          const size = p.type === 'militaire' ? 22 : p.pax >= 5e6 ? 30 : p.pax >= 1e6 ? 25 : 19;
          L.marker([lat, lon], { icon: L.divIcon({ className: `hub airport ${p.type}`, iconSize: [size, size], html: '<span>✈︎</span>' }), title: p.noms[lang], zIndexOffset: 400 })
            .bindPopup(() => `<b>${p.noms[lang]}</b><br>${t(p.type === 'militaire' ? 'militaryAirport' : 'airport')} (${[p.iata, p.ref].filter(Boolean).join(', ')})<br>${p.usage[lang]}<br>${runwayText(p.piste)}<small>${number(p.km)} km ${t('kmFrom')}</small>`)
            .addTo(lines);
          return;
        }
        L.geoJSON(f, { pane: 'axes', style: { opacity: 0.9, ...STYLE[p.genre][p.rang] }, interactive: p.rang < 3,
          onEachFeature: (_, layer) => { if (p.rang < 3) layer.bindTooltip(() => `<b>${title(p) || kind(p)}</b>${p.court ? `<br>${p.dest.map(place).join(' → ')}` : ''}`, { sticky: true }).bindPopup(() => popup(p)); } }).addTo(lines);
      });
    }
    drawLabels();
    riskApi.mask();
    mapLegend.refresh();
  }
  Object.values(IDS).forEach((id) => checkbox(id).addEventListener('change', () => render().catch(console.error)));
  const show = (bounds) => {
    if (!any()) Object.values(IDS).forEach((id) => checkbox(id).click());
    map.fitBounds(bounds, window.innerWidth <= 700 ? {} : { paddingTopLeft: [320, 0] });
  };
  document.getElementById('axes-wide').addEventListener('click', () => show([[47.9, 0.9], [49.8, 4.1]]));
  document.getElementById('axes-france').addEventListener('click', () => show([[41.4, -5.0], [51.1, 9.6]]));
  map.on('moveend', drawLabels);
  onLanguage(() => { if (any()) render().catch(console.error); });
  legendExtras.push(() => {
    const line = (s, label) => `<div><i class="swatch" style="border-top:${Math.max(2, s.weight)}px ${s.dashArray ? 'dashed' : 'solid'} ${s.color}"></i><span>${t(label)}</span></div>`;
    return (on('route') ? line(STYLE.route[1], 'axesMotorway') + line(STYLE.route[2], 'axesExpress') : '')
      + (on('rail') ? line(STYLE.rail[1], 'axesLgv') + line(STYLE.rail[2], 'axesMain') + line(STYLE.rail[3], 'axesOther') : '')
      + (on('air') ? `<div><i class="swatch hub-key">✈︎</i><span>${t('axesAir')}</span></div>` : '');
  });
})();
