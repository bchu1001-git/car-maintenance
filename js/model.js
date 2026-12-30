// The rules of the app: how fast the car is driven, what the odometer probably reads today, and when
// each item is next due. Pure functions of the records. Nothing here touches the page or the clock,
// so the screens, the tests and the robots all get the same answers.
//
// The records ("state") look like this:
//   { v: 1,
//     car: { name, inService: 'YYYY-MM-DD', inServiceMiles, bought: { date, miles }, rules: { [item id]: rule | { off: true } },
//            fuel?: { tank, city, highway, combined } },      only where they differ from the usual ones in fuel.js
//     visits: [ { id, date, approx?: 'month', miles: number | null, milesApprox?: true, shop, owned?: false,
//                 jobs: [ { item, only?: 'bought' | 'checked' | 'part', note?, amount?: cents, lines?: [ { kind, part, text, qty, each, amount } ] } ],
//                 fees?: cents, tax?: cents, costPending?: true, note?, source, updated } ],
//     readings: [ { id, date, miles, from } ],      odometer readings typed in, apart from visits
//     fillups: [ { id, date, miles, gallons, paid: cents, station, partial?, missed?, updated } ],   see fuel.js
//     itemNotes: { [item id]: text },
//     deleted: [ { kind, id, at } ] }
// Money is whole cents. A job marked `only` was not the whole service (the part was only bought, the
// system was only checked, or only part of it was done): it has a cost and shows in the log, but it
// does not restart the item's count.

import { ITEMS, itemById, WHERE } from './items.js';
import * as D from './dates.js';

/** An alert is raised this far ahead: 500 miles or 30 days, whichever comes first. */
export const LEAD_MILES = 500;
export const LEAD_DAYS = 30;

/**
 * The visits that count. One read from an invoice is marked `review` until the owner has checked
 * it; until then it is not in the log, the costs or any due date.
 */
export const kept = (state) => (state.visits || []).filter((v) => !v.review);
/** The visits read from an invoice that are waiting to be checked, oldest first. */
export const toCheck = (state) => (state.visits || []).filter((v) => v.review).sort((a, b) => (a.updated < b.updated ? -1 : 1));

// ---------- odometer ----------

/** Every place a mileage was written down, oldest first. */
export function readings(state) {
  const out = [];
  for (const v of kept(state)) {
    if (typeof v.miles === 'number' && !v.milesApprox && v.approx !== 'month') out.push({ date: v.date, miles: v.miles, from: 'visit' });
  }
  for (const r of state.readings || []) out.push({ date: r.date, miles: r.miles, from: r.from || 'app' });
  // The odometer typed at the pump is a reading like any other.
  for (const f of state.fillups || []) out.push({ date: f.date, miles: f.miles, from: 'fuel' });
  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.miles - b.miles));
  return out;
}

/**
 * Miles a day, from the last 12 months of readings only: the newest reading and the oldest one within
 * a year of it. With less than a month between them it falls back to all the readings there are.
 */
export function pace(rs) {
  if (rs.length < 2) return { perDay: 0, basis: 'none' };
  const to = rs[rs.length - 1];
  const yearBack = D.addDays(to.date, -365);
  const within = rs.find((r) => r.date >= yearBack);
  const pick = (from, basis) => {
    const days = D.daysBetween(from.date, to.date);
    const miles = to.miles - from.miles;
    return days >= 30 && miles >= 0 ? { perDay: miles / days, from, to, days, miles, basis } : null;
  };
  return pick(within, '12 months') || pick(rs[0], 'all') || { perDay: 0, basis: 'none' };
}

/** The mileage on a given day, read off the readings on either side of it, or carried on at the pace. */
export function milesAt(rs, date, perDay = 0) {
  if (!rs.length) return null;
  let before = null;
  let after = null;
  for (const r of rs) {
    if (r.date <= date) before = r;
    else if (!after) after = r;
  }
  if (before && before.date === date) return before.miles;
  if (before && after) {
    const span = D.daysBetween(before.date, after.date);
    return Math.round(before.miles + (after.miles - before.miles) * (D.daysBetween(before.date, date) / span));
  }
  if (before) return Math.round(before.miles + perDay * D.daysBetween(before.date, date));
  return Math.max(0, Math.round(after.miles - perDay * D.daysBetween(date, after.date)));
}

