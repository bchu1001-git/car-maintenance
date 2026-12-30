// Where the records live on this device: one IndexedDB database of the app's own.
// Every site published from the same account shares one browser origin, so the names here
// ('car-app', 'car.*') must stay the app's own and never match another app's.

const DB = 'car-app';
const STORE = 'kv';

// One set of records for each car. The first car's id is '' and its keys in the database are the
// plain ones the app has always used ('state', 'base', 'outbox', 'asks'); another car's carry its
// id ('state/c…'), and 'cars' lists those ids. So a device that knew one car needs nothing moved.
export const FIRST = '';
const keyOf = (name, id) => (id ? name + '/' + id : name);
const blank = () => ({ state: null, base: {}, outbox: [], asks: [] });

let db = null;
let cars = new Map([[FIRST, blank()]]);   // car id -> { state, base, outbox, asks }
let shown = FIRST;    // the car the screens show
let sync = null;      // { owner, repo, token, device, branch } once this device is connected
// For each car: `base` is what the repository looked like at the last sync; `outbox` holds the
// invoices and receipts waiting to go to the reader ({ id, at, shop, pictures: [base64 of a cut
// picture] }); `asks` what was asked about a request already sent ({ id, what: 'discard' | 'again' }).
let before = null;    // the records as they were before a saved copy was last loaded: { at, text, car }
const listeners = new Set();

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('The app is open in another tab that needs closing.'));
  });
}

function tx(mode, work) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = work(t.objectStore(STORE));
    t.oncomplete = () => resolve(req ? req.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('The records could not be saved.'));
  });
}
const read = (key) => tx('readonly', (s) => s.get(key));
const isId = (id) => typeof id === 'string' && /^c[a-z0-9]{6,24}$/.test(id);
const the = (id) => cars.get(id) || blank();
const tell = (why, id = shown) => { for (const f of [...listeners]) f(the(shown).state, why, id); };

/** Opens the store and returns the first car's records, or null when there are none yet. */
export async function open() {
  db = await openDb();
  const config = await read('sync');
  sync = config && config.owner && config.repo && config.token ? config : null;
  const others = ((await read('cars')) || []).filter(isId);
  cars = new Map();
  for (const id of [FIRST, ...others]) {
    const state = (await read(keyOf('state', id))) || null;
    if (id !== FIRST && !state) continue;             // a car with nothing kept is not a car
    cars.set(id, {
      state,
      base: (sync && (await read(keyOf('base', id)))) || {},
      outbox: (await read(keyOf('outbox', id))) || [],
      asks: (sync && (await read(keyOf('asks', id)))) || [],
    });
  }
  before = (await read('before')) || null;
  const last = pref('shown', FIRST);
  shown = cars.has(last) ? last : FIRST;
  return the(FIRST).state;
}

// ---------- which car ----------

/** Every car on this device, the first one first. */
export const carIds = () => [...cars.keys()];
/** The car the screens show. */
export const shownCar = () => shown;
/** One car's records, or null when this device does not have that car. */
export const stateOf = (id) => (cars.has(id) ? cars.get(id).state : null);

/** Shows another car. Everything the screens ask the store for is that car's from now on. */
export function show(id) {
  if (!cars.has(id) || id === shown) return;
  shown = id;
  setPref('shown', id === FIRST ? null : id);
  tell('switch');
}

const saveList = () => tx('readwrite', (s) => s.put(carIds().filter((id) => id !== FIRST), 'cars'));

/**
 * Takes on a car: one added here ('edit'), or one that another device added ('sync'). With a
 * car this device has already, its records are simply put in place.
 */
export async function addCar(id, state, why = 'edit') {
  if (!isId(id)) throw new Error('Not a car: ' + id);
  if (!cars.has(id)) { cars.set(id, blank()); await saveList(); }
  await replaceFor(id, state, why);
}

/**
 * Lets go of a car that was removed: its records, and everything kept for it on this device. `why`
 * is 'edit' when it was removed here and 'sync' when another device removed it.
 */
export async function dropCar(id, why = 'sync') {
  if (!isId(id) || !cars.has(id)) return;
  cars.delete(id);
  if (shown === id) { shown = FIRST; setPref('shown', null); }
  if (before && before.car === id) before = null;
  await tx('readwrite', (s) => {
    for (const name of ['state', 'base', 'outbox', 'asks']) s.delete(keyOf(name, id));
    if (!before) s.delete('before');
    return s.put(carIds().filter((x) => x !== FIRST), 'cars');
  });
  tell(why, id);
}

// ---------- the records ----------

/** The records of the car that is shown. */
export const get = () => the(shown).state;

/**
 * Puts new records in place of a car's old ones, saves them, and tells whoever is listening. `why`
 * is 'edit' for a change made on this device and 'sync' for one that came from the repository.
 */
