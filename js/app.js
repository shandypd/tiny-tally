import { openDb } from './db.js';
import { exportBackup, parseBackup } from './backup.js';
import * as L from './logic.js';

// Must match VERSION in sw.js; tests.html checks this.
const APP_VERSION = '5';
const PRESETS = [30, 60, 90, 120, 150, 180];
const BACKUP_EVERY = 7 * L.DAY;
const TYPES = { bottle: 'Bottle', pump: 'Pump', nursing: 'Nursing', diaper: 'Diaper', weight: 'Weight' };
const ICONS = { bottle: '🍼', pump: '🥛', nursing: '🤱', diaper: '💧', weight: '⚖️' };

// History filters. Weights show under All only; pumping is not a feed.
const FILTERS = {
  all: { name: 'All', test: () => true },
  feeds: { name: 'Feeds', test: L.isFeed, none: 'No feeds this day.' },
  diapers: { name: 'Diapers', test: (e) => e.type === 'diaper', none: 'No diapers this day.' },
  pump: { name: 'Pump', test: (e) => e.type === 'pump', none: 'No pumping this day.' },
};

const $ = (sel, root = document) => root.querySelector(sel);
const viewEl = $('#view');
const toastEl = $('#toast');
const sheet = $('#sheet');

let db;
let events = [];
let view = 'home';
let shownDays = 7;
// What is unfolded and filtered in History. Never stored: leaving the view resets it.
let dayChoice = new Map(); // day -> open, for the days that were tapped or just changed
let newestDay = null; // open unless closed
let filter = 'all';
let chartOpen = false;
let lockedUntil = 0;
let toastTimer;
let pendingUndo = null;
let installPrompt = null;
let updateReady = false;

// ---------- Formatting ----------

const time = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const date = (ts, opts = { day: 'numeric', month: 'short' }) => new Date(ts).toLocaleDateString([], opts);

function dayName(ts) {
  const today = L.dayStart(Date.now());
  if (ts === today) return 'Today';
  if (ts === L.dayStart(today - 1)) return 'Yesterday';
  return date(ts, { weekday: 'long', day: 'numeric', month: 'short' });
}

const diaperName = (e) => (e.wet && e.dirty ? 'Wet + dirty' : e.wet ? 'Wet' : 'Dirty');

const nursingLength = (e) => (e.end === null ? 'running'
  : e.end - e.start < L.MIN ? 'under 1 min' : L.formatDuration(e.end - e.start));

function describe(e) {
  if (e.type === 'bottle') return `Bottle, ${e.amountMl} ml${e.milk ? ` ${L.MILKS[e.milk].toLowerCase()}` : ''}`;
  if (e.type === 'pump') return `Pumped ${e.amountMl} ml, ${e.side === 'B' ? 'both sides' : `${L.sideName(e.side).toLowerCase()} side`}`;
  if (e.type === 'nursing') {
    return `${L.sideName(e.side)} side, ${nursingLength(e)}`;
  }
  if (e.type === 'diaper') return `${diaperName(e)} diaper`;
  return `Weight, ${L.formatKg(e.grams)} kg`;
}

const icon = (e) => (e.type === 'diaper' && e.dirty ? '💩' : ICONS[e.type]);

function totalsText(t) {
  const parts = [];
  if (t.feeds) parts.push(`${t.feeds} ${t.feeds === 1 ? 'feed' : 'feeds'}`);
  if (t.ml) parts.push(`${t.ml} ml${t.formulaMl ? ` (${t.formulaMl} formula)` : ''}`);
  if (t.nursingMs) parts.push(`${L.formatDuration(t.nursingMs)} nursing`);
  if (t.pumpedMl) parts.push(`${t.pumpedMl} ml pumped`);
  if (t.wet) parts.push(`${t.wet} wet`);
  if (t.dirty) parts.push(`${t.dirty} dirty`);
  return parts.join(' · ');
}

// ---------- Saving ----------

