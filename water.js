// Eau du robinet : liens vers les résultats officiels du contrôle sanitaire et vers Eau de Paris, note PFAS
(() => {
  const box = document.getElementById('water-panel');
  const draw = () => {
    box.innerHTML = `<p class="note">${t('addressWaterText')}</p>` + waterLinksHtml() + pfasHtml();
  };
  draw();
  onLanguage(draw);
})();
