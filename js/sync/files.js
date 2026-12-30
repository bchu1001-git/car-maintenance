// The files the records are kept in, in the private repository: their names, how each one is
// written, and how each is checked when it is read back. Pure: no network, no storage, no screen.
//
//   car.json            { v, car, itemNotes }        the car, its own rules, notes kept with items
//   visits/<id>.json    one visit
//   readings.json       [ reading ]                  odometer readings typed in
//   deleted.json        [ { kind, id, at } ]         what was removed, so it does not come back
//
// And for an invoice that is read into a visit (the id is the same all the way through):
//   inbox/<id>.json     { v, id, at, by, pages, shop }   a request for the reader; it also carries
//                                                        `error` when the reader could not read it
//   inbox/<id>/<n>.jpg  the cut pictures, until they are read
//   pictures/<id>/<n>.jpg   the same pictures, kept with the visit once it has been read
//
// A gas receipt goes the same way, under the id its fill-up will get (it starts with f). There is
// no file for a fill-up nobody has checked: the reading waits in the request itself, as `reading`,
// with `miles` when the odometer was typed as the picture was sent. Saving the fill-up is what
// takes the request away; its pictures stay under pictures/<id>/ for as long as the fill-up does.
//
// And one file that belongs to the daily check (robots/daily-check.mjs), which alone writes it. The
// app reads it to show how the check is going (js/alerts.js knows its shape):
//   alerts.json         { v, checked, todos, asked, failing }
//
// And the version of a visit that lost when two devices changed it before either synced. The app
// writes it, shows it, and removes it once the owner has chosen between the two:
//   clashes/<id>-<stamp>.json   that version of visit <id>; the stamp is when it was last saved
//
// And one file that does not exist yet:
//   layout.json         { layout }                   how the records are filed, when it is not 1
//
// Anything else in the repository belongs to something else and is never touched.

import { itemById } from '../items.js';
import { isDate } from '../dates.js';
import { cleanRule } from '../ops.js';

export const CAR = 'car.json';
export const READINGS = 'readings.json';
export const DELETED = 'deleted.json';
export const FILLUPS = 'fillups.json';
export const visitPath = (id) => 'visits/' + id + '.json';
export const visitIdOf = (path) => {
  const m = /^visits\/([a-z0-9]+)\.json$/.exec(path);
  return m ? m[1] : null;
};

const VISIT = ['id', 'date', 'approx', 'miles', 'milesApprox', 'shop', 'owned', 'jobs', 'fees', 'tax', 'costPending', 'note', 'pictures', 'review', 'reading', 'source', 'updated'];
const REQUEST = ['v', 'id', 'at', 'day', 'by', 'pages', 'shop', 'miles', 'asked', 'error', 'failed', 'tries', 'read', 'reading'];
const FUEL_READING = ['date', 'dated', 'gallons', 'paid', 'station', 'agree', 'checks', 'unsure'];
const JOB = ['item', 'only', 'note', 'amount', 'lines'];
const LINE = ['kind', 'part', 'text', 'qty', 'each', 'amount'];
const CAR_KEYS = ['name', 'model', 'inService', 'inServiceMiles', 'bought', 'rules', 'updated'];
const READING = ['id', 'date', 'miles', 'from', 'at'];
const FILLUP = ['id', 'date', 'miles', 'gallons', 'paid', 'station', 'partial', 'missed', 'updated'];

const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

/** The same value with every object's keys in alphabetical order, so that equal records make equal files. */
function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (!isObject(value)) return value;
  const out = {};
  for (const key of Object.keys(value).sort()) if (value[key] !== undefined) out[key] = sorted(value[key]);
  return out;
}

/** The known fields first, in a fixed order that reads well; anything else after them. */
function ordered(obj, order, inner = {}) {
  const out = {};
  const put = (key) => { if (obj[key] !== undefined) out[key] = inner[key] ? inner[key](obj[key]) : sorted(obj[key]); };
  for (const key of order) if (key in obj) put(key);
  for (const key of Object.keys(obj).sort()) if (!(key in out)) put(key);
  return out;
}

