// HTML for the Trends overview and its detail screens, and reading values off their charts.

import * as L from './logic.js';
import * as T from './trends.js';
import { icon } from './icons.js';

export const RANGES = [[7, '7 days'], [14, '14 days'], [30, '30 days'], [null, 'All']];
export const WEIGHT_RANGES = [[30, '30 days'], [90, '90 days'], [null, 'All']];

const short = (ts) => new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short' });
const whole = (n) => String(Math.round(n));
const tenth = (n) => (Math.round(n * 10) / 10).toFixed(1);
const duration = (ms) => (ms === null ? '—' : L.formatDuration(ms));
const total = (r) => r.breast + r.formula + r.unknown;

const TITLES = {
  milk: ['Bottle milk', 'bottle', 'bottle'],
  feeds: ['Feeds', 'feeds', 'bottle'],
  nursing: ['Nursing', 'nursing', 'nurse'],
  pumping: ['Pumping', 'pump', 'pump'],
  diapers: ['Diapers', 'wet', 'diaper'],
  weight: ['Weight', 'weight', 'weight'],
};

// The number each measure leads with, per day.
const HEAD = {
  milk: { value: total, unit: 'ml a day', format: whole, delta: 'ml', percent: true },
  feeds: { value: (r) => r.bottleFeeds + r.nursingFeeds, unit: 'a day', format: tenth, delta: 'a day' },
  nursing: { value: (r) => r.left + r.right, unit: 'min a day', format: whole, delta: 'min' },
  pumping: { value: (r) => r.pumped, unit: 'ml a day', format: whole, delta: 'ml', percent: true },
  diapers: { value: (r) => r.wet, unit: 'wet a day', format: tenth, delta: 'wet' },
};

function changeText(measure, p, long) {
  const h = HEAD[measure];
  const c = T.change(p, h.value);
  if (!c) return '';
  if (c.steady) return 'Steady';
  const arrow = c.delta > 0 ? '↑' : '↓';
  const amount = `${h.format(Math.abs(c.delta))} ${h.delta}`;
  const percent = h.percent && c.percent !== null ? `${Math.round(Math.abs(c.percent))}%` : null;
  if (!long) return `${arrow} ${percent ?? amount}`;
  return `${arrow} ${amount}${percent ? ` (${percent})` : ''} vs the ${p.range} days before`;
}

const segmented = (act, options, value) => `<div class="seg" role="group" aria-label="Period">${options.map(([v, label]) =>
  `<button data-act="${act}" data-range="${v ?? 'all'}" aria-pressed="${v === value}">${label}</button>`).join('')}</div>`;

// ---------- Overview ----------

function spark(values) {
  if (values.length < 2) return '';
  const lo = Math.min(...values);
  const span = Math.max(...values) - lo;
  const points = values.map((v, i) =>
    `${(2 + (i * 100) / (values.length - 1)).toFixed(1)},${(span ? 38 - ((v - lo) / span) * 32 : 22).toFixed(1)}`);
  const [x, y] = points[points.length - 1].split(',');
  return `<svg class="spark" viewBox="0 0 108 44" aria-hidden="true"><polyline points="${points.join(' ')}"/>
    <circle cx="${x}" cy="${y}" r="3.5"/></svg>`;
}

function card(measure, big, note, values, name = TITLES[measure][0]) {
  const [, glyph, tone] = TITLES[measure];
  return `<button class="card trend tone-${tone}" data-act="detail" data-measure="${measure}">
    <span class="badge">${icon(glyph)}</span>
    <span><span class="muted">${name}</span><span class="num">${big}</span><span class="chg">${note}</span></span>
    ${spark(values)}</button>`;
}

