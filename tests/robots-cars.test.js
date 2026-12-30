// The robots and more than one car: the reader works through every car's folder, and the daily
// check writes to-dos and asks for the odometer for each car. Made-up cars only.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ITEMS } from '../js/items.js';
import * as F from '../js/sync/files.js';
import * as O from '../js/ops.js';
import { readLedger, LEDGER, TROUBLE_TITLE, alertKey, alertsNow, odometerEmail, isNamedTitle } from '../js/alerts.js';
import { workflowText, coversFolders, readerPaths, setupLinks, FIRST_PATH, FOLDERS_PATH, READER_FILE } from '../js/reader-setup.js';
import { processRequests, carFolders } from '../robots/read-invoice.mjs';
import { dailyCheck, readReply } from '../robots/daily-check.mjs';
import { syncAll, FIRST } from '../js/sync/cars.js';
import { createClient } from '../js/sync/github.js';
import { fakeGitHub } from './fake-github.js';
import { fakeTodo, fakeIssues } from './fake-todo.js';
import { robotRuns, inFolder } from './robot-run.js';
import { reading, fuelReading } from './reading.js';
import { visit, records, car } from './fixtures.js';

const WAGON = 'cwagon23456';
const TRUCK = 'ctruck23456';
const AT = '2026-11-05T08:30:00.000Z';
const NOW = '2026-11-05T08:31:00.000Z';
const picture = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const there = (file) => stat(file).then(() => true, () => false);
const text = (file) => readFile(file, 'utf8');
const of = (root, id) => (id ? path.join(root, 'cars', id) : root);

