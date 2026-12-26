// The program monitor while the film is not playing: the selected clip's screenshot (with its footage on demand),
// or for UPS, school and General Assembly the film's own scene for that clip, plus the caption underneath.
import { $, $$ } from './util.js';

// Captions that belong to no single clip: the closing title, UPS and General Assembly together, the black beat.
export const CAPS = {
  end: { title: 'Joan Almonte', dates: '2013 to now', line: 'Full-stack software engineer', href: '#contact', name: 'Joan Almonte' },
  split: { title: 'UPS Supply Chain Solutions and General Assembly', dates: '', line: '', href: '#experience',
    name: 'UPS Supply Chain Solutions and General Assembly' },
  gap: { title: '', dates: '', line: '', href: '#experience', name: 'the gap between school and work' }
};

// On phones a few captions have a compact title or date range (data-cap-title, data-cap-dates), so the caption
// keeps to the same number of lines and the monitor and the timeline share one screen.
const phone = matchMedia('(max-width: 759px)');
export const capData = (c) => {
  const d = c.dataset;
  return {
    title: (phone.matches && d.capTitle) || d.title, dates: (phone.matches && d.capDates) || d.dates,
    line: d.line, href: d.href, name: d.title
  };
};

export function captionFor(root, d) {
  root.querySelector('.js-title').textContent = d.title;
  root.querySelector('.js-dates').textContent = d.dates;
  root.querySelector('.js-line').textContent = d.line;
}

export function initMonitor(app) {
  const { clips, st, motionMQ } = app;
  const monitor = $('monitor'), img = $('mon-img'), cap = $('cap'), vt = $('vid-toggle'), vtText = $('vid-toggle-t');
  const loading = $('vid-loading');
  const vids = {}, posters = {};
  ['finish-it', 'rankero', 'synapse'].forEach((k) => {
    vids[k] = $(`vid-${k}`);
    posters[k] = `assets/video/${k.replace('-', '')}-poster.webp`;
  });

  /* ---- caption ---- */
  function setCaption(d) {
    captionFor(cap, d);
    $('cap-link').setAttribute('href', d.href);
    $('cap-link-vh').textContent = ` about ${d.name}`;
  }
  // Keep the monitor the same height for every caption: measure each in a hidden copy (so the live region is
  // never touched) and reserve the tallest.
  function fitCap() {
    const probe = cap.cloneNode(true);
    $$('[id]', probe).forEach((n) => n.removeAttribute('id'));
    $$('[aria-live]', probe).forEach((n) => { n.removeAttribute('aria-live'); n.removeAttribute('aria-atomic'); });
    probe.removeAttribute('id'); probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText = 'position:absolute;left:0;right:0;top:0;visibility:hidden;pointer-events:none;min-height:0';
    cap.parentNode.appendChild(probe);
    probe.style.width = `${cap.getBoundingClientRect().width}px`;
    let max = 0;
    clips.map(capData).concat([CAPS.end, CAPS.split]).forEach((d) => {
      captionFor(probe, d);
      max = Math.max(max, Math.ceil(probe.getBoundingClientRect().height));
    });
    cap.parentNode.removeChild(probe);
    monitor.style.setProperty('--cap-min', `${max}px`);
  }

  /* ---- what the monitor shows for a selected clip ---- */
  function renderScene() {
    const c = app.selected, f = app.film;
    if (!f || !c || !monitor.classList.contains('is-scene') || st.mode === 'film') return;
    f.resize();
    f.render(app.F.STILLS[c.dataset.id], { still: true });
  }
  function update(c, footage) {
    const d = c.dataset;
    stopFootage();
    setCaption(capData(c));
    monitor.classList.toggle('is-scene', !d.img && !!app.film);
    if (d.img) {
      img.setAttribute('srcset', `assets/img/${d.img}-800.webp 800w, assets/img/${d.img}-1600.webp 1600w`);
      img.setAttribute('src', `assets/img/${d.img}-800.webp`);
      img.setAttribute('alt', d.alt || d.title);
      if (footage) showFootage(c);
    } else {
      img.setAttribute('alt', `${d.title}: ${d.sub || ''}`.trim());
      renderScene();
    }
  }

  /* ---- footage: poster and "Loading footage" until the video can play ---- */
  const current = () => vids[(app.selected && app.selected.dataset.id) || ''];
  function syncVt() {
    const v = current(), on = monitor.classList.contains('is-vid');
    const waiting = !!v && on && !v.paused && v.readyState < 3;
    loading.hidden = !waiting;
    const playing = !!v && !v.paused && !v.ended && !waiting;
    vt.classList.toggle('is-playing', playing);
    vtText.textContent = waiting ? 'Loading footage' : playing ? 'Pause footage' : 'Play footage';
  }
  function stopFootage() {
    monitor.classList.remove('is-vid');
    Object.keys(vids).forEach((k) => { vids[k].classList.remove('on'); if (!vids[k].paused) vids[k].pause(); });
    vt.hidden = true; loading.hidden = true;
  }
  function showFootage(c) {
    const v = vids[c.dataset.id];
    if (!v || !app.film) return;
    if (!v.getAttribute('poster')) v.setAttribute('poster', posters[c.dataset.id]);   // posters load only when wanted
    monitor.classList.add('is-vid'); v.classList.add('on'); vt.hidden = false;
    v.preload = 'auto';
    if (!motionMQ.matches) { const p = v.play(); if (p && p.catch) p.catch(syncVt); }
    syncVt(); app.pl.syncUI();
  }
  // used when the monitor scrolls away and comes back
  function pauseFootage() {
    const was = Object.keys(vids).some((k) => !vids[k].paused);
    Object.keys(vids).forEach((k) => { if (!vids[k].paused) vids[k].pause(); });
    syncVt();
    return was;
  }
  function resumeFootage() {
    const v = current();
    if (v && monitor.classList.contains('is-vid')) { const p = v.play(); if (p && p.catch) p.catch(syncVt); }
  }

  function init() {
    Object.keys(vids).forEach((k) => {
      const v = vids[k];
      ['play', 'pause', 'playing', 'waiting', 'canplay', 'loadeddata', 'emptied', 'ended'].forEach((e) => {
        v.addEventListener(e, () => { if (monitor.classList.contains('is-vid')) syncVt(); });
      });
      const srcs = v.querySelectorAll('source');
      if (srcs.length) {
        srcs[srcs.length - 1].addEventListener('error', () => {
          if (monitor.classList.contains('is-vid')) { stopFootage(); app.pl.syncUI(); }
        });
      }
    });
    vt.addEventListener('click', () => {
      const v = current();
      if (!v) return;
      if (v.paused) { const p = v.play(); if (p && p.catch) p.catch(() => {}); } else v.pause();
      syncVt();
    });
    if (window.ResizeObserver) {   // reserve the width of the Details link so the dates never run under it
      new ResizeObserver(() => {
        const w = `${$('cap-link').getBoundingClientRect().width}px`;
        if (monitor.style.getPropertyValue('--dw') !== w) { monitor.style.setProperty('--dw', w); fitCap(); }
      }).observe($('cap-link'));
    }
  }

  return { init, update, setCaption, fitCap, stopFootage, pauseFootage, resumeFootage, renderScene, syncVt, vids, posters };
}