function overview(events, range, now) {
  const records = T.dailyRecords(events);
  const cards = Object.keys(T.MEASURES).filter((m) => events.some(T.MEASURES[m])).map((m) => {
    const p = { ...T.period(events, m, range, now, records), range };
    const h = HEAD[m];
    const name = m === 'pumping' ? 'Pumped' : TITLES[m][0];
    if (!p.now.length) return card(m, '—', 'Averages start after a full day', [], name);
    const big = m === 'diapers'
      ? `${tenth(T.average(p.now, h.value))} <small>wet</small> ${tenth(T.average(p.now, (r) => r.dirty))} <small>dirty</small>`
      : `${h.format(T.average(p.now, h.value))} <small>${h.unit}</small>`;
    const note = changeText(m, p, false);
    return card(m, big, m === 'diapers' && note ? `Wet ${note.toLowerCase()}` : note, p.now.map(h.value), name);
  });
  const weights = T.weighIns(events);
  if (weights.length) {
    const last = weights[weights.length - 1];
    cards.push(card('weight', `${L.formatKg(last.grams)} <small>kg</small>`, weightText(weights),
      weights.slice(-8).map((e) => e.grams)));
  }
  return `<h1>Trends</h1>${segmented('range', RANGES, range)}
    ${cards.length ? `<p class="muted">${range ? `Daily averages, compared with the ${range} days before` : 'Daily averages'}</p>${cards.join('')}`
    : '<p class="muted">Nothing logged yet.</p>'}`;
}

// ---------- Detail pieces ----------

const headHtml = (measure) => `<div class="head"><h1>${TITLES[measure][0]}</h1>
  <button data-act="trends-home">‹ Trends</button></div>`;

const hero = (measure, big, unit, note) => `<div class="card tone-${TITLES[measure][2]}">
  <p class="num big-num">${big} <small>${unit}</small></p><p class="chg">${note}</p></div>`;

function niceTicks(max) {
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000].find((s) => max / s <= 5) || 5000;
  const top = Math.max(1, Math.ceil(max / step)) * step;
  return Array.from({ length: top / step + 1 }, (_, i) => i * step);
}