const make = (type, fields, start = Date.now()) =>
  ({ id: crypto.randomUUID(), type, start, end: null, updatedAt: Date.now(), ...fields });

/** Saves a change, refreshes the screen and offers Undo. Returns whether it was saved. */
async function commit(change, message, editId = null) {
  const put = change.put || [];
  const del = change.del || [];
  const before = new Map(events.map((e) => [e.id, e]));
  const undo = {
    put: [...put.map((e) => e.id), ...del].map((id) => before.get(id)).filter(Boolean),
    del: put.map((e) => e.id).filter((id) => !before.has(id)),
  };
  try {
    await db.apply(change);
    events = await db.all();
  } catch (err) {
    console.error(err);
    const problem = 'Not saved. Reopen the app and try again.';
    toast(problem);
    // An open sheet covers the message strip.
    const inSheet = sheet.open && $('.error', sheet);
    if (inSheet) inSheet.textContent = problem;
    return false;
  }
  reveal(put);
  render();
  toast(message, { undo, editId });
  return true;
}

function toast(message, { undo = null, editId = null } = {}) {
  clearTimeout(toastTimer);
  pendingUndo = undo;
  toastEl.innerHTML = `<div class="toast-box"><span></span>
    ${undo ? '<button data-act="undo">Undo</button>' : ''}
    ${editId ? `<button data-act="edit" data-id="${editId}">Edit</button>` : ''}</div>`;
  $('span', toastEl).textContent = message;
  toastTimer = setTimeout(() => { toastEl.innerHTML = ''; pendingUndo = null; }, 10_000);
}

/** Unfolds the days of saved entries, and drops a filter that would hide one. */
function reveal(saved) {
  // An import can touch many days; opening them all would bring the long list back.
  if (saved.length > 2) return;
  const days = L.groupByDay(events).map((g) => g.day);
  for (const e of saved) {
    const day = L.dayStart(e.start);
    dayChoice.set(day, true);
    shownDays = Math.max(shownDays, days.indexOf(day) + 1);
    if (!FILTERS[filter].test(e)) filter = 'all';
  }
}

async function undoLast() {
  const change = pendingUndo;
  if (!change) return;
  pendingUndo = null;
  await db.apply(change);
  events = await db.all();
  reveal(change.put);
  render();
  toast('Undone');
}

function startNursing(side) {
  const now = Date.now();
  const running = L.runningTimer(events);
  const next = make('nursing', { side }, now);
  const put = [next];
  if (running) put.unshift({ ...running, end: Math.max(now, running.start + 1000), updatedAt: now });
  return commit({ put }, `${L.sideName(side)} side started`, next.id);
}

async function stopNursing() {
  const running = L.runningTimer(events);
  if (!running) return;
  const now = Date.now();
  const done = { ...running, end: Math.max(now, running.start + 1000), updatedAt: now };
  const saved = await commit({ put: [done] }, `Saved: ${describe(done)}`, done.id);
  // Probably a forgotten timer: let the user correct it straight away.
  if (saved && done.end - done.start > 2 * L.HOUR) {
    openEdit(done, 'This was a long feed. Is the duration right?');
  }
}

// ---------- Views ----------

const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const lastBackup = () => Number(localStorage.getItem('lastBackup')) || 0;

function notice() {
  if (updateReady) {
    return `<div class="card notice"><p>Update ready.</p>
      <button data-act="reload">Reload</button></div>`;
  }
  if (!isInstalled() && !sessionStorage.getItem('hideInstall')) {
    return `<div class="card notice"><p>Install first, then start logging.</p>
      <button data-act="${installPrompt ? 'install' : 'how-to-install'}">${installPrompt ? 'Install' : 'How?'}</button>
      <button data-act="hide-install">Not now</button></div>`;
  }
  if (events.length && Date.now() - (lastBackup() || events[0].start) > BACKUP_EVERY) {
    return `<div class="card notice"><p>${lastBackup() ? 'Last backup was over a week ago.' : 'No backup yet.'}</p>
      <button data-act="export">Back up</button></div>`;
  }
  return '';
}

