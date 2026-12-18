// Grands axes autour de Paris (environ 120 km) : routes, voies ferrées, aéroports et bases aériennes, avec les destinations desservies.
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
  let features = null;
  let loading;
  const load = () => { loading = loading || getJson('transport/axes.geojson').then((d) => { features = d.features; return features; }); return loading; };
  const on = (genre) => checkbox(IDS[genre]).checked;
  const any = () => Object.keys(IDS).some(on);
  // Les destinations sont des noms de lieux français ; les mots courants sont traduits
  const EN = { Belgique: 'Belgium', Londres: 'London', Bruxelles: 'Brussels', Allemagne: 'Germany', Suisse: 'Switzerland', Italie: 'Italy', rocade: 'ring', 'périphérique': 'ring',
    'Rocade : ': 'Ring: ', 'aéroport': 'airport', embranchement: 'branch', 'Ceinture de Paris : relie toutes les autoroutes': 'Paris ring road: links all motorways',
    'Rocade ferroviaire autour de Paris : relie les lignes entre elles (fret surtout)': 'Rail ring around Paris: links the lines together (mostly freight)' };
  const place = (text) => (lang === 'en' ? Object.entries(EN).sort((a, b) => b[0].length - a[0].length).reduce((s, [fr, en]) => s.replaceAll(fr, en), text) : text);
  const title = (p) => (p.genre === 'route' ? `${p.ref}${p.nom && p.nom !== 'Boulevard périphérique' ? ` – ${p.nom}` : ''}` : p.nom);
  const kind = (p) => t(p.genre === 'route' ? (p.rang === 1 ? 'axesMotorway' : 'axesExpress') : p.rang === 1 ? 'axesLgv' : p.ref ? 'axesMain' : 'axesOther');
  const popup = (p) => `<b>${title(p) || kind(p)}</b><br>${title(p) ? `${kind(p)}<br>` : ''}${p.gare ? `${t('axesStation')} : ${p.gare}<br>` : ''}`
    + `${p.dest.length ? `${t('axesTo')} : ${p.dest.map(place).join(' → ')}` : t('axesNoDest')}`;

  function drawLabels() {
    labels.clearLayers();
    if (!features || !any()) return;
    const wide = map.getZoom() < 10;
    const bounds = map.getBounds();
    // Vue large : étiquette au point visible le plus éloigné de Paris (marge aux bords, et à gauche pour l'encart), pour les axes qui vont au-delà de 40 km
    const size = map.getSize();
    const left = window.innerWidth > 700 ? 390 : 60;
    const farthest = (f) => {
      let best = null;
      let distance = 40000;
      (f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates]).forEach((line) => line.forEach(([lon, lat]) => {
        const d = map.distance([lat, lon], [48.853, 2.35]);
        if (d <= distance) return;
        const point = map.latLngToContainerPoint([lat, lon]);
        if (point.x < left || point.x > size.x - 90 || point.y < 25 || point.y > size.y - 40) return;
        best = [lon, lat];
        distance = d;
      }));
      return best;
    };
    const placed = [];
    const rank = (p) => (p.rang || 1) * 2 + (p.genre === 'rail' ? 1 : 0);
    features.filter((f) => f.properties.court && on(f.properties.genre)).sort((a, b) => rank(a.properties) - rank(b.properties)).forEach((f) => {
      const p = f.properties;
      const at = wide ? farthest(f) : p.pres;
      if (!at || !bounds.contains([at[1], at[0]])) return;
      const ring = p.court === 'rocade' || p.court === 'périphérique';
      const html = p.genre === 'route' ? `<b>${p.ref}</b>${ring ? '' : ` → ${place(p.court)}`}` : `<b>${p.rang === 1 ? 'TGV' : t('axesTrain')}</b> ${ring ? place(p.nom) : `→ ${place(p.court)}`}`;
      const point = map.latLngToContainerPoint([at[1], at[0]]);
      const w = html.replace(/<[^>]+>/g, '').length * 6.2 + 12;
      const box = (dy) => ({ x: point.x - w / 2, y: point.y + dy - 10, w, h: 20 });
      const free = (b) => !placed.some((a) => b.x < a.x + a.w && b.x + b.w > a.x && b.y < a.y + a.h && b.y + b.h > a.y);
      const dy = [0, 20, -20, 40, -40].find((d) => free(box(d)));
      if (dy === undefined) return;
      placed.push(box(dy));
      L.marker(map.containerPointToLatLng(point.add([0, dy])), { icon: L.divIcon({ className: `axis-label ${p.genre} r${p.rang}`, iconSize: [w, 20], html: `<span>${html}</span>` }), zIndexOffset: 300 })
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
          const size = ['LFPG', 'LFPO'].includes(p.ref) ? 30 : 24;
          L.marker([lat, lon], { icon: L.divIcon({ className: `hub airport ${p.type}`, iconSize: [size, size], html: '<span>✈︎</span>' }), title: p.noms[lang], zIndexOffset: 400 })
            .bindPopup(() => `<b>${p.noms[lang]}</b><br>${t(p.type === 'militaire' ? 'militaryAirport' : 'airport')} (${[p.iata, p.ref].filter(Boolean).join(', ')})<br>${p.usage[lang]}<br><small>${number(p.km)} km ${t('kmFrom')}</small>`)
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
  document.getElementById('axes-wide').addEventListener('click', () => {
    if (!any()) Object.values(IDS).forEach((id) => checkbox(id).click());
    map.fitBounds([[47.9, 0.9], [49.8, 4.1]], window.innerWidth <= 700 ? {} : { paddingTopLeft: [320, 0] });
  });
  map.on('moveend', drawLabels);
  onLanguage(() => { if (any()) render().catch(console.error); });
  legendExtras.push(() => {
    const line = (s, label) => `<div><i class="swatch" style="border-top:${Math.max(2, s.weight)}px ${s.dashArray ? 'dashed' : 'solid'} ${s.color}"></i><span>${t(label)}</span></div>`;
    return (on('route') ? line(STYLE.route[1], 'axesMotorway') + line(STYLE.route[2], 'axesExpress') : '')
      + (on('rail') ? line(STYLE.rail[1], 'axesLgv') + line(STYLE.rail[2], 'axesMain') + line(STYLE.rail[3], 'axesOther') : '')
      + (on('air') ? `<div><i class="swatch hub-key">✈︎</i><span>${t('axesAir')}</span></div>` : '');
  });
})();
