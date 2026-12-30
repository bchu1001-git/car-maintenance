// A gas receipt: what the reader's answer becomes, the robot's part, and the whole trip through sync.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fakeGitHub } from './fake-github.js';
import { robotRuns } from './robot-run.js';
import { createClient } from '../js/sync/github.js';
import { syncRecords } from '../js/sync/sync.js';
import { readRequest, serializeRequest, serializeFillups, serializeDeleted, readFillups, requestIdOf, pictureOwner, sentOwner, isReceipt } from '../js/sync/files.js';
import { emptyState, saveFillup, removeFillup, saveVisit } from '../js/ops.js';
import { fillupFromReading, tidyStation } from '../js/receipt.js';
import * as F from '../js/fuel.js';
import { read, request, ReadError, FUEL_INSTRUCTION, FUEL_SCHEMA, INSTRUCTION, SCHEMA } from '../robots/reader.mjs';
import { processRequests } from '../robots/read-invoice.mjs';
import { fuelReading, reading } from './reading.js';
import { visit } from './fixtures.js';

const SENT = '2026-11-05';
const made = (change, opts = { sentOn: SENT }) => fillupFromReading(fuelReading(change), opts);

// ---------- the reader's answer into the numbers of a fill-up ----------

test('three printed numbers that fit each other are taken as they are', () => {
  const { fuel } = made();
  assert.deepEqual(fuel, { date: '2026-11-04', dated: 'receipt', gallons: 11.842, paid: 4120, station: 'CORNER GAS', agree: true, checks: [], unsure: [] });
});

test('numbers that do not fit each other are said, not corrected', () => {
  const { fuel } = made((r) => { r.gallons = 11.342; });
  assert.equal(fuel.agree, false);
  assert.equal(fuel.gallons, 11.342);
  assert.equal(fuel.paid, 4120);
  assert.match(fuel.checks.join(' '), /do not fit each other/);
});

test('only the fuel is counted when the receipt has other things on it', () => {
  const wash = made((r) => { r.total = 51.2; r.other_items = true; }).fuel;
  assert.equal(wash.paid, 4120);
  assert.match(wash.checks[0], /Only the fuel, \$41\.20, is filled in\. The receipt’s total is \$51\.20/);
  const noLine = made((r) => { r.fuel_total = null; r.price_per_gallon = null; r.total = 51.2; r.other_items = true; }).fuel;
  assert.equal(noLine.paid, 5120);
  assert.match(noLine.checks[0], /change it to what the fuel cost/);
  assert.equal(noLine.agree, null);
});

test('a number the receipt does not print is worked out, and that is said', () => {
  const noAmount = made((r) => { r.fuel_total = null; r.total = null; }).fuel;
  assert.equal(noAmount.paid, 4120);
  assert.match(noAmount.checks[0], /worked out from the gallons and the price/);
  const noGallons = made((r) => { r.gallons = null; }).fuel;
  assert.equal(noGallons.gallons, 11.842);
  assert.match(noGallons.checks[0], /prints no gallons/);
  const totalOnly = made((r) => { r.fuel_total = null; r.price_per_gallon = null; }).fuel;
  assert.equal(totalOnly.paid, 4120);
  assert.deepEqual(totalOnly.checks, []);
  assert.equal(totalOnly.agree, null);
});

test('what could not be read is left empty for the owner, and nothing at all is not a fill-up', () => {
  const half = made((r) => { r.gallons = null; r.price_per_gallon = null; }).fuel;
  assert.equal(half.gallons, null);
  assert.equal(half.paid, 4120);
  assert.match(half.checks.join(' '), /No gallons could be read/);
  const other = made((r) => { r.fuel_total = null; r.total = null; r.price_per_gallon = null; }).fuel;
  assert.equal(other.paid, null);
  assert.match(other.checks.join(' '), /No amount could be read/);
  assert.deepEqual(made((r) => { r.gallons = null; r.fuel_total = null; r.total = null; }), { empty: true });
  for (const junk of [null, 'sorry', {}, { gallons: -3, total: 'lots' }, { gallons: 5000 }]) assert.deepEqual(fillupFromReading(junk, { sentOn: SENT }), { empty: true });
});

