// One round of syncing: read what is on GitHub, merge it with this device, send up what GitHub lacks.
// It works on plain data and a client, so the tests can run it without a browser.

import { gitBlobSha } from './hash.js';
import {
  CAR, READINGS, DELETED, visitPath, visitIdOf,
  serializeVisit, serializeCar, serializeReadings, serializeDeleted,
  readVisit, readCar, readReadings, readDeleted,
} from './files.js';
import { mergeRecords, isBlankCar } from './merge.js';

const README = '# Car records\n\nThis repository holds the records for the Car app. The app reads and writes the files here;\nthere is no need to edit them by hand.\n';

const count = (n, one, many) => n + ' ' + (n === 1 ? one : many);

function describe(device, changed, removed, other) {
  const parts = [];
  if (changed) parts.push(count(changed, 'visit changed', 'visits changed'));
  if (removed) parts.push(count(removed, 'visit removed', 'visits removed'));
  parts.push(...other);
  return (device || 'A device') + ': ' + (parts.join(', ') || 'records updated');
}

/**
 * local:  the records as this device has them now ({ car, itemNotes, visits, readings, deleted })
 * base:   { head, files: { path: hash } } as of the last successful sync, or {}
 *
 * Returns { state, changed, base, sent, received, unreadable }:
 *   state       the merged records
 *   changed     whether they differ from what this device had
 *   base        what to remember for next time
 *   sent        how many files changed on GitHub; received: how many things changed on this device
 *   unreadable  files on GitHub this version of the app could not read. They are left exactly as
 *               they are, and this device's copy of them is neither changed nor sent.
 * Changes made on GitHub by another device while this runs are picked up by trying again.
 */
export async function syncRecords({ client, local, base = {}, device = '', branch = 'main', now = new Date().toISOString() }) {
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    let head = await client.head(branch);
    if (!head) {
      await client.start('README.md', README, (device || 'A device') + ': start the records');
      head = await client.head(branch);
      if (!head) throw new Error('The records could not be started.');
    }
    const theirFiles = await client.tree(head.tree);

    // This device's records, with the hash each file would have.
    const myFiles = new Map();
    const mineById = new Map();
    for (const v of local.visits || []) {
      mineById.set(v.id, v);
      myFiles.set(visitPath(v.id), await gitBlobSha(serializeVisit(v)));
    }
    if (!isBlankCar(local.car)) myFiles.set(CAR, await gitBlobSha(serializeCar(local.car, local.itemNotes)));
    myFiles.set(READINGS, await gitBlobSha(serializeReadings(local.readings)));
    myFiles.set(DELETED, await gitBlobSha(serializeDeleted(local.deleted)));

    // GitHub's records. A file with the same hash as ours is not downloaded.
    const unreadable = [];
    const badVisits = new Set();
    const theirs = { car: null, itemNotes: {}, visits: new Map(), readings: [], deleted: [] };
    for (const [path, sha] of theirFiles) {
      const id = visitIdOf(path);
      if (!id) continue;
      if (myFiles.get(path) === sha) { theirs.visits.set(id, mineById.get(id)); continue; }
      const visit = readVisit(await client.blob(sha), id);
      if (visit) theirs.visits.set(id, visit);
      else { unreadable.push(path); badVisits.add(id); }
    }
    const fetched = async (path, read, same) => {
      if (!theirFiles.has(path)) return undefined;
      if (theirFiles.get(path) === myFiles.get(path)) return same;
      const got = read(await client.blob(theirFiles.get(path)));
      if (got === null) unreadable.push(path);
      return got;
    };
    const car = await fetched(CAR, readCar, { car: local.car, itemNotes: local.itemNotes || {} });
    if (car) { theirs.car = car.car; theirs.itemNotes = car.itemNotes; }
    theirs.readings = (await fetched(READINGS, readReadings, local.readings || [])) || [];
    theirs.deleted = (await fetched(DELETED, readDeleted, local.deleted || [])) || [];
    const left = new Set(unreadable);

    // What this device remembers of the last sync is only used to notice a visit removed by hand on
    // GitHub. Before believing that anything was removed, make sure this is still the same
    // repository with the same history. One that was emptied or made again must never cost this
    // device its records: they are simply sent up again.
    let remembered = base.files || {};
    const missing = [...myFiles.keys()].some((path) => visitIdOf(path) && remembered[path] && !theirFiles.has(path));
    if (missing && !(await client.descends(base.head, head.commit))) remembered = {};

    const merged = mergeRecords(local, theirs, { base: remembered, hashes: { mine: myFiles, theirs: theirFiles }, unreadable: badVisits, now });
    const state = { ...local, ...merged.state };
    // A file that could not be read keeps this device's copy of what it holds.
    if (left.has(CAR)) { state.car = local.car; state.itemNotes = local.itemNotes || {}; }
    if (left.has(READINGS)) state.readings = local.readings || [];
    if (left.has(DELETED)) state.deleted = local.deleted || [];

    // What GitHub lacks.
    const entries = [];
    const files = {};
    const put = (path, content) => entries.push({ path, mode: '100644', type: 'blob', content });
    let changed = 0;
    let removed = 0;
    let received = 0;
    const kept = new Set();
    for (const visit of state.visits) {
      const path = visitPath(visit.id);
      kept.add(visit.id);
      if (left.has(path)) { files[path] = theirFiles.get(path); continue; }
      const content = serializeVisit(visit);
      const sha = await gitBlobSha(content);
      files[path] = sha;
      if (theirFiles.get(path) !== sha) { put(path, content); changed += 1; }
      if (myFiles.get(path) !== sha) received += 1;
    }
    for (const path of theirFiles.keys()) {
      const id = visitIdOf(path);
      if (id && !kept.has(id) && !left.has(path)) { entries.push({ path, mode: '100644', type: 'blob', sha: null }); removed += 1; }
    }
    for (const id of mineById.keys()) if (!kept.has(id)) received += 1;

    const other = [];
    const rest = [
      [CAR, isBlankCar(state.car) ? null : serializeCar(state.car, state.itemNotes), 'car updated'],
      [READINGS, serializeReadings(state.readings), 'odometer updated'],
      [DELETED, serializeDeleted(state.deleted), ''],
    ];
    for (const [path, content, say] of rest) {
      if (left.has(path)) { files[path] = theirFiles.get(path); continue; }
      if (content === null) continue;
      const sha = await gitBlobSha(content);
      files[path] = sha;
      if (theirFiles.get(path) !== sha) { put(path, content); if (say) other.push(say); }
      if (myFiles.get(path) !== sha) received += 1;
    }
    // A version of ours that lost to a newer one from another device is kept, out of the way.
    for (const lost of merged.clashes) {
      const stamp = String(lost.updated).replace(/[^0-9]/g, '').slice(0, 14);
      put('clashes/' + lost.id + '-' + stamp + '.json', serializeVisit(lost));
    }

    let commit = head.commit;
    if (entries.length) {
      commit = await client.commit({ parent: head.commit, tree: head.tree, entries, message: describe(device, changed, removed, other) });
      try {
        await client.move(branch, commit);
      } catch (err) {
        if (err.status === 422 || err.status === 409) continue;   // another device synced first: start over
        throw err;
      }
    }

    return { state, changed: received > 0, base: { head: commit, files }, sent: entries.length, received, unreadable };
  }
  throw new Error('The records kept changing while syncing. Try again in a moment.');
}
