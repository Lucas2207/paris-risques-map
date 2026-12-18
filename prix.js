// Prix au m² : achat (ventes réelles, DVF) et location (loyers d'annonce de l'ANIL par commune, loyers de référence par quartier de Paris).
// Couche de carte, fiches, fenêtres de quartier et d'IRIS, comparateur. Données : scripts/build_prix.py.
let priceData;
const priceReady = getJson('prix.json').then((json) => { priceData = json; return json; });

function priceOf(table, code) {
  const values = priceData?.[table]?.[String(code)];
  return values ? Object.fromEntries(priceData.champs.map((name, i) => [name, values[i]])) : null;
}
const priceRef = () => (priceData ? priceOf('ensembles', avgPc() ? 'pc' : 'paris') : null);
const rentOf = (code) => priceData?.loyers[String(code)] || null; // commune : { app, app12, app3, mai } = [loyer, bas, haut, annonces, 1 si propre à la commune]
const rentRefOf = (code) => priceData?.encadrement[String(code)] || null; // quartier : { vide, meuble } = [référence, minoré, majoré], et par nombre de pièces
const evolution = (p) => (p?.app && p?.app_prec ? (p.app / p.app_prec - 1) * 100 : null);
const monthYear = (iso) => new Date(`${iso}T12:00`).toLocaleDateString(LOCALES[lang], { month: 'long', year: 'numeric' });
const pricePeriod = () => (priceData ? `${monthYear(priceData.ventes.debut)} – ${monthYear(priceData.ventes.fin)}` : '');

const PRICE_INDICATORS = {
  sale: { ramp: 'teal', value: (table, code) => priceOf(table, code)?.app ?? null, text: (v) => `${number(v)} €/m²` },
  evolution: { ramp: 'teal', value: (table, code) => evolution(priceOf(table, code)), text: (v) => `${v > 0 ? '+' : ''}${number(v, 1)} %` },
  house: { ramp: 'teal', value: (table, code) => priceOf(table, code)?.mai ?? null, text: (v) => `${number(v)} €/m²` },
  // Location : pas de source publique par IRIS
  rent: { ramp: 'teal', rent: true, value: (table, code) => (table === 'communes' ? rentOf(code)?.app[0] : rentRefOf(code)?.vide[0]) ?? null, text: (v) => `${number(v, 1)} €/m²` },
  rentSmall: { ramp: 'teal', rent: true, value: (table, code) => (table === 'communes' ? rentOf(code)?.app12[0] : rentRefOf(code)?.vide_pieces[0]) ?? null, text: (v) => `${number(v, 1)} €/m²` },
  rentBig: { ramp: 'teal', rent: true, value: (table, code) => (table === 'communes' ? rentOf(code)?.app3[0] : rentRefOf(code)?.vide_pieces[2]) ?? null, text: (v) => `${number(v, 1)} €/m²` },
};
const priceText = (key, v) => (v === null || v === undefined || Number.isNaN(v) ? '—' : PRICE_INDICATORS[key].text(v));
const priceLevel = () => document.getElementById('price-level').value;
// Loyer : la mesure n'est pas la même selon l'échelle, le libellé le dit
const priceLabel = (key) => t(`pind_${key}${PRICE_INDICATORS[key].rent && priceLevel() !== 'communes' ? '_ref' : ''}`);

