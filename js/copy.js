// A saved copy of the records: writing one, reading one back, and what loading it would change.
// Pure: no file, no storage, no screen.
//
// A copy holds the records and nothing else: never the device's key, never a picture of an
// invoice, and not the readings of invoices that nobody has checked yet.

import { readVisit, readCar, readFillups, serializeVisit, serializeCar } from './sync/files.js';
import { isBlankCar } from './sync/merge.js';
import { isDate } from './dates.js';
import { restoreVisit, restoreReading, restoreFillup } from './ops.js';
import { visitTotal } from './costs.js';

/** The shape of a saved copy. A copy with a higher number comes from a newer version of the app. */
export const COPY = 1;
/** The largest file the app will open as a copy. A copy of twenty years of visits is well under this. */
export const MAX_COPY = 5 * 1024 * 1024;

const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const kept = (visits) => (visits || []).filter((v) => !v.review);

/**
 * The text of a copy of one car's records, saved at `now`. `car` is the car's id when it is not
 * the first one, so that a copy is never loaded into a different car by mistake.
 */
export function copyText(state, now, { car = '' } = {}) {
  return JSON.stringify({
    app: 'Car', copy: COPY, saved: now, v: state.v || 1, ...(car ? { carId: car } : {}),
    car: state.car, itemNotes: state.itemNotes || {}, visits: kept(state.visits), readings: state.readings || [], fillups: state.fillups || [], deleted: state.deleted || [],
  }, null, 2) + '\n';
}

const NOT_ONE = 'That file is not a copy saved by this app.';
const NEWER = 'That copy was saved by a newer version of the app. Update the app, then load it.';

/**
 * Reads the text of a saved copy. Returns { ok: true, copy: { saved, car, itemNotes, visits,
 * readings, fillups }, skipped } or { ok: false, why }. `skipped` counts the visits, readings and
 * fill-ups in the file that could not be read; they are left out. A copy saved before the app kept
 * fill-ups simply has none. `car` is null when the car in the file cannot be read.
 * Copies saved before copies had a number are read too.
 */
export function readCopy(text) {
  let data;
  try { data = JSON.parse(text); } catch { return { ok: false, why: NOT_ONE }; }
  if (!isObject(data) || !Array.isArray(data.visits) || !isObject(data.car)) return { ok: false, why: NOT_ONE };
  if (data.app != null && data.app !== 'Car') return { ok: false, why: NOT_ONE };
  if (data.copy != null && !(Number.isInteger(data.copy) && data.copy >= 1)) return { ok: false, why: NOT_ONE };
  if (data.copy > COPY || (Number.isInteger(data.v) && data.v > 1)) return { ok: false, why: NEWER };

  let skipped = 0;
  const visits = [];
  const seen = new Set();
  for (const v of data.visits) {
    if (isObject(v) && v.review) continue;
    const good = isObject(v) && typeof v.id === 'string' && /^[a-z0-9]+$/.test(v.id) && !seen.has(v.id) ? readVisit(JSON.stringify(v), v.id) : null;
    if (good) { visits.push(good); seen.add(good.id); } else skipped += 1;
  }
  const readings = [];
  const ids = new Set();
  for (const r of Array.isArray(data.readings) ? data.readings : []) {
    const good = isObject(r) && typeof r.id === 'string' && !ids.has(r.id) && isDate(r.date) && Number.isInteger(r.miles) && r.miles >= 0
      && (r.from == null || typeof r.from === 'string') && (r.at == null || typeof r.at === 'string');
    if (good) { readings.push(r); ids.add(r.id); } else skipped += 1;
  }
  const fillups = [];
  const fills = new Set();
  for (const f of Array.isArray(data.fillups) ? data.fillups : []) {
    const good = isObject(f) && typeof f.id === 'string' && /^[a-z0-9]+$/.test(f.id) && !fills.has(f.id) && readFillups(JSON.stringify([f]));
    if (good) { fillups.push(f); fills.add(f.id); } else skipped += 1;
  }
  const car = readCar(JSON.stringify({ car: data.car, itemNotes: data.itemNotes == null ? {} : data.itemNotes }));
  return {
    ok: true, skipped,
    // Which car the copy is of: '' for the first car, which is also what a copy from before says.
    copy: { carId: typeof data.carId === 'string' ? data.carId : '', saved: typeof data.saved === 'string' ? data.saved : null, car: car ? car.car : null, itemNotes: car ? car.itemNotes : {}, visits, readings, fillups },
  };
}

