// Every change the app can make to the records, as a pure function: records in, new records out.
// The store saves what these return. Nothing here touches the page, the clock or the device.

import { itemById } from './items.js';
import { isDate, daysBetween } from './dates.js';
import { odometer } from './model.js';
import { USUAL } from './fuel.js';

/** A problem the person can fix, said in a sentence. */
export class Problem extends Error {}

export function emptyState() {
  return { v: 1, car: { name: 'My car', rules: {} }, visits: [], readings: [], fillups: [], itemNotes: {}, deleted: [] };
}

const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
/** A short id that is safe in a file name. */
export function newId(prefix, random = Math.random) {
  let s = '';
  for (let i = 0; i < 10; i += 1) s += ALPHABET[Math.floor(random() * ALPHABET.length)];
  return prefix + s;
}

const cents = (n, what) => {
  if (n == null || n === '') return null;
  if (!Number.isInteger(n) || n < 0) throw new Problem(`${what} is not an amount.`);
  return n;
};
/** Why a job does not count as the service being done. */
export const ONLY = ['bought', 'checked', 'part'];
export const ONLY_TEXT = { bought: 'Bought, not fitted yet', checked: 'Checked only', part: 'Part of the job only' };

const clean = (s, max = 200) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);

/** A visit made tidy, or a Problem that says what is wrong with it. */
export function cleanVisit(input) {
  if (!input || !isDate(input.date)) throw new Problem('The visit needs a date.');
  let miles = null;
  if (input.miles != null && input.miles !== '') {
    miles = Number(input.miles);
    if (!Number.isInteger(miles) || miles < 0 || miles > 2000000) throw new Problem('The mileage is not a whole number of miles.');
  }
  const jobs = [];
  for (const j of input.jobs || []) {
    if (!itemById(j.item)) throw new Problem('One of the jobs has no item chosen.');
    const lines = [];
    for (const l of j.lines || []) {
      const text = clean(l.text);
      const part = clean(l.part, 80);
      // A line may be a discount, so its amount can be below zero. Nothing else can.
      if (l.amount != null && l.amount !== '' && !Number.isInteger(l.amount)) throw new Problem('A line\'s amount is not an amount.');
      const amount = l.amount == null || l.amount === '' ? null : l.amount;
      if (!text && !part && amount == null) continue;
      const qty = l.qty == null || l.qty === '' ? null : Number(l.qty);
      if (qty != null && !(qty > 0 && qty < 10000)) throw new Problem('A quantity is not a number.');
      lines.push({ kind: ['part', 'labor', 'other'].includes(l.kind) ? l.kind : 'other', part, text, qty, each: cents(l.each, 'A unit price'), amount: amount || 0 });
    }
    const job = { item: j.item };
    if (ONLY.includes(j.only)) job.only = j.only;
    if (clean(j.note, 400)) job.note = clean(j.note, 400);
    if (lines.length) job.lines = lines;
    else if (cents(j.amount, 'A job\'s cost') != null) job.amount = j.amount;
    jobs.push(job);
  }
  if (!jobs.length) throw new Problem('The visit needs at least one job.');
  const v = { id: input.id, date: input.date, miles, shop: clean(input.shop, 60), jobs };
  if (input.approx === 'month') v.approx = 'month';
  if (input.milesApprox) v.milesApprox = true;
  if (input.owned === false) v.owned = false;
  const fees = cents(input.fees, 'The fees');
  const tax = cents(input.tax, 'The tax');
  if (fees) v.fees = fees;
  if (tax) v.tax = tax;
  if (input.costPending) v.costPending = true;
  if (clean(input.note, 1000)) v.note = clean(input.note, 1000);
  // How many pictures of the invoice are kept with the visit, in the private repository.
  if (Number.isInteger(input.pictures) && input.pictures > 0 && input.pictures <= 12) v.pictures = input.pictures;
  v.source = input.source || 'hand';
  return v;
}

/** Adds a visit, or replaces the one with the same id. */
export function saveVisit(state, input, now) {
  const v = cleanVisit(input);
  if (!v.id) v.id = newId('v');
  v.updated = now;
  const rest = state.visits.filter((x) => x.id !== v.id);
  return { ...state, visits: [...rest, v] };
}

/**
 * Saves a visit in place of one that is already in the log: the new one goes in and the old one comes
 * out in one step, so the work is never listed twice and never missing. What only the old one knew
 * (a previous owner's visit, a date or mileage that was a guess) is carried over.
 */