/** series: [{ name, color, value(record), unit }]. Stacked, or side by side when `grouped`. */
function barCard(p, series, grouped = false) {
  const slots = T.weekly(p.slots);
  const weeks = p.slots.length > slots.length;
  const rows = slots.map((s) => ({
    day: s.day, values: s.records.length ? series.map((x) => T.average(s.records, x.value)) : null,
  }));
  const label = (row) => `${weeks ? `Week of ${short(row.day)}` : short(row.day)}: ${row.values
    ? series.map((x, i) => (x.rare && !row.values[i] ? '' : `${whole(row.values[i])} ${x.unit ?? x.name.toLowerCase()}`))
      .filter(Boolean).join(' + ') || '0 ml' : 'nothing logged'}`;
  const sum = (v) => v.reduce((a, b) => a + b, 0);
  const ticks = niceTicks(Math.max(1, ...rows.filter((r) => r.values)
    .map((r) => (grouped ? Math.max(...r.values) : sum(r.values)))));
  const max = ticks[ticks.length - 1];
  const W = 326, H = 180, LEFT = 30, step = (W - LEFT) / rows.length;
  const width = Math.min(18, step * 0.72);
  const y = (v) => H - 22 - (v / max) * (H - 32);
  const grid = ticks.map((v) => `<line class="grid" x1="${LEFT}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/>
    <text x="${LEFT - 5}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('');
  const bars = rows.map((row, i) => {
    const x = LEFT + i * step + (step - width) / 2;
    let base = 0;
    const marks = (row.values ?? []).map((v, k) => {
      if (!v) return '';
      // Never narrower than most of its share, however many weeks there are.
      const share = width / series.length;
      const w = grouped ? Math.max(share - 1, share * 0.8) : width;
      const top = y(grouped ? v : base + v);
      const bottom = y(grouped ? 0 : base) - (!grouped && base ? 1.5 : 0);
      if (!grouped) base += v;
      const left = grouped ? x + k * (width / series.length) : x;
      return `<rect x="${left.toFixed(1)}" y="${top.toFixed(1)}" width="${w.toFixed(1)}"
        height="${Math.max(0.5, bottom - top).toFixed(1)}" rx="${Math.min(3, w / 3).toFixed(1)}" fill="${series[k].color}"/>`;
    }).join('');
    return `<g class="bar" data-label="${label(row)}">${marks}
      <rect x="${(LEFT + i * step).toFixed(1)}" y="0" width="${step.toFixed(1)}" height="${H - 22}" fill="transparent"/></g>`;
  }).join('');
  const marked = [...new Set([0, Math.floor((rows.length - 1) / 2), rows.length - 1])];
  const dates = marked.map((i) => `<text x="${LEFT + i * step + step / 2}" y="${H - 6}"
    text-anchor="${i === 0 ? 'start' : i === rows.length - 1 ? 'end' : 'middle'}">${short(rows[i].day)}</text>`).join('');
  const legend = series.length > 1 ? `<p class="legend">${series.map((x) =>
    `<span><i style="background:${x.color}"></i>${x.name}</span>`).join('')}</p>` : '';
  return `<div class="card">${legend}${weeks ? '<p class="muted">Weekly averages</p>' : ''}
    <svg class="chart bars" viewBox="0 0 ${W} ${H}" role="img" aria-label="Chart. The values are listed below.">${grid}${bars}${dates}</svg>
    <p class="muted center" id="readout">${label(rows[rows.length - 1])}</p>
    <details><summary>Show each ${weeks ? 'week' : 'day'}</summary><ul>${[...rows].reverse().map((r) =>
      `<li>${label(r)}</li>`).join('')}</ul></details></div>`;
}

const table = (title, columns, rows) => `<div class="card"><h2>${title}</h2><table>
  <thead><tr>${columns.map((c) => `<th scope="col">${c}</th>`).join('')}</tr></thead>
  <tbody>${rows.map(([name, ...cells]) => `<tr><th scope="row">${name}</th>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

/** A "now and before" row for a figure worked out from a period's records. */
function facts(p, rows) {
  const enough = T.change(p, () => 0) !== null;
  return table('Per day', p.range ? ['', 'Now', 'Before'] : ['', 'Now'],
    rows.map(([name, figure]) => [name, figure(p.now), ...(p.range ? [enough ? figure(p.before) : '—'] : [])]));
}

const mean = (value, format, unit = '') => (records) => `${format(T.average(records, value))}${unit}`;
const ratio = (top, bottom, format) => (records) => {
  const b = T.average(records, bottom);
  return b ? format(T.average(records, top) / b) : '—';
};

// ---------- Details ----------

const DETAILS = {
  milk(events, p) {
    const kinds = [
      { name: 'Breast milk', color: 'var(--s1)', value: (r) => r.breast, unit: 'breast' },
      { name: 'Formula', color: 'var(--s2)', value: (r) => r.formula, unit: 'formula' },
      { name: 'Not recorded', color: 'var(--muted)', value: (r) => r.unknown, unit: 'not recorded', rare: true },
    ].filter((k) => [...p.now, ...p.before].some((r) => k.value(r)));
    if (!kinds.length) return '<p class="muted">No bottles in this period.</p>';
    const enough = T.change(p, total) !== null;
    const rows = kinds.map((k) => {
      const now = Math.round(T.average(p.now, k.value));
      const diff = enough ? now - Math.round(T.average(p.before, k.value)) : null;
      return [k.name, now, ...(p.range ? [diff === null ? '—' : `${diff > 0 ? '+' : diff < 0 ? '−' : ''}${Math.abs(diff)}`] : [])];
    });
    return barCard(p, kinds)
      + table(enough ? 'Where the change came from' : 'By type', p.range ? ['ml a day', 'Now', 'Change'] : ['ml a day', 'Now'], rows)
      + '<p class="muted">Full days only, today is left out. Bottles only: nursing amounts aren’t measured.</p>';
  },
  feeds(events, p) {
    const rhythm = (key) => (records) => duration(T.feedRhythm(events, records)[key]);
    return barCard(p, [
      { name: 'Bottle', color: 'var(--s1)', value: (r) => r.bottleFeeds },
      { name: 'Nursing', color: 'var(--nf)', value: (r) => r.nursingFeeds },
    ]) + facts(p, [
      ['Bottle feeds', mean((r) => r.bottleFeeds, tenth)],
      ['Nursing feeds', mean((r) => r.nursingFeeds, tenth)],
      ['Time between feeds', rhythm('gap')],
      ['Longest night stretch', rhythm('night')],
    ]);
  },
  nursing(events, p) {
    const minutes = (r) => r.left + r.right;
    return barCard(p, [
      { name: 'Left', color: 'var(--a)', value: (r) => r.left, unit: 'min left' },
      { name: 'Right', color: 'var(--b)', value: (r) => r.right, unit: 'min right' },
    ]) + facts(p, [
      ['Feeds', mean((r) => r.nursingFeeds, tenth)],
      ['Minutes per feed', ratio(minutes, (r) => r.nursingFeeds, whole)],
      ['Left share', ratio((r) => r.left * 100, minutes, (n) => `${whole(n)}%`)],
    ]);
  },
  pumping(events, p) {
    // Bottles with no milk type may or may not have been breast milk, so the comparison is left blank.
    const known = (figure) => (records) => (records.some((r) => r.unknown) ? '—' : figure(records));
    const unsure = [...p.now, ...p.before].some((r) => r.unknown);
    return barCard(p, [{ name: 'Pumped', color: 'var(--pump-i)', value: (r) => r.pumped, unit: 'ml' }]) + facts(p, [
      ['Sessions', mean((r) => r.pumps, tenth)],
      ['ml per session', ratio((r) => r.pumped, (r) => r.pumps, whole)],
      ['Breast milk by bottle', known(mean((r) => r.breast, whole, ' ml'))],
      ['Pumped minus bottled', known((records) => {
        const n = Math.round(T.average(records, (r) => r.pumped - r.breast));
        return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)} ml`;
      })],
    ]) + (unsure ? '<p class="muted">Some bottles here have no milk type, so they can’t be compared with pumping.</p>' : '');
  },
  diapers(events, p) {
    return barCard(p, [
      { name: 'Wet', color: 'var(--a)', value: (r) => r.wet },
      { name: 'Dirty', color: 'var(--b)', value: (r) => r.dirty },
    ], true) + facts(p, [
      ['Wet', mean((r) => r.wet, tenth)],
      ['Dirty', mean((r) => r.dirty, tenth)],
      ['Fewest wet in a day', (records) => Math.min(...records.map((r) => r.wet))],
    ]);
  },
};

