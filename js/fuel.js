// Fuel: what the fill-ups add up to. Pure functions of the records, like the rules in model.js.
//
// A fill-up is { id, date, miles, gallons, paid, station, partial?, missed?, updated }:
//   miles     the odometer at the pump
//   gallons   as the pump printed it, to a thousandth
//   paid      whole cents
//   partial   true when the tank was not filled all the way
//   missed    true when a fill-up before this one was never logged
//
// Miles per gallon is worked out one tank at a time, from one full fill-up to the next: the miles
// driven between them, over every gallon put in since the first of the two. A fill-up that was not
// full only adds its gallons to the tank it is part of. A fill-up marked `missed` ends the count
// before it, because gallons are missing, and a new count starts there.

import * as D from './dates.js';

/** This car as it is listed: tank in gallons, and its rated miles per gallon. Starting values. */
export const USUAL = { tank: 14.8, city: 24, highway: 31, combined: 27 };

/** The car's tank size and rating: its own (car.fuel) where it has them, the usual ones where not. */
export function facts(state) {
  const own = (state.car && state.car.fuel) || {};
  const out = { ...USUAL };
  for (const key of Object.keys(USUAL)) if (key in own) out[key] = own[key];
  return out;
}

const thousandths = (f) => Math.round(f.gallons * 1000);
const byWhen = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.miles - b.miles || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** The fill-ups, oldest first. */
export const fillups = (state) => (state.fillups || []).slice().sort(byWhen);

/** Cents a gallon for one fill-up, not rounded. */
export const pricePerGallon = (f) => (f.gallons > 0 ? f.paid / f.gallons : null);

/**
 * The tanks: one for each full fill-up that has a full fill-up before it with nothing missed in
 * between. Each is { id, date, from, days, miles, gallons, paid, mpg, fills, station }, where id,
 * date and station are those of the fill-up that closed it and `from` is the day it started.
 */
export function tanks(list) {
  const out = [];
  let start = null;
  let gal = 0;
  let paid = 0;
  let fills = 0;
  for (const f of list) {
    if (f.missed) start = null;
    if (start) { gal += thousandths(f); paid += f.paid; fills += 1; }
    if (f.partial) continue;
    if (start && f.miles > start.miles && gal > 0) {
      const miles = f.miles - start.miles;
      out.push({ id: f.id, date: f.date, from: start.date, days: D.daysBetween(start.date, f.date), miles, gallons: gal / 1000, paid, mpg: miles / (gal / 1000), fills, station: f.station || '' });
    }
    start = f;
    gal = 0;
    paid = 0;
    fills = 0;
  }
  return out;
}

/** Several tanks as one figure: { n, miles, gallons, paid, mpg, perMile (cents), perDollar (miles) }. */
export function together(ts) {
  let miles = 0;
  let gal = 0;
  let paid = 0;
  for (const t of ts) { miles += t.miles; gal += Math.round(t.gallons * 1000); paid += t.paid; }
  return {
    n: ts.length, miles, gallons: gal / 1000, paid,
    mpg: gal > 0 ? miles / (gal / 1000) : null,
    perMile: miles > 0 ? paid / miles : null,
    perDollar: paid > 0 ? miles / (paid / 100) : null,
  };
}

const sumOf = (list, f) => list.reduce((a, x) => a + f(x), 0);
const spent = (list) => sumOf(list, (f) => f.paid);
const gallonsOf = (list) => sumOf(list, thousandths) / 1000;
const price = (list) => { const g = gallonsOf(list); return g > 0 ? spent(list) / g : null; };

/** How many tanks "the last few" means. */
export const RECENT = 5;

/**
 * Everything the Fuel tab shows as a number.
 *   count, first (the day of the first fill-up)
 *   tanks        every tank, oldest first
 *   last         the newest tank, or null
 *   recent       the last five tanks together; all: every tank together
 *   perTank      miles on a tank, on average, over the recent tanks that were one fill-up each
 *   range        about how far a full tank goes: the tank's size times the recent miles per gallon
 *   byYear       [{ year, fills, gallons, paid, mpg }] newest first
 *   spend        { month, lastMonth, year, lastYear, total, perMonth } in cents; perMonth is the
 *                average over the last 12 months, or since the first fill-up when that is less,
 *                and null until there are six weeks of fill-ups
 *   price        { last, year, low, high } in cents a gallon; low and high over the last 12 months
 *   stations     [{ name, fills, price, last, lastDate }] over the last 12 months, cheapest first
 *   facts        the car's tank and rating
 */
