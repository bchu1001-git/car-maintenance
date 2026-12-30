// One round of syncing: read what is on GitHub, merge it with this device, send up what GitHub lacks.
// It works on plain data and a client, so the tests can run it without a browser.

import { gitBlobSha } from './hash.js';
import {
  CAR, READINGS, DELETED, FILLUPS, visitPath, visitIdOf,
  serializeVisit, serializeCar, serializeReadings, serializeDeleted, serializeFillups,
  readVisit, readCar, readReadings, readDeleted, readFillups,
  requestPath, requestIdOf, sentPicture, sentOwner, pictureOwner, isReceipt, serializeRequest, readRequest,
  LAYOUT_FILE, checkLayout, clashPath, clashIdOf,
} from './files.js';
import { mergeRecords, isBlankCar } from './merge.js';
import { LEDGER, readLedger } from '../alerts.js';

const README = '# Car records\n\nThis repository holds the records for the Car app. The app reads and writes the files here;\nthere is no need to edit them by hand.\n';

/** The file that starts the reader robot in the private repository. The owner adds it once. */
export const READER_FILE = '.github/workflows/read-invoice.yml';
/** The file that starts the daily check (Car to-dos and the odometer email). The owner adds it once. */
export const CHECK_FILE = '.github/workflows/car-check.yml';

const count = (n, one, many) => n + ' ' + (n === 1 ? one : many);

function describe(device, changed, removed, other) {
  const parts = [];
  if (changed) parts.push(count(changed, 'visit changed', 'visits changed'));
  if (removed) parts.push(count(removed, 'visit removed', 'visits removed'));
  parts.push(...other);
  return (device || 'A device') + ': ' + (parts.join(', ') || 'records updated');
}

/**
 * local:  the records as this device has them now ({ car, itemNotes, visits, readings, fillups, deleted })
 * base:   what the last successful sync returned as `base`, or {}
 * outbox: invoices waiting to go to the reader, each { id, at, day, shop, pictures: [base64 of a cut picture] },
 *         where `day` is the date on the device when it was sent. A gas receipt waits there too:
 *         its id starts with f, and it may carry `miles`, the odometer typed as it was sent
 * asks:   what the owner asked about a request already sent, each { id, what: 'discard' | 'again' }
 *
 * Returns { state, changed, base, sent, received, unreadable, sentRequests, doneAsks }:
 *   state         the merged records
 *   changed       whether they differ from what this device had
 *   base          what to remember for next time: { head, files, inbox, pictures, reader, checker,
 *                 alerts, clashes }, where inbox is { path: { sha, request } } for the requests waiting on
 *                 GitHub, pictures is { path: hash } for the pictures kept with visits, reader and
 *                 checker say whether each robot's file is in the repository, and alerts is
 *                 { sha, data } for the daily check's own file (data is null when it cannot be
 *                 read). That file is only ever read here: the check alone writes it.
 *   sent          how many files changed on GitHub; received: how many things changed on this device
 *   unreadable    files on GitHub this version of the app could not read. They are left exactly as
 *                 they are, and this device's copy of them is neither changed nor sent.
 *   sentRequests  ids from the outbox that need not be kept on this device any longer
 *   doneAsks      ids from `asks` that have been dealt with
 * Changes made on GitHub by another device while this runs are picked up by trying again.
 */