export function saveInPlaceOf(state, input, oldId, now) {
  const old = state.visits.find((v) => v.id === oldId);
  if (!old || old.id === input.id) return saveVisit(state, input, now);
  const next = { ...input };
  if (old.owned === false) next.owned = false;
  if (old.approx && !next.approx && old.date === next.date) next.approx = old.approx;
  if (old.milesApprox && old.miles === next.miles) next.milesApprox = true;
  return removeVisit(saveVisit(state, next, now), oldId, now);
}

/** Removes a visit and remembers that it was removed, so a later sync does not bring it back. */
/**
 * Puts a visit back exactly as it was written, from a saved copy or from the version of it that
 * lost when two devices changed it. A visit that was removed here comes back. One that is here in
 * another form is only replaced when `force` says so. A visit put back this way is stamped now, so
 * that it wins on every device; one that was simply never here keeps its own stamp, so that a
 * newer version of it somewhere else still wins.
 */
export function restoreVisit(state, visit, now, { force = false } = {}) {
  const here = state.visits.some((v) => v.id === visit.id);
  if (here && !force) return state;
  const removed = (state.deleted || []).some((d) => d.kind === 'visit' && d.id === visit.id);
  const back = here || removed || !visit.updated ? { ...visit, updated: now } : visit;
  return {
    ...state,
    visits: [...state.visits.filter((v) => v.id !== visit.id), back],
    deleted: (state.deleted || []).filter((d) => !(d.kind === 'visit' && d.id === visit.id)),
  };
}

/**
 * Puts an odometer reading back from a saved copy. A day that already has a reading from the same
 * source keeps it unless `force` says to replace it. A reading that was removed here cannot come
 * back under its old id (a removal is for good), so it comes back as a new one.
 */
export function restoreReading(state, reading, now, { force = false } = {}) {
  const from = reading.from || 'app';
  const all = state.readings || [];
  const sameDay = all.find((r) => r.date === reading.date && (r.from || 'app') === from);
  if (sameDay && (!force || sameDay.miles === reading.miles)) return state;
  const removed = (state.deleted || []).some((d) => d.kind === 'reading' && d.id === reading.id);
  if (sameDay || removed || all.some((r) => r.id === reading.id)) return addReading(state, { date: reading.date, miles: reading.miles, from }, now);
  return { ...state, readings: [...all, { id: reading.id, date: reading.date, miles: reading.miles, from, at: reading.at || now }] };
}

export function removeVisit(state, id, now) {
  if (!state.visits.some((v) => v.id === id)) return state;
  return { ...state, visits: state.visits.filter((v) => v.id !== id), deleted: [...(state.deleted || []), { kind: 'visit', id, at: now }] };
}

/**
 * Looks at an odometer reading before it is saved.
 *   { ok: false, why }           cannot be a reading
 *   { ok: true }                 fine
 *   { ok: true, ask }            plausible but odd; ask before saving ('lower' than the last one, or a big 'jump')
 */
export function checkReading(state, miles, date) {
  if (!Number.isInteger(miles) || miles < 0 || miles > 2000000) return { ok: false, why: 'Type the number on the odometer, in whole miles.' };
  const odo = odometer(state, date);
  if (!odo.last) return { ok: true };
  if (miles < odo.last.miles) return { ok: true, ask: 'lower', last: odo.last };
  const days = Math.max(1, daysBetween(odo.last.date, date));
  // More than 300 miles a day since the last reading, and more than 2,000 in all, is worth a second look.
  if (miles - odo.last.miles > 2000 && (miles - odo.last.miles) / days > 300) return { ok: true, ask: 'jump', last: odo.last };
  return { ok: true };
}

/**
 * Saves an odometer reading. One reading a day: a second one on the same day replaces the first,
 * and the first is remembered as removed, so a later sync does not bring it back.
 */
export function addReading(state, { date, miles, from = 'app' }, now) {
  if (!isDate(date)) throw new Problem('The reading needs a date.');
  if (!Number.isInteger(miles) || miles < 0) throw new Problem('Type the number on the odometer, in whole miles.');
  const same = (r) => r.date === date && r.from === from;
  const replaced = (state.readings || []).filter(same).map((r) => ({ kind: 'reading', id: r.id, at: now }));
  const rest = (state.readings || []).filter((r) => !same(r));
  return { ...state, readings: [...rest, { id: newId('r'), date, miles, from, at: now }], deleted: [...(state.deleted || []), ...replaced] };
}

/** Removes an odometer reading that was typed in, and remembers that it was removed. */
export function removeReading(state, id, now) {
  if (!(state.readings || []).some((r) => r.id === id)) return state;
  return { ...state, readings: state.readings.filter((r) => r.id !== id), deleted: [...(state.deleted || []), { kind: 'reading', id, at: now }] };
}

// ---------- fuel ----------

