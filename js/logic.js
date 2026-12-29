// Pure functions only: no DOM, no database. Covered by tests.html.

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

// Nursing entries closer together than this count as one feed (e.g. left, then right).
const SESSION_GAP = 10 * MIN;
const MAX_NURSING = 6 * HOUR;

export const isFeed = (e) => e.type === 'bottle' || e.type === 'nursing';
export const isRunning = (e) => e.type === 'nursing' && e.end === null;
export const runningTimer = (events) => events.find(isRunning) || null;
export const otherSide = (side) => (side === 'L' ? 'R' : 'L');
export const sideName = (side) => (side === 'L' ? 'Left' : 'Right');
export const MILKS = { breast: 'Breast milk', formula: 'Formula' };
export const PUMP_SIDES = { B: 'Both', L: 'Left', R: 'Right' };

/** The app is moving from GitHub Pages. Logs stay with the address they were made at. */
export const isOldHost = (host) => host === 'shandypd.github.io';

const byStart = (a, b) => a.start - b.start;

export function latest(events, test) {
  let best = null;
  for (const e of events) if (test(e) && (!best || e.start >= best.start)) best = e;
  return best;
}

/** The side to offer next: the opposite of the last one used, or null if none yet. */
export function nextSide(events) {
  const last = latest(events, (e) => e.type === 'nursing');
  return last ? otherSide(last.side) : null;
}

/** Local midnight at the start of the day containing ts. Safe across clock changes. */
export function dayStart(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Groups feeds so that switching sides does not count as a second feed. */
export function feedSessions(events) {
  const sessions = [];
  for (const e of events.filter(isFeed).sort(byStart)) {
    const prev = sessions[sessions.length - 1];
    const joins = prev && prev.type === 'nursing' && e.type === 'nursing' &&
      prev.end !== null && e.start - prev.end <= SESSION_GAP;
    if (joins) {
      prev.end = e.end === null ? null : Math.max(prev.end, e.end);
      prev.events.push(e);
    } else {
      sessions.push({ type: e.type, start: e.start, end: e.end, events: [e] });
    }
  }
  return sessions;
}

/** Totals for entries that started on the day containing ts. */
export function dayTotals(events, ts, now = Date.now()) {
  const day = dayStart(ts);
  const mine = events.filter((e) => dayStart(e.start) === day);
  const sum = (list, f) => list.reduce((n, e) => n + f(e), 0);
  return {
    feeds: feedSessions(events).filter((s) => dayStart(s.start) === day).length,
    ml: sum(mine.filter((e) => e.type === 'bottle'), (e) => e.amountMl),
    formulaMl: sum(mine.filter((e) => e.type === 'bottle' && e.milk === 'formula'), (e) => e.amountMl),
    pumpedMl: sum(mine.filter((e) => e.type === 'pump'), (e) => e.amountMl),
    nursingMs: sum(mine.filter((e) => e.type === 'nursing'), (e) => (e.end ?? now) - e.start),
    wet: mine.filter((e) => e.type === 'diaper' && e.wet).length,
    dirty: mine.filter((e) => e.type === 'diaper' && e.dirty).length,
  };
}

/** [{ day, events }] with the newest day and newest entry first. */
export function groupByDay(events) {
  const groups = new Map();
  for (const e of [...events].sort((a, b) => b.start - a.start)) {
    const day = dayStart(e.start);
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(e);
  }
  return [...groups].map(([day, list]) => ({ day, events: list }));
}

/** Returns a message for the user, or null when the entry is fine. */
export function validate(e, now = Date.now()) {
  if (!Number.isFinite(e.start)) return 'Enter a date and time.';
  if (e.start > now + MIN) return 'The time is in the future.';
  if (e.type === 'bottle' || e.type === 'pump') {
    if (!Number.isInteger(e.amountMl) || e.amountMl < 1 || e.amountMl > 500) {
      return 'Enter an amount from 1 to 500 ml.';
    }
    // Bottles logged before milk types existed have none, and stay valid.
    if (e.type === 'bottle' && e.milk !== undefined && !Object.hasOwn(MILKS, e.milk)) return 'Choose a milk type.';
    if (e.type === 'pump' && !Object.hasOwn(PUMP_SIDES, e.side)) return 'Choose a side.';
  } else if (e.type === 'nursing') {
    if (e.side !== 'L' && e.side !== 'R') return 'Choose a side.';
    if (e.end !== null) {
      if (!Number.isFinite(e.end) || e.end <= e.start) return 'Enter how long the feed lasted.';
      if (e.end - e.start > MAX_NURSING) return 'A feed can be at most 6 hours.';
      if (e.end > now + MIN) return 'The feed would end in the future.';
    }
  } else if (e.type === 'diaper') {
    if (!e.wet && !e.dirty) return 'Choose wet, dirty or both.';
  } else if (e.type === 'weight') {
    if (!Number.isInteger(e.grams) || e.grams < 500 || e.grams > 30000) {
      return 'Enter a weight from 0.5 to 30 kg.';
    }
  } else {
    return 'Unknown entry type.';
  }
  return null;
}

/** "4,25" or "4.25" to 4250 grams; NaN when it is not a number. */
export function parseKg(text) {
  const s = String(text).trim().replace(',', '.');
  return /^\d+(\.\d*)?$|^\.\d+$/.test(s) ? Math.round(parseFloat(s) * 1000) : NaN;
}

export function formatKg(grams) {
  const kg = grams / 1000;
  return kg.toFixed(grams % 10 === 0 ? 2 : 3);
}

/** "45 min", "2 h 5 min" */
export function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / MIN));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function formatAgo(ms) {
  if (ms < MIN) return 'Just now';
  if (ms < 2 * DAY) return `${formatDuration(ms)} ago`;
  return `${Math.floor(ms / DAY)} days ago`;
}

