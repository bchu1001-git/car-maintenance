// The reader robot. It runs in the private repository that holds the records, started by GitHub
// whenever the app sends pictures of an invoice there:
//
//   node app/robots/read-invoice.mjs <folder of the private repository>
//
// For each request in inbox/ it reads the cut pictures, writes a visit marked "review" for the
// owner to check, moves the pictures beside it, and removes the request. When a request cannot be
// read, the reason is written into the request, where the app shows it.
//
// The first car's files are the top of the repository. Every other car has a folder, cars/<id>/,
// with the same files inside, its own inbox/ among them. Each car is worked through in turn.
//
// A request whose id starts with f is a gas receipt. What is read from it is written into the
// request itself, which then waits there until the owner has checked it and saved the fill-up.
//
// Needs Node 20 or later and nothing else. The key comes from the environment (GEMINI_API_KEY).
//
// To try the reader by itself on pictures that have already been cut:
//   GEMINI_API_KEY=... node robots/read-invoice.mjs --try page1.jpg [page2.jpg]
//   GEMINI_API_KEY=... node robots/read-invoice.mjs --try-fuel receipt.jpg

import { readFile, writeFile, readdir, mkdir, rename, rm, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { visitFromReading } from '../js/invoice.js';
import { fillupFromReading } from '../js/receipt.js';
import { Problem } from '../js/ops.js';
import { isDate, today } from '../js/dates.js';
import {
  requestIdOf, requestPath, sentPicture, keptPicture, visitPath, readRequest, serializeRequest,
  serializeVisit, readDeleted, DELETED, LAYOUT_FILE, checkLayout, isReceipt, readFillups, FILLUPS,
} from '../js/sync/files.js';
import { isCarId, removedCars, FIRST } from '../js/sync/cars.js';
import { read as readWithGemini, ReadError } from './reader.mjs';

const MAX_PICTURE = 8 * 1024 * 1024;
const MAX_REQUEST = 13 * 1024 * 1024;     // the service takes 20 MB a request, after the pictures grow by a third

const exists = (file) => stat(file).then(() => true, () => false);

async function picturesOf(dir, request) {
  const out = [];
  let total = 0;
  for (let n = 1; n <= request.pages; n += 1) {
    let data;
    try { data = await readFile(path.join(dir, sentPicture(request.id, n))); } catch { throw new ReadError(isReceipt(request.id) ? 'A picture is missing from what was sent. Send the receipt again.' : 'A picture is missing from what was sent. Send the invoice again.'); }
    if (data.length > MAX_PICTURE) throw new ReadError('A picture is too large to read.');
    total += data.length;
    out.push({ data, type: 'image/jpeg' });
  }
  if (total > MAX_REQUEST) throw new ReadError('The pictures are too large to read together. Send fewer pages at a time.');
  return out;
}

/** Moves a request's pictures to where they are kept, beside its visit or its fill-up. */
async function keep(dir, request) {
  for (let n = 1; n <= request.pages; n += 1) {
    const from = path.join(dir, sentPicture(request.id, n));
    if (!(await exists(from))) continue;
    const to = path.join(dir, keptPicture(request.id, n));
    await mkdir(path.dirname(to), { recursive: true });
    await rename(from, to);
  }
  await rm(path.join(dir, 'inbox', request.id), { recursive: true, force: true });
}

/** Moves a request's pictures beside its visit and takes the request away. */
async function file(dir, request) {
  await keep(dir, request);
  await discard(dir, request);
}

async function discard(dir, request) {
  await rm(path.join(dir, 'inbox', request.id), { recursive: true, force: true });
  await rm(path.join(dir, requestPath(request.id)), { force: true });
}

/** Takes away everything of a receipt whose fill-up was removed: the request and both sets of pictures. */
async function forget(dir, request) {
  await rm(path.join(dir, 'pictures', request.id), { recursive: true, force: true });
  await discard(dir, request);
}

/**
 * Stops (by throwing NewerRecords) when the records in `dir` are filed in a way this version does
 * not know. Every robot calls this before it reads or writes anything there.
 */
export async function stopIfNewer(dir) {
  try {
    checkLayout(await readFile(path.join(dir, LAYOUT_FILE), 'utf8').catch(() => null));
  } catch (err) {
    // The same refusal as the app's, worded for whoever reads the run's log.
    err.message = 'The records are filed in a newer way than this code understands, so nothing was changed. Publish the newest version of the app, then run this again.';
    throw err;
  }
}

/**
 * Every car in the records at `root`, the first one first: [{ id, dir }], where `dir` is the
 * folder that holds that car's files. A car that was removed is left out, even if a folder of its
 * own is still there: the next device to sync takes that away.
 */
export async function carFolders(root) {
  const out = [{ id: FIRST, dir: root }];
  let names = [];
  try { names = (await readdir(path.join(root, 'cars'), { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch { return out; }
  let gone = new Set();
  try { gone = removedCars({ deleted: readDeleted(await readFile(path.join(root, DELETED), 'utf8')) || [] }); } catch { /* nothing has been removed yet */ }
  for (const id of names) if (isCarId(id) && !gone.has(id)) out.push({ id, dir: path.join(root, 'cars', id) });
  return out;
}

/**
 * Works through every request waiting in the records at `root`, one car after another. `read` is
 * given { pictures, kind } and returns the reader's answer; kind is 'fuel' for a gas receipt and
 * 'invoice' otherwise. Returns { read: [ids], failed: [{ id, reason }], cleared: [ids] }.
 */
export async function processRequests(root, { read, now = () => new Date().toISOString() }) {
  const out = { read: [], failed: [], cleared: [] };
  await stopIfNewer(root);
  for (const car of await carFolders(root)) {
    const did = await processCar(car.dir, { read, now });
    out.read.push(...did.read);
    out.failed.push(...did.failed);
    out.cleared.push(...did.cleared);
  }
  return out;
}

/** The same, for one car: `dir` is the folder that holds its files. */
async function processCar(dir, { read, now }) {
  const out = { read: [], failed: [], cleared: [] };
  let names = [];
  try { names = (await readdir(path.join(dir, 'inbox'))).sort(); } catch { return out; }
  let removed = new Set();
  let removedFuel = new Set();
  try {
    const gone = readDeleted(await readFile(path.join(dir, DELETED), 'utf8')) || [];
    removed = new Set(gone.filter((d) => d.kind === 'visit').map((d) => d.id));
    removedFuel = new Set(gone.filter((d) => d.kind === 'fillup').map((d) => d.id));
  } catch { /* nothing has been removed yet */ }
  let filled = new Set();
  try { filled = new Set((readFillups(await readFile(path.join(dir, FILLUPS), 'utf8')) || []).map((f) => f.id)); } catch { /* no fill-up yet */ }

  for (const name of names) {
    const id = requestIdOf('inbox/' + name);
    if (!id) continue;
    const request = readRequest(await readFile(path.join(dir, requestPath(id)), 'utf8'), id);
    if (!request || request.error) continue;      // not one this robot understands, or waiting for the owner
    if (isReceipt(id)) {
      const did = await readReceipt(dir, request, { read, now, saved: filled.has(id), removed: removedFuel.has(id) && !filled.has(id) });
      if (did.read) out.read.push(id);
      else if (did.cleared) out.cleared.push(id);
      else if (did.failed) out.failed.push({ id, reason: did.failed });
      continue;
    }
    try {
      if (await exists(path.join(dir, visitPath(id)))) {       // read on an earlier run that did not get to tidy up
        await file(dir, request);
        out.cleared.push(id);
        continue;
      }
      if (removed.has(id)) {                                    // thrown away by the owner in the meantime
        await discard(dir, request);
        out.cleared.push(id);
        continue;
      }
      const pictures = await picturesOf(dir, request);
      const reading = await read({ pictures, kind: 'invoice' });
      const stamp = now();
      let made;
      try {
        made = visitFromReading(reading, { id, pages: request.pages, shop: request.shop || '', sentOn: isDate(request.day) ? request.day : request.at.slice(0, 10), now: stamp });
      } catch (err) {
        if (err instanceof Problem) throw new ReadError('What was read does not make a visit: ' + err.message);
        throw err;
      }
      if (made.empty) throw new ReadError(request.pages === 1 ? 'No charged work could be found in this picture.' : 'No charged work could be found in these pictures.');
      // The visit first: once it exists, a later run knows this request was read and only tidies up.
      await mkdir(path.join(dir, 'visits'), { recursive: true });
      await writeFile(path.join(dir, visitPath(id)), serializeVisit(made.visit));
      await file(dir, request);
      out.read.push(id);
    } catch (err) {
      const reason = (err instanceof ReadError ? err.message : 'The reader stopped with a fault: ' + String((err && err.message) || err)).slice(0, 300);
      const failed = { ...request, error: reason, failed: now(), tries: (request.tries || 0) + 1 };
      try { await writeFile(path.join(dir, requestPath(id)), serializeRequest(failed)); } catch { /* it stays as it was and is tried on the next run */ }
      out.failed.push({ id, reason });
    }
  }
  return out;
}

/**
 * One gas receipt. What is read goes into the request, for the owner to check in the app, and the
 * pictures go to where they are kept. Nothing is written into the fill-ups: only the owner's own
 * save makes a fill-up.
 */
async function readReceipt(dir, request, { read, now, saved, removed }) {
  const id = request.id;
  try {
    if (removed) { await forget(dir, request); return { cleared: true }; }        // its fill-up was removed in the meantime
    if (saved) { await file(dir, request); return { cleared: true }; }            // checked and saved already
    if (request.reading) return {};                                               // read, and waiting for the owner
    const pictures = await picturesOf(dir, request);
    const reading = await read({ pictures, kind: 'fuel' });
    const made = fillupFromReading(reading, { sentOn: isDate(request.day) ? request.day : request.at.slice(0, 10) });
    if (made.empty) throw new ReadError(request.pages === 1 ? 'No fuel sale could be found in this picture.' : 'No fuel sale could be found in these pictures.');
    await writeFile(path.join(dir, requestPath(id)), serializeRequest({ ...request, read: now(), reading: made.fuel }));
    await keep(dir, request);
    return { read: true };
  } catch (err) {
    const reason = (err instanceof ReadError ? err.message : 'The reader stopped with a fault: ' + String((err && err.message) || err)).slice(0, 300);
    const failed = { ...request, error: reason, failed: now(), tries: (request.tries || 0) + 1 };
    try { await writeFile(path.join(dir, requestPath(id)), serializeRequest(failed)); } catch { /* it stays as it was and is tried on the next run */ }
    return { failed: reason };
  }
}

// ---------- saving the result back ----------

const git = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** Records what changed and sends it. A device may have synced meanwhile, so it tries a few times. */
export function save(dir, message, { tries = 4, pause = 1500 } = {}) {
  git(dir, 'add', '-A');
  if (!git(dir, 'status', '--porcelain').trim()) return false;
  git(dir, 'commit', '-q', '-m', message);
  const branch = git(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
  for (let attempt = 1; ; attempt += 1) {
    try {
      git(dir, 'push', '-q', 'origin', 'HEAD:refs/heads/' + branch);
      return true;
    } catch (err) {
      if (attempt >= tries) throw new Error('The result could not be sent to the repository.');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pause);
      try {
        git(dir, 'pull', '-q', '--rebase', 'origin', branch);
      } catch {
        try { git(dir, 'rebase', '--abort'); } catch { /* nothing to abort */ }
        throw new Error('The repository changed in a way that clashes with what the reader wrote. It will be read again on the next run.');
      }
    }
  }
}

function summary(out) {
  const parts = [];
  const receipts = out.read.filter(isReceipt).length;
  const invoices = out.read.length - receipts;
  if (invoices) parts.push(invoices === 1 ? '1 invoice read' : invoices + ' invoices read');
  if (receipts) parts.push(receipts === 1 ? '1 receipt read' : receipts + ' receipts read');
  if (out.failed.length) parts.push(out.failed.length === 1 ? '1 could not be read' : out.failed.length + ' could not be read');
  if (out.cleared.length) parts.push('tidied up');
  return 'Reader: ' + (parts.join(', ') || 'nothing to do');
}

async function main() {
  const key = process.env.GEMINI_API_KEY || '';
  const read = ({ pictures, kind }) => readWithGemini({ pictures, key, kind });
  if (process.argv[2] === '--try-fuel') {
    const pictures = await Promise.all(process.argv.slice(3).map(async (f) => ({ data: await readFile(f), type: 'image/jpeg' })));
    const reading = await read({ pictures, kind: 'fuel' });
    console.log(JSON.stringify({ reading, fillup: fillupFromReading(reading, { sentOn: today() }) }, null, 1));
    return;
  }
  if (process.argv[2] === '--try') {
    const pictures = await Promise.all(process.argv.slice(3).map(async (f) => ({ data: await readFile(f), type: 'image/jpeg' })));
    const reading = await read({ pictures });
    const made = visitFromReading(reading, { id: 'vtry000000', pages: pictures.length, sentOn: today(), now: new Date().toISOString() });
    console.log(JSON.stringify({ reading, visit: made.visit }, null, 1));
    return;
  }
  const dir = path.resolve(process.argv[2] || '.');
  const out = await processRequests(dir, { read });
  console.log(summary(out));
  for (const f of out.failed) console.log('  ' + f.id + ': ' + f.reason);
  if (!process.env.CAR_NO_PUSH) save(dir, summary(out));
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((err) => { console.error(String((err && err.message) || err)); process.exit(1); });
}