export async function replaceFor(id, next, why = 'edit') {
  if (!cars.has(id)) throw new Error('This device does not have that car.');
  cars.get(id).state = next;
  await tx('readwrite', (s) => s.put(next, keyOf('state', id)));
  tell(why, id);
}
export const replace = (next, why = 'edit') => replaceFor(shown, next, why);

/** Makes one change to a car: `change` is a pure function from the records to new records. */
export async function applyFor(id, change) {
  // A form left open for a car that has since been removed must not save into another car.
  if (!cars.has(id)) throw new Error('That car is no longer on this device.');
  const next = change(the(id).state);
  if (next !== the(id).state) await replaceFor(id, next);
  return the(id).state;
}
/** The same, for the car that is shown when the change is asked for. */
export const apply = (change) => applyFor(shown, change);

/** `f(records of the car shown, why, the car that changed)`. `why` is also 'switch' and 'queue'. */
export function onChange(f) {
  listeners.add(f);
  return () => listeners.delete(f);
}

// Which private repository this device syncs with, and the key for it. The key is kept in this
// database and nowhere else: it is not part of the records and is never in a saved copy.
export const syncConfig = () => sync;
export const baseOf = (id) => the(id).base;
export const syncBase = () => the(shown).base;

export async function saveSync(config) {
  sync = config;
  for (const car of cars.values()) car.base = {};
  await tx('readwrite', (s) => { for (const id of carIds()) s.delete(keyOf('base', id)); return s.put(config, 'sync'); });
}

export async function forgetSync() {
  sync = null;
  for (const car of cars.values()) { car.base = {}; car.asks = []; }
  await tx('readwrite', (s) => {
    for (const id of carIds()) { s.delete(keyOf('base', id)); s.delete(keyOf('asks', id)); }
    return s.delete('sync');
  });
}

// Invoices and receipts on their way to the reader. Only cut pictures are ever kept here: the whole
// page a picture was cut from stays in the screen's memory and is gone when that screen is left.
export const queuedOf = (id) => the(id).outbox;
export const queued = () => the(shown).outbox;
export const askedOf = (id) => the(id).asks;
export const asked = () => the(shown).asks;

/** Queues pictures for the car that is shown. */
export async function queueInvoice(item) {
  const id = shown;
  cars.get(id).outbox = [...the(id).outbox, item];
  await tx('readwrite', (s) => s.put(cars.get(id).outbox, keyOf('outbox', id)));
  tell('queue', id);
}

export async function dropQueuedFor(id, ids) {
  if (!cars.has(id) || !the(id).outbox.some((q) => ids.includes(q.id))) return;
  cars.get(id).outbox = the(id).outbox.filter((q) => !ids.includes(q.id));
  await tx('readwrite', (s) => s.put(cars.get(id).outbox, keyOf('outbox', id)));
  tell('sync', id);
}
export const dropQueued = (ids) => dropQueuedFor(shown, ids);

/** Asks something about a request of the car that is shown. */
export async function ask(request, what) {
  const id = shown;
  cars.get(id).asks = [...the(id).asks.filter((a) => a.id !== request), { id: request, what }];
  await tx('readwrite', (s) => s.put(cars.get(id).asks, keyOf('asks', id)));
  tell('queue', id);
}

export async function dropAsksFor(id, ids) {
  if (!cars.has(id) || !the(id).asks.some((a) => ids.includes(a.id))) return;
  cars.get(id).asks = the(id).asks.filter((a) => !ids.includes(a.id));
  await tx('readwrite', (s) => s.put(cars.get(id).asks, keyOf('asks', id)));
}

/**
 * The records as they were just before a saved copy was last loaded, as the text of a copy, so that
 * a load can be looked at again and gone back on. One is kept: the next load replaces it. It lives
 * on this device only and is never synced. It belongs to the car it was loaded into, and is only
 * offered while that car is shown.
 */
export const beforeLoad = () => (before && (before.car || FIRST) === shown ? before : null);
export async function keepBeforeLoad(text, at) {
  before = { at, text, car: shown };
  await tx('readwrite', (s) => s.put(before, 'before'));
}

export async function saveBaseFor(id, next) {
  if (!cars.has(id)) return;
  cars.get(id).base = next;
  await tx('readwrite', (s) => s.put(next, keyOf('base', id)));
}
export const saveBase = (next) => saveBaseFor(shown, next);

// Small choices about how the app looks on this device. Not records, so not synced.
export function pref(key, fallback = null) {
  try { const v = localStorage.getItem('car.' + key); return v == null ? fallback : v; } catch { return fallback; }
}
export function setPref(key, value) {
  try { if (value == null) localStorage.removeItem('car.' + key); else localStorage.setItem('car.' + key, String(value)); } catch { /* private browsing */ }
}