export async function syncRecords({ client, local, base = {}, device = '', branch = 'main', now = new Date().toISOString(), outbox = [], asks = [] }) {
  const uploaded = new Map();     // pictures already stored on GitHub by an earlier attempt
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    let head = await client.head(branch);
    if (!head) {
      await client.start('README.md', README, (device || 'A device') + ': start the records');
      head = await client.head(branch);
      if (!head) throw new Error('The records could not be started.');
    }
    const theirFiles = await client.tree(head.tree);
    // Records filed in a way this version does not know are left completely alone.
    if (theirFiles.has(LAYOUT_FILE)) checkLayout(await client.blob(theirFiles.get(LAYOUT_FILE)));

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
    myFiles.set(FILLUPS, await gitBlobSha(serializeFillups(local.fillups)));

    // GitHub's records. A file with the same hash as ours is not downloaded.
    const unreadable = [];
    const badVisits = new Set();
    const theirs = { car: null, itemNotes: {}, visits: new Map(), readings: [], fillups: [], deleted: [] };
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
    theirs.fillups = (await fetched(FILLUPS, readFillups, local.fillups || [])) || [];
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
    if (left.has(FILLUPS)) state.fillups = local.fillups || [];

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
      // The fuel file is only made once there is a fill-up, and is kept (empty) once it exists.
      [FILLUPS, state.fillups.length || theirFiles.has(FILLUPS) ? serializeFillups(state.fillups) : null, 'fuel updated'],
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
    // A version of ours that lost to a newer one from another device is kept, out of the way, for
    // the owner to look at.
    const clashes = {};
    for (const lost of merged.clashes) {
      const content = serializeVisit(lost);
      put(clashPath(lost), content);
      clashes[clashPath(lost)] = { sha: await gitBlobSha(content), visit: lost };
    }

    // ---- invoices and gas receipts on their way to the reader, and the pictures kept with visits and fill-ups ----
    // A visit's id starts with v and a fill-up's with f, so one set holds both without a mix-up.
    const del = (path) => entries.push({ path, mode: '100644', type: 'blob', sha: null });
    const here = new Set([...state.visits.map((v) => v.id), ...state.fillups.map((f) => f.id)]);
    const gone = new Set((state.deleted || []).filter((d) => (d.kind === 'visit' || d.kind === 'fillup') && !here.has(d.id)).map((d) => d.id));
    // A receipt's reading waits in its request. Once its fill-up is saved, the request has done its work.
    const saved = (id) => isReceipt(id) && here.has(id);
    const say = (text) => { if (!other.includes(text)) other.push(text); };
    const inbox = {};
    const dropped = new Set();
    const sentRequests = [];
    const doneAsks = [];

    const settled = new Set();
    for (const ask of asks) {
      if (ask.what === 'settled') {
        // The owner has chosen between two versions of a visit: the one set aside can go. Its id
        // is the file's own path, and nothing but such a file is ever removed this way.
        doneAsks.push(ask.id);
        if (clashIdOf(ask.id) && theirFiles.has(ask.id)) {
          del(ask.id);
          settled.add(ask.id);
          delete clashes[ask.id];
          if (!other.includes('two versions of a visit settled')) other.push('two versions of a visit settled');
        }
        continue;
      }
      const path = requestPath(ask.id);
      doneAsks.push(ask.id);
      if (!theirFiles.has(path)) continue;                       // read, or gone, in the meantime
      if (ask.what === 'discard') {
        dropped.add(ask.id);
        say(isReceipt(ask.id) ? 'receipt discarded' : 'invoice discarded');
      } else if (ask.what === 'again') {
        // Changing the request is what starts the reader again, whether it failed or never ran.
        const request = readRequest(await client.blob(theirFiles.get(path)), ask.id);
        if (request) {
          const { error, failed, ...rest } = request;
          const again = { ...rest, asked: now };
          put(path, serializeRequest(again));
          inbox[path] = { sha: await gitBlobSha(serializeRequest(again)), request: again };
          other.push(isReceipt(ask.id) ? 'receipt sent to be read again' : 'invoice sent to be read again');
        }
      }
    }
    for (const queued of outbox) {
      const path = requestPath(queued.id);
      sentRequests.push(queued.id);
      if (theirFiles.has(path) || here.has(queued.id) || gone.has(queued.id)) continue;   // there already, read, or thrown away
      for (let n = 1; n <= queued.pictures.length; n += 1) {
        const mark = queued.id + '/' + n;
        if (!uploaded.has(mark)) uploaded.set(mark, await client.createBlob(queued.pictures[n - 1]));
        entries.push({ path: sentPicture(queued.id, n), mode: '100644', type: 'blob', sha: uploaded.get(mark) });
      }
      // The pictures and the request go up in one change, so the reader never sees half of one.
      const request = isReceipt(queued.id)
        ? { v: 1, id: queued.id, at: queued.at, day: queued.day, by: device || 'A device', pages: queued.pictures.length, ...(Number.isInteger(queued.miles) ? { miles: queued.miles } : {}) }
        : { v: 1, id: queued.id, at: queued.at, day: queued.day, by: device || 'A device', pages: queued.pictures.length, shop: queued.shop || '' };
      put(path, serializeRequest(request));
      inbox[path] = { sha: await gitBlobSha(serializeRequest(request)), request };
      say(isReceipt(queued.id) ? 'receipt sent to be read' : 'invoice sent to be read');
    }
    const pictures = {};
    for (const [path, sha] of theirFiles) {
      const id = requestIdOf(path);
      if (id) {
        if (dropped.has(id) || gone.has(id) || saved(id)) { del(path); delete inbox[path]; continue; }
        if (inbox[path]) continue;
        const known = (base.inbox || {})[path];
        const request = known && known.sha === sha ? known.request : readRequest(await client.blob(sha), id);
        if (request) inbox[path] = { sha, request };
        continue;
      }
      const sent = sentOwner(path);
      if (sent && (dropped.has(sent) || gone.has(sent))) { del(path); continue; }
      const owner = pictureOwner(path);
      if (!owner) continue;
      // A picture lives and dies with its visit or its fill-up. A receipt's pictures are kept as
      // soon as it is read, so throwing its reading away takes them too.
      if (gone.has(owner) || (isReceipt(owner) && dropped.has(owner))) del(path); else pictures[path] = sha;
    }

    // The versions set aside earlier, by this device or another. Fetched again only when new.
    for (const [path, sha] of theirFiles) {
      const id = clashIdOf(path);
      if (!id || settled.has(path) || clashes[path]) continue;
      const known = (base.clashes || {})[path];
      const visit = known && known.sha === sha ? known.visit : readVisit(await client.blob(sha), id);
      if (visit) clashes[path] = { sha, visit };
    }

    // How the daily check is going, from its own file. Fetched again only when it has changed.
    let alerts = null;
    if (theirFiles.has(LEDGER)) {
      const sha = theirFiles.get(LEDGER);
      alerts = base.alerts && base.alerts.sha === sha ? base.alerts : { sha, data: readLedger(await client.blob(sha)) };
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

    return {
      state, changed: received > 0, sent: entries.length, received, unreadable, sentRequests, doneAsks,
      base: { head: commit, files, inbox, pictures, reader: theirFiles.has(READER_FILE), checker: theirFiles.has(CHECK_FILE), alerts, clashes },
    };
  }
  throw new Error('The records kept changing while syncing. Try again in a moment.');
}
