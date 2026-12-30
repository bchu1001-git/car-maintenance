// Decides when to sync and tells the screens how it went.
// Rhythm: when the app opens, a few seconds after a change, when the app is left with something
// unsent, when it comes back after a few minutes or after a failure, and whenever asked.

import { today } from '../dates.js';
import * as store from '../store.js';
import { createClient, GitHubError } from './github.js';
import { syncRecords } from './sync.js';
import { NewerRecords } from './files.js';
import { restoreVisit } from '../ops.js';
import { mergeRecords } from './merge.js';

/**
 * state: 'off' (not connected), 'idle', 'syncing' or 'error'. `at` is the time of the last good sync.
 * `failed` says the last sync that finished did not work; it stays true while another try is running,
 * so a note about it does not flicker. `message` says why.
 * `unreadable` lists files in the repository that this version of the app could not read.
 */
export const status = { state: 'off', at: null, failed: false, message: '', sent: 0, received: 0, unreadable: [] };

const AFTER_A_CHANGE = 8000;
const BACK_AFTER = 5 * 60 * 1000;
// While an invoice is with the reader, look for the result this often, for this long.
const POLL_EVERY = 20000;
const POLL_FOR = 5 * 60 * 1000;

const listeners = new Set();
export function onStatus(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function set(patch) {
  Object.assign(status, patch);
  for (const fn of [...listeners]) fn();
}

// For trying sync on this computer without GitHub: scripts/dev-server.mjs serves a stand-in, and
// localStorage 'car.api' points the app at it. Ignored anywhere but this computer's own address.
function apiBase() {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return undefined;
  return store.pref('api') || undefined;
}

const clientFor = (config) => createClient({ owner: config.owner, repo: config.repo, token: config.token, api: apiBase() });

/** Turns an error into a sentence someone can act on. */
export function explain(err) {
  if (err instanceof GitHubError) {
    if (err.status === 0) return 'No connection. It will try again when you are back online.';
    if (err.status === 401) return 'GitHub did not accept the key. It may have been cancelled or have expired.';
    if (err.status === 403 || err.status === 404) return 'This key can’t reach that repository. Check its name, and that the key includes it with Contents set to Read and write.';
    return 'GitHub answered: ' + err.message;
  }
  return (err && err.message) || 'Something went wrong.';
}

let running = false;
let again = false;
let unsent = false;
let timer = null;

/** Syncs now. Resolves true when it worked. If a sync is already running, another follows it. */
let current = null;       // the sync that is running, for whoever wants to wait for its answer

/**
 * One round trip with GitHub. Resolves true when it worked. Asked for while one is already running,
 * it waits for that one and for one more after it, so the answer is never older than the asking.
 */
export function syncNow() {
  if (!store.syncConfig()) return Promise.resolve(false);
  if (running) { again = true; return current; }
  current = runSync();
  return current;
}

async function runSync() {
  const config = store.syncConfig();
  running = true;
  clearTimeout(timer);
  unsent = false;
  set({ state: 'syncing' });
  let ok = false;
  try {
    const snap = store.get();
    const out = await syncRecords({
      client: clientFor(config), local: snap, base: store.syncBase(), device: config.device, branch: config.branch || 'main',
      outbox: store.queued(), asks: store.asked(),
    });
    if (store.syncConfig() === config) {            // still connected to the same place
      await store.dropQueued(out.sentRequests);
      await store.dropAsks(out.doneAsks);
      const current = store.get();
      if (current !== snap) {
        // Something was changed here while the sync ran: keep it, and send it with the next sync.
        await store.replace({ ...current, ...mergeRecords(current, out.state).state }, 'sync');
        again = true;
      } else if (out.changed) {
        await store.replace(out.state, 'sync');
      }
      await store.saveBase(out.base);
      set({ state: 'idle', at: Date.now(), failed: false, message: '', sent: out.sent, received: out.received, unreadable: out.unreadable });
      ok = true;
    }
  } catch (err) {
    unsent = true;
    if (store.syncConfig()) set({ state: 'error', failed: true, message: explain(err) });
    // Records filed by a newer version: this copy of the app is behind, so look for the newer one now.
    if (err instanceof NewerRecords && navigator.serviceWorker) {
      navigator.serviceWorker.getRegistration().then((reg) => reg && reg.update()).catch(() => {});
    }
  }
  running = false;
  if (again) { again = false; return syncNow(); }
  schedulePoll();
  return ok;
}

// ---------- invoices with the reader ----------

let pollUntil = 0;
let pollTimer = null;

/**
 * The invoices that have been sent but are not visits yet, oldest first. Each is
 * { id, at, pages, shop, state, error }, where state is 'queued' (still on this device), 'reading'
 * or 'failed'.
 */
export function invoicesNow() {
  const leaving = new Set(store.asked().filter((a) => a.what === 'discard').map((a) => a.id));
  const again = new Set(store.asked().filter((a) => a.what === 'again').map((a) => a.id));
  const out = store.queued().map((q) => ({ id: q.id, at: q.at, pages: q.pictures.length, shop: q.shop || '', state: 'queued', error: '' }));
  for (const { request: r } of Object.values(store.syncBase().inbox || {})) {
    if (leaving.has(r.id) || out.some((o) => o.id === r.id)) continue;
    const failed = !!r.error && !again.has(r.id);
    out.push({ id: r.id, at: r.asked || r.at, pages: r.pages, shop: r.shop || '', state: failed ? 'failed' : 'reading', error: failed ? r.error : '' });
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : 1));
}

/** Whether the reader robot's file is in the repository, as of the last sync. */
export const readerReady = () => !!store.syncBase().reader;

