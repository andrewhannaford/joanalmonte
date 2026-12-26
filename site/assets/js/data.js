// Dates come from the page itself: every timeline clip carries data-start and data-end, and "now" means today.

export const DAY = 86400000;
export const YEAR = 365.25 * DAY;

export function today() {
  const n = new Date();
  return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate());
}

export function parseDate(s) {
  if (s === 'now') return today();
  const p = s.split('-');
  return Date.UTC(+p[0], +p[1] - 1, +p[2]);
}

// { id: { s, e } } in ms, for every clip that has an id
export function readDates() {
  const out = {};
  document.querySelectorAll('.clip[data-id]').forEach((c) => {
    out[c.dataset.id] = { s: parseDate(c.dataset.start), e: parseDate(c.dataset.end) };
  });
  return out;
}

const monthStart = (ms, plus = 0) => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + plus, 1); };

// The two timeline ranges, derived from the clips and today's date.
//   full:   the first clip's start to a few months after today
//   recent: the finished clips that overlap the projects (the bootcamp year), a month of air before and two after
export function buildRanges() {
  const d = readDates(), ids = Object.keys(d), now = today();
  const projects = Array.from(document.querySelectorAll('.track[data-track=projects] .clip[data-id]')).map((c) => c.dataset.id);
  const pStart = Math.min(...projects.map((id) => d[id].s)), pEnd = Math.max(...projects.map((id) => d[id].e));
  const near = ids.filter((id) => document.querySelector(`.clip[data-id=${id}]`).dataset.end !== 'now'
    && d[id].e >= pStart && d[id].s <= pEnd);
  return {
    full: { start: Math.min(...ids.map((id) => d[id].s)), end: monthStart(now, 4) },
    recent: { start: monthStart(Math.min(...near.map((id) => d[id].s)), -1), end: monthStart(Math.max(...near.map((id) => d[id].e)), 2) },
    projectsSpan: { start: pStart, end: pEnd }
  };
}