const text = (value) => JSON.stringify(value, null, 2) + '\n';
const list = (items, one) => (Array.isArray(items) ? items.map(one) : items);

/** Where the version of a visit that lost a clash is kept. */
export const clashPath = (visit) => 'clashes/' + visit.id + '-' + String(visit.updated || '').replace(/[^0-9]/g, '').slice(0, 14) + '.json';
/** The id of the visit a file under clashes/ is a version of, or null when the path is not one. */
export const clashIdOf = (path) => {
  const m = /^clashes\/([a-z0-9]+)-\d{0,14}\.json$/.exec(path);
  return m ? m[1] : null;
};
export const requestPath = (id) => 'inbox/' + id + '.json';
export const requestIdOf = (path) => {
  const m = /^inbox\/([vf][a-z0-9]{6,24})\.json$/.exec(path);
  return m ? m[1] : null;
};
/**
 * A request is for a gas receipt when its id is a fill-up's (it starts with f), and for an invoice
 * when it is a visit's (v). The id is the one the fill-up or the visit gets.
 */
export const isReceipt = (id) => typeof id === 'string' && id[0] === 'f';
/** The request a file sent with it belongs to, or null for any other path. */
export const sentOwner = (path) => {
  const m = /^inbox\/([vf][a-z0-9]{6,24})\//.exec(path);
  return m ? m[1] : null;
};
export const sentPicture = (id, n) => 'inbox/' + id + '/' + n + '.jpg';
export const keptPicture = (id, n) => 'pictures/' + id + '/' + n + '.jpg';
/** The visit or the fill-up a kept picture belongs to, or null for any other path. */
export const pictureOwner = (path) => {
  const m = /^pictures\/([vf][a-z0-9]{6,24})\/\d{1,2}\.jpg$/.exec(path);
  return m ? m[1] : null;
};
/** How many pictures one request may carry. */
export const MAX_PAGES = 8;

export function serializeRequest(request) {
  return text(ordered(request, REQUEST, { reading: (r) => (isObject(r) ? ordered(r, FUEL_READING) : r) }));
}

export function readRequest(source, id) {
  const r = json(source);
  if (!isObject(r) || r.id !== id || typeof r.at !== 'string') return null;
  if (!(whole(r.pages) && r.pages >= 1 && r.pages <= MAX_PAGES)) return null;
  for (const key of ['by', 'shop', 'error', 'failed', 'asked', 'day', 'read']) if (r[key] != null && typeof r[key] !== 'string') return null;
  if (r.miles != null && !(whole(r.miles) && r.miles >= 0)) return null;
  if (r.reading != null && !isObject(r.reading)) return null;
  return r;
}

export function serializeVisit(visit) {
  const line = (l) => (isObject(l) ? ordered(l, LINE) : l);
  const job = (j) => (isObject(j) ? ordered(j, JOB, { lines: (ls) => list(ls, line) }) : j);
  return text(ordered(visit, VISIT, { jobs: (js) => list(js, job) }));
}

export function serializeCar(car, itemNotes) {
  return text({ v: 1, car: ordered(car, CAR_KEYS), itemNotes: sorted(itemNotes || {}) });
}

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function serializeReadings(readings) {
  const all = (readings || []).slice().sort((a, b) => byText(a.date, b.date) || byText(a.id, b.id));
  return text(all.map((r) => ordered(r, READING)));
}

/** The fill-ups, oldest first. The file is only written once there is one. */
export function serializeFillups(fillups) {
  const all = (fillups || []).slice().sort((a, b) => byText(a.date, b.date) || byText(a.id, b.id));
  return text(all.map((f) => ordered(f, FILLUP)));
}

export function serializeDeleted(deleted) {
  const all = (deleted || []).slice().sort((a, b) => byText(a.kind, b.kind) || byText(a.id, b.id));
  return text(all.map((d) => ({ kind: d.kind, id: d.id, at: d.at })));
}

function json(source) {
  try { return JSON.parse(source); } catch { return undefined; }
}
const whole = (n) => Number.isInteger(n);