test('a date that is missing, ahead of the day it was sent, or far too old becomes the day it was sent', () => {
  assert.deepEqual([made((r) => { r.date = ''; }).fuel].map((f) => [f.date, f.dated, f.checks.length]), [[SENT, 'sent', 0]]);
  const ahead = made((r) => { r.date = '2026-11-09'; }).fuel;
  assert.deepEqual([ahead.date, ahead.dated], [SENT, 'sent']);
  assert.match(ahead.checks[0], /after the day the picture was sent/);
  const old = made((r) => { r.date = '2016-11-04'; }).fuel;
  assert.deepEqual([old.date, old.dated], [SENT, 'sent']);
  assert.match(old.checks[0], /more than a year before/);
  assert.equal(made((r) => { r.date = '2026-02-31'; }).fuel.dated, 'sent');
  assert.equal(made((r) => { r.date = SENT; }).fuel.dated, 'receipt');
});

test('nothing personal comes through in the station, and only known fields are named as unsure', () => {
  // Put together here so that no address is written out in this folder.
  const mail = 'pat' + '@' + 'example.com';
  const f = made((r) => { r.station = 'SHELL  Store #0457 call 555-201-7788 or ' + mail; r.unsure = ['gallons', 'date', 'gallons', 'the card ending 4411', 7]; }).fuel;
  assert.equal(f.station, 'SHELL call or');
  assert.deepEqual(f.unsure, ['the gallons', 'the date']);
  assert.equal(made((r) => { r.station = 'x'.repeat(200); }).fuel.station.length, 60);
  assert.equal(made((r) => { r.station = null; }).fuel.station, '');
});

test('the station is written the way the owner already writes it', () => {
  assert.equal(tidyStation('COSTCO WHOLESALE', ['Shell', 'Costco']), 'Costco');
  assert.equal(tidyStation('corner gas', ['Corner Gas']), 'Corner Gas');
  assert.equal(tidyStation('SHELL', ['Shell Main St']), 'Shell Main St');
  assert.equal(tidyStation('ARCO AM PM', []), 'Arco AM PM');
  assert.equal(tidyStation('BP', []), 'BP');
  assert.equal(tidyStation('76', ['Shell']), '76');
  assert.equal(tidyStation('Quik Stop', []), 'Quik Stop');
  assert.equal(tidyStation('', ['Costco']), '');
  // "Shell" must not become "Shellfish Shack" or the other way round: whole words only.
  assert.equal(tidyStation('SHELLFISH', ['Shell']), 'Shellfish');
});

// ---------- asking the service ----------

const picture = { data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), type: 'image/jpeg' };

