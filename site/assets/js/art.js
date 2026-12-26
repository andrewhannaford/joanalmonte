// The artwork bands: a copy of the timeline playhead travels across each band as it scrolls through the viewport.
// Left of it the art is at full strength (already played), right of it dimmed. The sweep starts as the band enters
// at the bottom and is complete when the band's centre reaches 40% of the viewport height, so a band resting in the
// middle of the screen is mostly revealed. Only transforms are written; reduced motion or no JS leaves the art plain.
import { $$, clamp, frameThrottle } from './util.js';

const DONE_AT = 0.4;   // the sweep completes when the band's centre is this far down the viewport

export function initArt() {
  const bands = $$('[data-art]').map((b) => ({
    b, stage: b.querySelector('.art-stage'), dim: $$('.art-dim', b), head: b.querySelector('.art-head'), x: -1
  }));
  if (!bands.length) return;
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');

  function frame() {
    if (mq.matches) return;
    const vh = window.innerHeight;
    bands.forEach((o) => {
      const r = o.stage.getBoundingClientRect();
      const p = clamp((vh - r.top) / (vh * (1 - DONE_AT) + r.height / 2), 0, 1);
      const x = Math.round(p * r.width * 2) / 2;
      if (x === o.x) return;
      o.x = x;
      const t = `translate3d(${x}px,0,0)`;
      o.dim.forEach((d) => { d.style.transform = t; });
      o.head.style.transform = t;
    });
  }
  const request = frameThrottle(frame);
  function apply() {
    bands.forEach((o) => { o.b.classList.toggle('is-live', !mq.matches); o.x = -1; });
    if (!mq.matches) frame();
  }
  window.addEventListener('scroll', request, { passive: true });
  window.addEventListener('resize', request, { passive: true });
  if (mq.addEventListener) mq.addEventListener('change', apply);
  apply();
}