/** What the app knows about the odometer today: the last reading, the pace, and its guess for today. */
export function odometer(state, today) {
  const rs = readings(state);
  const p = pace(rs);
  const last = rs.length ? rs[rs.length - 1] : null;
  const miles = last ? Math.round(last.miles + p.perDay * Math.max(0, D.daysBetween(last.date, today))) : null;
  return { last, miles, perDay: p.perDay, pace: p, readings: rs };
}

// ---------- what was done, and when ----------

/** Each time an item appears in the log, newest first. `done` is false for a job marked `only`. */
export function logged(state, itemId) {
  const out = [];
  for (const v of kept(state)) {
    for (const job of v.jobs || []) {
      if (job.item === itemId) out.push({ visit: v, job, date: v.date, miles: typeof v.miles === 'number' ? v.miles : null, done: !job.only });
    }
  }
  out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.miles || 0) - (a.miles || 0)));
  return out;
}

/** The last time any of these items was really done, or null. */
export function lastDone(state, itemIds) {
  let best = null;
  for (const id of itemIds) {
    const hit = logged(state, id).find((e) => e.done);
    if (hit && (!best || hit.date > best.date)) best = hit;
  }
  return best;
}

/** A part that was bought for this item after the last time it was done, and so is waiting to be fitted. */
export function boughtWaiting(state, itemId) {
  const all = logged(state, itemId);
  const last = all.find((e) => e.done);
  return all.find((e) => e.job.only === 'bought' && (!last || e.date > last.date)) || null;
}

/** The rule in force for an item on this car, or null when it never alerts. */
export function ruleFor(state, item) {
  const own = state.car && state.car.rules ? state.car.rules[item.id] : undefined;
  if (own && own.off) return null;
  return own || item.rule || null;
}

// ---------- when an item is next due ----------

const n0 = (n) => Math.round(n).toLocaleString('en-US');
const clamp01 = (x) => Math.max(0, Math.min(1, x));

function timeGauge(fromDate, dueDate, months, today) {
  const total = Math.max(1, D.daysBetween(fromDate, dueDate));
  const gone = Math.max(0, D.daysBetween(fromDate, today));
  if (months <= 12) return { kind: 'time', frac: clamp01(gone / total), text: `${n0(Math.min(gone, total))} of ${n0(total)} days` };
  const years = months / 12;
  const had = Math.min(years, gone / 365.25);
  const shown = Math.abs(had - Math.round(had)) < 0.05 ? String(Math.round(had)) : had.toFixed(1);
  return { kind: 'time', frac: clamp01(gone / total), text: `${shown} of ${Number.isInteger(years) ? years : years.toFixed(1)} years` };
}

function milesGauge(fromMiles, limit, nowMiles) {
  const gone = Math.max(0, nowMiles - fromMiles);
  return { kind: 'miles', frac: clamp01(gone / limit), text: `${n0(Math.min(gone, limit))} of ${n0(limit)} mi` };
}

/**
 * Where an item stands today.
 *   state     'due' | 'soon' (inside the lead: an alert is owed) | 'later' | 'waiting' (nothing to do yet) | 'none' (no rule)
 *   when      the day it falls due, the earlier of its time limit and the day its mileage is projected
 *   by        'time' | 'miles' | 'yearly' | 'after'
 *   dueMiles, dueDate, projected    the separate limits, where the rule has them
 *   gauges    how far through each limit it is; `main` is the one that decides `when`
 *   last      the visit the count started from, or null
 */