test('a receipt is asked about with its own instruction and its own answer sheet', async () => {
  const body = request([picture], undefined, 'fuel');
  assert.equal(body.system_instruction, FUEL_INSTRUCTION);
  assert.equal(body.response_format.schema, FUEL_SCHEMA);
  assert.equal(body.store, false);
  assert.deepEqual(body.input.map((p) => p.type), ['text', 'image']);
  assert.match(request([picture, picture], undefined, 'fuel').input[0].text, /2 pictures of the one receipt/);
  assert.equal(FUEL_SCHEMA.required.length, Object.keys(FUEL_SCHEMA.properties).length);
  assert.match(FUEL_INSTRUCTION, /Never copy a person's name, a card number/);
  // An invoice is asked about as before.
  assert.equal(request([picture]).system_instruction, INSTRUCTION);
  assert.equal(request([picture]).response_format.schema, SCHEMA);
  const seen = [];
  const out = await read({ pictures: [picture], key: 'made-up-key', kind: 'fuel', send: async (url, options) => { seen.push(options.body); return { ok: true, status: 200, json: async () => ({ status: 'completed', output_text: JSON.stringify(fuelReading()) }) }; } });
  assert.deepEqual(out, fuelReading());
  assert.ok(seen[0].includes('gas station'));
  assert.ok(!seen[0].includes('made-up-key'));
});

// ---------- the robot ----------

const AT = '2026-11-05T08:30:00.000Z';
const NOW = '2026-11-05T08:31:00.000Z';
const FID = 'fabc2345678';
async function library(requests = [{ id: FID, pages: 1 }]) {
  const dir = await mkdtemp(path.join(tmpdir(), 'car-receipt-'));
  await writeFile(path.join(dir, 'car.json'), '{}\n');
  for (const r of requests) {
    await mkdir(path.join(dir, 'inbox', r.id), { recursive: true });
    await writeFile(path.join(dir, 'inbox', r.id + '.json'), serializeRequest({ v: 1, id: r.id, at: AT, day: SENT, by: 'iPhone', pages: r.pages, ...r.extra }));
    for (let n = 1; n <= r.pages; n += 1) await writeFile(path.join(dir, 'inbox', r.id, n + '.jpg'), Buffer.concat([picture.data, Buffer.from([n])]));
  }
  return dir;
}
const there = (file) => stat(file).then(() => true, () => false);
const run = (dir, readIt) => processRequests(dir, { read: readIt, now: () => NOW });

test('a receipt is read into its own request, and no fill-up is made', async (t) => {
  const dir = await library([{ id: FID, pages: 1, extra: { miles: 41300 } }]);
  t.after(() => rm(dir, { recursive: true, force: true }));
  const kinds = [];
  const out = await run(dir, async ({ pictures, kind }) => { kinds.push([kind, pictures.length]); return fuelReading(); });
  assert.deepEqual(out, { read: [FID], failed: [], cleared: [] });
  assert.deepEqual(kinds, [['fuel', 1]]);
  const r = readRequest(await readFile(path.join(dir, `inbox/${FID}.json`), 'utf8'), FID);
  assert.equal(r.read, NOW);
  assert.equal(r.miles, 41300);
  assert.deepEqual(r.reading, { date: '2026-11-04', dated: 'receipt', gallons: 11.842, paid: 4120, station: 'CORNER GAS', agree: true, checks: [], unsure: [] });
  assert.deepEqual(await readdir(path.join(dir, 'pictures', FID)), ['1.jpg']);
  assert.deepEqual(await readdir(path.join(dir, 'inbox')), [FID + '.json']);
  assert.ok(!(await there(path.join(dir, 'fillups.json'))));
  assert.ok(!(await there(path.join(dir, 'visits'))));

  // Read once: the next run does not ask the reader again, and changes nothing.
  const before = await readFile(path.join(dir, `inbox/${FID}.json`), 'utf8');
  assert.deepEqual(await run(dir, async () => { throw new Error('should not be asked'); }), { read: [], failed: [], cleared: [] });
  assert.equal(await readFile(path.join(dir, `inbox/${FID}.json`), 'utf8'), before);
});

test('an invoice and a receipt in one run each go their own way', async (t) => {
  const dir = await library([{ id: FID, pages: 1 }, { id: 'vabc2345678', pages: 1 }]);
  t.after(() => rm(dir, { recursive: true, force: true }));
  const out = await run(dir, async ({ kind }) => (kind === 'fuel' ? fuelReading() : reading()));
  assert.deepEqual(out, { read: [FID, 'vabc2345678'], failed: [], cleared: [] });
  assert.ok(await there(path.join(dir, 'visits/vabc2345678.json')));
  assert.ok(!(await there(path.join(dir, 'inbox/vabc2345678.json'))));
  assert.ok(await there(path.join(dir, `inbox/${FID}.json`)));
  assert.deepEqual((await readdir(path.join(dir, 'pictures'))).sort(), [FID, 'vabc2345678']);
});

test('a receipt that cannot be read says why, and can be sent again', async (t) => {
  const dir = await library();
  t.after(() => rm(dir, { recursive: true, force: true }));
  let out = await run(dir, async () => ({ gallons: null, price_per_gallon: null, fuel_total: null, total: null, other_items: false, station: 'A SHOE SHOP', date: '', unsure: [] }));
  assert.deepEqual(out.failed, [{ id: FID, reason: 'No fuel sale could be found in this picture.' }]);
  let r = readRequest(await readFile(path.join(dir, `inbox/${FID}.json`), 'utf8'), FID);
  assert.equal(r.tries, 1);
  assert.equal(r.reading, undefined);
  assert.ok(await there(path.join(dir, `inbox/${FID}/1.jpg`)));
  assert.ok(!(await there(path.join(dir, 'pictures'))));
  assert.deepEqual(await run(dir, async () => { throw new Error('should not be asked'); }), { read: [], failed: [], cleared: [] });

  const { error, failed, ...again } = r;
  await writeFile(path.join(dir, `inbox/${FID}.json`), serializeRequest({ ...again, asked: NOW }));
  out = await run(dir, async () => { throw new ReadError('The AI service is at its limit for now. Try again in a while.'); });
  r = readRequest(await readFile(path.join(dir, `inbox/${FID}.json`), 'utf8'), FID);
  assert.equal(r.tries, 2);
  await writeFile(path.join(dir, `inbox/${FID}.json`), serializeRequest({ ...again, asked: NOW }));
  out = await run(dir, async () => fuelReading());
  assert.deepEqual(out.read, [FID]);
});

test('a receipt whose fill-up is saved, or was removed, is only tidied up', async (t) => {
  const dir = await library([{ id: 'faaaaaaaaaa', pages: 1 }, { id: 'fbbbbbbbbbb', pages: 1, extra: { read: AT, reading: made().fuel } }]);
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(path.join(dir, 'pictures/fbbbbbbbbbb'), { recursive: true });
  await writeFile(path.join(dir, 'pictures/fbbbbbbbbbb/1.jpg'), picture.data);
  const saved = saveFillup(emptyState(), { id: 'faaaaaaaaaa', date: SENT, miles: 41300, gallons: 11.842, paid: 4120 }, AT);
  await writeFile(path.join(dir, 'fillups.json'), serializeFillups(saved.fillups));
  await writeFile(path.join(dir, 'deleted.json'), serializeDeleted([{ kind: 'fillup', id: 'fbbbbbbbbbb', at: NOW }]));
  const out = await run(dir, async () => { throw new Error('should not be asked'); });
  assert.deepEqual(out, { read: [], failed: [], cleared: ['faaaaaaaaaa', 'fbbbbbbbbbb'] });
  assert.deepEqual(await readdir(path.join(dir, 'inbox')), []);
  assert.deepEqual(await readdir(path.join(dir, 'pictures')), ['faaaaaaaaaa']);
  assert.equal(await readFile(path.join(dir, 'fillups.json'), 'utf8'), serializeFillups(saved.fillups));
});

// ---------- the whole trip, through sync ----------

const T = (n) => `2026-11-05T0${n}:00:00.000Z`;
const page = (n) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, n, n, n]);
const queued = (id = FID, extra = { miles: 41300 }) => ({ id, at: T(1), day: SENT, ...extra, pictures: [page(1).toString('base64')] });
const earlier = () => saveFillup(emptyState(), { id: 'fold2345678', date: '2026-10-25', miles: 41000, gallons: 11.5, paid: 4000, station: 'Corner Gas' }, T(0));

