// Diagnostic de performance énergétique (ADEME, DPE des logements existants depuis juillet 2021) :
// par arrondissement / commune, quartier administratif ou IRIS. Couche de carte, fiches, fenêtres et comparateur.
let dpeData;
const dpeReady = getJson('dpe.json').then((json) => { dpeData = json; return json; });
const DPE_LABELS = 'ABCDEFG'.split('');
// Couleurs officielles de l'étiquette énergie
const DPE_COLORS = { A: '#009c6d', B: '#52b153', C: '#a5cc74', D: '#f4e70f', E: '#f0b40f', F: '#eb8235', G: '#d7221f' };
const GES_COLORS = { A: '#f6edfd', B: '#e4c7fb', C: '#d4a9f6', D: '#cb95f3', E: '#ba72ef', F: '#a74deb', G: '#8a19df' };
const DPE_MIN = 30; // moins de logements diagnostiqués : pas de pourcentage sur la carte

function dpeOf(table, code) {
  const values = dpeData?.[table]?.[String(code)];
  if (!values) return null;
  const d = Object.fromEntries(dpeData.champs.map((name, i) => [name, values[i]]));
  d.n = DPE_LABELS.reduce((s, l) => s + d[`e${l}`], 0);
  return d;
}
function dpeRef() {
  if (!dpeData) return null;
  const sum = {};
  refCommunes().forEach((c) => {
    const d = dpeOf('communes', c.properties.NISCODE);
    if (d) Object.entries(d).forEach(([k, v]) => { sum[k] = (sum[k] || 0) + v; });
  });
  return Object.keys(sum).length ? sum : null;
}
const dpePeriod = () => (dpeData ? `${dpeData.debut.slice(0, 4)}–${dpeData.fin.slice(0, 4)}` : '');
// Date de la base ADEME (renouvelée chaque semaine, reprise automatiquement : scripts/maj_dpe.py)
const dpeUpdated = () => (dpeData?.maj ? `${t('dpeUpdated')} ${new Date(dpeData.maj).toLocaleDateString(LOCALES[lang], { day: 'numeric', month: 'long', year: 'numeric' })}` : '');
const pctOf = (part, whole) => (whole > 0 ? (part / whole) * 100 : null);
const gesTotal = (d) => DPE_LABELS.reduce((s, l) => s + d[`g${l}`], 0);
const DPE_INDICATORS = {
  fg: { value: (d) => pctOf(d.eF + d.eG, d.n), pct: true, ramp: 'red' },
  g: { value: (d) => pctOf(d.eG, d.n), pct: true, ramp: 'red' },
  efg: { value: (d) => pctOf(d.eE + d.eF + d.eG, d.n), pct: true, ramp: 'red' },
  abc: { value: (d) => pctOf(d.eA + d.eB + d.eC, d.n), pct: true, ramp: 'green' },
  conso: { value: (d) => (d.conso_n > 0 ? d.conso_sum / d.conso_n : null), ramp: 'red' },
  gesfg: { value: (d) => pctOf(d.gF + d.gG, gesTotal(d)), pct: true, ramp: 'red' },
};
const dpeValue = (key, d) => (d && d.n >= DPE_MIN ? DPE_INDICATORS[key].value(d) : null);
const dpeText = (key, v) => {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return DPE_INDICATORS[key].pct ? `${number(v, v < 10 ? 1 : 0)} %` : `${number(v, 0)} kWh/m²`;
};

// Répartition A → G : barres aux couleurs officielles, nombre, part et part de la moyenne de référence
function dpeBars(d, ref, prefix, colors, total, refTotal) {
  const max = Math.max(...DPE_LABELS.map((l) => pctOf(d[`${prefix}${l}`], total) || 0), 1);
  return `<table class="dpe-bars"><tr><th></th><th></th><th>${t('housingCount')}</th><th>%</th><th class="ref">${ref ? t('regionAvg') : ''}</th></tr>`
    + DPE_LABELS.map((l) => {
      const share = pctOf(d[`${prefix}${l}`], total);
      const refShare = ref ? pctOf(ref[`${prefix}${l}`], refTotal) : null;
      return `<tr><th scope="row"><span class="dpe-letter" style="background:${colors[l]}">${l}</span></th>`
        + `<td class="bar"><i style="width:${((share || 0) / max) * 100}%;background:${colors[l]}"></i></td>`
        + `<td>${number(d[`${prefix}${l}`])}</td><td>${share === null ? '—' : `${number(share, share < 10 ? 1 : 0)} %`}</td>`
        + `<td class="ref">${refShare === null ? '' : `${number(refShare, refShare < 10 ? 1 : 0)} %`}</td></tr>`;
    }).join('') + '</table>';
}

function dpeHtml(d, ref) {
  if (!d || !d.n) return `<p class="note">${t('dpeNone')}</p>`;
  const few = d.n < DPE_MIN ? `<p class="note">${t('dpeFew')}</p>` : '';
  const line = (key) => `${t(`dind_${key}`)} : <b>${dpeText(key, DPE_INDICATORS[key].value(d))}</b>${ref ? ` · ${t('regionAvg')} : ${dpeText(key, DPE_INDICATORS[key].value(ref))}` : ''}`;
  return `<p>${t('dpeCount').replace('{n}', number(d.n)).replace('{p}', dpePeriod())}</p>${few}`
    + `<p class="sub">${t('dpeEnergy')}</p>${dpeBars(d, ref, 'e', DPE_COLORS, d.n, ref?.n)}`
    + `<p>${line('fg')}<br>${line('abc')}<br>${line('conso')}</p>`
    + `<details><summary>${t('dpeClimate')}</summary>${dpeBars(d, ref, 'g', GES_COLORS, gesTotal(d), ref ? gesTotal(ref) : 0)}</details>`
    + `<p class="note">${t('dpeNote')}</p><p class="note">${t('srcDpe')}. ${dpeUpdated()}</p>`;
}

// Bloc repliable pour les fenêtres de quartier et d'IRIS
const dpeDetails = (table, code) => (dpeData && dpeOf(table, code)
  ? `<details class="housing-box"><summary>${t('dpe')}</summary>${dpeHtml(dpeOf(table, code), dpeRef())}</details>` : '');

zoneLayer({
  box: 'show-dpe', prefix: 'dpe', ready: dpeReady,
  keys: () => Object.keys(DPE_INDICATORS), label: (key) => t(`dind_${key}`), text: dpeText,
  value: (table, code, key) => dpeValue(key, dpeOf(table, code)),
  ramp: (key) => DPE_INDICATORS[key].ramp, period: dpePeriod,
  // Peu de DPE : parce qu'il n'y a pas de logements, ou malgré des logements
  gap: (table, code) => ((housingOf(table, code)?.log || 0) < HOUSING_MIN ? 'empty' : 'few'), gapLabel: () => t('dpeTooFew'),
  gapText: (table, code) => {
    const h = housingOf(table, code);
    return (h?.log || 0) < HOUSING_MIN ? homesText(h) : t('dpeOnly').replace('{d}', number(dpeOf(table, code)?.n || 0)).replace('{n}', number(h.log));
  },
});
const writeDpeUpdated = () => { document.getElementById('dpe-updated').textContent = dpeUpdated(); };
dpeReady.then(writeDpeUpdated).catch(console.error);
onLanguage(writeDpeUpdated);