function statusHtml() {
  const now = Date.now();
  const session = L.feedSessions(events).pop();
  const diaper = L.latest(events, (e) => e.type === 'diaper');
  const t = L.dayTotals(events, now, now);
  const running = L.runningTimer(events);
  const feedDetail = session && (session.type === 'bottle'
    ? `${time(session.start)} · ${describe(session.events[0])}`
    : `${time(session.start)} · ${session.events.map(describe).slice(-2).join(' · ')}`);
  return `
    <div class="card"><p class="muted">Last feed</p>
      <p class="big">${running ? 'Nursing now' : session ? L.formatAgo(now - session.start) : 'None yet'}</p>
      ${session ? `<p class="muted detail">${feedDetail}</p>` : ''}</div>
    <div class="card"><p class="muted">Last diaper</p>
      <p class="big">${diaper ? L.formatAgo(now - diaper.start) : 'None yet'}</p>
      ${diaper ? `<p class="muted">${time(diaper.start)} · ${diaperName(diaper)}</p>` : ''}</div>
    <div class="card"><dl aria-label="Today">
      <div><dt>feeds today</dt><dd>${t.feeds}</dd></div>
      <div><dt>bottle</dt><dd>${t.ml} ml</dd></div>
      <div><dt>nursing</dt><dd>${L.formatDuration(t.nursingMs)}</dd></div>
      <div><dt>pumped</dt><dd>${t.pumpedMl} ml</dd></div>
      <div><dt>wet</dt><dd>${t.wet}</dd></div>
      <div><dt>dirty</dt><dd>${t.dirty}</dd></div></dl></div>`;
}

function nurseButton(side) {
  const running = L.runningTimer(events);
  const name = L.sideName(side);
  if (running?.side === side) {
    return `<button class="act half running" data-act="stop">Stop ${name.toLowerCase()}
      <small data-clock>${L.formatClock(Date.now() - running.start)}</small></button>`;
  }
  const next = !running && L.nextSide(events) === side;
  return `<button class="act half nurse ${next ? 'next' : ''}" data-act="nurse" data-side="${side}">${name}
    <small>${running ? 'Switch side' : next ? 'Next' : 'Start'}</small></button>`;
}

function homeHtml() {
  return `<div class="home">${notice()}
    <section class="status" id="status">${statusHtml()}</section>
    <section class="actions">
      <p class="label">Nursing</p>
      <div class="row">${nurseButton('L')}${nurseButton('R')}</div>
      <div class="row">
        <button class="act bottle" data-act="bottle">Bottle</button>
        <button class="act pump" data-act="pump">Pump</button>
        <button class="act weight" data-act="weight">Weight</button></div>
      <p class="label">Diaper</p>
      <div class="row">
        <button class="act diaper" data-act="diaper" data-kind="wet">Wet</button>
        <button class="act diaper" data-act="diaper" data-kind="dirty">Dirty</button>
        <button class="act diaper" data-act="diaper" data-kind="both">Both</button></div>
    </section></div>`;
}

const isOpen = (day) => dayChoice.get(day) ?? day === newestDay;

function dayHtml({ day, events: list }) {
  const open = isOpen(day);
  const rows = open ? list.filter(FILTERS[filter].test) : [];
  return `<section class="day ${open ? 'open' : ''}">
    <h2><button class="day-head" data-act="day" data-day="${day}" aria-expanded="${open}">
      <span>${dayName(day)}</span><small>${totalsText(L.dayTotals(events, day)) || describe(list[0])}</small></button></h2>
    ${rows.map((e) => `<button class="entry" data-act="edit" data-id="${e.id}">
      <time>${time(e.start)}</time><span aria-hidden="true">${icon(e)}</span><span>${describe(e)}</span></button>`).join('')}
    ${open && !rows.length ? `<p class="none muted">${FILTERS[filter].none}</p>` : ''}</section>`;
}