function device(hub, name, state = emptyState()) {
  const client = createClient({ owner: 'someone', repo: 'car-records', token: 'good-key', fetch: hub.fetch });
  const d = {
    state, base: {}, outbox: [], asks: [],
    async sync(now = T(5)) {
      const out = await syncRecords({ client, local: d.state, base: d.base, device: name, now, outbox: d.outbox, asks: d.asks });
      d.state = out.state;
      d.base = out.base;
      d.outbox = d.outbox.filter((q) => !out.sentRequests.includes(q.id));
      d.asks = d.asks.filter((a) => !out.doneAsks.includes(a.id));
      return out;
    },
    waiting: () => Object.values(d.base.inbox || {}).map((x) => x.request),
  };
  return d;
}
const paths = (hub, prefix) => [...hub.files().keys()].filter((p) => p.startsWith(prefix)).sort();

test('the paths of a receipt are told apart from an invoice’s by the id alone', () => {
  assert.equal(requestIdOf(`inbox/${FID}.json`), FID);
  assert.equal(requestIdOf('inbox/vabc2345678.json'), 'vabc2345678');
  assert.equal(requestIdOf('inbox/xabc2345678.json'), null);
  assert.equal(pictureOwner(`pictures/${FID}/1.jpg`), FID);
  assert.equal(sentOwner(`inbox/${FID}/1.jpg`), FID);
  assert.equal(sentOwner('inbox/notes/1.jpg'), null);
  assert.deepEqual([isReceipt(FID), isReceipt('vabc2345678'), isReceipt(undefined)], [true, false, false]);
});

