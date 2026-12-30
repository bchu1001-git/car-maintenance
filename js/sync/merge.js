// How two copies of the records become one. Pure rules: no network, no storage, no screen.
//
// Every visit carries `updated`, the car carries `updated`, and everything removed leaves a line in
// `deleted` with the time. The newer one wins.

import { visitPath, serializeVisit } from './files.js';

/** A time as a number, so that "…00Z" and "…00.000Z" compare as the same moment. Unknown is the oldest. */
export const time = (stamp) => {
  const t = Date.parse(stamp || '');
  return Number.isFinite(t) ? t : 0;
};

/** A car nobody has set up yet. It never replaces a real one and is never sent anywhere. */
export const isBlankCar = (car) => !car || (!car.updated && !car.inService && !car.bought && !car.model && !Object.keys(car.rules || {}).length);

/** What is known about the car itself. It is set once, when the history is brought in. */
const FACTS = ['model', 'inService', 'inServiceMiles', 'bought'];
const hasFacts = (car) => FACTS.some((key) => car[key] != null && car[key] !== '');

/**
 * Two copies of the car, and the notes kept with it, into one. The newer copy wins, and a tie goes
 * to `theirs`. A car nobody has set up never wins.
 *
 * One case is different. A device that has not synced yet knows nothing about the car, and typing
 * a name there (or a rule, or a note) makes its copy the newer one. That copy must not wipe what
 * the other one knows: only what was typed is taken from it, on top of the other copy.
 */
function mergeCar(mine, theirs) {
  const whole = (side) => ({ car: side.car, itemNotes: side.itemNotes || {} });
  if (!theirs.car) return whole(mine);
  if (isBlankCar(mine.car)) return whole(theirs);
  if (isBlankCar(theirs.car)) return whole(mine);
  const [newer, older] = time(mine.car.updated) > time(theirs.car.updated) ? [mine, theirs] : [theirs, mine];
  if (hasFacts(newer.car) || !hasFacts(older.car)) return whole(newer);
  const car = { ...older.car, name: newer.car.name || older.car.name, rules: { ...(older.car.rules || {}), ...(newer.car.rules || {}) } };
  if (newer.car.fuel) car.fuel = newer.car.fuel;
  if (newer.car.updated) car.updated = newer.car.updated;
  return { car, itemNotes: { ...(older.itemNotes || {}), ...(newer.itemNotes || {}) } };
}

const asMap = (visits) => (visits instanceof Map ? visits : new Map((visits || []).map((v) => [v.id, v])));
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Merges this device's records (`mine`) with another copy (`theirs`, usually GitHub's).
 *
 * Each side is { car, itemNotes, visits, readings, fillups, deleted }. `theirs.car` is null when the other
 * side has no car yet. `visits` may be a list or a Map by id.
 *
 * `base` is { path: hash } as of the last sync, and `hashes` gives the current hash of each file on
 * each side. They are only used to tell a real clash (both sides changed the same visit since the
 * last sync) from one side simply being behind, and to notice a file removed by hand on GitHub.
 * `unreadable` holds the ids of visits whose file on the other side could not be read: this
 * device's copy of those is kept as it is.
 *
 * Returns { state, clashes }. `clashes` are this device's versions that lost a real clash, so the
 * caller can keep them out of the way instead of throwing them away.
 */
const sameButStamp = (a, b) => serializeVisit({ ...a, updated: undefined }) === serializeVisit({ ...b, updated: undefined });

export function mergeRecords(mine, theirs, { base = {}, hashes = { mine: new Map(), theirs: new Map() }, unreadable = new Set(), now = new Date().toISOString() } = {}) {
  // What was removed, on either side: the later time for each.
  const gone = new Map();
  for (const d of [...(mine.deleted || []), ...(theirs.deleted || [])]) {
    const key = d.kind + ':' + d.id;
    const had = gone.get(key);
    if (!had || time(d.at) > time(had.at)) gone.set(key, { kind: d.kind, id: d.id, at: d.at });
  }

  const myVisits = asMap(mine.visits);
  const theirVisits = asMap(theirs.visits);
  const visits = [];
  const clashes = [];
  for (const id of new Set([...myVisits.keys(), ...theirVisits.keys()])) {
    const m = myVisits.get(id);
    const t = theirVisits.get(id);
    const key = 'visit:' + id;
    const path = visitPath(id);
    const was = base[path];
    if (unreadable.has(id)) { if (m) visits.push(m); continue; }

    // A file that was synced before and is now missing on GitHub, with no removal recorded, was
    // removed by hand there. Respect that unless this device changed the visit since.
    if (m && !t && was && !gone.has(key) && hashes.mine.get(path) === was) {
      gone.set(key, { kind: 'visit', id, at: now });
      continue;
    }

    const winner = m && t ? (time(m.updated) >= time(t.updated) ? m : t) : (m || t);
    const removed = gone.get(key);
    if (removed && time(removed.at) >= time(winner.updated)) continue;
    gone.delete(key);               // changed after it was removed: it is back
    visits.push(winner);

    if (m && t && winner === t) {
      const mineHash = hashes.mine.get(path);
      const theirsHash = hashes.theirs.get(path);
      // The same change made on both sides is no clash: there is nothing to choose between.
      if (was && mineHash && theirsHash && mineHash !== was && theirsHash !== was && mineHash !== theirsHash && !sameButStamp(m, t)) clashes.push(m);
    }
  }
  visits.sort((a, b) => byText(a.date, b.date) || byText(a.id, b.id));

  // Odometer readings are never edited, only added and removed. One a day from each source: when
  // two devices each typed one on the same day, the later one stays.
  const all = new Map();
  for (const r of [...(mine.readings || []), ...(theirs.readings || [])]) if (!gone.has('reading:' + r.id)) all.set(r.id, r);
  const daily = new Map();
  for (const r of all.values()) {
    const key = r.date + ':' + (r.from || 'app');
    const had = daily.get(key);
    const keep = !had || time(r.at) > time(had.at) || (time(r.at) === time(had.at) && r.id > had.id) ? r : had;
    const drop = keep === r ? had : r;
    if (drop) gone.set('reading:' + drop.id, { kind: 'reading', id: drop.id, at: keep.at || now });
    daily.set(key, keep);
  }
  const readings = [...daily.values()].sort((a, b) => byText(a.date, b.date) || byText(a.id, b.id));

  // Fill-ups can be changed and removed. The newer version of each wins, and one that was removed
  // stays removed unless it was changed after that.
  const fills = new Map();
  for (const f of [...(mine.fillups || []), ...(theirs.fillups || [])]) {
    const had = fills.get(f.id);
    if (!had || time(f.updated) > time(had.updated)) fills.set(f.id, f);
  }
  const fillups = [];
  for (const f of fills.values()) {
    const removed = gone.get('fillup:' + f.id);
    if (removed && time(removed.at) >= time(f.updated)) continue;
    gone.delete('fillup:' + f.id);
    fillups.push(f);
  }
  fillups.sort((a, b) => byText(a.date, b.date) || byText(a.id, b.id));

  // The car and the notes kept with items travel together.
  const { car, itemNotes } = mergeCar(mine, theirs);

  const deleted = [...gone.values()].sort((a, b) => byText(a.kind, b.kind) || byText(a.id, b.id));
  return { state: { v: 1, car, itemNotes, visits, readings, fillups, deleted }, clashes };
}
