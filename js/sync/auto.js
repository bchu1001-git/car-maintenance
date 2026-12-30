// Decides when to sync and tells the screens how it went.
// Rhythm: when the app opens, a few seconds after a change, when the app is left with something
// unsent, when it comes back after a few minutes or after a failure, and whenever asked.

import { today } from '../dates.js';
import * as store from '../store.js';
import { createClient, GitHubError } from './github.js';
import { syncAll, removedCars, FIRST } from './cars.js';
import { NewerRecords, isReceipt, keptPicture, MAX_PAGES } from './files.js';
import { restoreVisit, removeCar as removeCarLine } from '../ops.js';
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
    // Every car this device has, as it is at this moment.
    const snaps = new Map(store.carIds().map((id) => [id, store.stateOf(id)]));
    const cars = {};
    for (const [id, local] of snaps) cars[id] = { local, base: store.baseOf(id), outbox: store.queuedOf(id), asks: store.askedOf(id) };
    const out = await syncAll({ client: clientFor(config), cars, device: config.device, branch: config.branch || 'main' });
    if (store.syncConfig() === config) {            // still connected to the same place
      // A car removed on another device is let go of here too. One added there is taken on.
      for (const id of out.removed) await store.dropCar(id);
      for (const [id, result] of Object.entries(out.cars)) {
        if (!snaps.has(id)) { await store.addCar(id, result.state, 'sync'); await store.saveBaseFor(id, result.base); continue; }
        if (store.stateOf(id) == null) continue;      // removed here while the sync ran
        await store.dropQueuedFor(id, result.sentRequests);
        await store.dropAsksFor(id, result.doneAsks);
        const current = store.stateOf(id);
        if (current !== snaps.get(id)) {
          // Something was changed here while the sync ran: keep it, and send it with the next sync.
          await store.replaceFor(id, { ...current, ...mergeRecords(current, result.state).state }, 'sync');
          again = true;
        } else if (result.changed) {
          await store.replaceFor(id, result.state, 'sync');
        }
        await store.saveBaseFor(id, result.base);
      }
      // A car added here while the sync ran has not gone up yet.
      if (store.carIds().some((id) => !snaps.has(id) && !out.cars[id])) again = true;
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

// ---------- more than one car ----------

/** Adds a car to this device and shows it. It goes to the repository with the next sync. */
export async function addCar(id, state) {
  await store.addCar(id, state);
  store.show(id);
  if (store.syncConfig()) syncNow();
}

/**
 * Removes a car other than the first, with everything logged for it. The line that says so goes
 * into the first car's records, so every other device lets go of the car at its next sync.
 */
export async function removeCar(id) {
  const at = new Date().toISOString();
  // The line first: if the app is closed between the two, the removal is finished at the next start.
  await store.applyFor(FIRST, (first) => removeCarLine(first, id, at));
  await store.dropCar(id, 'edit');
  if (store.syncConfig()) syncNow();
}

/** Lets go of any car the first car's records say was removed. Run once when the app starts. */
export async function tidyCars() {
  const gone = removedCars(store.stateOf(FIRST));
  for (const id of store.carIds()) if (gone.has(id)) await store.dropCar(id);
}

// ---------- invoices and gas receipts with the reader ----------

let pollUntil = 0;
let pollTimer = null;

/** Everything one car sent to the reader that is not a visit or a fill-up yet, oldest first. */
function sentOf(car) {
  const leaving = new Set(store.askedOf(car).filter((a) => a.what === 'discard').map((a) => a.id));
  const again = new Set(store.askedOf(car).filter((a) => a.what === 'again').map((a) => a.id));
  const kept = new Set((((store.stateOf(car) || {}).fillups) || []).map((f) => f.id));
  const out = store.queuedOf(car).map((q) => ({ id: q.id, at: q.at, pages: q.pictures.length, shop: q.shop || '', miles: q.miles == null ? null : q.miles, state: 'queued', error: '', reading: null }));
  for (const { request: r } of Object.values(store.baseOf(car).inbox || {})) {
    // A receipt whose fill-up has just been saved here is done, even before the next sync says so.
    if (leaving.has(r.id) || kept.has(r.id) || out.some((o) => o.id === r.id)) continue;
    const failed = !!r.error && !again.has(r.id);
    const read = !failed && isReceipt(r.id) && !!r.reading;
    out.push({ id: r.id, at: r.asked || r.at, day: r.day || '', pages: r.pages, shop: r.shop || '', miles: r.miles == null ? null : r.miles, state: failed ? 'failed' : read ? 'read' : 'reading', error: failed ? r.error : '', reading: read ? r.reading : null });
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : 1));
}
/** The same, for the car that is shown. */
const sentNow = () => sentOf(store.shownCar());
/** And for every car, which is what decides whether to keep looking for the reader's answer. */
const sentAnywhere = () => store.carIds().flatMap(sentOf);