test('a receipt goes up as one change, with the odometer that was typed', async () => {
  const hub = fakeGitHub();
  const phone = device(hub, 'iPhone', earlier());
  await phone.sync();
  phone.outbox.push(queued());
  const before = hub.history().length;
  const out = await phone.sync();
  assert.equal(hub.history().length, before + 1);
  assert.equal(hub.history()[0], 'iPhone: receipt sent to be read');
  assert.deepEqual(paths(hub, 'inbox/'), [`inbox/${FID}.json`, `inbox/${FID}/1.jpg`]);
  assert.deepEqual(readRequest(hub.files().get(`inbox/${FID}.json`), FID), { v: 1, id: FID, at: T(1), day: SENT, by: 'iPhone', pages: 1, miles: 41300 });
  assert.deepEqual(out.sentRequests, [FID]);
  // Sent without an odometer, the request simply has none.
  phone.outbox.push(queued('fnomiles234', {}));
  await phone.sync();
  assert.equal(readRequest(hub.files().get('inbox/fnomiles234.json'), 'fnomiles234').miles, undefined);
});

test('the reading comes back to every device; saving the fill-up keeps the picture and ends the request', async () => {
  const hub = fakeGitHub();
  const phone = device(hub, 'iPhone', earlier());
  const mac = device(hub, 'Mac');
  await phone.sync();
  phone.outbox.push(queued());
  await phone.sync();
  assert.deepEqual(await robotRuns(hub, async ({ kind }) => { assert.equal(kind, 'fuel'); return fuelReading(); }, T(2)), { read: [FID], failed: [], cleared: [] });

  for (const d of [phone, mac]) {
    await d.sync();
    const [r] = d.waiting();
    assert.equal(r.id, FID);
    assert.equal(r.miles, 41300);
    assert.equal(r.reading.paid, 4120);
    assert.deepEqual(Object.keys(d.base.pictures), [`pictures/${FID}/1.jpg`]);
    // Nothing counts until it is checked: no fill-up, and the odometer has not moved.
    assert.deepEqual(d.state.fillups.map((f) => f.id), ['fold2345678']);
  }

  // Checked and saved on the Mac, under the receipt's own id.
  const r = mac.waiting()[0];
  mac.state = saveFillup(mac.state, { id: FID, date: r.reading.date, miles: r.miles, gallons: r.reading.gallons, paid: r.reading.paid, station: tidyStation(r.reading.station, F.stationNames(mac.state)) }, T(6));
  await mac.sync(T(6));
  assert.deepEqual(paths(hub, 'inbox/'), []);
  assert.deepEqual(paths(hub, 'pictures/'), [`pictures/${FID}/1.jpg`]);
  assert.deepEqual(mac.waiting(), []);
  const onGitHub = readFillups(hub.files().get('fillups.json'));
  assert.deepEqual(onGitHub.map((f) => [f.id, f.station, f.miles]), [['fold2345678', 'Corner Gas', 41000], [FID, 'Corner Gas', 41300]]);

  await phone.sync(T(7));
  assert.deepEqual(phone.waiting(), []);
  assert.deepEqual(phone.state.fillups.map((f) => f.id).sort(), [FID, 'fold2345678'].sort());
  assert.deepEqual(Object.keys(phone.base.pictures), [`pictures/${FID}/1.jpg`]);
  assert.equal(F.summary(phone.state, '2026-11-06').last.mpg.toFixed(1), (300 / 11.842).toFixed(1));

  // Removing the fill-up later takes its picture with it.
  phone.state = removeFillup(phone.state, FID, T(8));
  await phone.sync(T(8));
  assert.deepEqual(paths(hub, 'pictures/'), []);
  await mac.sync(T(9));
  assert.deepEqual(mac.state.fillups.map((f) => f.id), ['fold2345678']);
  assert.deepEqual(mac.base.pictures, {});
});