function detail(events, measure, range, now) {
  const p = { ...T.period(events, measure, range, now), range };
  const top = headHtml(measure) + segmented('range', RANGES, range);
  if (!p.now.length) {
    return `${top}<p class="muted">${events.some(T.MEASURES[measure])
      ? 'Nothing to average yet. Full days only: today and the first day of logging are left out.' : 'Nothing logged yet.'}</p>`;
  }
  const h = HEAD[measure];
  let note = changeText(measure, p, true);
  if (measure === 'diapers') note = `${note ? `${note} · ` : ''}${tenth(T.average(p.now, (r) => r.dirty))} dirty a day`;
  return top + hero(measure, h.format(T.average(p.now, h.value)), h.unit, note) + DETAILS[measure](events, p);
}

// ---------- Weight ----------

function weightText(list) {
  const c = T.weightChange(list);
  if (!c) return '';
  const arrow = c.grams > 0 ? '↑' : c.grams < 0 ? '↓' : '';
  return `${arrow} ${Math.abs(c.grams)} g since ${short(c.since)}`.trim();
}

const CHART = { w: 340, h: 170, left: 38, right: 14, top: 12, bottom: 24 };

function chartScale(list) {
  const grams = list.map((e) => e.grams);
  const lo = Math.min(...grams);
  const hi = Math.max(...grams);
  const step = [100, 200, 500, 1000, 2000, 5000].find((s) => (hi - lo) / s <= 3) || 10000;
  const min = Math.floor(lo / step) * step;
  const max = Math.max(Math.ceil(hi / step) * step, min + step);
  const t0 = list[0].start;
  const span = list[list.length - 1].start - t0 || 1;
  const { w, h, left, right, top, bottom } = CHART;
  return {
    min, max, step,
    x: (ts) => left + ((ts - t0) / span) * (w - left - right),
    y: (g) => h - bottom - ((g - min) / (max - min)) * (h - top - bottom),
  };
}