/** Whether the daily check's file is in the repository, as of the last sync. */
export const checkReady = () => !!store.syncBase().checker;
/**
 * What the daily check last wrote down about itself, as of the last sync: { checked, todos, asked,
 * failing }. Null when it has not run yet, or when its file could not be read.
 */
export const checkNotes = () => (store.syncBase().alerts || {}).data || null;

/**
 * The versions of a visit that lost when two devices changed it before either synced, as of the
 * last sync: [{ path, id, lost, current }]. `current` is the visit as it is in the log now, or null
 * when it is no longer there. One the owner has already chosen about is left out.
 */
export function clashesNow() {
  const chosen = new Set(store.asked().filter((a) => a.what === 'settled').map((a) => a.id));
  const visits = new Map(((store.get() || {}).visits || []).map((v) => [v.id, v]));
  return Object.entries(store.syncBase().clashes || {})
    .filter(([path]) => !chosen.has(path))
    .map(([path, c]) => ({ path, id: c.visit.id, lost: c.visit, current: visits.get(c.visit.id) || null }))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** The owner has chosen. With `use`, the version that was set aside takes the place of the one in the log. */
export async function settleClash(path, { use = false } = {}) {
  const c = (store.syncBase().clashes || {})[path];
  if (!c) return;
  if (use) await store.apply((s) => restoreVisit(s, c.visit, new Date().toISOString(), { force: true }));
  await store.ask(path, 'settled');
  syncNow();
}

function schedulePoll() {
  clearTimeout(pollTimer);
  if (!store.syncConfig() || Date.now() > pollUntil || !invoicesNow().some((i) => i.state !== 'failed')) return;
  pollTimer = setTimeout(() => { if (document.visibilityState === 'visible') syncNow(); else schedulePoll(); }, POLL_EVERY);
}

/** Sends the cut pictures of one invoice to the reader. Resolves with the request's id. */
export async function sendInvoice({ id, shop, pictures }) {
  // `at` is the moment, which is tomorrow's date in some places on an evening; `day` is the date here.
  await store.queueInvoice({ id, at: new Date().toISOString(), day: today(), shop, pictures });
  pollUntil = Date.now() + POLL_FOR;
  syncNow();
  return id;
}

/** 'again' asks the reader to try a failed one once more; 'discard' throws a request away. */
export async function askAbout(id, what) {
  if (store.queued().some((q) => q.id === id)) {
    if (what === 'discard') await store.dropQueued([id]);
    return;
  }
  await store.ask(id, what);
  if (what === 'again') pollUntil = Date.now() + POLL_FOR;
  syncNow();
}

const shown = new Map();      // a picture's hash -> an address the page can show it from

/** A kept picture as something an <img> can show, or null when it cannot be had right now. */
export async function loadPicture(path) {
  const config = store.syncConfig();
  const sha = (store.syncBase().pictures || {})[path];
  if (!config || !sha) return null;
  if (shown.has(sha)) return shown.get(sha);
  try {
    const bytes = await clientFor(config).bytes(sha);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
    shown.set(sha, url);
    return url;
  } catch {
    return null;
  }
}

/** Checks the repository and the key, remembers them on this device, and does the first sync. */
export async function connect({ owner, repo, token, device }) {
  const config = { owner: owner.trim(), repo: repo.trim(), token: token.trim(), device: device.trim() || 'A device', branch: 'main' };
  const about = await clientFor(config).about();
  if (!about.isPrivate) throw new Error('That repository is public, so anyone could read your records. Connect a private one.');
  if (!about.canWrite) throw new Error('This key can read that repository but not change it. It needs Contents set to Read and write.');
  config.branch = about.branch;
  await store.saveSync(config);
  return syncNow();
}

/** Forgets the repository and the key. The records stay on this device. */
export async function disconnect() {
  clearTimeout(timer);
  unsent = false;
  await store.forgetSync();
  set({ state: 'off', at: null, failed: false, message: '', sent: 0, received: 0, unreadable: [] });
}

/** Resolves when the sync that is running has finished, or after `ms` at the latest. */
export function settled(ms) {
  if (status.state !== 'syncing') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { stop(); clearTimeout(wait); resolve(); };
    const stop = onStatus(() => { if (status.state !== 'syncing') done(); });
    const wait = setTimeout(done, ms);
  });
}

export function startAutoSync() {
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (!store.syncConfig()) return;
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      if (unsent) syncNow();
    } else if (unsent || status.state === 'error' || (hiddenAt && Date.now() - hiddenAt > BACK_AFTER) || invoicesNow().some((i) => i.state === 'reading')) {
      syncNow();
    }
  });
  addEventListener('online', () => { if (store.syncConfig() && status.state === 'error') syncNow(); });
  store.onChange((state, why) => {
    if (why === 'sync' || !store.syncConfig()) return;
    unsent = true;
    clearTimeout(timer);
    timer = setTimeout(syncNow, AFTER_A_CHANGE);
  });
  if (store.syncConfig()) {
    set({ state: 'idle' });
    // An invoice sent in the last few minutes may be read any moment now.
    if (invoicesNow().some((i) => i.state !== 'failed' && Date.now() - Date.parse(i.at) < 2 * POLL_FOR)) pollUntil = Date.now() + POLL_FOR;
    syncNow();
  }
}

/** "just now", "5 min ago", "3 hr ago", then a date. */
export function ago(time) {
  if (!time) return '';
  const minutes = Math.floor((Date.now() - time) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return minutes + ' min ago';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + ' hr ago';
  return new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
