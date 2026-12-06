// Recherche d'adresse dans la Base Adresse Nationale (adresses.json, chargé au premier usage) : point sur la carte et fenêtre avec les chiffres de l'IRIS, du quartier et de l'arrondissement
(() => {
  const form = document.getElementById('address-form');
  const input = document.getElementById('address');
  const message = document.getElementById('address-msg');
  const results = document.getElementById('address-results');
  const marker = L.layerGroup().addTo(map);
  let found = [];
  let areas = {};
  let crimeFilter = 'all';
  const highlight = L.layerGroup().addTo(map);
  // Contour du territoire dont la section est ouverte (quartier par défaut)
  function outline(part) {
    highlight.clearLayers();
    const feature = areas[part] || areas.quarter;
    if (feature) L.geoJSON(feature, { pane: 'highlight', interactive: false, style: { color: '#f59e0b', weight: 4, fillColor: '#f59e0b', fillOpacity: 0.12 } }).addTo(highlight);
  }

  const say = (text) => { message.textContent = text || ''; message.hidden = !text; };
  const label = (r) => r.label;
  const inFeature = (point, feature) => inGeometry([point.lng, point.lat], feature.geometry);
  const named = (names) => names[lang] || names.fr;

  function communeStats(commune) {
    const p = commune.properties;
    const region = regionFigures();
    let html = '';
    if (population) {
      const year = population.annees[population.annees.length - 1];
      const residents = getPopulation(p.NISCODE, year);
      html += `${t('inhabitants')} (${year}) : ${number(residents)}<br>${t('density')} : ${number(Math.round(residents / (p.AREA / 1e6)))} ${vsRegion(residents / (p.AREA / 1e6), region?.density)}<br>${t('area')} : ${number(p.AREA / 1e6, 2)} km²`;
    }
    if (crimeData && population && region) {
      const i = region.crimeIndex;
      const record = crimeData.communes[p.NISCODE];
      const residents = getPopulation(p.NISCODE, region.crimeYear);
      const rows = Object.keys(crimeData.indicateurs).map((key) => {
        const rate = record[key][i] === null ? null : (record[key][i] / residents) * 1000;
        const gap = rate === null ? null : Math.round((rate / region.rate[key] - 1) * 100);
        return `<tr data-row="${key}"${crimeFilter !== 'all' && crimeFilter !== key ? ' hidden' : ''}><td><button type="button" class="pick" data-indicator="${key}" aria-pressed="false" title="${t('addressShowLayer')}">${t(`ind_${key}`)}</button></td><td>${number(rate, rate < 1 ? 2 : rate < 10 ? 1 : 0)}</td><td>${number(region.rate[key], region.rate[key] < 1 ? 2 : region.rate[key] < 10 ? 1 : 0)}</td>`
          + `<td class="vs">${gap === null ? '' : `${gap > 0 ? '▲ +' : gap < 0 ? '▼ ' : '= '}${number(gap)} %`}</td></tr>`;
      }).join('');
      html += `<p class="sub">${t('addressCrime')} (${region.crimeYear}), ${t('addressPer1000')}</p><select data-crime-filter aria-label="${t('addressFactChoice')}"><option value="all">${t('addressAllFacts')}</option>${Object.keys(crimeData.indicateurs).map((key) => `<option value="${key}"${key === crimeFilter ? ' selected' : ''}>${t(`ind_${key}`)}</option>`).join('')}</select><p class="note">${t('addressPickHint')}</p><table class="series"><tr><th></th><th>${communeName(p)}</th><th>${t('regionAvg')}</th><th></th></tr>${rows}</table>`;
    }
    return html;
  }


  // --- Qualité de l'air à l'adresse : cellule de 1 km et pixel de 12,5 m (Airparif) ---
  const streetImages = {};
  function streetClass(pollutant, year, latlng) {
    const api = window.airApi;
    const [[south, west], [north, east]] = api.STREET.bbox;
    if (latlng.lng < west || latlng.lng > east || latlng.lat < south || latlng.lat > north) return Promise.resolve(null);
    const key = `${api.STREET.dir}/${pollutant}_${year}`;
    streetImages[key] = streetImages[key] || new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        resolve(ctx);
      };
      img.onerror = () => resolve(null);
      img.src = `${DATA}${key}.png`;
    });
    return streetImages[key].then((ctx) => {
      if (!ctx) return null;
      const { width, height } = ctx.canvas;
      const [r, g, b, a] = ctx.getImageData(Math.floor(((latlng.lng - west) / (east - west)) * width), Math.floor(((north - latlng.lat) / (north - south)) * height), 1, 1).data;
      if (a === 0) return null;
      const dist = (c) => (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2;
      return api.RGB.reduce((best, c, i) => (dist(c) < dist(api.RGB[best]) ? i : best), 0);
    });
  }
  async function airFor(latlng) {
    const api = window.airApi;
    if (!api) return null;
    const data = await api.load();
    const cell = data.features.find((f) => inGeometry([latlng.lng, latlng.lat], f.geometry));
    const years = data.annees;
    const grid = cell ? { props: cell.properties, year: years[years.length - 1], index: years.length - 1 } : null;
    const streetYear = api.STREET.years[0];
    const street = {};
    await Promise.all(api.STREET.pollutants.map(async (k) => { street[k] = await streetClass(k, streetYear, latlng); }));
    return { grid, street, streetYear };
  }
  function airHtml(air) {
    if (!air || (!air.grid && Object.values(air.street).every((v) => v === null))) return `<p class="note">${t('addressAirNone')}</p>`;
    const { LEGAL, BREAKS } = window.airApi;
    const NAME = { no2: 'NO₂', pm10: 'PM10', pm25: 'PM2,5' };
    const classText = (k, i) => { const b = BREAKS[k]; return i === 0 ? `≤ ${number(b[0], 1)}` : i === 4 ? `> ${number(b[3], 1)}` : `${number(b[i - 1], 1)} – ${number(b[i], 1)}`; };
    let html = '';
    if (air.grid) {
      const { props, index, year } = air.grid;
      const rows = ['no2', 'pm10', 'pm25'].map((k) => {
        const v = props[k][index];
        const l = LEGAL[k];
        return `<tr><td>${NAME[k]}</td><td>${number(v, 1)}</td><td>${l.now}${v > l.now ? ' <b class="vs">▲</b>' : ''}</td><td>${l.y2030}${v > l.y2030 ? ' <b class="vs">▲</b>' : ''}</td><td>${l.who}${v > l.who ? ' <b class="vs">▲</b>' : ''}</td></tr>`;
      }).join('');
      html += `<p class="sub">${t('addressAirGrid')} (${year}, µg/m³)</p><table class="series"><tr><th></th><th>${t('addressHere')}</th><th>${t('air_thr_now')}</th><th>${t('air_thr_y2030')}</th><th>${t('air_thr_who')}</th></tr>${rows}</table>`;
    }
    const streetRows = ['no2', 'pm10', 'pm25'].filter((k) => air.street[k] !== null && air.street[k] !== undefined)
      .map((k) => `<tr><td>${NAME[k]}</td><td>${classText(k, air.street[k])}</td></tr>`).join('');
    if (streetRows) html += `<p class="sub">${t('addressAirStreet')} (${air.streetYear}, µg/m³)</p><table class="series">${streetRows}</table>`;
    return `${html}<p class="note">${t('addressAirNote')}</p>`;
  }

  // --- Eau du robinet : résultats officiels du contrôle sanitaire (ministère de la Santé) et Eau de Paris ---
  const waterHtml = (r) => waterTextHtml(r.pc.slice(0, 2), r.pc)
    + waterLinksHtml(r.pc.slice(0, 2))
    + pfasHtml();

  // Bruit : tranche de décibels lue sur la carte de Bruitparif
  function bandText(b) {
    if (!b || b.lo === null || b.lo === undefined) return '—';
    if (b.lo === 0) return `${t('noiseBelow')} ${number(b.hi)} dB`;
    if (b.lo >= 75) return `${t('noiseAtLeast')} ${number(b.lo)} dB`;
    return `${number(b.lo)}–${number(b.hi)} dB`;
  }
  function noiseHtml(noise) {
    if (!noise || Object.values(noise).every((v) => !v || v.lo === null || v.lo === undefined)) return `<p class="note">${t('addressNoiseNone')}</p>`;
    const rows = ['multi', 'road', 'rail', 'air'].map((k) => `<tr><td>${t(`noiseSource_${k}`)}</td><td>${bandText(noise[k])}</td><td>${noise[k]?.year ?? ''}</td></tr>`).join('');
    return `<table class="series"><tr><th></th><th>Lden</th><th></th></tr>${rows}</table><p class="note">${t('noiseGuideNote')}</p>`;
  }

  // Résumé de tête : chaque ligne nomme le territoire auquel le chiffre s'applique (commune entière, quartier, adresse)
  function gapBadge(value, reference) {
    if (!reference) return '';
    const gap = Math.round((value / reference - 1) * 100);
    if (gap === 0) return `<span class="vs">= ${t('regionAvg')}</span>`;
    return `<span class="vs"><span class="arrow ${gap > 0 ? 'up' : 'down'}">${gap > 0 ? '▲' : '▼'}</span> ${gap > 0 ? '+' : ''}${number(gap)} % ${t('summaryVsRegion')}</span>`;
  }
  function summaryHtml(commune, quarter, air, noise) {
    const region = regionFigures();
    const line = (label, scope, value) => `<div class="sum"><span>${label} <small>(${scope})</small></span><span>${value}</span></div>`;
    let html = '';
    if (commune && region && crimeData && population) {
      // Pas de total « tous faits » au SSMSI : le résumé prend les cambriolages de logement
      const p = commune.properties;
      const rate = (crimeData.communes[p.NISCODE].cambriolage_habitation[region.crimeIndex] / getPopulation(p.NISCODE, region.crimeYear)) * 1000;
      html += line(`${t('summaryCrime')} · ${communeName(p)}`, `${t('summaryWholeCommune')}, ${region.crimeYear}`, `${number(rate, 1)} ${t('addressPer1000')} ${gapBadge(rate, region.rate.cambriolage_habitation)}`);
    }
    if (quarter && quarter.properties.code < 900 && quarter.properties.densite) {
      const p = quarter.properties;
      html += line(`${t('density')} · ${quarterName(p)}`, t('summaryQuarter'), `${number(Math.round(p.densite))} ${gapBadge(p.densite, region?.density)}`);
    }
    if (air?.grid) {
      const { props, index, year } = air.grid;
      const who = window.airApi.LEGAL.no2.who;
      const v = props.no2[index];
      if (v !== null) html += line(`NO₂`, `${t('summaryAirCell')}, ${year}`, `${number(v, 1)} µg/m³ ${v > who ? `<span class="vs"><span class="arrow up">▲</span> ${t('summaryAboveWho')}</span>` : `<span class="vs"><span class="arrow down">▼</span> ${t('summaryBelowWho')}</span>`}`);
    }
    const road = noise?.road;
    if (road && road.lo !== null && road.lo !== undefined) {
      const mark = road.lo >= 55 ? `<span class="vs"><span class="arrow up">▲</span> ${t('summaryAboveWhoNoise')}</span>` : road.hi <= 50 ? `<span class="vs"><span class="arrow down">▼</span> ${t('summaryBelowWhoNoise')}</span>` : '';
      html += line(t('summaryNoise'), `${t('summaryNoiseCell')}, ${road.year}`, `${bandText(road)} ${mark}`);
    }
    return html ? `<div class="summary"><p class="sub">${t('summaryTitle')}</p>${html}</div>` : '';
  }

  async function popup(r, latlng) {
    const [sectors, , air, noise, accidents] = await Promise.all([sectorsReady(), quartersReady, airFor(latlng).catch((error) => { console.error(error); return null; }), window.noiseApi.at(latlng).catch((error) => { console.error(error); return null; }), window.accidentsApi.near(latlng).catch((error) => { console.error(error); return null; })]);
    const commune = communes.find((c) => inFeature(latlng, c.layer.feature));
    const quarter = quartersData.features.find((f) => inFeature(latlng, f));
    const sector = sectors.features.find((f) => inFeature(latlng, f));
    const open = { sector: false, quarter: false, commune: false, air: false, noise: false, accidents: false, water: false };
    const part = (id, title, name, body) => `<details data-part="${id}"${open[id] ? ' open' : ''}><summary><b>${title}</b> : ${name}</summary>${body}</details>`;
    let rows = '';
    if (sector) {
      const p = sector.properties;
      rows += part('sector', t('addressSector'), named(p.nom), `${t('inhabitants')} (2022) : ${number(p.population)}<br>${t('density')} : ${p.densite === null ? '—' : `${number(Math.round(p.densite))} ${vsRegion(p.densite, regionFigures()?.density)}`}`);
    }
    if (quarter) {
      const p = quarter.properties;
      rows += part('quarter', t('addressQuarter'), quarterName(p), `${t('inhabitants')} (2022) : ${number(p.population)}<br>${t('density')} : ${number(Math.round(p.densite))} ${vsRegion(p.densite, regionFigures()?.density)}`);
    }
    if (commune) rows += part('commune', t('addressCommune'), communeName(commune.properties), communeStats(commune));
    rows += part('air', t('air'), '', airHtml(air)).replace(' : </summary>', '</summary>');
    rows += part('noise', t('addressNoise'), '', noiseHtml(noise)).replace(' : </summary>', '</summary>');
    if (accidents) rows += part('accidents', t('addressAccidents'), '', `<p>${accidents.total ? t('addressAccidentsText').replace('{r}', accidents.radius).replace('{n}', number(accidents.total)).replace('{s}', number(accidents.serious)) : t('addressAccidentsNone').replace('{r}', accidents.radius)}</p><p class="note">${t('accidentsNote')}</p>`).replace(' : </summary>', '</summary>');
    if (r.street) rows += part('water', t('addressWater'), '', waterHtml(r)).replace(' : </summary>', '</summary>');
    const buttons = `<div class="row">${commune ? `<button type="button" class="action" data-commune="${commune.properties.NISCODE}">${t('zoomCommune')}</button>` : ''}`
      + `${quarter ? compareButton(`q:${quarter.properties.code}`) : ''}</div>`;
    areas = { sector, quarter, commune: commune?.layer.feature };
    return `<div class="address-popup"><b>${label(r)}</b>${r.estimated ? `<p class="note">${t('addressEstimated')}</p>` : ''}${summaryHtml(commune, quarter, air, noise)}${rows}${buttons}<small>${t('regionAvgNote')}<br>${t('addressSource')}</small></div>`;
  }

  async function show(r) {
    const latlng = L.latLng(r.lat, r.lon);
    results.hidden = true;
    say('');
    marker.clearLayers();
    L.marker(latlng, { title: label(r) }).addTo(marker);
    map.setView(latlng, Math.max(map.getZoom(), 16), { animate: true });
    const content = await popup(r, latlng);
    const box = L.popup({ maxWidth: 320, offset: [0, -45], autoPan: true, autoPanPaddingTopLeft: window.innerWidth > 700 ? [330, 20] : [15, 15], autoPanPaddingBottomRight: [20, 20] })
      .setLatLng(latlng).setContent(content);
    box.once('remove', () => highlight.clearLayers());
    box.openOn(map);
    outline('quarter');
  }


  // --- Recherche dans le registre : rue, numéro, code postal ou commune ---
  let parisRegistry;
  let pcRegistry;
  const ABBREVIATIONS = { av: 'avenue', ave: 'avenue', bd: 'boulevard', bld: 'boulevard', boul: 'boulevard', pl: 'place', st: 'saint', ste: 'sainte', r: 'rue',
    fg: 'faubourg', fbg: 'faubourg', imp: 'impasse', pass: 'passage', sq: 'square', all: 'allee', crs: 'cours', q: 'quai', rte: 'route', vla: 'villa', ch: 'chemin' };
  const plain = (text) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean).map((w) => ABBREVIATIONS[w] || w);
  const prepare = (json) => {
    json.rues.forEach((street) => {
      street.tokens = [plain(street.fr), plain(street.nl)];
      street.towns = [plain(street.m[0]).join(' '), plain(street.m[1]).join(' ')];
      street.list = street.h.split(' ');
    });
    return json;
  };
  // Paris toujours ; petite couronne (adresses_pc.json, 9 Mo) seulement si la case est cochée
  const loadRegistry = async () => {
    parisRegistry = parisRegistry || getJson('adresses.json').then(prepare);
    if (!petiteCouronne) return parisRegistry;
    pcRegistry = pcRegistry || getJson('adresses_pc.json').then(prepare);
    const [paris, pc] = await Promise.all([parisRegistry, pcRegistry]);
    return { echelle: paris.echelle, rues: paris.rues.concat(pc.rues) };
  };
  // « 75015 Paris (15e arrondissement) » ou « 92100 Boulogne-Billancourt »
  const townOf = (street) => (street.c.startsWith('751') ? `Paris (${street.m[0]})` : street.m[0]);
  const numeric = (n) => parseInt(n, 10) || 0;
  const pointOf = (street, scale, index) => {
    let lat = 0; let lon = 0;
    for (let i = 0; i <= index; i += 1) { lat += street.p[2 * i]; lon += street.p[2 * i + 1]; }
    return [lat / scale, lon / scale];
  };
  const resultFor = (street, scale, index) => {
    const [lat, lon] = pointOf(street, scale, index);
    const number = street.list[index];
    const name = lang === 'nl' ? street.nl : street.fr;
    const town = lang === 'nl' ? street.m[1] : street.m[0];
    return { lat, lon, number, street: name, pc: street.pc, label: `${number ? `${number} ` : ''}${name}, ${street.pc} ${street.c.startsWith('751') ? `Paris (${town})` : town}` };
  };

  // « 29 rue de Rivoli », « 12 bis rue X, 75004 », « rue X 12 » : le numéro peut précéder ou suivre la voie
  const REPEAT = { b: 'B', bis: 'B', t: 'T', ter: 'T', q: 'Q', quater: 'Q' };
  function parse(query) {
    const [head, ...tail] = query.split(',');
    let tokens = head.trim().split(/\s+/);
    let number = null;
    const isNumber = (w) => /^\d{1,4}(bis|ter|quater|[a-z])?$/i.test(w);
    const clean = (w) => w.replace(/bis$/i, 'B').replace(/ter$/i, 'T').replace(/quater$/i, 'Q').toUpperCase();
    // Code postal (5 chiffres commençant par 75, 92, 93 ou 94) n'importe où
    let postcode = null;
    const POSTCODE = /^(75|92|93|94)\d{3}$/;
    const all = [...tokens, ...tail.join(' ').trim().split(/\s+/)].filter(Boolean);
    all.forEach((w) => { if (POSTCODE.test(w)) postcode = w; });
    tokens = tokens.filter((w) => !POSTCODE.test(w));
    if (tokens.length > 1 && isNumber(tokens[0])) {
      number = clean(tokens.shift());
      if (tokens.length > 1 && REPEAT[tokens[0].toLowerCase()]) number += REPEAT[tokens.shift().toLowerCase()];
    } else {
      for (let k = tokens.length - 1; k > 0; k -= 1) {
        if (isNumber(tokens[k])) {
          number = clean(tokens[k]);
          const next = tokens[k + 1];
          tokens.splice(k, next && REPEAT[next.toLowerCase()] ? 2 : 1);
          if (next && REPEAT[next.toLowerCase()]) number += REPEAT[next.toLowerCase()];
          break;
        }
      }
    }
    // Les indices de répétition de la BAN sont en minuscules collées (12bis, 4ter) : on compare sans tenir compte de la casse
    const town = tail.join(' ').split(/\s+/).filter((w) => w && !POSTCODE.test(w) && !/^paris$/i.test(w));
    return { street: plain(tokens.join(' ')), number, postcode, town: plain(town.join(' ')).join(' ') };
  }

  async function search(query) {
    const json = await loadRegistry();
    const { street, number, postcode, town } = parse(query);
    if (!street.length) return { results: [] };
    const match = (words, townText) => {
      const list = [];
      json.rues.forEach((entry) => {
        if (postcode && entry.pc !== postcode) return;
        if (townText && !entry.towns.some((name) => name.includes(townText))) return;
        const text = words.join(' ');
        const best = Math.max(...entry.tokens.map((tokens) => {
          if (tokens.join(' ') === text) return 3;
          if (tokens.join(' ').startsWith(text)) return 2;
          return words.every((w) => tokens.some((x) => x.startsWith(w))) ? 1 : 0;
        }));
        if (best) list.push({ entry, best });
      });
      return list;
    };
    let scored = match(street, town);
    // « Rue de Vaugirard 15e » : à défaut de voie, les derniers mots sont l'arrondissement
    for (let k = 1; !scored.length && !town && k <= 2 && street.length > k; k += 1) {
      scored = match(street.slice(0, -k), street.slice(-k).join(' '));
    }
    const top = Math.max(0, ...scored.map((x) => x.best));
    const streets = scored.filter((x) => x.best === top).map((x) => x.entry).slice(0, 30);
    if (!number) return { results: streets.slice(0, 8).map((entry) => ({ ...resultFor(entry, json.echelle, Math.floor(entry.list.length / 2)), label: `${entry.fr}, ${entry.pc} ${townOf(entry)}`, number: null, street: entry.fr })) };
    const norm = (n) => n.toUpperCase().replace(/BIS$/, 'B').replace(/TER$/, 'T').replace(/QUATER$/, 'Q');
    const exact = streets.map((entry) => ({ entry, index: entry.list.findIndex((n) => norm(n) === number) })).filter((x) => x.index >= 0);
    if (exact.length) return { results: exact.map((x) => resultFor(x.entry, json.echelle, x.index)) };
    // Numéro absent du registre : position estimée entre les numéros voisins (signalée), puis numéros existants les plus proches
    const wanted = numeric(number);
    const near = [];
    const estimates = [];
    streets.forEach((entry) => {
      const numbers = entry.list.map((n, index) => ({ index, value: numeric(n) })).filter((x) => x.value > 0);
      const lower = numbers.filter((x) => x.value < wanted).sort((x, y) => y.value - x.value)[0];
      const upper = numbers.filter((x) => x.value > wanted).sort((x, y) => x.value - y.value)[0];
      if (lower && upper && upper.value - lower.value <= 6) {
        const a = pointOf(entry, json.echelle, lower.index);
        const c = pointOf(entry, json.echelle, upper.index);
        const name = lang === 'nl' ? entry.nl : entry.fr;
        estimates.push({ lat: (a[0] + c[0]) / 2, lon: (a[1] + c[1]) / 2, estimated: true, number, street: name, pc: entry.pc,
          label: `${number} ${name}, ${entry.pc} ${townOf(entry)}` });
      }
      entry.list.map((n, index) => ({ index, gap: Math.abs(numeric(n) - wanted) + (numeric(n) % 2 === wanted % 2 ? 0 : 0.5) }))
        .sort((x, y) => x.gap - y.gap).slice(0, 3).forEach(({ index, gap }) => near.push({ ...resultFor(entry, json.echelle, index), gap }));
    });
    near.sort((x, y) => x.gap - y.gap);
    return { missing: number, results: [...estimates, ...near.slice(0, 6 - Math.min(estimates.length, 3))] };
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const query = input.value.trim();
    if (!query) return;
    say(t('addressSearching'));
    results.hidden = true;
    results.innerHTML = '';
    try {
      const outcome = await search(query);
      found = outcome.results;
      if (!found.length) { say(t('addressNone')); return; }
      if (!outcome.missing && found.length === 1) { show(found[0]); return; }
      say(outcome.missing ? t('addressMissing').replace('{n}', outcome.missing) : t('addressChoose'));
      results.innerHTML = found.slice(0, 8).map((r, i) => `<li><button type="button" class="action" data-i="${i}">${label(r)}${r.estimated ? ` (${t('addressEstimate')})` : ''}</button></li>`).join('');
      results.hidden = false;
    } catch (error) {
      console.error(error);
      say(t('addressError'));
    }
  });
  // Menu : un seul type de fait, ou tous
  document.addEventListener('change', (e) => {
    if (!e.target.matches?.('.address-popup [data-crime-filter]')) return;
    crimeFilter = e.target.value;
    e.target.closest('.address-popup').querySelectorAll('tr[data-row]').forEach((row) => { row.hidden = crimeFilter !== 'all' && row.dataset.row !== crimeFilter; });
  });
  // Section ouverte : son territoire est mis en évidence sur la carte
  document.addEventListener('toggle', (e) => {
    const part = e.target.closest?.('.address-popup') && e.target.dataset?.part;
    if (part) outline(e.target.open ? part : 'quarter');
  }, true);
  // Un type de fait : couche de criminalité sur la carte (un second clic la retire)
  document.addEventListener('click', (e) => {
    const button = e.target.closest('.address-popup [data-indicator]');
    if (!button) return;
    const on = button.getAttribute('aria-pressed') === 'true';
    if (on) crimeLayer.hide();
    else {
      // Le tableau compare à la moyenne régionale : la carte montre le même écart
      const metric = document.getElementById('crime-metric');
      if (metric.value !== 'vs') { metric.value = 'vs'; metric.dispatchEvent(new Event('change')); }
      crimeLayer.show(button.dataset.indicator, regionFigures().crimeYear);
    }
    document.querySelectorAll('.address-popup [data-indicator]').forEach((b) => b.setAttribute('aria-pressed', String(!on && b === button)));
  });
  results.addEventListener('click', (e) => {
    const button = e.target.closest('[data-i]');
    if (button) show(found[Number(button.dataset.i)]);
  });
  input.addEventListener('input', () => { if (!input.value) { say(''); results.hidden = true; marker.clearLayers(); } });
  onLanguage(() => { if (!results.hidden) { results.hidden = true; say(''); } });
})();