/** A fill-up made tidy, or a Problem that says what is wrong with it. */
export function cleanFillup(input) {
  if (!input || !isDate(input.date)) throw new Problem('The fill-up needs a date.');
  const miles = Number(input.miles);
  if (input.miles == null || input.miles === '' || !Number.isInteger(miles) || miles < 0 || miles > 2000000) throw new Problem('The odometer is not a whole number of miles.');
  const gallons = Math.round(Number(input.gallons) * 1000) / 1000;
  if (input.gallons == null || input.gallons === '' || !(gallons > 0) || gallons > 200) throw new Problem('The gallons are not a number.');
  const paid = cents(input.paid, 'The total paid');
  if (paid == null) throw new Problem('The fill-up needs the total paid.');
  const out = { id: input.id, date: input.date, miles, gallons, paid };
  const station = clean(input.station, 60);
  if (station) out.station = station;
  if (input.partial) out.partial = true;
  if (input.missed) out.missed = true;
  return out;
}

/** Saves a fill-up: a new one, or in place of the one with the same id. */
export function saveFillup(state, input, now) {
  const fillup = { ...cleanFillup({ ...input, id: input.id || newId('f') }), ...stamp(now) };
  return { ...state, fillups: [...(state.fillups || []).filter((f) => f.id !== fillup.id), fillup] };
}

/** Removes a fill-up, and remembers that it was removed. */
export function removeFillup(state, id, now) {
  if (!(state.fillups || []).some((f) => f.id === id)) return state;
  return { ...state, fillups: state.fillups.filter((f) => f.id !== id), deleted: [...(state.deleted || []), { kind: 'fillup', id, at: now }] };
}

/**
 * Puts a fill-up from a saved copy back, the way restoreVisit does for a visit: one that was removed
 * here comes back stamped now, so that it wins over its own removal on every device; one that was
 * never here keeps its stamp; one that is here in another form is only replaced when `force` says so.
 */
export function restoreFillup(state, fillup, now, { force = false } = {}) {
  const all = state.fillups || [];
  const here = all.some((f) => f.id === fillup.id);
  if (here && !force) return state;
  const removed = (state.deleted || []).some((d) => d.kind === 'fillup' && d.id === fillup.id);
  const back = here || removed || !fillup.updated ? { ...fillup, updated: now } : fillup;
  return {
    ...state,
    fillups: [...all.filter((f) => f.id !== fillup.id), back],
    deleted: (state.deleted || []).filter((d) => !(d.kind === 'fillup' && d.id === fillup.id)),
  };
}

/**
 * Sets the car's tank size (gallons) and its rated miles per gallon. `combined` is the one the
 * chart draws; `city` and `highway` may be left empty. Kept in the car's record only where they
 * differ from the usual ones, like its rules.
 */
export function setFuelFacts(state, input, now) {
  const number = (value, what, max, needed) => {
    if (value == null || value === '') { if (needed) throw new Problem(`${what} is needed.`); return null; }
    const n = Math.round(Number(value) * 10) / 10;
    if (!(n > 0) || n > max) throw new Problem(`${what} is not a number.`);
    return n;
  };
  const next = {
    tank: number(input.tank, 'The tank size', 100, true),
    combined: number(input.combined, 'The combined rating', 200, true),
    city: number(input.city, 'The city rating', 200, false),
    highway: number(input.highway, 'The highway rating', 200, false),
  };
  const own = {};
  for (const key of Object.keys(USUAL)) if (next[key] !== USUAL[key]) own[key] = next[key];
  const { fuel, ...car } = state.car;
  return { ...state, car: { ...car, ...(Object.keys(own).length ? { fuel: own } : {}), ...stamp(now) } };
}

/** Marks one item done without an invoice, as a visit of its own. */
export function markDone(state, { item, date, miles, shop, cost, note }, now) {
  const job = { item };
  if (cost) job.amount = cost;
  if (note) job.note = note;
  return saveVisit(state, { date, miles, shop, jobs: [job], source: 'done' }, now);
}

const stamp = (now) => (now ? { updated: now } : {});

/** Gives the car its name. */
export function renameCar(state, name, now) {
  const n = clean(name, 40);
  if (!n) throw new Problem('The car needs a name.');
  return { ...state, car: { ...state.car, name: n, ...stamp(now) } };
}

// ---------- more than one car ----------

/** No tank size and no rating yet: the usual ones belong to the car the app was first made for. */
const NO_FUEL_FACTS = { tank: null, city: null, highway: null, combined: null };

/**
 * The records of a car that is being added. It needs a name; the model, the odometer today, and
 * the tank size with the combined rating (both or neither) may be given. `id` is the car's own.
 */