test('throwing a reading away takes the request and its picture, and makes no fill-up', async () => {
  const hub = fakeGitHub();
  const phone = device(hub, 'iPhone', earlier());
  const mac = device(hub, 'Mac');
  phone.outbox.push(queued());
  await phone.sync();
  await robotRuns(hub, async () => fuelReading(), T(2));
  await phone.sync();
  await mac.sync();
  phone.asks.push({ id: FID, what: 'discard' });
  await phone.sync(T(6));
  assert.equal(hub.history()[0], 'iPhone: receipt discarded');
  assert.deepEqual(paths(hub, 'inbox/'), []);
  assert.deepEqual(paths(hub, 'pictures/'), []);
  assert.deepEqual(phone.base.pictures, {});
  await mac.sync(T(7));
  assert.deepEqual(mac.waiting(), []);
  assert.deepEqual(mac.state.fillups.map((f) => f.id), ['fold2345678']);
  assert.deepEqual(readFillups(hub.files().get('fillups.json')).map((f) => f.id), ['fold2345678']);
});

test('a receipt that could not be read can be sent again or thrown away, before it was ever read', async () => {
  const hub = fakeGitHub();
  const phone = device(hub, 'iPhone', earlier());
  phone.outbox.push(queued());
  await phone.sync();
  await robotRuns(hub, async () => { throw new ReadError('The AI service is at its limit for now. Try again in a while.'); }, T(2));
  await phone.sync();
  assert.match(phone.waiting()[0].error, /at its limit/);
  phone.asks.push({ id: FID, what: 'again' });
  await phone.sync(T(6));
  assert.equal(hub.history()[0], 'iPhone: receipt sent to be read again');
  assert.equal(phone.waiting()[0].error, undefined);
  assert.equal(phone.waiting()[0].miles, 41300);
  phone.asks.push({ id: FID, what: 'discard' });
  await phone.sync(T(7));
  assert.deepEqual(paths(hub, 'inbox/'), []);
});

test('a receipt already saved or thrown away is not sent again, and invoices are not disturbed', async () => {
  const hub = fakeGitHub();
  const phone = device(hub, 'iPhone', saveVisit(earlier(), visit('2026-04-11', 40000, 'oil', { id: 'vold2345678' }), T(0)));
  await phone.sync();
  // An invoice and a receipt wait side by side.
  phone.outbox.push({ id: 'vabc2345678', at: T(1), day: SENT, shop: 'Corner Garage', pictures: [page(2).toString('base64')] });
  phone.outbox.push(queued());
  await phone.sync();
  assert.equal(hub.history()[0], 'iPhone: invoice sent to be read, receipt sent to be read');
  await robotRuns(hub, async ({ kind }) => (kind === 'fuel' ? fuelReading() : reading()), T(2));
  await phone.sync();
  assert.deepEqual(phone.waiting().map((r) => r.id), [FID]);
  assert.deepEqual(Object.keys(phone.base.pictures).sort(), [`pictures/${FID}/1.jpg`, 'pictures/vabc2345678/1.jpg']);

  // Saved here; the same receipt still in another device's outbox is not sent a second time.
  phone.state = saveFillup(phone.state, { id: FID, date: SENT, miles: 41300, gallons: 11.842, paid: 4120 }, T(6));
  phone.outbox.push(queued());
  const out = await phone.sync(T(6));
  assert.deepEqual(out.sentRequests, [FID]);
  assert.deepEqual(paths(hub, 'inbox/'), []);
  assert.deepEqual(paths(hub, 'pictures/'), [`pictures/${FID}/1.jpg`, 'pictures/vabc2345678/1.jpg']);
  // The visit read from the invoice is still there to check.
  assert.ok(hub.files().has('visits/vabc2345678.json'));

  phone.state = removeFillup(phone.state, FID, T(7));
  phone.outbox.push(queued());
  await phone.sync(T(7));
  assert.deepEqual(paths(hub, 'inbox/'), []);
  assert.deepEqual(paths(hub, 'pictures/'), ['pictures/vabc2345678/1.jpg']);
});