function historyHtml() {
  const groups = L.groupByDay(events);
  const newest = groups[0]?.day ?? null;
  // A newer day appearing must not fold the one that was open by default.
  if (newestDay !== null && newest > newestDay && !dayChoice.has(newestDay)) dayChoice.set(newestDay, true);
  newestDay = newest;
  return `<div class="head"><h1>History</h1><button data-act="add-past">Add past entry</button></div>
    ${groups.length ? `<div class="filters" role="group" aria-label="Show">${Object.entries(FILTERS).map(([key, f]) =>
      `<button data-act="filter" data-filter="${key}" aria-pressed="${key === filter}">${f.name}</button>`).join('')}</div>` : ''}
    ${weightCard()}
    ${groups.slice(0, shownDays).map(dayHtml).join('') || '<p class="muted">Nothing logged yet.</p>'}
    ${groups.length > shownDays ? '<button class="more" data-act="more">Show older days</button>' : ''}`;
}

/** Redraws History keeping the tapped button where it is, even when a long day above it folds. */
function redrawAround(selector) {
  const top = () => $(selector).getBoundingClientRect().top;
  const before = top();
  render();
  viewEl.scrollTop += top() - before;
  $(selector).focus({ preventScroll: true });
}

function installHtml() {
  if (isInstalled()) return '<p class="muted">Installed on this device.</p>';
  return `<p class="muted">Entries made in the browser may not carry over to the installed app, so install before you start.</p>
    <ul><li><strong>iPhone:</strong> in Safari, tap Share, then Add to Home Screen.</li>
    <li><strong>Android:</strong> in Chrome, open the menu, then tap Add to Home screen or Install app.</li></ul>
    ${installPrompt ? '<button class="primary" data-act="install">Install</button>' : ''}`;
}

function settingsHtml() {
  const last = lastBackup();
  return `<h1>Settings</h1><div class="stack settings">
    <section class="card"><h2>Backup</h2>
      <p class="muted">Your log is stored only on this device. Save a copy somewhere else regularly.</p>
      <p class="muted">Last backup: ${last ? `${date(last)}, ${time(last)}` : 'never'}. Entries: ${events.length}.</p>
      <button class="primary" data-act="export">Export backup</button>
      <button data-act="import">Import backup</button></section>
    <section class="card"><h2>Install</h2>${installHtml()}</section>
    <section class="card"><h2>Version</h2>
      <p class="muted">Version ${APP_VERSION}. ${updateReady ? 'A newer version is ready.' : 'Updates download automatically.'}</p>
      ${updateReady ? '<button class="primary" data-act="reload">Reload to update</button>' : ''}</section></div>`;
}