export function statusOf(state, item, today, odo = odometer(state, today)) {
  const rule = ruleFor(state, item);
  if (!rule) return { state: 'none', rule: null, gauges: [], last: lastDone(state, [item.id]) };

  if (rule.after) {
    const cause = lastDone(state, [rule.after]);
    const mine = lastDone(state, [item.id]);
    const owed = !!cause && (!mine || mine.date < cause.date);
    if (!owed) return { state: 'waiting', rule, by: 'after', when: null, last: mine, gauges: [] };
    const g = { kind: 'after', frac: 1, text: `new ${itemById(rule.after).name.toLowerCase()}` };
    return { state: 'due', rule, by: 'after', when: cause.date, cause, last: mine, gauges: [g], main: g };
  }

  if (rule.yearly) {
    const mine = lastDone(state, [item.id]);
    // Done within about six months before the day counts for that year's turn.
    const due = D.nextOn(rule.yearly, mine ? D.addDays(mine.date, 183) : today);
    const from = D.addMonths(due, -12);
    const g = timeGauge(from, due, 12, today);
    const left = D.daysBetween(today, due);
    return { state: left <= 0 ? 'due' : left <= LEAD_DAYS ? 'soon' : 'later', rule, by: 'yearly', when: due, dueDate: due, last: mine, gauges: [g], main: g };
  }

  const mine = lastDone(state, rule.countFrom || [item.id]);
  const car = state.car || {};
  let base;
  let limit;
  let assumed = false;
  if (mine) {
    base = { date: mine.date, miles: mine.miles != null ? mine.miles : milesAt(odo.readings, mine.date, odo.perDay) };
    limit = rule.every;
  } else if (rule.first && car.inService) {
    base = { date: car.inService, miles: car.inServiceMiles || 0 };
    limit = rule.first;
  } else {
    // Never logged: count from the day the car was bought, and say so.
    const start = car.bought || (odo.readings[0] ? { date: odo.readings[0].date, miles: odo.readings[0].miles } : { date: today, miles: odo.miles || 0 });
    base = { date: start.date, miles: start.miles };
    limit = rule.every || rule.first;
    assumed = true;
  }

  const nowMiles = odo.miles != null ? odo.miles : base.miles;
  const dueMiles = limit.miles != null && base.miles != null ? base.miles + limit.miles : null;
  const dueDate = limit.months != null ? D.addMonths(base.date, limit.months) : null;
  let projected = null;
  if (dueMiles != null) {
    if (nowMiles >= dueMiles) projected = today;
    else if (odo.perDay > 0) projected = D.addDays(today, Math.ceil((dueMiles - nowMiles) / odo.perDay));
  }

  const gauges = [];
  if (dueMiles != null) gauges.push(milesGauge(base.miles, limit.miles, nowMiles));
  if (dueDate) gauges.push(timeGauge(base.date, dueDate, limit.months, today));

  let when = null;
  let by = null;
  if (dueDate && (!projected || dueDate <= projected)) { when = dueDate; by = 'time'; }
  else if (projected) { when = projected; by = 'miles'; }

  const overMiles = dueMiles != null && nowMiles >= dueMiles;
  const overTime = !!dueDate && today >= dueDate;
  let st = 'later';
  if (overMiles || overTime) st = 'due';
  else if ((dueMiles != null && dueMiles - nowMiles <= LEAD_MILES) || (when && D.daysBetween(today, when) <= LEAD_DAYS)) st = 'soon';

  let main = gauges.find((g) => g.kind === by) || gauges[0] || null;
  if (st === 'due') main = gauges.slice().sort((a, b) => b.frac - a.frac)[0] || main;

  return { state: st, rule, by, when, dueMiles, dueDate, projected, gauges, main, last: mine, assumed };
}