export function newCar({ name, model, miles, tank, combined }, { today, now }) {
  const n = clean(name, 40);
  if (!n) throw new Problem('The car needs a name.');
  const m = clean(model, 80);
  let state = { ...emptyState(), car: { name: n, ...(m ? { model: m } : {}), rules: {}, fuel: { ...NO_FUEL_FACTS }, ...stamp(now) } };
  const given = (v) => v != null && String(v).trim() !== '';
  if (given(tank) !== given(combined)) throw new Problem('Give both the tank size and the rating, or leave both empty.');
  if (given(tank)) state = setFuelFacts(state, { tank, combined }, now);
  if (given(miles)) {
    if (!Number.isInteger(miles) || miles < 0 || miles > 2000000) throw new Problem('Type the number on the odometer, in whole miles.');
    state = addReading(state, { date: today, miles }, now);
  }
  return state;
}

/**
 * Removes a car other than the first. The line goes into the FIRST car's records, which every
 * device reads before anything else, so the car is let go of everywhere and never sent up again.
 */
export function removeCar(first, id, now) {
  if (typeof id !== 'string' || !/^c[a-z0-9]{6,24}$/.test(id)) throw new Problem('That car cannot be removed.');
  if ((first.deleted || []).some((d) => d.kind === 'car' && d.id === id)) return first;
  return { ...first, deleted: [...(first.deleted || []), { kind: 'car', id, at: now }] };
}

// ---------- this car's own rules ----------

/** One limit, such as { miles: 5000, months: 12 }: whole numbers above zero, miles first. Null when empty. */
function limit(l, what) {
  if (!l || typeof l !== 'object') return null;
  const out = {};
  for (const [key, max] of [['miles', 1000000], ['months', 1200]]) {
    const v = l[key];
    if (v == null || v === '') continue;
    if (!Number.isInteger(v) || v < 1 || v > max) throw new Problem(`${what}: the ${key} must be a whole number above zero.`);
    out[key] = v;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * A rule made tidy and put in one fixed shape, or a Problem that says what is wrong with it.
 * No rule at all, or { off: true }, comes back as { off: true }.
 */
export function cleanRule(rule, itemId) {
  if (!rule || rule.off) return { off: true };
  if (rule.after != null) {
    if (!itemById(rule.after) || rule.after === itemId) throw new Problem('Pick the other item this one follows.');
    return { after: rule.after };
  }
  if (rule.yearly != null) {
    // Checked against a year with no leap day: the day has to come round every year.
    if (!/^\d{2}-\d{2}$/.test(rule.yearly) || !isDate('2023-' + rule.yearly)) throw new Problem('Pick a day that comes round every year.');
    return { yearly: rule.yearly };
  }
  const every = limit(rule.every, 'The interval');
  if (!every) throw new Problem('Give the interval in miles, in time, or both.');
  const out = {};
  if (rule.first) {
    const first = limit(rule.first, 'The first one');
    if (!first) throw new Problem('Give the first one in miles, in time, or both.');
    out.first = first;
  }
  out.every = every;
  const others = [...new Set((rule.countFrom || []).filter((id) => itemById(id) && id !== itemId))];
  if (others.length) out.countFrom = [itemId, ...others];
  return out;
}

const sameRule = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The app's usual rule for an item, in the same fixed shape. */
export const usualRule = (itemId) => cleanRule(itemById(itemId).rule, itemId);

/** Gives an item this car's own rule. A rule the same as the usual one is not kept as a change. */
export function setRule(state, itemId, rule, now) {
  if (!itemById(itemId)) throw new Problem('No such item.');
  const mine = cleanRule(rule, itemId);
  const rules = { ...((state.car && state.car.rules) || {}) };
  if (sameRule(mine, usualRule(itemId))) delete rules[itemId]; else rules[itemId] = mine;
  return { ...state, car: { ...state.car, rules, ...stamp(now) } };
}

/** Puts an item back on the app's usual rule. */
export function resetRule(state, itemId, now) {
  const rules = (state.car && state.car.rules) || {};
  if (!(itemId in rules)) return state;
  const rest = { ...rules };
  delete rest[itemId];
  return { ...state, car: { ...state.car, rules: rest, ...stamp(now) } };
}

/** A note kept with an item, such as "2027 set bought". Empty text removes it. */
export function setItemNote(state, itemId, text, now) {
  const notes = { ...(state.itemNotes || {}) };
  const t = clean(text, 200);
  if (t) notes[itemId] = t; else delete notes[itemId];
  return { ...state, itemNotes: notes, car: { ...state.car, ...stamp(now) } };   // the notes travel with the car
}