function render() {
  viewEl.innerHTML = { home: homeHtml, history: historyHtml, settings: settingsHtml }[view]();
  document.querySelectorAll('nav button').forEach((b) =>
    (b.dataset.nav === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  if (view === 'history') bindChart();
}

// Updates only the changing text, so buttons are never replaced under a finger.
function tick() {
  const running = L.runningTimer(events);
  const clock = $('[data-clock]');
  if (clock && running) clock.textContent = L.formatClock(Date.now() - running.start);
  const status = $('#status');
  if (status) {
    const html = statusHtml();
    if (status.dataset.last !== html) { status.innerHTML = html; status.dataset.last = html; }
  }
}

// ---------- Weight chart ----------

const CHART = { w: 340, h: 170, left: 38, right: 14, top: 12, bottom: 24 };
const weights = () => events.filter((e) => e.type === 'weight');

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

function weightCard() {
  const list = weights();
  if (!list.length) return '';
  const last = list[list.length - 1];
  const head = `<h2><button class="chart-head" data-act="chart" aria-expanded="${chartOpen}">Weight
    <span id="readout">${L.formatKg(last.grams)} kg, ${date(last.start)}</span></button></h2>`;
  if (!chartOpen) return `<section class="card weight-card">${head}</section>`;
  if (list.length < 2) {
    return `<section class="card weight-card">${head}<p class="muted">A chart appears after the second weight.</p></section>`;
  }
  const s = chartScale(list);
  const { w, h, left, right } = CHART;
  let grid = '';
  for (let g = s.min; g <= s.max; g += s.step) {
    grid += `<line class="grid" x1="${left}" x2="${w - right}" y1="${s.y(g)}" y2="${s.y(g)}"/>
      <text x="${left - 6}" y="${s.y(g) + 4}" text-anchor="end">${(g / 1000).toFixed(1)}</text>`;
  }
  const points = list.map((e) => `${s.x(e.start).toFixed(1)},${s.y(e.grams).toFixed(1)}`).join(' ');
  return `<section class="card weight-card">${head}
    <svg class="chart" viewBox="0 0 ${w} ${h}" role="img"
      aria-label="Weight in kg, from ${L.formatKg(list[0].grams)} on ${date(list[0].start)} to ${L.formatKg(last.grams)} on ${date(last.start)}">
      ${grid}<text x="${left}" y="${h - 6}">${date(list[0].start)}</text>
      <text x="${w - right}" y="${h - 6}" text-anchor="end">${date(last.start)}</text>
      <line class="cross" y1="${CHART.top}" y2="${h - CHART.bottom}" x1="-9" x2="-9"/>
      <polyline class="line" points="${points}"/>
      <circle class="dot" r="5" cx="${s.x(last.start)}" cy="${s.y(last.grams)}"/>
    </svg></section>`;
}

/** Touch or hover anywhere on the chart to read the nearest weight. */
function bindChart() {
  const svg = $('svg.chart');
  if (!svg) return;
  const list = weights();
  const s = chartScale(list);
  const select = (e, active) => {
    $('#readout').textContent = `${L.formatKg(e.grams)} kg, ${date(e.start)}`;
    const x = s.x(e.start);
    $('.dot', svg).setAttribute('cx', x);
    $('.dot', svg).setAttribute('cy', s.y(e.grams));
    $('.cross', svg).setAttribute('x1', active ? x : -9);
    $('.cross', svg).setAttribute('x2', active ? x : -9);
  };
  const move = (ev) => {
    const box = svg.getBoundingClientRect();
    const x = ((ev.clientX - box.left) / box.width) * CHART.w;
    select(list.reduce((a, b) => (Math.abs(s.x(b.start) - x) < Math.abs(s.x(a.start) - x) ? b : a)), true);
  };
  svg.addEventListener('pointerdown', move);
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerleave', () => select(list[list.length - 1], false));
}

// ---------- Sheets ----------

function openSheet(title, body) {
  sheet.innerHTML = `<div class="sheet-head"><h2>${title}</h2><button data-act="close">Cancel</button></div>${body}`;
  if (!sheet.open) sheet.showModal();
}

const closeSheet = () => { if (sheet.open) sheet.close(); };

/** The sheet for Bottle and Pump: one optional choice, then an amount, which saves. */
function openAmount(type) {
  const previous = L.latest(events, (e) => e.type === type);
  const last = previous?.amountMl;
  const choice = type === 'bottle'
    ? radios('choice', Object.entries(L.MILKS), 'breast')
    : radios('choice', Object.entries(L.PUMP_SIDES), previous?.side ?? 'B');
  openSheet(TYPES[type], `<div class="stack">${choice}
    <div class="presets ${type}">${PRESETS.map((ml) => `<button data-act="save-amount" data-type="${type}" data-ml="${ml}"
      class="${ml === last ? 'last' : ''}">${ml} ml${ml === last ? '<small>Last</small>' : ''}</button>`).join('')}</div>
    <form class="inline" data-form="${type}"><label class="field">Other amount (ml)
      <input name="ml" inputmode="numeric" autocomplete="off"
        value="${last && !PRESETS.includes(last) ? last : ''}"></label>
      <button class="primary">Save</button></form>
    <p class="error" role="alert"></p></div>`);
}

function makeAmount(type, amountMl) {
  const choice = $('[name=choice]:checked', sheet).value;
  return make(type, { amountMl, [type === 'bottle' ? 'milk' : 'side']: choice });
}

function openWeight() {
  const last = L.latest(events, (e) => e.type === 'weight');
  openSheet('Weight', `<div class="stack"><form class="inline" data-form="weight">
    <label class="field">Weight (kg)${last ? `, last ${L.formatKg(last.grams)}` : ''}
      <input name="kg" inputmode="decimal" autocomplete="off" autofocus></label>
    <button class="primary">Save</button></form><p class="error" role="alert"></p></div>`);
  $('input', sheet).focus();
}

const radios = (name, options, value) => `<fieldset class="chips">${options.map(([v, label]) =>
  `<label><input type="radio" name="${name}" value="${v}" ${v === value ? 'checked' : ''}>${label}</label>`).join('')}</fieldset>`;

function fieldsHtml(e) {
  if (e.type === 'bottle' || e.type === 'pump') {
    const choice = e.type === 'bottle'
      ? radios('milk', Object.entries(L.MILKS), e.milk) : radios('side', Object.entries(L.PUMP_SIDES), e.side);
    return `${choice}<label class="field">Amount (ml)<input name="ml" inputmode="numeric" autocomplete="off" value="${e.amountMl}"></label>`;
  }
  if (e.type === 'nursing') {
    const minutes = e.end === null
      ? '<p class="muted">The timer is still running.</p>'
      : `<label class="field">Duration (minutes)<input name="minutes" inputmode="numeric" autocomplete="off"
          value="${Math.max(1, Math.round((e.end - e.start) / L.MIN))}"></label>`;
    return radios('side', [['L', 'Left'], ['R', 'Right']], e.side) + minutes;
  }
  if (e.type === 'diaper') {
    return radios('kind', [['wet', 'Wet'], ['dirty', 'Dirty'], ['both', 'Both']],
      e.wet && e.dirty ? 'both' : e.wet ? 'wet' : 'dirty');
  }
  return `<label class="field">Weight (kg)<input name="kg" inputmode="decimal" autocomplete="off"
    value="${e.grams ? L.formatKg(e.grams) : ''}"></label>`;
}

let editing = null; // { entry, isNew }

function openEdit(entry, hint = '', isNew = false) {
  editing = { entry, isNew };
  openSheet(isNew ? 'Add past entry' : `Edit ${TYPES[entry.type].toLowerCase()}`, `
    <form class="stack" data-form="edit">
      ${hint ? `<p>${hint}</p>` : ''}
      ${isNew ? radios('type', Object.entries(TYPES), entry.type) : ''}
      <label class="field">${entry.type === 'nursing' ? 'Started' : 'Time'}
        <input type="datetime-local" name="start" required value="${L.toLocalInput(entry.start)}"></label>
      <div class="earlier">${[5, 15, 30, 60].map((m) =>
        `<button type="button" data-act="earlier" data-min="${m}" aria-label="${m} minutes earlier">−${m} min</button>`).join('')}</div>
      <div class="stack" id="fields">${fieldsHtml(entry)}</div>
      <p class="error" role="alert"></p>
      <div class="sheet-actions">
        ${isNew ? '' : '<button type="button" class="danger" data-act="delete">Delete</button>'}
        <button class="primary">Save</button></div></form>`);
}

function blank(type, start) {
  const previous = L.latest(events, (e) => e.type === type);
  const fields = {
    bottle: { amountMl: previous?.amountMl ?? 90, milk: 'breast' },
    pump: { amountMl: previous?.amountMl ?? 90, side: previous?.side ?? 'B' },
    nursing: { side: L.nextSide(events) || 'L', end: start + 15 * L.MIN },
    diaper: { wet: true, dirty: false },
    weight: { grams: 0 },
  };
  return make(type, fields[type], start);
}

const wholeNumber = (text) => (/^\d+$/.test(text.trim()) ? Number(text) : NaN);
const diaperFields = (kind) => ({ wet: kind !== 'dirty', dirty: kind !== 'wet' });

function readEdit(form) {
  const { entry } = editing;
  const data = new FormData(form);
  const e = { ...entry, updatedAt: Date.now() };
  // The input has minute precision; keep the exact time when it was not touched.
  if (data.get('start') !== L.toLocalInput(entry.start)) e.start = new Date(data.get('start')).getTime();
  if (e.type === 'bottle' || e.type === 'pump') e.amountMl = wholeNumber(data.get('ml'));
  if (e.type === 'bottle' && data.get('milk')) e.milk = data.get('milk');
  if (e.type === 'pump') e.side = data.get('side');
  if (e.type === 'weight') e.grams = L.parseKg(data.get('kg'));
  if (e.type === 'diaper') Object.assign(e, diaperFields(data.get('kind')));
  if (e.type === 'nursing') {
    e.side = data.get('side');
    if (entry.end !== null) {
      const input = form.elements.minutes;
      const length = input.value === input.defaultValue
        ? entry.end - entry.start : wholeNumber(input.value) * L.MIN;
      e.end = e.start + length;
    }
  }
  return e;
}

async function saveForm(form) {
  const kind = form.dataset.form;
  let e;
  if (kind === 'bottle' || kind === 'pump') e = makeAmount(kind, wholeNumber(form.elements.ml.value));
  else if (kind === 'weight') e = make('weight', { grams: L.parseKg(form.elements.kg.value) });
  else e = readEdit(form);
  const problem = L.validate(e);
  if (problem) { $('.error', sheet).textContent = problem; return; }
  if (await commit({ put: [e] }, `Saved: ${describe(e)}`, e.id)) closeSheet();
}

// ---------- Backup ----------

async function doExport() {
  if (!await exportBackup(events)) return;
  localStorage.setItem('lastBackup', Date.now());
  render();
  toast('Backup exported');
}

async function doImport(file) {
  try {
    const result = L.mergeImport(events, parseBackup(await file.text()));
    const skipped = result.invalid ? `, ${result.invalid} unreadable` : '';
    if (!result.put.length) return toast(`Nothing new in this backup${skipped}`);
    await commit({ put: result.put }, `Added ${result.added}, updated ${result.updated}${skipped}`);
  } catch (err) {
    toast(err.message);
  }
}

async function install() {
  if (!installPrompt) return;
  const prompt = installPrompt;
  installPrompt = null;
  await prompt.prompt();
  render();
}

// ---------- Events ----------

function go(name) {
  view = name;
  shownDays = 7;
  dayChoice = new Map();
  newestDay = null;
  filter = 'all';
  chartOpen = false;
  render();
  viewEl.scrollTop = 0;
}

// Ignores an accidental double tap. Opening a sheet locks only briefly, so that a quick
// tap on an amount still counts. performance.now() does not move when the phone's clock is changed.
const OPENING = 300;
const once = (fn, ms = 700) => (d) => {
  if (performance.now() < lockedUntil) return undefined;
  lockedUntil = performance.now() + ms;
  return fn(d);
};

const actions = {
  nurse: once((d) => startNursing(d.side)),
  stop: once(stopNursing),
  diaper: once((d) => {
    const e = make('diaper', diaperFields(d.kind));
    return commit({ put: [e] }, `Saved: ${describe(e)}`, e.id);
  }),
  'save-amount': once(async (d) => {
    const e = makeAmount(d.type, Number(d.ml));
    if (await commit({ put: [e] }, `Saved: ${describe(e)}`, e.id)) closeSheet();
  }),
  bottle: once(() => openAmount('bottle'), OPENING),
  pump: once(() => openAmount('pump'), OPENING),
  weight: once(openWeight, OPENING),
  undo: undoLast,
  edit: (d) => { const e = events.find((x) => x.id === d.id); if (e) openEdit(e); },
  'add-past': () => openEdit(blank('bottle', Date.now() - L.HOUR), '', true),
  earlier: (d) => {
    const input = $('[name=start]', sheet);
    const from = new Date(input.value).getTime();
    if (Number.isFinite(from)) input.value = L.toLocalInput(from - d.min * L.MIN);
  },
  delete: once(async () => {
    const { entry } = editing;
    if (await commit({ del: [entry.id] }, `Deleted: ${describe(entry)}`)) closeSheet();
  }),
  close: closeSheet,
  more: () => { shownDays += 14; render(); },
  day: (d) => {
    dayChoice.set(Number(d.day), !isOpen(Number(d.day)));
    redrawAround(`[data-day="${d.day}"]`);
  },
  filter: (d) => { filter = d.filter; redrawAround(`[data-filter="${d.filter}"]`); },
  chart: () => { chartOpen = !chartOpen; redrawAround('[data-act=chart]'); },
  export: doExport,
  import: () => $('#file').click(),
  install,
  reload: () => location.reload(),
  'how-to-install': () => go('settings'),
  'hide-install': () => { sessionStorage.setItem('hideInstall', '1'); render(); },
};

document.addEventListener('click', (ev) => {
  if (ev.target === sheet) {
    // Only a tap on the backdrop, not on the sheet's own padding, closes it.
    if (ev.clientY < sheet.getBoundingClientRect().top) closeSheet();
    return;
  }
  const button = ev.target.closest('button');
  if (!button) return;
  if (button.dataset.nav) go(button.dataset.nav);
  else if (button.dataset.act) actions[button.dataset.act]?.(button.dataset);
});

document.addEventListener('submit', (ev) => {
  ev.preventDefault();
  once(saveForm)(ev.target);
});

document.addEventListener('change', (ev) => {
  if (ev.target.id === 'file') {
    const [file] = ev.target.files;
    ev.target.value = '';
    if (file) doImport(file);
  } else if (ev.target.name === 'type' && editing?.isNew) {
    const picked = new Date($('[name=start]', sheet).value).getTime();
    openEdit(blank(ev.target.value, Number.isFinite(picked) ? picked : Date.now() - L.HOUR), '', true);
    $('[name=type]:checked', sheet).focus();
  }
});

addEventListener('beforeinstallprompt', (ev) => { ev.preventDefault(); installPrompt = ev; if (db) render(); });
addEventListener('appinstalled', () => { installPrompt = null; if (db) render(); });

// Returning to the app: pick up the current time and anything saved in another tab.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !db) return;
  checkForUpdate();
  events = await db.all();
  if (!sheet.open) render();
});

// ---------- Updates ----------

// sw.js downloads a new version and takes over on its own; this page keeps running the
// old code until it is reloaded, by the user now or at the next launch.
function watchForUpdates() {
  const workers = navigator.serviceWorker;
  if (!workers) return;
  let controlled = !!workers.controller;
  workers.addEventListener('controllerchange', () => {
    // The first takeover after installing is not an update.
    if (controlled) { updateReady = true; if (db) render(); }
    controlled = true;
  });
  workers.register('sw.js').catch((err) => console.warn('Offline mode unavailable', err));
}

async function checkForUpdate() {
  try {
    await (await navigator.serviceWorker?.getRegistration())?.update();
  } catch { /* Offline: try again next time. */ }
}

async function main() {
  watchForUpdates();
  try {
    db = await openDb();
    events = await db.all();
  } catch (err) {
    console.error(err);
    viewEl.textContent = 'Tiny Tally cannot open its storage. Turn off private browsing and try again.';
    return;
  }
  render();
  setInterval(tick, 1000);
  navigator.storage?.persist?.().catch(() => {});
}

main();