// ---------- how the records are filed ----------
//
// Everything above is layout 1, and a repository with no layout file is in layout 1. A later version
// that files the records differently (a folder for each car, say) writes layout.json in the same
// change as the move. Every copy of the app and of the robots from this one on looks for that file
// before it reads or writes anything, and stands down when the number is higher than it knows:
// an old copy must never treat moved files as removed, or put them back where they were.

export const LAYOUT = 1;
export const LAYOUT_FILE = 'layout.json';

/** The records are filed in a way this version does not know. Nothing was read and nothing was written. */
export class NewerRecords extends Error {
  constructor() {
    super('These records were saved by a newer version of the app. Nothing was changed. Close the app and open it again to update it.');
    this.name = 'NewerRecords';
  }
}

/**
 * Give it the text of layout.json, or nothing when the repository has no such file. Throws
 * NewerRecords when the records are in a later layout, or when the file cannot be read, since
 * then nobody can tell.
 */
export function checkLayout(source) {
  if (source == null) return;
  const data = json(source);
  const n = isObject(data) ? data.layout : null;
  if (!(Number.isInteger(n) && n >= 1 && n <= LAYOUT)) throw new NewerRecords();
}

/**
 * Each reader returns the record, or null when the file is not one this version of the app
 * understands. A file that cannot be read is left exactly as it is: never changed, never removed.
 */
export function readVisit(source, id) {
  const v = json(source);
  if (!isObject(v) || v.id !== id || !isDate(v.date)) return null;
  if (v.miles != null && !(whole(v.miles) && v.miles >= 0)) return null;
  if (!Array.isArray(v.jobs) || !v.jobs.length) return null;
  for (const j of v.jobs) {
    if (!isObject(j) || !itemById(j.item)) return null;
    if (j.amount != null && !whole(j.amount)) return null;
    if (j.lines != null && !(Array.isArray(j.lines) && j.lines.every((l) => isObject(l) && whole(l.amount)))) return null;
  }
  if (v.fees != null && !whole(v.fees)) return null;
  if (v.tax != null && !whole(v.tax)) return null;
  if (v.updated != null && typeof v.updated !== 'string') return null;
  return v;
}

export function readCar(source) {
  const data = json(source);
  if (!isObject(data) || !isObject(data.car) || typeof data.car.name !== 'string') return null;
  const car = data.car;
  if (car.rules != null && !isObject(car.rules)) return null;
  for (const [id, rule] of Object.entries(car.rules || {})) {
    if (!itemById(id)) return null;
    try { cleanRule(rule, id); } catch { return null; }
  }
  for (const key of ['inService', 'updated']) if (car[key] != null && typeof car[key] !== 'string') return null;
  if (car.bought != null && !(isObject(car.bought) && isDate(car.bought.date))) return null;
  const notes = data.itemNotes == null ? {} : data.itemNotes;
  if (!isObject(notes) || Object.values(notes).some((n) => typeof n !== 'string')) return null;
  return { car: { ...car, rules: car.rules || {} }, itemNotes: notes };
}

export function readReadings(source) {
  const all = json(source);
  if (!Array.isArray(all)) return null;
  for (const r of all) if (!isObject(r) || typeof r.id !== 'string' || !isDate(r.date) || !(whole(r.miles) && r.miles >= 0)) return null;
  return all;
}

export function readFillups(source) {
  const all = json(source);
  if (!Array.isArray(all)) return null;
  for (const f of all) {
    if (!isObject(f) || typeof f.id !== 'string' || !isDate(f.date) || !(whole(f.miles) && f.miles >= 0)) return null;
    if (!(typeof f.gallons === 'number' && f.gallons > 0) || !(whole(f.paid) && f.paid >= 0)) return null;
    if (f.station != null && typeof f.station !== 'string') return null;
    if (f.updated != null && typeof f.updated !== 'string') return null;
  }
  return all;
}

export function readDeleted(source) {
  const all = json(source);
  if (!Array.isArray(all)) return null;
  for (const d of all) if (!isObject(d) || typeof d.kind !== 'string' || typeof d.id !== 'string' || typeof d.at !== 'string') return null;
  return all;
}
