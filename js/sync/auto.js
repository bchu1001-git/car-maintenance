// Decides when to sync and tells the screens how it went.
// Rhythm: when the app opens, a few seconds after a change, when the app is left with something
// unsent, when it comes back after a few minutes or after a failure, and whenever asked.

import * as store from '../store.js';
import { createClient, GitHubError } from './github.js';
import { syncRecords } from './sync.js';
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
export async function syncNow() {
  const config = store.syncConfig();
  if (!config) return false;
  if (running) { again = true; return false; }
  running = true;
  clearTimeout(timer);
  unsent = false;
  set({ state: 'syncing' });
  let ok = false;
  try {
    const snap = store.get();
    const out = await syncRecords({ client: clientFor(config), local: snap, base: store.syncBase(), device: config.device, branch: config.branch || 'main' });
    if (store.syncConfig() === config) {            // still connected to the same place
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
  }
  running = false;
  if (again) { again = false; return syncNow(); }
  return ok;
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
    } else if (unsent || status.state === 'error' || (hiddenAt && Date.now() - hiddenAt > BACK_AFTER)) {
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