function salesHtml(table, code) {
  const p = priceOf(table, code);
  const ref = priceRef();
  if (!p || !p.app) return `<p class="note">${t('priceFew').replace('{n}', number(p?.app_n || 0)).replace('{min}', priceData.min)}</p>`;
  const change = evolution(p);
  const years = priceData.series[table]?.[String(code)];
  const row = (label, value) => `<dt>${label}</dt><dd>${value}</dd>`;
  return `<dl class="facts">${row(t('priceMedian'), `${number(p.app)} €/m²<br>${vsRegion(p.app, ref?.app)}`)}`
    + `${row(t('priceHalf'), `${number(p.app_q1)} – ${number(p.app_q3)} €/m²`)}`
    + `${row(t('priceChange'), change === null ? '—' : priceText('evolution', change))}`
    + `${row(t('priceCount'), number(p.app_n))}`
    + `${p.mai ? row(t('priceHouse'), `${number(p.mai)} €/m² <small>(${number(p.mai_n)})</small>`) : ''}</dl>`
    + (years ? `<table class="series"><tr>${priceData.annees.map((y) => `<th>${y}</th>`).join('')}</tr><tr>${years.map((v) => `<td>${v ? number(v) : '—'}</td>`).join('')}</tr></table><p class="note">${t('priceYears')}</p>` : '');
}
function rentHtml(table, code) {
  const row = (label, value) => `<dt>${label}</dt><dd>${value}</dd>`;
  if (table === 'communes') {
    const r = rentOf(code);
    if (!r) return '';
    const line = (key, v) => row(t(key), `${number(v[0], 1)} €/m²<br><small>${number(v[1])} – ${number(v[2])} €</small>${v[4] ? '' : ' *'}`);
    return `<dl class="facts">${line('rentAll', r.app)}${line('rentSmall', r.app12)}${line('rentBig', r.app3)}${line('rentHouse', r.mai)}</dl>`
      + `<p class="note">${t('rentNote').replace('{y}', priceData.loyers_annee)}${Object.values(r).some((v) => !v[4]) ? ` ${t('rentPooled')}` : ''}</p>`;
  }
  // IRIS parisien : loyer de son quartier
  const quarter = table === 'iris' ? (String(code).startsWith('751') ? Number(String(code).slice(5, 7)) : null) : code;
  const r = rentRefOf(quarter);
  if (!r) return `<p class="note">${t('rentNoSector')}</p>`;
  const line = (key, name) => row(t(key), `${number(r[name][0], 1)} €/m²<br><small>${t('rentCap')} ${number(r[name][2], 1)} €</small>`);
  return `<dl class="facts">${line('rentEmpty', 'vide')}${line('rentFurnished', 'meuble')}</dl>`
    + `<table class="series"><tr>${[1, 2, 3, 4].map((n) => `<th>${n}${n === 4 ? '+' : ''} ${t('rentRooms')}</th>`).join('')}</tr><tr>${r.vide_pieces.map((v) => `<td>${number(v, 1)} €</td>`).join('')}</tr></table>`
    + `<p class="note">${table === 'iris' ? `${t('rentOfQuarter')} ` : ''}${t('rentRefNote').replace('{y}', priceData.encadrement_annee)}</p>`;
}
const priceHtml = (table, code) => (priceData ? `<p class="sub">${t('priceBuy')}, ${pricePeriod()}</p>${salesHtml(table, code)}<p class="sub">${t('priceRent')}</p>${rentHtml(table, code)}<p class="note">${t('srcPrice')}</p>` : '');
const priceDetails = (table, code) => (priceData ? `<details class="housing-box"><summary>${t('price')}</summary>${priceHtml(table, code)}</details>` : '');

// Loyer : pas de chiffre par IRIS, la carte repasse au quartier (avant que la couche ne se redessine)
(() => {
  const level = document.getElementById('price-level');
  const indicator = document.getElementById('price-indicator');
  const check = () => {
    const rent = Boolean(PRICE_INDICATORS[indicator.value]?.rent);
    [...level.options].find((o) => o.value === 'secteurs').disabled = rent;
    if (rent && level.value === 'secteurs') level.value = 'quartiers';
    document.getElementById('price-rent-note').hidden = !rent;
  };
  indicator.addEventListener('change', check);
})();

zoneLayer({
  box: 'show-price', prefix: 'price', ready: priceReady,
  keys: () => Object.keys(PRICE_INDICATORS), label: priceLabel, text: priceText,
  value: (table, code, key) => PRICE_INDICATORS[key].value(table, code),
  ramp: (key) => PRICE_INDICATORS[key].ramp,
  period: () => (PRICE_INDICATORS[document.getElementById('price-indicator').value].rent ? (priceLevel() === 'communes' ? priceData.loyers_annee : priceData.encadrement_annee) : pricePeriod()),
  gap: (table, code) => ((housingOf(table, code)?.log || 0) < HOUSING_MIN ? 'empty' : 'few'), gapLabel: () => t('priceTooFew').replace('{min}', priceData.min),
  gapText: (table, code) => {
    const h = housingOf(table, code);
    return (h?.log || 0) < HOUSING_MIN ? homesText(h) : t('priceTooFew').replace('{min}', priceData.min);
  },
});
