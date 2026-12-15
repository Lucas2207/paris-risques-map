// Bruit : cartes stratégiques de la Métropole du Grand Paris consolidées par Bruitparif (service WMS raster.bruitparif.fr).
// Le service n'accepte pas GetFeatureInfo : la valeur à l'adresse est lue dans la couleur d'un pixel de la carte (tranche de 5 dB de la légende).
(() => {
  const SERVICE = 'https://raster.bruitparif.fr/mapproxy/service';
  const SOURCE = { multi: 'Multi', road: 'Route', rail: 'Fer', air: 'Avion' };
  // Échéances de la directive : 4e (2022) et 2e (2012)
  const ROUNDS = { 2022: ['CSB4', 'w4echConso'], 2012: ['CSB2', 'w2echConso'] };
  const YEARS = { multi: [2022, 2012], road: [2022, 2012], rail: [2022, 2012], air: [2022, 2012] };
  const layerName = (source, indicator, year) => `${ROUNDS[year][0]}_${ROUNDS[year][1]}_${SOURCE[source]}_A_${indicator === 'ln' ? 'Ln' : 'Lden'}`;
  // Couleurs de la légende Bruitparif (Lden), de la tranche la plus basse à la plus haute
  const BANDS = [
    [[76, 200, 0], 0, 45], [[85, 255, 0], 45, 50], [[185, 255, 115], 50, 55], [[255, 255, 0], 55, 60],
    [[255, 170, 0], 60, 65], [[255, 0, 0], 65, 70], [[213, 0, 255], 70, 75], [[150, 0, 100], 75, 99],
  ];
  const toggleBox = checkbox('show-noise');
  const options = document.getElementById('noise-options');
  const sourceSelect = document.getElementById('noise-source');
  const indicatorSelect = document.getElementById('noise-indicator');
  const yearSelect = document.getElementById('noise-year');
  const info = document.getElementById('noise-info');
  map.createPane('noise').style.zIndex = 362;
  let layer = null;

  const legendUrl = (name) => `${SERVICE}?format=image%2Fpng&layer=${name}&sld_version=1.1.0&request=GetLegendGraphic&service=WMS&version=1.1.1&styles=`;
  function fillYears() {
    const years = YEARS[sourceSelect.value];
    const current = Number(yearSelect.value);
    yearSelect.innerHTML = years.map((y) => `<option value="${y}">${y}</option>`).join('');
    yearSelect.value = String(years.includes(current) ? current : years[0]);
  }
  function refreshTexts() {
    info.textContent = t('noiseInfo');
    [...sourceSelect.options].forEach((o) => { o.textContent = t(`noiseSource_${o.value}`); });
    [...indicatorSelect.options].forEach((o) => { o.textContent = t(`noiseInd_${o.value}`); });
  }
  function remove() {
    if (layer) { map.removeLayer(layer); layer = null; }
    mapLegend.setTheme();
  }
  function render() {
    remove();
    options.hidden = !toggleBox.checked;
    if (!toggleBox.checked) return;
    const name = layerName(sourceSelect.value, indicatorSelect.value, Number(yearSelect.value));
    layer = L.tileLayer.wms(SERVICE, { layers: name, format: 'image/png', transparent: true, version: '1.1.1', pane: 'noise', opacity: 0.65, attribution: 'Bruitparif' }).addTo(map);
    mapLegend.setTheme(`${t('noiseSource_' + sourceSelect.value)} · ${t('noiseInd_' + indicatorSelect.value)}, ${yearSelect.value}<br><img class="noise-legend" alt="${t('noise')}" src="${legendUrl(name)}">`, []);
    if (map.getZoom() < 11 && !selectedCommune) map.setView([48.8566, 2.3522], 12);
  }

  // Une seule couche de couleur à la fois : population, criminalité et air se retirent quand le bruit s'active, et inversement
  const OTHERS = ['show-pop', 'show-crime', 'show-air', 'show-housing', 'show-dpe'];
  toggleBox.addEventListener('change', () => {
    if (toggleBox.checked) OTHERS.forEach((id) => { const box = checkbox(id); if (box.checked) { box.checked = false; box.dispatchEvent(new Event('change', { bubbles: true })); } });
    render();
  });
  OTHERS.forEach((id) => checkbox(id).addEventListener('change', (e) => { if (e.target.checked && toggleBox.checked) { toggleBox.checked = false; render(); } }));
  sourceSelect.addEventListener('change', () => { fillYears(); render(); });
  [indicatorSelect, yearSelect].forEach((el) => el.addEventListener('change', render));
  fillYears();
  refreshTexts();
  onLanguage(() => { refreshTexts(); if (toggleBox.checked) render(); });

  // Valeur à une adresse : un pixel de la carte (environ 2 m) autour du point, couleur rapportée à la tranche la plus proche
  async function band(source, latlng) {
    const year = YEARS[source][0];
    const name = layerName(source, 'lden', year);
    const p = L.CRS.EPSG3857.project(latlng);
    const d = 1;
    const url = `${SERVICE}?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=${name}&STYLES=&SRS=EPSG:3857&BBOX=${p.x - d},${p.y - d},${p.x + d},${p.y + d}&WIDTH=1&HEIGHT=1&FORMAT=image/png&TRANSPARENT=true`;
    const blob = await fetch(url).then((r) => r.blob());
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = 1; canvas.height = 1;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    if (a < 128) return { lo: null, hi: null, year };
    const dist = ([c0, c1, c2]) => (c0 - r) ** 2 + (c1 - g) ** 2 + (c2 - b) ** 2;
    const best = BANDS.reduce((x, y) => (dist(y[0]) < dist(x[0]) ? y : x));
    // Couleur sans rapport avec la légende (autre symbole) : pas de valeur
    if (dist(best[0]) > 3000) return { lo: null, hi: null, year };
    return { lo: best[1], hi: best[2], year };
  }
  window.noiseApi = {
    at: async (latlng) => {
      const sources = ['multi', 'road', 'rail', 'air'];
      const values = await Promise.all(sources.map((s) => band(s, latlng).catch(() => null)));
      return Object.fromEntries(sources.map((s, i) => [s, values[i]]));
    },
  };
})();
