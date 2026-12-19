// Pure functions behind the Trends screens. No DOM, no database. Covered by tests.html.
// "Full days" means up to yesterday, and never the day logging began, which is usually partial.

import { MIN, HOUR, dayStart, feedSessions, isFeed, isRunning } from './logic.js';

const MIN_DAYS = 4; // needed in each period before two are compared
const MAX_GAP = 12 * HOUR; // a longer gap between feeds is probably missed logging

export const MEASURES = {
  milk: (e) => e.type === 'bottle',
  feeds: isFeed,
  nursing: (e) => e.type === 'nursing' && !isRunning(e),
  pumping: (e) => e.type === 'pump',
  diapers: (e) => e.type === 'diaper',
};

export function shiftDay(day, n) {
  const d = new Date(day);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

const emptyDay = (day) => ({
  day, breast: 0, formula: 0, unknown: 0, bottleFeeds: 0, nursingFeeds: 0,
  left: 0, right: 0, pumped: 0, pumps: 0, wet: 0, dirty: 0,
});

/** Map of day to totals, holding only the days with something logged. */
export function dailyRecords(events) {
  const days = new Map();
  const on = (ts) => {
    const day = dayStart(ts);
    if (!days.has(day)) days.set(day, emptyDay(day));
    return days.get(day);
  };
  // Weights and a running timer do not make a day count: it would read as zero of everything else.
  const counted = events.filter((e) => e.type !== 'weight' && !isRunning(e));
  for (const e of counted) {
    const r = on(e.start);
    if (e.type === 'bottle') r[e.milk ?? 'unknown'] += e.amountMl;
    else if (e.type === 'nursing') r[e.side === 'L' ? 'left' : 'right'] += (e.end - e.start) / MIN;
    else if (e.type === 'pump') { r.pumped += e.amountMl; r.pumps++; }
    else if (e.type === 'diaper') { r.wet += e.wet ? 1 : 0; r.dirty += e.dirty ? 1 : 0; }
  }
  for (const s of feedSessions(counted)) on(s.start)[`${s.type}Feeds`]++;
  return days;
}

/**
 * The days behind one measure. `range` is a number of days, or null for everything.
 * slots: every calendar day of the current period, with `record` null when nothing was logged.
 * now and before: the records that count towards averages.
 */
export function period(events, measure, range, now = Date.now(), records = dailyRecords(events)) {
  const none = { slots: [], now: [], before: [] };
  const own = events.filter(MEASURES[measure]);
  if (!own.length) return none;
  const earliest = (list) => list.reduce((n, e) => Math.min(n, e.start), Infinity);
  const first = Math.max(dayStart(earliest(own)), shiftDay(dayStart(earliest(events.filter((e) => e.type !== 'weight'))), 1));
  const today = dayStart(now);
  const between = (from, to) => {
    const slots = [];
    for (let day = Math.max(from, first); day < to; day = shiftDay(day, 1)) {
      slots.push({ day, record: records.get(day) ?? null });
    }
    return slots;
  };
  const logged = (slots) => slots.flatMap((s) => (s.record ? [s.record] : []));
  const slots = between(range ? shiftDay(today, -range) : first, today);
  const before = range ? between(shiftDay(today, -2 * range), shiftDay(today, -range)) : [];
  return { slots, now: logged(slots), before: logged(before) };
}

export const average = (records, value) =>
  (records.length ? records.reduce((n, r) => n + value(r), 0) / records.length : null);

/** Compares a daily value over the two periods, or null when there are too few days. */
export function change(p, value) {
  if (p.now.length < MIN_DAYS || p.before.length < MIN_DAYS) return null;
  const now = average(p.now, value);
  const before = average(p.before, value);
  const delta = now - before;
  const percent = before ? (delta / before) * 100 : null;
  return { now, before, delta, percent, steady: percent === null ? delta === 0 : Math.abs(percent) < 5 };
}

/**
 * Feed timing for the given days, start to start: the average gap, and the average over
 * nights (7pm to 7am) of the longest gap. Either is null without data.
 */
export function feedRhythm(events, records) {
  const days = new Set(records.map((r) => r.day));
  const starts = feedSessions(events).map((s) => s.start);
  const gaps = [];
  const nights = new Map(); // the morning's day -> longest gap
  for (let i = 1; i < starts.length; i++) {
    const gap = starts[i] - starts[i - 1];
    if (gap > MAX_GAP) continue;
    if (days.has(dayStart(starts[i]))) gaps.push(gap);
    const middle = starts[i - 1] + gap / 2;
    const hour = new Date(middle).getHours();
    if (hour >= 7 && hour < 19) continue;
    const morning = dayStart(middle + 5 * HOUR);
    if (days.has(morning)) nights.set(morning, Math.max(gap, nights.get(morning) ?? 0));
  }
  return { gap: average(gaps, (g) => g), night: average([...nights.values()], (g) => g) };
}

/** Weights oldest first, each with its gain per week since the one before (null if too close). */
export function weighIns(events) {
  const list = events.filter((e) => e.type === 'weight').sort((a, b) => a.start - b.start);
  return list.map((e, i) => {
    const prev = list[i - 1];
    const days = prev ? (dayStart(e.start) - dayStart(prev.start)) / (24 * HOUR) : 0;
    return { ...e, weekly: days >= 3.5 ? ((e.grams - prev.grams) / days) * 7 : null };
  });
}

/** The latest weight against the last one at least a week older, or else the one before it. */
export function weightChange(list) {
  if (list.length < 2) return null;
  const last = list[list.length - 1];
  const older = list.filter((e) => dayStart(e.start) <= shiftDay(dayStart(last.start), -7)).pop()
    ?? list[list.length - 2];
  return { grams: last.grams - older.grams, since: older.start };
}

/** Long ranges are drawn as weekly averages, counted back from the newest day. */
export function weekly(slots) {
  if (slots.length <= 31) return slots.map((s) => ({ day: s.day, records: s.record ? [s.record] : [] }));
  const weeks = [];
  for (let end = slots.length; end > 0; end -= 7) {
    const week = slots.slice(Math.max(0, end - 7), end);
    weeks.unshift({ day: week[0].day, records: week.flatMap((s) => (s.record ? [s.record] : [])) });
  }
  return weeks;
}