export function summary(state, today) {
  const list = fillups(state);
  const ts = tanks(list);
  const f = facts(state);
  const month = today.slice(0, 7);
  const before = D.addMonths(month + '-01', -1).slice(0, 7);
  const year = today.slice(0, 4);
  const yearAgo = D.addMonths(today, -12);
  const inYear = list.filter((x) => x.date > yearAgo && x.date <= today);

  const recent = together(ts.slice(-RECENT));
  const single = ts.slice(-RECENT).filter((t) => t.fills === 1);

  const years = new Map();
  for (const x of list) {
    const y = x.date.slice(0, 4);
    const row = years.get(y) || { year: Number(y), fills: 0, gal: 0, paid: 0 };
    row.fills += 1; row.gal += thousandths(x); row.paid += x.paid;
    years.set(y, row);
  }
  const byYear = [...years.values()].sort((a, b) => b.year - a.year).map((r) => ({
    year: r.year, fills: r.fills, gallons: r.gal / 1000, paid: r.paid,
    mpg: together(ts.filter((t) => D.year(t.date) === r.year)).mpg,
  }));

  // The average month: what was spent in the last 12 months over the months they cover.
  // Not said until there are six weeks to go on: one fill-up is not a month.
  let perMonth = null;
  if (inYear.length) {
    const days = D.daysBetween(list[0].date > yearAgo ? list[0].date : yearAgo, today);
    if (days >= 42) perMonth = spent(inYear) / (days / 30.4375);
  }

  const stations = new Map();
  for (const x of inYear) {
    const name = x.station || '';
    if (!name) continue;
    const key = name.toLowerCase();
    const row = stations.get(key) || { name, list: [] };
    row.name = name;                       // as it was last typed
    row.list.push(x);
    stations.set(key, row);
  }
  const byStation = [...stations.values()].map((r) => {
    const lastOne = r.list[r.list.length - 1];
    return { name: r.name, fills: r.list.length, price: price(r.list), last: pricePerGallon(lastOne), lastDate: lastOne.date };
  }).sort((a, b) => a.price - b.price || a.name.localeCompare(b.name));

  const prices = inYear.map(pricePerGallon).filter((p) => p != null);
  const lastFill = list.length ? list[list.length - 1] : null;

  return {
    count: list.length,
    first: list.length ? list[0].date : null,
    tanks: ts,
    last: ts.length ? ts[ts.length - 1] : null,
    recent,
    all: together(ts),
    perTank: single.length ? sumOf(single, (t) => t.miles) / single.length : null,
    range: recent.mpg != null && f.tank ? recent.mpg * f.tank : null,
    byYear,
    spend: {
      month: spent(list.filter((x) => x.date.slice(0, 7) === month)),
      lastMonth: spent(list.filter((x) => x.date.slice(0, 7) === before)),
      year: spent(list.filter((x) => x.date.slice(0, 4) === year)),
      lastYear: spent(list.filter((x) => x.date.slice(0, 4) === String(Number(year) - 1))),
      total: spent(list),
      perMonth,
    },
    price: {
      last: lastFill ? pricePerGallon(lastFill) : null,
      year: price(list.filter((x) => x.date.slice(0, 4) === year)),
      low: prices.length ? Math.min(...prices) : null,
      high: prices.length ? Math.max(...prices) : null,
    },
    stations: byStation,
    facts: f,
  };
}

/** The stations typed so far, the one used most recently first. */
export function stationNames(state) {
  const seen = new Map();
  for (const f of fillups(state).reverse()) {
    const name = (f.station || '').trim();
    if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  }
  return [...seen.values()];
}

// ---------- the chart ----------