/** "Due now", "Jan 1", "By Dec 22, 2027", "About Jun 16, 2028", "At 111,600 mi", "By Dec 2036". */
export function whenLabel(status, today) {
  if (status.state === 'due') return 'Due now';
  if (status.state === 'waiting') return 'With the next tires';
  if (!status.when) return '';
  if (status.by === 'yearly') return D.near(status.when, today);
  // More than two years off, a day would be false precision: say the mileage, or the month.
  if (D.daysBetween(today, status.when) > 730) return status.by === 'miles' ? `At ${n0(status.dueMiles)} mi` : `By ${D.my(status.when)}`;
  return (status.by === 'miles' ? 'About ' : 'By ') + D.near(status.when, today);
}

/** The rule in plain words. */
export function ruleText(rule, itemId) {
  if (!rule) return 'Logged only. No alert.';
  if (rule.after) return `When new ${itemById(rule.after).name.toLowerCase()} go on`;
  if (rule.yearly) return `Every year on ${D.monthDayLong(rule.yearly)}`;
  const span = (l) => {
    const parts = [];
    if (l.miles != null) parts.push(`${n0(l.miles)} miles`);
    if (l.months != null) parts.push(l.months > 12 && l.months % 12 === 0 ? `${l.months / 12} years` : `${l.months} months`);
    return parts.join(' or ');
  };
  const both = (l) => (l.miles != null && l.months != null ? ', whichever comes first' : '');
  if (rule.first) return `At ${span(rule.first)}${both(rule.first)}. After that, every ${span(rule.every)}.`;
  let text = `Every ${span(rule.every)}${both(rule.every)}`;
  const others = (rule.countFrom || []).filter((id) => id !== itemId && itemById(id));
  if (others.length) text += `, counted from new ${others.map((id) => itemById(id).name.toLowerCase()).join(' or ')} too`;
  return text;
}

// ---------- the two views of Home ----------

const RANK = { due: 0, soon: 1, later: 2, waiting: 3, none: 4 };

/** Every item with a rule, with where it stands, soonest first. */
export function scheduled(state, today) {
  const odo = odometer(state, today);
  const out = [];
  for (const item of ITEMS) {
    const status = statusOf(state, item, today, odo);
    if (status.state !== 'none') out.push({ item, status });
  }
  out.sort((a, b) => RANK[a.status.state] - RANK[b.status.state] || (a.status.when || '9999').localeCompare(b.status.when || '9999') || a.item.name.localeCompare(b.item.name));
  return out;
}

/**
 * "Next visits": what is due and what is coming, grouped into errands. Items done by the same hands
 * at the same time make one errand. Looks two years ahead unless told otherwise.
 */
export function nextVisits(state, today, { horizonDays = 730 } = {}) {
  const errands = [];
  for (const row of scheduled(state, today)) {
    const s = row.status;
    if (s.state === 'waiting') continue;
    if (s.state === 'later' && (!s.when || D.daysBetween(today, s.when) > horizonDays)) continue;
    const where = row.item.where || 'shop';
    const label = whenLabel(s, today);
    let e = errands.find((x) => x.where === where && x.label === label);
    if (!e) { e = { where, title: WHERE[where], label, state: s.state, when: s.state === 'due' ? today : s.when, rows: [] }; errands.push(e); }
    e.rows.push(row);
  }
  errands.sort((a, b) => RANK[a.state] - RANK[b.state] || (a.when || '').localeCompare(b.when || '') || a.title.localeCompare(b.title));
  return errands;
}

/** "Everything": the scheduled items in three bands, then the items that are only logged. */
export function everything(state, today) {
  const bands = [{ title: 'Due now', rows: [] }, { title: 'Next 6 months', rows: [] }, { title: 'Later', rows: [] }];
  for (const row of scheduled(state, today)) {
    const s = row.status;
    const i = s.state === 'due' ? 0 : s.when && D.daysBetween(today, s.when) <= 183 ? 1 : 2;
    bands[i].rows.push(row);
  }
  const loggedOnly = ITEMS.filter((item) => !ruleFor(state, item)).map((item) => {
    const all = logged(state, item.id);
    return { item, times: all.length, last: all[0] || null };
  });
  return { bands: bands.filter((b) => b.rows.length), loggedOnly };
}
