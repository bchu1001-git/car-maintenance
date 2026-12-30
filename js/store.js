// Where the records live on this device: one IndexedDB database of the app's own.
// Every site published from the same account shares one browser origin, so the names here
// ('car-app', 'car.*') must stay the app's own and never match another app's.

const DB = 'car-app';
const STORE = 'kv';

let db = null;
let state = null;
let sync = null;      // { owner, repo, token, device, branch } once this device is connected
let base = {};        // what the repository looked like at the last sync
let outbox = [];      // invoices waiting to go to the reader: { id, at, shop, pictures: [base64 of a cut picture] }
let asks = [];        // what was asked about a request already sent: { id, what: 'discard' | 'again' }
let before = null;    // the records as they were before a saved copy was last loaded: { at, text }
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

/** Opens the store and returns the records, or null when there are none yet. */
export async function open() {
  db = await openDb();
  state = (await tx('readonly', (s) => s.get('state'))) || null;
  const config = await tx('readonly', (s) => s.get('sync'));
  sync = config && config.owner && config.repo && config.token ? config : null;
  base = (sync && (await tx('readonly', (s) => s.get('base')))) || {};
  outbox = (await tx('readonly', (s) => s.get('outbox'))) || [];
  asks = (sync && (await tx('readonly', (s) => s.get('asks')))) || [];
  before = (await tx('readonly', (s) => s.get('before'))) || null;
  return state;
}

export const get = () => state;

/**
 * Puts new records in place of the old, saves them, and tells whoever is listening. `why` is 'edit'
 * for a change made on this device and 'sync' for one that came from the repository.
 */
export async function replace(next, why = 'edit') {
  state = next;
  await tx('readwrite', (s) => s.put(next, 'state'));
  for (const f of [...listeners]) f(state, why);
}

/** Makes one change: `change` is a pure function from the records to new records. */
export async function apply(change) {
  const next = change(state);
  if (next !== state) await replace(next);
  return state;
}

export function onChange(f) {
  listeners.add(f);
  return () => listeners.delete(f);
}

// Which private repository this device syncs with, and the key for it. The key is kept in this
// database and nowhere else: it is not part of the records and is never in a saved copy.
export const syncConfig = () => sync;
export const syncBase = () => base;

export async function saveSync(config) {
  sync = config;
  base = {};
  await tx('readwrite', (s) => { s.delete('base'); return s.put(config, 'sync'); });
}

export async function forgetSync() {
  sync = null;
  base = {};
  asks = [];
  await tx('readwrite', (s) => { s.delete('base'); s.delete('asks'); return s.delete('sync'); });
}

// Invoices on their way to the reader. Only cut pictures are ever kept here: the whole page a
// picture was cut from stays in the screen's memory and is gone when that screen is left.
export const queued = () => outbox;
export const asked = () => asks;
const tell = (why) => { for (const f of [...listeners]) f(state, why); };

export async function queueInvoice(item) {
  outbox = [...outbox, item];
  await tx('readwrite', (s) => s.put(outbox, 'outbox'));
  tell('queue');
}

export async function dropQueued(ids) {
  if (!outbox.some((q) => ids.includes(q.id))) return;
  outbox = outbox.filter((q) => !ids.includes(q.id));
  await tx('readwrite', (s) => s.put(outbox, 'outbox'));
  tell('sync');
}

export async function ask(id, what) {
  asks = [...asks.filter((a) => a.id !== id), { id, what }];
  await tx('readwrite', (s) => s.put(asks, 'asks'));
  tell('queue');
}

export async function dropAsks(ids) {
  if (!asks.some((a) => ids.includes(a.id))) return;
  asks = asks.filter((a) => !ids.includes(a.id));
  await tx('readwrite', (s) => s.put(asks, 'asks'));
}

/**
 * The records as they were just before a saved copy was last loaded, as the text of a copy, so that
 * a load can be looked at again and gone back on. One is kept: the next load replaces it. It lives
 * on this device only and is never synced.
 */
export const beforeLoad = () => before;
export async function keepBeforeLoad(text, at) {
  before = { at, text };
  await tx('readwrite', (s) => s.put(before, 'before'));
}

export async function saveBase(next) {
  base = next;
  await tx('readwrite', (s) => s.put(next, 'base'));
}

// Small choices about how the app looks on this device. Not records, so not synced.
export function pref(key, fallback = null) {
  try { const v = localStorage.getItem('car.' + key); return v == null ? fallback : v; } catch { return fallback; }
}
export function setPref(key, value) {
  try { if (value == null) localStorage.removeItem('car.' + key); else localStorage.setItem('car.' + key, String(value)); } catch { /* private browsing */ }
}