/** The ranges the chart can show. `months` is how far back each goes; null is everything. */
export const RANGES = [
  { id: '3m', label: '3 months', months: 3 },
  { id: '1y', label: '1 year', months: 12 },
  { id: '3y', label: '3 years', months: 36 },
  { id: 'all', label: 'All', months: null },
];
/** More tanks than this in one chart are drawn a month at a time, and more months than this a year at a time. */
export const MAX_POINTS = 60;

/**
 * What the chart draws for one range: { unit, points, from, to, together }.
 *   unit      'tank', 'month' or 'year': what one point stands for
 *   points    [{ date, label, mpg, miles, gallons, paid, n }] oldest first; `date` is where it sits
 *   from, to  the days the chart runs between
 *   together  every tank in the range as one figure (its mpg is the range's average)
 */
export function chart(ts, rangeId, today) {
  const range = RANGES.find((r) => r.id === rangeId) || RANGES[1];
  const since = range.months == null ? '' : D.addMonths(today, -range.months);
  const inRange = ts.filter((t) => t.date > since && t.date <= today);
  const all = together(inRange);
  if (!inRange.length) return { unit: 'tank', points: [], from: since || today, to: today, together: all };

  let unit = 'tank';
  let points = inRange.map((t) => ({ date: t.date, label: D.mdy(t.date), mpg: t.mpg, miles: t.miles, gallons: t.gallons, paid: t.paid, n: 1 }));
  const grouped = (keyOf, dateOf, labelOf) => {
    const groups = new Map();
    for (const t of inRange) {
      const key = keyOf(t.date);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    }
    return [...groups.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([key, list]) => {
      const sum = together(list);
      return { date: dateOf(key), label: labelOf(key), mpg: sum.mpg, miles: sum.miles, gallons: sum.gallons, paid: sum.paid, n: list.length };
    });
  };
  if (points.length > MAX_POINTS) {
    unit = 'month';
    points = grouped((d) => d.slice(0, 7), (k) => k + '-15', (k) => D.my(k + '-01'));
    if (points.length > MAX_POINTS) {
      unit = 'year';
      points = grouped((d) => d.slice(0, 4), (k) => k + '-07-01', (k) => k);
    }
  }
  // The chart starts at its first point, not at the start of the range: a few tanks at the far
  // right of an empty year say less than the same tanks spread out.
  const last = points[points.length - 1].date;
  return { unit, points, from: points[0].date, to: today > last ? today : last, together: all };
}

/**
 * Round numbers for the chart's side: { min, max, ticks } that take in every value given, with a
 * little room above and below. The scale does not start at zero: miles per gallon moves within a
 * few points, and from zero every tank would look the same.
 */
export function scale(values) {
  const vs = values.filter((v) => Number.isFinite(v));
  if (!vs.length) return { min: 0, max: 1, ticks: [0, 1] };
  let lo = Math.min(...vs);
  let hi = Math.max(...vs);
  if (hi - lo < 2) { lo -= 1; hi += 1; }
  const step = [1, 2, 5, 10, 20, 50].find((s) => (hi - lo) / s <= 5) || 100;
  const min = Math.max(0, Math.floor((lo - step * 0.15) / step) * step);
  const max = Math.ceil((hi + step * 0.15) / step) * step;
  const ticks = [];
  for (let t = min; t <= max + 1e-9; t += step) ticks.push(t);
  return { min, max, ticks };
}

/** Where to write dates along the bottom: [{ date, label }], a few of them, at month or year starts. */
export function dateTicks(from, to, most = 5) {
  const days = D.daysBetween(from, to);
  const out = [];
  if (days <= 0) return [{ date: from, label: D.md(from) }];
  const months = [];
  let m = from.slice(0, 7) + '-01';
  if (m < from) m = D.addMonths(m, 1);
  for (; m <= to; m = D.addMonths(m, 1)) months.push(m);
  if (!months.length) return [{ date: from, label: D.md(from) }, { date: to, label: D.md(to) }];
  if (days > 365 * 3) {
    const years = months.filter((d) => d.slice(5, 7) === '01');
    const every = Math.max(1, Math.ceil(years.length / most));
    years.forEach((d, i) => { if (i % every === 0) out.push({ date: d, label: d.slice(0, 4) }); });
    if (out.length) return out;
  }
  // The year is written where it changes, and on the first date of a long stretch.
  const every = Math.max(1, Math.ceil(months.length / most));
  let year = days > 300 ? '' : months[0].slice(0, 4);
  months.forEach((d, i) => {
    if (i % every) return;
    out.push({ date: d, label: d.slice(0, 4) !== year ? D.my(d) : D.md(d).split(' ')[0] });
    year = d.slice(0, 4);
  });
  return out;
}