/** "4:07" or "1:04:07" */
export function formatClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const pad = (n) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** Timestamp to the value of a datetime-local input, in local time. */
export function toLocalInput(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Rebuilds an entry from untrusted data, keeping known fields only.
 * Returns null when it is not a valid entry. Also used as the guard on imported files.
 */
export function cleanEvent(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.id !== 'string' || !/^[\w-]{1,64}$/.test(raw.id)) return null;
  if (!Number.isFinite(raw.updatedAt)) return null;
  const e = { id: raw.id, type: raw.type, start: raw.start, end: null, updatedAt: raw.updatedAt };
  if (raw.type === 'bottle') {
    e.amountMl = raw.amountMl;
    if (raw.milk !== undefined) e.milk = raw.milk;
  }
  if (raw.type === 'pump') { e.amountMl = raw.amountMl; e.side = raw.side; }
  if (raw.type === 'diaper') { e.wet = raw.wet === true; e.dirty = raw.dirty === true; }
  if (raw.type === 'weight') e.grams = raw.grams;
  if (raw.type === 'nursing') { e.side = raw.side; e.end = raw.end ?? null; }
  // A forgotten timer can exceed the editing limit; it must still survive a backup.
  const check = e.type === 'nursing' && Number.isFinite(e.end) && e.end > e.start
    ? { ...e, end: Math.min(e.end, e.start + MAX_NURSING) } : e;
  return validate(check, now) ? null : e;
}

/**
 * Decides what an import should write. The newer copy of an entry wins, and an
 * import never creates a second running timer.
 */
export function mergeImport(existing, incoming, now = Date.now()) {
  const current = new Map(existing.map((e) => [e.id, e]));
  const result = { put: [], added: 0, updated: 0, unchanged: 0, invalid: 0 };
  let runningId = runningTimer(existing)?.id ?? null;
  for (const raw of incoming) {
    const e = cleanEvent(raw, now);
    if (!e) { result.invalid++; continue; }
    const old = current.get(e.id);
    if (old && old.updatedAt >= e.updatedAt) { result.unchanged++; continue; }
    if (isRunning(e)) {
      if (runningId && runningId !== e.id) { result.unchanged++; continue; }
      runningId = e.id;
    }
    result[old ? 'updated' : 'added']++;
    current.set(e.id, e);
    result.put.push(e);
  }
  return result;
}
