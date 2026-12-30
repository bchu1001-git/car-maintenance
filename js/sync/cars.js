// More than one car in one private repository. Pure: no network of its own, no storage, no screen.
//
// The first car's files are the repository's own top level, exactly as they were when the app
// knew one car. Every other car has a folder, cars/<id>/, with the very same files inside it:
//
//   car.json, visits/, readings.json, ...          the first car
//   cars/<id>/car.json, cars/<id>/visits/, ...     another car
//
// So a car is synced by the code that always synced the one car (sync.js), through a client that
// puts the folder in front of every path. Nothing was moved to make room, the layout number did
// not change, and a version of the app from before this leaves cars/ alone, as it leaves alone
// everything it does not know.
//
// A car is removed by a line in the FIRST car's deleted.json, { kind: 'car', id, at }, which every
// version keeps and passes on. The device that sees that line removes the car's folder.

import { syncRecords, READER_FILE, CHECK_FILE } from './sync.js';
import { LAYOUT_FILE } from './files.js';
import { readerPaths } from '../reader-setup.js';
import { emptyState } from '../ops.js';

/** The first car's id: it has no folder. */
export const FIRST = '';
const CARS = 'cars/';

/** Whether this is the id of a car that lives in a folder. */
export const isCarId = (id) => typeof id === 'string' && /^c[a-z0-9]{6,24}$/.test(id);

/** Where a car's files are: nothing for the first car, cars/<id>/ for any other. */
export function folderOf(id) {
  if (id === FIRST) return '';
  if (!isCarId(id)) throw new Error('Not a car: ' + id);
  return CARS + id + '/';
}

/** The car a path belongs to: its id, or the first car's for anything outside cars/. */
export function carOf(path) {
  const m = /^cars\/(c[a-z0-9]{6,24})\//.exec(path);
  return m ? m[1] : FIRST;
}

/** The cars that have a folder in this tree (a Map of path to hash), in a steady order. */
export function carFolders(files) {
  const ids = new Set();
  for (const path of files.keys()) { const id = carOf(path); if (id !== FIRST) ids.add(id); }
  return [...ids].sort();
}

/** The cars that were removed, from the first car's records. */
export const removedCars = (first) => new Set(((first && first.deleted) || []).filter((d) => d.kind === 'car' && isCarId(d.id)).map((d) => d.id));

// Files that belong to the repository as a whole. A car in a folder sees them where they are: the
// layout must stop it as it stops the first car, and both robots serve every car.
const SHARED = (path) => path === LAYOUT_FILE || path === READER_FILE || path === CHECK_FILE;

/**
 * The same client, seen from inside one car's folder: it lists only that car's files, without the
 * folder in their names, and writes every file into the folder. `label` (the car's name) is added
 * to what a change is called, so the repository's history says which car it was.
 */
export function inFolder(client, id, { label = '' } = {}) {
  const prefix = folderOf(id);
  if (!prefix) return client;
  return {
    ...client,
    async tree(sha) {
      const out = new Map();
      for (const [path, hash] of await client.tree(sha)) {
        if (SHARED(path)) out.set(path, hash);
        else if (path.startsWith(prefix)) out.set(path.slice(prefix.length), hash);
      }
      return out;
    },
    commit({ parent, tree, entries, message }) {
      return client.commit({ parent, tree, entries: entries.map((e) => ({ ...e, path: prefix + e.path })), message: label ? `${message} (${label})` : message });
    },
  };
}

/** The same client, remembering each tree it has listed, so that one round lists a tree once. */
function remembering(client) {
  const seen = new Map();
  return {
    ...client,
    tree(sha) {
      if (!seen.has(sha)) seen.set(sha, client.tree(sha).catch((err) => { seen.delete(sha); throw err; }));
      return seen.get(sha);
    },
  };
}

/** Removes the folders of cars that were removed. Only ever a folder under cars/, and only whole. */
async function removeFolders(client, branch, ids, device) {
  const folders = ids.map(folderOf);
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const head = await client.head(branch);
    if (!head) return 0;
    const entries = [];
    for (const path of (await client.tree(head.tree)).keys()) {
      if (folders.some((f) => path.startsWith(f))) entries.push({ path, mode: '100644', type: 'blob', sha: null });
    }
    if (!entries.length) return 0;
    const commit = await client.commit({ parent: head.commit, tree: head.tree, entries, message: (device || 'A device') + ': ' + (ids.length === 1 ? 'a car removed' : ids.length + ' cars removed') });
    try {
      await client.move(branch, commit);
      return entries.length;
    } catch (err) {
      if (err.status === 422 || err.status === 409) continue;   // another device synced first: look again
      throw err;
    }
  }
  throw new Error('The records kept changing while syncing. Try again in a moment.');
}

/**
 * One round of syncing for every car.
 *
 * cars:   what this device has, by car id: { '': { local, base, outbox, asks }, c…: { … } }. The
 *         first car is always there. `local` may carry the car's name for the history (local.car.name).
 *
 * Returns { cars, found, removed, sent, received, unreadable }:
 *   cars        by car id, what syncRecords returned for it. The first car's `base` also carries
 *               `readerFolders`: { sha, covers, crooked }, whether the reader's file in the
 *               repository starts for a car in a folder too (see readerPaths), or null when
 *               there is no such file. The file is read once for each version of it.
 *   found       ids of cars this device did not have, which are now in `cars`
 *   removed     ids of cars that were removed, here or on another device; nothing of theirs is
 *               kept on GitHub, and this device should let go of them too
 *   sent, received, unreadable   added up over every car (unreadable with the car's folder in front)
 *
 * The first car goes first: it carries the removals, and a removed car must not be sent up again.
 */
export async function syncAll({ client, cars, device = '', branch = 'main', now = new Date().toISOString() }) {
  const view = remembering(client);
  const mine = (id) => cars[id] || { local: emptyState(), base: {}, outbox: [], asks: [] };
  const out = { cars: {}, found: [], removed: [], sent: 0, received: 0, unreadable: [] };
  const add = (id, result) => {
    out.cars[id] = result;
    out.sent += result.sent;
    out.received += result.received;
    out.unreadable.push(...result.unreadable.map((path) => folderOf(id) + path));
  };

  add(FIRST, await syncRecords({ client: view, ...mine(FIRST), device, branch, now }));

  const removed = removedCars(out.cars[FIRST].state);
  out.removed = [...removed].sort();
  const head = await view.head(branch);
  const there = head ? carFolders(await view.tree(head.tree)) : [];
  const leaving = there.filter((id) => removed.has(id));
  if (leaving.length) out.sent += await removeFolders(view, branch, leaving, device);

  const ids = [...new Set([...Object.keys(cars).filter(isCarId), ...there])].filter((id) => !removed.has(id)).sort();

  const file = head ? (await view.tree(head.tree)).get(READER_FILE) || null : null;
  const known = mine(FIRST).base.readerFolders || null;
  let readerFolders = null;
  if (file) readerFolders = known && known.sha === file ? known : { sha: file, ...readerPaths(await view.blob(file)) };
  out.cars[FIRST].base = { ...out.cars[FIRST].base, readerFolders };

  for (const id of ids) {
    const car = mine(id);
    const label = (car.local.car && car.local.car.updated && car.local.car.name) || '';
    add(id, await syncRecords({ client: inFolder(view, id, { label }), ...car, device, branch, now }));
    if (!cars[id]) out.found.push(id);
  }
  return out;
}