// ---------- checking a fill-up before it is saved ----------

/**
 * Looks a fill-up over before it is saved. `input` is { id?, date, miles, gallons, paid, partial,
 * missed }, already as numbers. Returns { ok: false, why } for something that cannot be right, or
 * { ok: true, asks, tank } where `asks` are sentences about things that look odd (the caller saves
 * anyway only when the person says so) and `tank` is the tank this fill-up would close, if any.
 */
export function checkFillup(state, input, today) {
  const no = (why) => ({ ok: false, why });
  if (!D.isDate(input.date)) return no('Pick the day you filled up.');
  if (input.date > today) return no('That day has not come yet.');
  if (!Number.isInteger(input.miles) || input.miles < 0 || input.miles > 2000000) return no('Type the number on the odometer, in whole miles.');
  if (!(input.gallons > 0) || input.gallons > 200) return no('Type the gallons the pump shows, like 11.842.');
  if (!Number.isInteger(input.paid) || input.paid < 0) return no('Type the total you paid, like 41.20.');

  const others = fillups(state).filter((f) => f.id !== input.id);
  const before = others.filter((f) => f.date <= input.date).pop() || null;
  const after = others.find((f) => f.date > input.date) || null;
  if (before && input.miles <= before.miles) {
    return no(`The odometer was ${before.miles.toLocaleString('en-US')} at your fill-up on ${D.mdy(before.date)}. This one must be higher.`);
  }
  if (after && input.miles >= after.miles) {
    return no(`The odometer was ${after.miles.toLocaleString('en-US')} at your fill-up on ${D.mdy(after.date)}. This one must be lower.`);
  }

  const asks = [];
  const f = facts(state);
  const each = input.paid / input.gallons;
  if (input.paid > 0 && (each < 150 || each > 900)) asks.push(`That comes to $${(each / 100).toFixed(2)} a gallon.`);
  if (f.tank && input.gallons > f.tank * 1.1) asks.push(`That is more than the tank holds (${f.tank} gallons).`);

  const mine = { id: input.id || '~new', date: input.date, miles: input.miles, gallons: input.gallons, paid: input.paid, partial: !!input.partial, missed: !!input.missed, station: '' };
  const tank = tanks([...others, mine].sort(byWhen)).find((t) => t.id === mine.id) || null;
  if (tank && (tank.mpg < 12 || tank.mpg > 55)) {
    asks.push(`That makes ${tank.mpg.toFixed(1)} miles per gallon for this tank.${tank.mpg > 55 ? ' If a fill-up before this one was not logged, tick the box for that.' : ''}`);
  }
  return { ok: true, asks, tank };
}

// ---------- the spreadsheet file ----------

const cell = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

/** Every fill-up as a spreadsheet file, oldest first, with the tank each one closed. */
export function toCsv(state) {
  const list = fillups(state);
  const closed = new Map(tanks(list).map((t) => [t.id, t]));
  const rows = [['Date', 'Odometer', 'Gallons', 'Total paid', 'Price a gallon', 'Station', 'Full tank', 'Missed the one before', 'Miles on this tank', 'Gallons for this tank', 'Miles per gallon']];
  for (const f of list) {
    const t = closed.get(f.id);
    const each = pricePerGallon(f);
    rows.push([f.date, f.miles, f.gallons.toFixed(3), (f.paid / 100).toFixed(2), each == null ? '' : (each / 100).toFixed(3), f.station || '',
      f.partial ? 'no' : 'yes', f.missed ? 'yes' : '', t ? t.miles : '', t ? t.gallons.toFixed(3) : '', t ? t.mpg.toFixed(1) : '']);
  }
  return '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