const withoutStamp = (v) => serializeVisit({ ...v, updated: undefined });
const sameVisit = (a, b) => withoutStamp(a) === withoutStamp(b);
const carText = (car, notes) => serializeCar({ ...car, updated: undefined }, notes);
const sameFillup = (a, b) => JSON.stringify({ ...a, updated: undefined }, Object.keys({ ...a, ...b }).sort()) === JSON.stringify({ ...b, updated: undefined }, Object.keys({ ...a, ...b }).sort());

/** In a few words, what differs between two versions of one visit. */
export function differences(a, b) {
  const jobs = (v) => (v.jobs || []).map((j) => j.item + ':' + (j.only || '')).sort().join(',');
  const notes = (v) => [v.note || '', ...(v.jobs || []).map((j) => j.note || '').filter(Boolean).sort()].join('|');
  const out = [];
  if (a.date !== b.date || (a.approx || '') !== (b.approx || '')) out.push('the date');
  if ((a.miles == null ? null : a.miles) !== (b.miles == null ? null : b.miles)) out.push('the mileage');
  if ((a.shop || '') !== (b.shop || '')) out.push('the shop');
  if (jobs(a) !== jobs(b)) out.push('the jobs');
  if (visitTotal(a) !== visitTotal(b) || !!a.costPending !== !!b.costPending) out.push('the cost');
  if (notes(a) !== notes(b)) out.push('a note');
  return out.length ? out : ['the details'];
}

/**
 * What a copy holds that the records do not, without changing anything:
 *   visits.missing    in the copy, not in the records
 *   visits.different  [{ now, then }] in both, but not the same
 *   visits.same       how many are the same in both
 *   visits.extra      in the records, not in the copy (loading a copy never removes these)
 *   readings.missing, readings.different   odometer readings, a day and source at a time
 *   fillups.missing, fillups.different     fill-ups, by id
 *   car               true when the car's details, its rules or the notes kept with items differ
 */
export function compareCopy(state, copy) {
  const here = new Map((state.visits || []).map((v) => [v.id, v]));
  const there = new Set(copy.visits.map((v) => v.id));
  const visits = { missing: [], different: [], same: 0, extra: kept(state.visits).filter((v) => !there.has(v.id)) };
  for (const then of copy.visits) {
    const now = here.get(then.id);
    if (!now) visits.missing.push(then);
    else if (sameVisit(now, then)) visits.same += 1;
    else visits.different.push({ now, then });
  }
  const readings = { missing: [], different: [] };
  for (const r of copy.readings) {
    const had = (state.readings || []).find((x) => x.date === r.date && (x.from || 'app') === (r.from || 'app'));
    if (!had) readings.missing.push(r);
    else if (had.miles !== r.miles) readings.different.push(r);
  }
  const fillups = { missing: [], different: [] };
  const fillNow = new Map((state.fillups || []).map((f) => [f.id, f]));
  for (const f of copy.fillups || []) {
    const now = fillNow.get(f.id);
    if (!now) fillups.missing.push(f);
    else if (!sameFillup(now, f)) fillups.different.push(f);
  }
  const car = !!copy.car && carText(copy.car, copy.itemNotes) !== carText(state.car, state.itemNotes);
  return { visits, readings, fillups, car };
}

/**
 * Loads a copy into the records. Without `all`, only what is missing comes back and nothing that
 * is here is touched. With `all`, the visits, readings and fill-ups that differ, the car's details,
 * its rules and the item notes also go back to how the copy has them. Nothing is ever removed.
 */
export function loadCopy(state, copy, { all = false, now }) {
  const found = compareCopy(state, copy);
  let next = state;
  for (const v of found.visits.missing) next = restoreVisit(next, v, now);
  for (const r of found.readings.missing) next = restoreReading(next, r, now);
  for (const f of found.fillups.missing) next = restoreFillup(next, f, now);
  if (all) {
    for (const { then } of found.visits.different) next = restoreVisit(next, then, now, { force: true });
    for (const r of found.readings.different) next = restoreReading(next, r, now, { force: true });
    for (const f of found.fillups.different) next = restoreFillup(next, f, now, { force: true });
  }
  if (copy.car && found.car) {
    // A device that knows nothing about the car takes the copy's as it is, stamp and all, so that
    // a newer one on GitHub still wins. Going back on purpose makes the copy's the newest.
    if (all) next = { ...next, car: { ...copy.car, updated: now }, itemNotes: copy.itemNotes };
    else if (isBlankCar(state.car)) next = { ...next, car: copy.car, itemNotes: copy.itemNotes };
  }
  return next;
}
