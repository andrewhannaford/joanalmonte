// The skills track sheet. It is a plain table that works without this file; this only adds the highlight:
// hover, focus or tap a column head and that project's clips light up while the others dim; hover or tap a skill
// and the projects that used it light up (their clips on the timeline above too).
import { $, $$ } from './util.js';

export function initSkills(app) {
  const wrap = $('sheets');
  if (!wrap) return;
  const heads = $$('.col-h', wrap);
  let pinned = '', hover = '';

  function paint(col, row) {
    if (col) wrap.dataset.col = col; else delete wrap.dataset.col;
    wrap.classList.toggle('has-row', !!row);
    $$('tr[data-uses]', wrap).forEach((r) => r.classList.toggle('is-hl', !!row && r === row));
    const on = col ? [col] : row ? row.dataset.uses.split(' ') : [];
    heads.forEach((h) => h.classList.toggle('is-lit', on.includes(h.dataset.col)));
    app.clips.forEach((c) => c.classList.toggle('is-hl', on.includes(c.dataset.id)));
    if (app.byId.ga) app.byId.ga.classList.toggle('is-hl', on.includes('ga'));
  }
  const show = () => paint(hover || pinned, null);

  heads.forEach((h) => {
    const col = h.dataset.col;
    h.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { hover = col; show(); } });
    h.addEventListener('pointerleave', () => { hover = ''; show(); });
    h.addEventListener('focus', () => { hover = col; show(); });
    h.addEventListener('blur', () => { hover = ''; show(); });
    h.addEventListener('click', () => {
      pinned = pinned === col ? '' : col;
      heads.forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.col === pinned)));
      show();
    });
  });
  $$('tr[data-uses] th', wrap).forEach((th) => {
    const row = th.parentNode;
    th.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') paint('', row); });
    th.addEventListener('pointerleave', show);
    th.addEventListener('click', () => paint('', row.classList.contains('is-hl') ? null : row));
  });
  document.addEventListener('pointerdown', (e) => {
    if (!wrap.contains(e.target) && (pinned || wrap.classList.contains('has-row'))) {
      pinned = '';
      heads.forEach((x) => x.setAttribute('aria-pressed', 'false'));
      show();
    }
  });
}