const weighed = (e) => `${short(e.start)}: ${L.formatKg(e.grams)} kg`;
const inRange = (list, range, now) => (range ? list.filter((e) => e.start >= T.shiftDay(L.dayStart(now), -range)) : list);

function weightChart(list) {
  if (list.length < 2) return '<div class="card"><p class="muted">A chart appears with two weights in this period.</p></div>';
  const s = chartScale(list);
  const { w, h, left, right } = CHART;
  let grid = '';
  for (let g = s.min; g <= s.max; g += s.step) {
    grid += `<line class="grid" x1="${left}" x2="${w - right}" y1="${s.y(g)}" y2="${s.y(g)}"/>
      <text x="${left - 6}" y="${s.y(g) + 4}" text-anchor="end">${(g / 1000).toFixed(1)}</text>`;
  }
  const last = list[list.length - 1];
  return `<div class="card"><svg class="chart weights" viewBox="0 0 ${w} ${h}" role="img"
    aria-label="Weight in kg, from ${L.formatKg(list[0].grams)} on ${short(list[0].start)} to ${L.formatKg(last.grams)} on ${short(last.start)}">
    ${grid}<text x="${left}" y="${h - 6}">${short(list[0].start)}</text>
    <text x="${w - right}" y="${h - 6}" text-anchor="end">${short(last.start)}</text>
    <polyline class="line" points="${list.map((e) => `${s.x(e.start).toFixed(1)},${s.y(e.grams).toFixed(1)}`).join(' ')}"/>
    ${list.map((e) => `<circle class="dot" r="4" cx="${s.x(e.start)}" cy="${s.y(e.grams)}"/>`).join('')}
    </svg><p class="muted center" id="readout">${weighed(last)}</p></div>`;
}

function weightDetail(events, range, now) {
  const all = T.weighIns(events);
  if (!all.length) return `${headHtml('weight')}<p class="muted">Add a weight to start.</p>`;
  const last = all[all.length - 1];
  const change = T.weightChange(all);
  let milk = '';
  if (change) {
    const from = L.dayStart(change.since);
    const days = [...T.dailyRecords(events).values()]
      .filter((r) => r.day >= from && r.day < L.dayStart(last.start) && total(r));
    if (days.length >= 4) {
      milk = `<p class="card muted">Bottle milk since ${short(change.since)}: ${whole(T.average(days, total))} ml a day.</p>`;
    }
  }
  return headHtml('weight') + segmented('weight-range', WEIGHT_RANGES, range)
    + hero('weight', L.formatKg(last.grams), 'kg', weightText(all))
    + weightChart(inRange(all, range, now))
    + table('Weigh-ins', ['Date', 'kg', 'Gain a week'], [...inRange(all, range, now)].reverse().map((e) =>
      [short(e.start), L.formatKg(e.grams), e.weekly === null ? '—' : `${whole(e.weekly)} g`]))
    + milk;
}

export function trendsHtml(events, { measure, range, weightRange }, now = Date.now()) {
  if (measure === 'weight') return weightDetail(events, weightRange, now);
  return measure ? detail(events, measure, range, now) : overview(events, range, now);
}

/** Touch or hover on a chart to read the value under it. */
export function bindCharts(root, events, { weightRange }) {
  const svg = root.querySelector('svg.chart');
  if (!svg) return;
  const readout = root.querySelector('#readout');
  const list = inRange(T.weighIns(events), weightRange, Date.now());
  const move = (ev) => {
    if (svg.classList.contains('bars')) {
      // A touch stays tied to the bar it started on, so look up what is under the finger now.
      const bar = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.bar');
      if (bar) readout.textContent = bar.dataset.label;
      return;
    }
    const s = chartScale(list);
    const box = svg.getBoundingClientRect();
    const x = ((ev.clientX - box.left) / box.width) * CHART.w;
    readout.textContent = weighed(list.reduce((a, b) => (Math.abs(s.x(b.start) - x) < Math.abs(s.x(a.start) - x) ? b : a)));
  };
  svg.addEventListener('pointerdown', move);
  svg.addEventListener('pointermove', move);
}