/**
 * The invoices that have been sent but are not visits yet, oldest first. Each is
 * { id, at, pages, shop, state, error }, where state is 'queued' (still on this device), 'reading'
 * or 'failed'.
 */
export const invoicesNow = () => sentNow().filter((s) => !isReceipt(s.id));

/**
 * The gas receipts that have been sent but are not fill-ups yet, oldest first. Each is
 * { id, at, day, pages, miles, state, error, reading }. Besides an invoice's three states there is
 * 'read': the reader's answer is in `reading` and waits for the owner to check it and save.
 */
export const receiptsNow = () => sentNow().filter((s) => isReceipt(s.id));

/** Whether anything is with the reader, or on its way there, right now. */
const beingRead = () => sentAnywhere().some((s) => s.state === 'queued' || s.state === 'reading');

/** How many pictures are kept with a visit or a fill-up, as of the last sync. */
export function picturesKept(id) {
  const all = store.syncBase().pictures || {};
  let n = 0;
  while (n < MAX_PAGES && all[keptPicture(id, n + 1)]) n += 1;
  return n;
}

/** Whether the reader robot's file is in the repository, as of the last sync. */
export const readerReady = () => !!store.syncBase().reader;
/**
 * What the reader's file is started by, as of the last sync:
 *   'every'     pictures of any car
 *   'first'     the first car's only: the file is as it was when the app knew one car, and needs
 *               one more line, added by hand, once
 *   'crooked'   nothing: that line was added out of line with the one above it, and GitHub
 *               cannot read the file
 *   'unknown'   there is no file, or no sync has looked at it yet
 */
export function readerStarts() {
  const known = store.baseOf(FIRST).readerFolders;
  return !known ? 'unknown' : known.crooked ? 'crooked' : known.covers ? 'every' : 'first';
}
/** Whether a picture of the car that is shown would be read: of the first car, or the reader starts for every car. */
export const readerCovers = () => (store.shownCar() === FIRST ? readerStarts() !== 'crooked' : readerStarts() === 'every');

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
  if (!store.syncConfig() || Date.now() > pollUntil || !beingRead()) return;
  pollTimer = setTimeout(() => { if (document.visibilityState === 'visible') syncNow(); else schedulePoll(); }, POLL_EVERY);
}

/** Sends the cut pictures of one invoice to the reader. Resolves with the request's id. */
export function sendInvoice({ id, shop, pictures }) {
  // `at` is the moment, which is tomorrow's date in some places on an evening; `day` is the date here.
  return send({ id, at: new Date().toISOString(), day: today(), shop, pictures });
}

/** Sends the cut pictures of one gas receipt to the reader, with the odometer if it was typed. */
export function sendReceipt({ id, miles, pictures }) {
  return send({ id, at: new Date().toISOString(), day: today(), ...(Number.isInteger(miles) ? { miles } : {}), pictures });
}

// Keeps the pictures on this device and tries to send them. Answers true once they have left it,
// and false when they are still waiting here (no connection, or a slow one), so that the screen
// never says "Sent" for something that has not gone.
const SEND_WAIT = 8000;
async function send(entry) {
  const car = store.shownCar();     // the car it was sent for, whatever is showing when the answer comes
  await store.queueInvoice(entry);
  pollUntil = Date.now() + POLL_FOR;
  const went = syncNow().then(() => !store.queuedOf(car).some((q) => q.id === entry.id), () => false);
  return Promise.race([went, new Promise((done) => setTimeout(() => done(false), SEND_WAIT))]);
}

/**
 * 'again' asks the reader to try a failed one once more; 'discard' throws a request away.
 * Answers 'unsent' when the request had not left this device, so nothing had to be asked.
 */
export async function askAbout(id, what) {
  if (store.queued().some((q) => q.id === id)) {
    if (what === 'discard') await store.dropQueued([id]);
    return 'unsent';
  }
  await store.ask(id, what);
  if (what === 'again') pollUntil = Date.now() + POLL_FOR;
  syncNow();
  return 'asked';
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
    } else if (unsent || status.state === 'error' || (hiddenAt && Date.now() - hiddenAt > BACK_AFTER) || sentAnywhere().some((i) => i.state === 'reading')) {
      syncNow();
    }
  });
  addEventListener('online', () => { if (store.syncConfig() && status.state === 'error') syncNow(); });
  store.onChange((state, why) => {
    if (why === 'sync' || why === 'switch' || !store.syncConfig()) return;
    unsent = true;
    clearTimeout(timer);
    timer = setTimeout(syncNow, AFTER_A_CHANGE);
  });
  if (store.syncConfig()) {
    set({ state: 'idle' });
    // An invoice sent in the last few minutes may be read any moment now.
    if (sentAnywhere().some((i) => (i.state === 'queued' || i.state === 'reading') && Date.now() - Date.parse(i.at) < 2 * POLL_FOR)) pollUntil = Date.now() + POLL_FOR;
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