async function shelf(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'car-cars-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

// ---------- the reader ----------

/** A request waiting in one car's folder, with its pictures. */
async function ask(dir, id, pages = 1) {
  await mkdir(path.join(dir, 'inbox', id), { recursive: true });
  await writeFile(path.join(dir, 'car.json'), '{}\n');
  await writeFile(path.join(dir, 'inbox', id + '.json'), F.serializeRequest({ v: 1, id, at: AT, by: 'iPhone', pages, shop: 'Corner Garage' }));
  for (let n = 1; n <= pages; n += 1) await writeFile(path.join(dir, 'inbox', id, n + '.jpg'), Buffer.concat([picture, Buffer.from([n])]));
}

test('a picture waiting in a car’s folder is read into that car, and the first car’s into the first', async (t) => {
  const root = await shelf(t);
  await ask(root, 'vroot234567');
  await ask(of(root, WAGON), 'vwagon23456', 2);
  await ask(of(root, TRUCK), 'ftruck23456');
  const seen = [];
  const out = await processRequests(root, { now: () => NOW, read: async ({ pictures, kind }) => { seen.push(kind + ' ' + pictures.length); return kind === 'fuel' ? fuelReading() : reading(); } });
  assert.deepEqual(out, { read: ['vroot234567', 'ftruck23456', 'vwagon23456'], failed: [], cleared: [] });      // the first car, then the folders in order
  assert.deepEqual(seen, ['invoice 1', 'fuel 1', 'invoice 2']);

  const made = F.readVisit(await text(path.join(root, 'cars', WAGON, 'visits/vwagon23456.json')), 'vwagon23456');
  assert.equal(made.review, true);
  assert.equal(made.pictures, 2);
  assert.deepEqual(await readdir(path.join(root, 'cars', WAGON, 'pictures/vwagon23456')), ['1.jpg', '2.jpg']);
  assert.deepEqual(await readdir(path.join(root, 'cars', WAGON, 'inbox')), []);

  // Nothing of one car lands in another.
  assert.deepEqual(await readdir(path.join(root, 'visits')), ['vroot234567.json']);
  assert.deepEqual(await readdir(path.join(root, 'pictures')), ['vroot234567']);
  assert.equal(await there(path.join(root, 'cars', TRUCK, 'visits')), false, 'a receipt makes no visit');
  const receipt = F.readRequest(await text(path.join(root, 'cars', TRUCK, 'inbox/ftruck23456.json')), 'ftruck23456');
  assert.equal(receipt.reading.gallons, 11.842);
  assert.deepEqual(await readdir(path.join(root, 'cars', TRUCK, 'pictures/ftruck23456')), ['1.jpg']);
});

test('one car’s picture that cannot be read does not stop the next car’s', async (t) => {
  const root = await shelf(t);
  await ask(of(root, TRUCK), 'vtruck23456');
  await ask(of(root, WAGON), 'vwagon23456');
  await rm(path.join(root, 'cars', TRUCK, 'inbox/vtruck23456/1.jpg'));
  const out = await processRequests(root, { now: () => NOW, read: async () => reading() });
  assert.deepEqual(out.read, ['vwagon23456']);
  assert.deepEqual(out.failed.map((f) => f.id), ['vtruck23456']);
  assert.match(F.readRequest(await text(path.join(root, 'cars', TRUCK, 'inbox/vtruck23456.json')), 'vtruck23456').error, /picture is missing/);
});

test('a car that was removed, and a folder that is no car’s, are left alone', async (t) => {
  const root = await shelf(t);
  await ask(of(root, TRUCK), 'vtruck23456');
  await ask(path.join(root, 'cars', 'notes'), 'vnotes23456');
  await ask(of(root, WAGON), 'vwagon23456');
  await writeFile(path.join(root, 'car.json'), '{}\n');
  await writeFile(path.join(root, 'deleted.json'), F.serializeDeleted([{ kind: 'car', id: TRUCK, at: AT }]));
  assert.deepEqual((await carFolders(root)).map((c) => c.id), [FIRST, WAGON]);
  let asked = 0;
  const out = await processRequests(root, { now: () => NOW, read: async () => { asked += 1; return reading(); } });
  assert.deepEqual(out.read, ['vwagon23456']);
  assert.equal(asked, 1);
  assert.equal(await there(path.join(root, 'cars', TRUCK, 'inbox/vtruck23456/1.jpg')), true);
  assert.equal(await there(path.join(root, 'cars', TRUCK, 'visits')), false);
  assert.equal(await there(path.join(root, 'cars/notes/inbox/vnotes23456.json')), true);
  assert.equal(await there(path.join(root, 'cars/notes/visits')), false);
});

test('records in a later layout stop the reader for every car', async (t) => {
  const root = await shelf(t);
  await ask(of(root, WAGON), 'vwagon23456');
  await writeFile(path.join(root, 'layout.json'), '{ "layout": 2 }\n');
  let asked = 0;
  await assert.rejects(processRequests(root, { read: async () => { asked += 1; return reading(); } }), /newer way/);
  assert.equal(asked, 0);
  assert.equal(await there(path.join(root, 'cars', WAGON, 'inbox/vwagon23456.json')), true);
  assert.equal(await there(path.join(root, 'cars', WAGON, 'visits')), false);
});

test('the reader’s file starts for the first car’s pictures and for a folder’s, and an older file can be told apart', () => {
  const file = workflowText();
  assert.ok(file.includes(`    paths:\n      - '${FIRST_PATH}'\n      - '${FOLDERS_PATH}'\n  workflow_dispatch:\n`));
  assert.equal(coversFolders(file), true);
  const old = file.replace(`      - '${FOLDERS_PATH}'\n`, '');
  assert.equal(coversFolders(old), false);
  // However the line is typed in by hand, as long as it starts in the same column as the line above it.
  const under = (line) => old.replace(`      - '${FIRST_PATH}'\n`, `      - '${FIRST_PATH}'\n${line}\n`);
  for (const line of ['      - cars/*/inbox/*.json', '      - "cars/*/inbox/*.json"', "      -   'cars/*/inbox/*.json'   # the other cars", "      - 'cars/*/inbox/*.json'\r"]) {
    assert.deepEqual(readerPaths(under(line)), { covers: true, crooked: false }, line);
  }
  for (const line of ["      # - 'cars/*/inbox/*.json'", "      - 'cars/inbox/*.json'", "      - 'cars/*/inbox/*.json", '      cars/*/inbox/*.json', "      - 'inbox/*.json'"]) {
    assert.deepEqual(readerPaths(under(line)), { covers: false, crooked: false }, line);
  }
  // Out of line with the one above it: GitHub cannot read the file at all, and the app says so.
  for (const line of ["- 'cars/*/inbox/*.json'", "        - 'cars/*/inbox/*.json'", "    - 'cars/*/inbox/*.json'", "\t- 'cars/*/inbox/*.json'"]) {
    assert.deepEqual(readerPaths(under(line)), { covers: false, crooked: true }, line);
  }
  for (const nothing of ['', null, undefined]) assert.deepEqual(readerPaths(nothing), { covers: false, crooked: false });
  assert.equal(setupLinks({ owner: 'someone', repo: 'car-records', branch: 'main' }).edit, 'https://github.com/someone/car-records/edit/main/' + READER_FILE);
});

// ---------- a device, the pretend repository, and the robots ----------

const T = (n) => `2026-05-0${n}T10:00:00.000Z`;
const first = (visits = [visit('2026-04-11', 41000, 'oil', { id: 'va', updated: T(1) })]) => records(visits, { car: { ...car, rules: {}, updated: T(1) }, fillups: [] });
const other = (name) => O.newCar({ name }, { today: '2026-05-01', now: T(1) });

function device(hub, name, cars) {
  const seen = [];
  const client = createClient({ owner: 'someone', repo: 'car-records', token: 'good-key', fetch: (url, options) => { seen.push(String(url)); return hub.fetch(url, options); } });
  const d = {
    seen,
    cars: Object.fromEntries(Object.entries(cars).map(([id, local]) => [id, { local, base: {}, outbox: [], asks: [] }])),
    async sync(now = T(9)) {
      const out = await syncAll({ client, cars: d.cars, device: name, now });
      for (const id of out.removed) delete d.cars[id];
      for (const [id, r] of Object.entries(out.cars)) {
        const mine = d.cars[id] || { outbox: [], asks: [] };
        d.cars[id] = { local: r.state, base: r.base, outbox: mine.outbox.filter((q) => !r.sentRequests.includes(q.id)), asks: mine.asks.filter((a) => !r.doneAsks.includes(a.id)) };
      }
      return out;
    },
  };
  return d;
}
const rootFiles = (hub) => JSON.stringify([...hub.files()].filter(([p]) => !p.startsWith('cars/')).sort());

test('a sync learns whether the reader’s file starts for a car in a folder, and reads the file once', async () => {
  const hub = fakeGitHub();
  const old = workflowText().replace(`      - '${FOLDERS_PATH}'\n`, '');
  hub.write(READER_FILE, old, 'Add the reader');
  const phone = device(hub, 'iPhone', { [FIRST]: first() });
  // It is looked at with one car too, so that the file can be made ready before a second car is added.
  const knows = (await phone.sync()).cars[FIRST].base.readerFolders;
  assert.deepEqual([knows.covers, knows.crooked], [false, false]);
  assert.equal(phone.cars[FIRST].base.reader, true);

  phone.cars[WAGON] = { local: other('Wagon'), base: {}, outbox: [], asks: [] };

  phone.seen.length = 0;
  assert.deepEqual((await phone.sync()).cars[FIRST].base.readerFolders, knows);
  assert.equal(phone.seen.filter((url) => url.includes('/git/blobs/' + knows.sha)).length, 0, 'the file is not fetched again while it is the same');

  hub.write(READER_FILE, old.replace(`      - '${FIRST_PATH}'\n`, `      - '${FIRST_PATH}'\n  - '${FOLDERS_PATH}'\n`), 'The line, added out of place');
  const crooked = (await phone.sync()).cars[FIRST].base.readerFolders;
  assert.deepEqual([crooked.covers, crooked.crooked], [false, true]);

  hub.write(READER_FILE, workflowText(), 'Let the reader start for every car');
  const ready = (await phone.sync()).cars[FIRST].base.readerFolders;
  assert.deepEqual([ready.covers, ready.crooked], [true, false]);

  hub.write(READER_FILE, null, 'Remove the reader');
  const gone = (await phone.sync()).cars[FIRST].base;
  assert.equal(gone.readerFolders, null);
  assert.equal(gone.reader, false);
});

test('from the phone to the reader and back: an invoice for the second car becomes that car’s visit to check', async () => {
  const hub = fakeGitHub();
  hub.write(READER_FILE, workflowText(), 'Add the reader');
  const phone = device(hub, 'iPhone', { [FIRST]: first(), [WAGON]: other('Wagon') });
  await phone.sync();
  const before = rootFiles(hub);
  phone.cars[WAGON].outbox.push({ id: 'vabc2345678', at: T(4), day: '2026-05-04', shop: 'Corner Garage', pictures: [picture.toString('base64')] });
  await phone.sync();
  assert.ok(hub.files().has('cars/cwagon23456/inbox/vabc2345678.json'));

  assert.deepEqual(await robotRuns(hub, async () => reading(), NOW), { read: ['vabc2345678'], failed: [], cleared: [] });
  assert.equal(rootFiles(hub), before, 'nothing of the first car changed');
  assert.deepEqual([...hub.files().keys()].filter((p) => p.startsWith('cars/cwagon23456/') && !p.endsWith('car.json') && !p.endsWith('readings.json') && !p.endsWith('deleted.json')).sort(),
    ['cars/cwagon23456/pictures/vabc2345678/1.jpg', 'cars/cwagon23456/visits/vabc2345678.json']);

  await phone.sync();
  assert.deepEqual(phone.cars[WAGON].local.visits.map((v) => [v.id, v.review]), [['vabc2345678', true]]);
  assert.deepEqual(phone.cars[FIRST].local.visits.map((v) => v.id), ['va']);
  assert.deepEqual(Object.keys(phone.cars[WAGON].base.pictures), ['pictures/vabc2345678/1.jpg']);
});

// ---------- the daily check ----------

const OWNER = 'someone';
const SITE = 'https://someone.github.io/car-maintenance/';

async function put(dir, state) {
  await mkdir(path.join(dir, 'visits'), { recursive: true });
  await writeFile(path.join(dir, 'car.json'), F.serializeCar(state.car, state.itemNotes));
  for (const v of state.visits) await writeFile(path.join(dir, 'visits', v.id + '.json'), F.serializeVisit(v));
  await writeFile(path.join(dir, 'readings.json'), F.serializeReadings(state.readings));
  await writeFile(path.join(dir, 'deleted.json'), F.serializeDeleted(state.deleted));
}
/** A folder of records: `cars` is { id: state }, with '' for the first car. */
async function garage(cars, t) {
  const root = await shelf(t);
  for (const [id, state] of Object.entries(cars)) await put(of(root, id), state);
  return root;
}
const ledgerOf = async (root, id = FIRST) => readLedger(await text(path.join(of(root, id), LEDGER)));

/** A car where only oil can raise an alert: done Jan 10, 2026 at 40,000 mi, so due Jan 10, 2027. */
function oilCar(name, readings = []) {
  const state = records([visit('2025-01-10', 35000, ['oil'], { id: 'va1' }), visit('2026-01-10', 40000, ['oil'], { id: 'va2' })], { readings });
  for (const item of ITEMS) if (item.rule && item.id !== 'oil') state.car.rules[item.id] = { off: true };
  state.car.name = name;
  state.car.updated = '2026-01-01T00:00:00.000Z';
  return state;
}
const typed = (date, miles) => ({ id: 'r' + date.replace(/-/g, ''), date, miles, from: 'app', at: date + 'T12:00:00.000Z' });
/** The same car with the odometer typed in each month, so that the email is not owed as well. */
const driven = (name) => oilCar(name, [typed('2026-10-15', 43800), typed('2026-11-15', 44200), typed('2026-12-10', 44400)]);
/** The same car with only oil switched off too: nothing is ever due, so only the email can be owed. */
const quiet = (name) => { const state = oilCar(name); state.car.rules.oil = { off: true }; return state; };

const run = (dir, today, todo, issues) => dailyCheck({ dir, today, now: today + 'T11:17:00.000Z', todo, issues, owner: OWNER, site: SITE });

test('a key is the first car’s own as it always was, and another car’s ends in its id', () => {
  assert.equal(alertKey('oil', '20260110', 'soon'), 'oil-20260110-soon');
  assert.equal(alertKey('oil', '20260110', 'due', ''), 'oil-20260110-due');
  assert.equal(alertKey('oil', '20260110', 'soon', WAGON), 'oil-20260110-soon-cwagon23456');
  const state = driven('CX-5');
  const [plain] = alertsNow(state, '2026-12-20');
  assert.deepEqual([plain.key, plain.car, plain.title], ['oil-20260110-soon', '', 'Car: Oil and filter, due Jan 10']);
  assert.match(plain.note, /log it in the Car app\. Ticking this off does not log it\.$/);
  const [named] = alertsNow(state, '2026-12-20', { car: WAGON, name: 'Wagon' });
  assert.deepEqual([named.key, named.car, named.title], ['oil-20260110-soon-cwagon23456', WAGON, 'Car: Wagon · Oil and filter, due Jan 10']);
  assert.match(named.note, /log it in the Car app, under Wagon\. Ticking this off does not log it\.$/);
  assert.equal(alertsNow(state, '2027-01-11', { name: 'CX-5' })[0].title, 'Car: CX-5 · Oil and filter, due now');
});

test('with two cars, each car’s to-do carries its name and an id of its own, in one change to ToDo’s file', async (t) => {
  const root = await garage({ [FIRST]: driven('CX-5'), [WAGON]: driven('Wagon') }, t);
  const todo = fakeTodo();
  const issues = fakeIssues();
  const out = await run(root, '2026-12-20', todo, issues);
  assert.deepEqual(out.written, ['Car: CX-5 · Oil and filter, due Jan 10', 'Car: Wagon · Oil and filter, due Jan 10']);
  assert.deepEqual(out.cars.map((c) => [c.id, c.name, c.written.length]), [[FIRST, 'CX-5', 1], [WAGON, 'Wagon', 1]]);
  assert.deepEqual(todo.tasks().map((x) => [x.id, x.title]), [
    ['car-oil-20260110-soon', 'Car: CX-5 · Oil and filter, due Jan 10'],
    ['car-oil-20260110-soon-cwagon23456', 'Car: Wagon · Oil and filter, due Jan 10'],
  ]);
  assert.deepEqual(todo.writes, ['Car: 2 to-dos added']);
  assert.match(todo.tasks()[1].description, /under Wagon\./);

  // Each car keeps its own file, beside its other files.
  const mine = await ledgerOf(root);
  const wagon = await ledgerOf(root, WAGON);
  assert.deepEqual(mine.todos.map((x) => x.key), ['oil-20260110-soon']);
  assert.deepEqual(wagon.todos.map((x) => [x.key, x.title]), [['oil-20260110-soon-cwagon23456', 'Car: Wagon · Oil and filter, due Jan 10']]);
  assert.deepEqual([mine.checked, wagon.checked], ['2026-12-20', '2026-12-20']);
  assert.deepEqual(Object.keys(JSON.parse(await text(path.join(root, 'cars', WAGON, LEDGER))).todos[0]).sort(), ['date', 'item', 'key', 'kind', 'title', 'written']);

  const reads = todo.reads;
  assert.deepEqual((await run(root, '2026-12-21', todo, issues)).written, []);
  assert.equal(todo.reads, reads, 'ToDo’s repository is not looked at when no car owes anything new');
  assert.equal(todo.tasks().length, 2);
  assert.equal(issues.list.length, 0);
});

test('a second car added later does not have the first car’s to-do written again', async (t) => {
  const root = await garage({ [FIRST]: driven('CX-5') }, t);
  const todo = fakeTodo();
  const issues = fakeIssues();
  assert.deepEqual((await run(root, '2026-12-20', todo, issues)).written, ['Car: Oil and filter, due Jan 10'], 'one car: named as it always was');
  await put(of(root, WAGON), driven('Wagon'));
  assert.deepEqual((await run(root, '2026-12-21', todo, issues)).written, ['Car: Wagon · Oil and filter, due Jan 10']);
  assert.deepEqual(todo.tasks().map((x) => x.id), ['car-oil-20260110-soon', 'car-oil-20260110-soon-cwagon23456']);
  assert.equal(todo.tasks()[0].title, 'Car: Oil and filter, due Jan 10', 'a to-do that is there is never touched');
});

test('a car’s “due now” waits while its own earlier to-do is open, whichever car it is', async (t) => {
  const root = await garage({ [FIRST]: driven('CX-5'), [WAGON]: driven('Wagon') }, t);
  const todo = fakeTodo();
  const issues = fakeIssues();
  await run(root, '2026-12-20', todo, issues);
  assert.deepEqual((await run(root, '2027-01-11', todo, issues)).written, []);
  todo.complete('car-oil-20260110-soon-cwagon23456');
  assert.deepEqual((await run(root, '2027-01-12', todo, issues)).written, ['Car: Wagon · Oil and filter, due now']);
  assert.deepEqual(todo.tasks().map((x) => x.id), ['car-oil-20260110-due-cwagon23456', 'car-oil-20260110-soon'].sort());
});

test('a removed car and a car with nothing in it get no to-dos', async (t) => {
  const state = driven('CX-5');
  state.deleted = [{ kind: 'car', id: TRUCK, at: AT }];
  const root = await garage({ [FIRST]: state, [TRUCK]: driven('Truck'), [WAGON]: other('Wagon') }, t);
  const todo = fakeTodo();
  const out = await run(root, '2026-12-20', todo, fakeIssues());
  assert.deepEqual(out.written, ['Car: CX-5 · Oil and filter, due Jan 10']);
  assert.deepEqual(out.cars.map((c) => c.id), [FIRST, WAGON]);
  assert.equal(await there(path.join(root, 'cars', TRUCK, LEDGER)), false, 'nothing is written into a removed car’s folder');
  assert.deepEqual((await ledgerOf(root, WAGON)).todos, []);
  assert.equal((await ledgerOf(root, WAGON)).checked, '2026-12-20');
  assert.match(await text(path.join(root, 'deleted.json')), /ctruck23456/, 'the line that removed the car is kept');
});

test('each car is asked for its odometer in an email of its own, and a reply goes to the car it was about', async (t) => {
  const root = await garage({ [FIRST]: quiet('CX-5'), [WAGON]: quiet('Wagon') }, t);
  const todo = fakeTodo();
  const issues = fakeIssues();
  const out = await run(root, '2026-03-01', todo, issues);
  assert.equal(out.asked, '2026-03');
  assert.deepEqual(out.cars.map((c) => c.asked), ['2026-03', '2026-03']);
  assert.deepEqual(issues.list.map((i) => i.title), ['Car: odometer check for CX-5, March 2026', 'Car: odometer check for Wagon, March 2026']);
  assert.ok(issues.list.every((i) => i.title.startsWith('Car: odometer')), 'the check’s own file only lets a reply through under a title that starts so');
  assert.match(issues.list[1].body, /^@someone No odometer reading was typed into the Car app for Wagon in February\./);
  assert.match(issues.list[1].body, /What does the odometer of Wagon read today\?/);
  assert.match(issues.list[1].body, /Open the app, change to Wagon, and tap the big number: https:/);
  assert.match(issues.list[1].body, /The last reading the app has for Wagon is 40,000 mi on Jan 10, 2026\./);
  assert.deepEqual((await ledgerOf(root)).asked, { '2026-03': { on: '2026-03-01', issue: 1 } });
  assert.deepEqual((await ledgerOf(root, WAGON)).asked, { '2026-03': { on: '2026-03-01', issue: 2 } });
  assert.equal((await run(root, '2026-03-02', todo, issues)).asked, null);
  assert.equal(issues.list.length, 2);

  const firstBefore = await text(path.join(root, 'readings.json'));
  const commits = [];
  const reply = (issue, miles) => readReply({
    dir: root, text: miles, commentId: '77', issue, title: issues.list[Number(issue) - 1].title, today: '2026-03-02', now: '2026-03-02T15:00:00.000Z', issues, commit: async (message) => { commits.push(message); },
  });
  const wagon = await reply('2', '40,612');        // GitHub hands the issue's number over as text
  assert.equal(wagon.saved, true);
  assert.match(wagon.answer, /^Saved for Wagon: 40,612 mi on Mar 2, 2026\./);
  assert.deepEqual(F.readReadings(await text(path.join(root, 'cars', WAGON, 'readings.json'))).map((r) => [r.miles, r.from]), [[40612, 'email']]);
  assert.equal(await text(path.join(root, 'readings.json')), firstBefore, 'the first car’s readings are as they were');
  assert.deepEqual([issues.list[0].open, issues.list[1].open], [true, false]);

  const mine = await reply('1', '40300');
  assert.match(mine.answer, /^Saved for CX-5: 40,300 mi/);
  assert.deepEqual(F.readReadings(await text(path.join(root, 'readings.json'))).map((r) => r.miles), [40300]);
  assert.deepEqual(F.readReadings(await text(path.join(root, 'cars', WAGON, 'readings.json'))).map((r) => r.miles), [40612]);
  assert.deepEqual(commits, ['Car check: an odometer reading from a reply (Wagon)', 'Car check: an odometer reading from a reply (CX-5)']);
});

test('a reply about a car that is no longer there saves nothing, and never lands in another car', async (t) => {
  const root = await garage({ [FIRST]: quiet('CX-5'), [WAGON]: quiet('Wagon') }, t);
  const issues = fakeIssues();
  await run(root, '2026-03-01', fakeTodo(), issues);
  // The wagon is removed: its folder goes, and the first car's records say so.
  await rm(path.join(root, 'cars'), { recursive: true });
  await writeFile(path.join(root, 'deleted.json'), F.serializeDeleted([{ kind: 'car', id: WAGON, at: AT }]));
  const before = await text(path.join(root, 'readings.json'));
  const out = await readReply({
    dir: root, text: '40612', commentId: '77', issue: '2', title: issues.list[1].title, today: '2026-03-02', now: '2026-03-02T15:00:00.000Z', issues,
    commit: async () => { throw new Error('nothing should be saved'); },
  });
  assert.equal(out.saved, false);
  assert.match(out.answer, /could not be matched to a car in your records, so nothing was saved/);
  assert.equal(await text(path.join(root, 'readings.json')), before);
  assert.deepEqual(issues.removed, ['77'], 'the reply itself is still taken away');
  assert.equal(isNamedTitle(issues.list[1].title), true);
  assert.equal(isNamedTitle('Car: odometer check, March 2026'), false);
  assert.equal(isNamedTitle(odometerEmail({ owner: OWNER, site: SITE, owed: { month: '2026-03', before: '2026-02-01', last: null }, test: true }).title), false);
});

test('two cars with the same name are still asked separately', async (t) => {
  const root = await garage({ [FIRST]: quiet('Wagon'), [WAGON]: quiet('Wagon') }, t);
  const issues = fakeIssues();
  await run(root, '2026-03-01', fakeTodo(), issues);
  assert.deepEqual(issues.list.map((i) => i.title), ['Car: odometer check for Wagon, March 2026', 'Car: odometer check for Wagon, March 2026']);
  assert.deepEqual([(await ledgerOf(root)).asked['2026-03'].issue, (await ledgerOf(root, WAGON)).asked['2026-03'].issue], [1, 2]);
});

test('a name never mentions anyone in the email', async (t) => {
  const root = await garage({ [FIRST]: quiet('CX-5'), [WAGON]: quiet('@nobody wagon') }, t);
  const issues = fakeIssues();
  await run(root, '2026-03-01', fakeTodo(), issues);
  assert.equal(issues.list[1].title, 'Car: odometer check for nobody wagon, March 2026');
  assert.equal((issues.list[1].body.match(/@/g) || []).length, 1, 'only the owner is mentioned');
});

test('when no to-do can be written, the owner is told once for every car, and once more when they get through', async (t) => {
  const root = await garage({ [FIRST]: driven('CX-5'), [WAGON]: driven('Wagon') }, t);
  const issues = fakeIssues();
  const out = await run(root, '2026-12-20', null, issues);
  assert.match(out.trouble, /^The key for ToDo’s repository is missing\./);
  assert.deepEqual(out.cars.map((c) => !!c.trouble), [true, true]);
  assert.deepEqual(issues.list.map((i) => i.title), [TROUBLE_TITLE]);
  assert.deepEqual([(await ledgerOf(root)).failing.issue, (await ledgerOf(root, WAGON)).failing.issue], [1, 1]);

  await run(root, '2026-12-21', null, issues);
  assert.equal(issues.list.length, 1);
  assert.deepEqual(issues.list[0].comments, []);
  assert.deepEqual([(await ledgerOf(root)).failing.checks, (await ledgerOf(root, WAGON)).failing.checks], [2, 2]);

  const todo = fakeTodo();
  assert.equal((await run(root, '2026-12-22', todo, issues)).written.length, 2);
  assert.deepEqual(issues.list[0].comments, ['Car to-dos are being written again.']);
  assert.equal(issues.list[0].open, false);
  assert.deepEqual([(await ledgerOf(root)).failing, (await ledgerOf(root, WAGON)).failing], [null, null]);
});

test('a car whose records cannot be read holds up only its own to-dos', async (t) => {
  const root = await garage({ [FIRST]: driven('CX-5'), [WAGON]: driven('Wagon') }, t);
  const broken = path.join(root, 'cars', WAGON, 'visits/va2.json');
  const whole = await text(broken);
  await writeFile(broken, '{ not a visit');
  const todo = fakeTodo();
  const issues = fakeIssues();

  const out = await run(root, '2026-12-20', todo, issues);
  assert.deepEqual(out.written, ['Car: CX-5 · Oil and filter, due Jan 10']);
  assert.match(out.trouble, /^Wagon: A file in the records could not be read \(cars\/cwagon23456\/visits\/va2\.json\)/);
  assert.equal(issues.list.length, 1);
  assert.match(issues.list[0].body, /Wagon: A file in the records could not be read/);
  assert.equal((await ledgerOf(root)).failing, null);
  assert.equal((await ledgerOf(root, WAGON)).failing.issue, 1);

  // Meanwhile the first car's to-dos stop getting through as well: said in the same place.
  todo.complete('car-oil-20260110-soon');
  const both = await run(root, '2027-01-11', null, issues);
  assert.match(both.trouble, /key for ToDo’s repository is missing[\s\S]*Wagon: A file in the records/);
  assert.equal(issues.list.length, 1);
  assert.equal(issues.list[0].comments.length, 1);
  assert.match(issues.list[0].comments[0], /^The key for ToDo’s repository is missing/);
  assert.equal((await ledgerOf(root)).failing.issue, 1);

  // One of the two is put right: the note stays open for the other.
  await writeFile(broken, whole);
  await run(root, '2027-01-12', null, issues);
  assert.equal(issues.list[0].open, true);
  assert.equal(issues.list[0].comments.length, 1);

  const done = await run(root, '2027-01-13', todo, issues);
  assert.deepEqual(done.written, ['Car: CX-5 · Oil and filter, due now', 'Car: Wagon · Oil and filter, due now']);
  assert.equal(done.trouble, null);
  assert.deepEqual(issues.list[0].comments.slice(1), ['Car to-dos are being written again.']);
  assert.equal(issues.list[0].open, false);
});

test('from the check to the phone: each car’s screen is given that car’s own notes', async () => {
  const hub = fakeGitHub();
  const phone = device(hub, 'iPhone', { [FIRST]: driven('CX-5'), [WAGON]: driven('Wagon') });
  phone.cars[FIRST].local.fillups = [];
  phone.cars[WAGON].local.fillups = [];
  await phone.sync('2026-12-19T10:00:00.000Z');
  const todo = fakeTodo();
  const out = await inFolder(hub, 'Car check', (dir) => run(dir, '2026-12-20', todo, fakeIssues()));
  assert.equal(out.written.length, 2);
  assert.ok(hub.files().has('alerts.json') && hub.files().has('cars/cwagon23456/alerts.json'));
  await phone.sync('2026-12-20T12:00:00.000Z');
  assert.deepEqual(phone.cars[FIRST].base.alerts.data.todos.map((x) => x.title), ['Car: CX-5 · Oil and filter, due Jan 10']);
  assert.deepEqual(phone.cars[WAGON].base.alerts.data.todos.map((x) => x.title), ['Car: Wagon · Oil and filter, due Jan 10']);
  assert.equal(phone.cars[WAGON].base.alerts.data.checked, '2026-12-20');
  // And the check's own file is never sent back or removed by a sync.
  await phone.sync('2026-12-20T13:00:00.000Z');
  assert.ok(hub.files().has('cars/cwagon23456/alerts.json'));
});
