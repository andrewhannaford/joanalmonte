// The sticky bar and the section marker in it.
import { $$ } from './util.js';

// The bar can wrap on narrow screens; scroll-padding follows its real height so focus is never hidden under it.
export function initBar() {
  const bar = document.querySelector('.topbar');
  if (!bar) return;
  const set = () => document.documentElement.style.setProperty('--bar', `${Math.ceil(bar.getBoundingClientRect().height)}px`);
  set();
  if (window.ResizeObserver) new ResizeObserver(set).observe(bar); else window.addEventListener('resize', set);
}

// Mark the section in view in the nav (aria-current plus an underline). A thin band at 40% of the viewport decides;
// the footer in view means the last section.
export function initNav() {
  if (!('IntersectionObserver' in window)) return;
  const links = $$('.topbar nav a[href^="#"]');
  const secs = links.map((a) => document.getElementById(a.getAttribute('href').slice(1)));
  const inBand = {};
  let footIn = false;
  function show() {
    let cur = -1;
    secs.forEach((sec, i) => { if (sec && inBand[sec.id] && cur < 0) cur = i; });
    if (footIn) cur = links.length - 1;
    links.forEach((a, i) => { if (i === cur) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
  }
  const io = new IntersectionObserver((es) => {
    es.forEach((e) => { inBand[e.target.id] = e.isIntersecting; });
    show();
  }, { rootMargin: '-40% 0px -59% 0px' });
  secs.forEach((sec) => { if (sec) io.observe(sec); });
  const foot = document.querySelector('.foot');
  if (foot) new IntersectionObserver((es) => { footIn = es[es.length - 1].isIntersecting; show(); }).observe(foot);
}
