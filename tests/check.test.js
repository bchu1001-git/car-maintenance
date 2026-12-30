// The daily check, run as GitHub would run it, against a folder of made-up records, a stand-in for
// ToDo's repository and a stand-in for GitHub's issues.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ITEMS } from '../js/items.js';
import { serializeCar, serializeVisit, serializeReadings, serializeDeleted, readReadings } from '../js/sync/files.js';
import { readLedger, Trouble, LEDGER, TROUBLE_TITLE } from '../js/alerts.js';
import { dailyCheck, readReply, testTodo, testEmail, loadRecords, todoClient, issuesClient } from '../robots/daily-check.mjs';
import { visit, records } from './fixtures.js';
import { fakeTodo, fakeIssues, todoFile } from './fake-todo.js';

const OWNER = 'someone';
const SITE = 'https://someone.github.io/car-maintenance/';

async function folder(state, t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'car-check-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await put(dir, state);
  return dir;
}
async function put(dir, state) {
  await mkdir(path.join(dir, 'visits'), { recursive: true });
  await writeFile(path.join(dir, 'car.json'), serializeCar(state.car, state.itemNotes));
  for (const v of state.visits) await writeFile(path.join(dir, 'visits', v.id + '.json'), serializeVisit(v));
  await writeFile(path.join(dir, 'readings.json'), serializeReadings(state.readings));
  await writeFile(path.join(dir, 'deleted.json'), serializeDeleted(state.deleted));
}
const ledgerIn = async (dir) => readLedger(await readFile(path.join(dir, LEDGER), 'utf8'));

/** Records where only oil can raise an alert: done Jan 10, 2026 at 40,000 mi, so due Jan 10, 2027. */
function oilCar(extra = [], readings = []) {
  const state = records([visit('2025-01-10', 35000, ['oil'], { id: 'va1' }), visit('2026-01-10', 40000, ['oil'], { id: 'va2' }), ...extra], { readings });
  for (const item of ITEMS) if (item.rule && item.id !== 'oil') state.car.rules[item.id] = { off: true };
  state.car.updated = '2026-01-01T00:00:00.000Z';
  return state;
}

/** The same car with the odometer typed in each month, so that the email is not owed as well. */
const reading = (date, miles) => ({ id: 'r' + date.replace(/-/g, ''), date, miles, from: 'app', at: date + 'T12:00:00.000Z' });
const driven = (extra = []) => oilCar(extra, [reading('2026-10-15', 43800), reading('2026-11-15', 44200), reading('2026-12-10', 44400)]);

const run = (dir, today, todo, issues) => dailyCheck({ dir, today, now: today + 'T11:17:00.000Z', todo, issues, owner: OWNER, site: SITE });

test('a to-do is written when the item comes inside its lead time, and only once', async (t) => {
  const dir = await folder(driven(), t);
  const todo = fakeTodo();
  const issues = fakeIssues();
  assert.deepEqual((await run(dir, '2026-11-30', todo, issues)).written, []);
  assert.equal(todo.reads, 0, 'ToDo’s repository is not even looked at when nothing is owed');

  const out = await run(dir, '2026-12-20', todo, issues);
  assert.deepEqual(out.written, ['Car: Oil and filter, due Jan 10']);
  const [task] = todo.tasks();
  assert.deepEqual([task.id, task.date, task.reminder, task.projectId], ['car-oil-20260110-soon', '2027-01-10', '2026-12-21T09:00', 'home']);
  assert.deepEqual(todo.writes, ['Car: 1 to-do added']);

  const ledger = await ledgerIn(dir);
  assert.equal(ledger.checked, '2026-12-20');
  assert.deepEqual(ledger.todos, [{ key: 'oil-20260110-soon', item: 'oil', kind: 'soon', title: 'Car: Oil and filter, due Jan 10', date: '2027-01-10', written: '2026-12-20' }]);

  assert.deepEqual((await run(dir, '2026-12-21', todo, issues)).written, []);
  assert.equal(todo.tasks().length, 1);
  assert.equal(todo.reads, 1, 'and once it is on record, ToDo’s repository is left alone');
  assert.deepEqual(issues.list, []);
});

test('when the day comes, a second to-do is written only if the first is no longer open', async (t) => {
  const dir = await folder(driven(), t);
  const todo = fakeTodo();
  const issues = fakeIssues();
  await run(dir, '2026-12-20', todo, issues);
  assert.deepEqual((await run(dir, '2027-01-12', todo, issues)).written, [], 'the open one already carries the day');
  todo.complete('car-oil-20260110-soon');
  assert.deepEqual((await run(dir, '2027-01-13', todo, issues)).written, ['Car: Oil and filter, due now']);
  assert.deepEqual(todo.tasks().map((x) => [x.id, x.date, x.reminder]), [['car-oil-20260110-due', '2027-01-10', '2027-01-14T09:00']]);
  todo.complete('car-oil-20260110-due');
  assert.deepEqual((await run(dir, '2027-01-14', todo, issues)).written, [], 'two for one count, and no more');
  assert.equal(todo.tasks().length, 0);
});

test('logging the service ends it: nothing more is written until the next count runs down', async (t) => {
  const dir = await folder(driven(), t);
  const todo = fakeTodo();
  await run(dir, '2026-12-20', todo, fakeIssues());
  await put(dir, driven([visit('2027-01-05', 44800, ['oil'], { id: 'va3' })]));
  assert.deepEqual((await run(dir, '2027-01-12', todo, fakeIssues())).written, []);
  assert.deepEqual((await run(dir, '2027-12-20', todo, fakeIssues())).written, ['Car: Oil and filter, due Jan 5']);
});

test('a to-do that is already in ToDo’s file is put on record and not written again', async (t) => {
  const dir = await folder(driven(), t);
  const todo = fakeTodo();
  await run(dir, '2026-12-20', todo, fakeIssues());
  await rm(path.join(dir, LEDGER));                               // as if the record of it never reached the repository
  const out = await run(dir, '2026-12-21', todo, fakeIssues());
  assert.deepEqual(out.written, []);
  assert.equal(todo.tasks().length, 1);
  assert.equal((await ledgerIn(dir)).todos.length, 1);
});

test('when ToDo syncs at the same moment, the check looks again and still writes once', async (t) => {
  const dir = await folder(driven(), t);
  const todo = fakeTodo();
  todo.busy = 2;
  assert.equal((await run(dir, '2026-12-20', todo, fakeIssues())).written.length, 1);
  assert.equal(todo.tasks().length, 1);
  assert.equal(todo.reads, 3);
});

test('a reading nobody has checked is ignored, like everywhere else', async (t) => {
  const dir = await folder(driven([visit('2026-12-15', 44700, ['oil'], { id: 'va9', review: true })]), t);
  const todo = fakeTodo();
  assert.deepEqual((await run(dir, '2026-12-20', todo, fakeIssues())).written, ['Car: Oil and filter, due Jan 10']);
});

test('trouble that will not mend by itself is told to the owner once, and closed when it is over', async (t) => {
  const dir = await folder(driven(), t);
  const issues = fakeIssues();
  const first = await run(dir, '2026-12-20', null, issues);                       // no key was saved
  assert.match(first.trouble, /TODO_KEY/);
  assert.equal(issues.list.length, 1);
  assert.equal(issues.list[0].title, TROUBLE_TITLE);
  assert.match(issues.list[0].body, /^@someone /);
  await run(dir, '2026-12-21', null, issues);
  assert.equal(issues.list.length, 1, 'told once, not every morning');
  assert.deepEqual([(await ledgerIn(dir)).failing.checks, (await ledgerIn(dir)).failing.since], [2, '2026-12-20']);

  const todo = fakeTodo();
  assert.equal((await run(dir, '2026-12-22', todo, issues)).written.length, 1, 'nothing was lost meanwhile');
  assert.deepEqual([issues.list[0].open, issues.list[0].comments], [false, ['Car to-dos are being written again.']]);
  assert.equal((await ledgerIn(dir)).failing, null);
});

test('a passing fault is only told when it is still there the next morning', async (t) => {
  const dir = await folder(driven(), t);
  const todo = fakeTodo();
  const issues = fakeIssues();
  todo.fail = new Trouble('ToDo’s repository could not be reached.');
  await run(dir, '2026-12-20', todo, issues);
  assert.equal(issues.list.length, 0);
  await run(dir, '2026-12-21', todo, issues);
  assert.equal(issues.list.length, 1);
  todo.fail = null;
  await run(dir, '2026-12-22', todo, issues);
  assert.equal(issues.list[0].open, false);
  assert.equal(todo.tasks().length, 1);
});

test('ToDo’s file in a shape this does not know stops the to-dos and leaves the file alone', async (t) => {
  const dir = await folder(driven(), t);
  const changed = JSON.stringify({ ...JSON.parse(todoFile()), format: 2 });
  const todo = fakeTodo(changed);
  const issues = fakeIssues();
  assert.match((await run(dir, '2026-12-20', todo, issues)).trouble, /newer format/);
  assert.equal(todo.text, changed);
  assert.equal(issues.list.length, 1);
  const none = fakeTodo(null);
  assert.match((await run(dir, '2026-12-21', none, fakeIssues())).trouble, /no state\.json yet/);
});

test('a record that cannot be read stops the to-dos and the email, because what is due would be a guess', async (t) => {
  const dir = await folder(driven(), t);
  await writeFile(path.join(dir, 'visits', 'va2.json'), '{ not a visit');
  const todo = fakeTodo();
  const issues = fakeIssues();
  const out = await run(dir, '2027-03-01', todo, issues);
  assert.match(out.trouble, /visits\/va2\.json/);
  assert.equal(todo.reads, 0);
  assert.equal(out.asked, null);
  assert.deepEqual(issues.list.map((i) => i.title), [TROUBLE_TITLE]);
});

test('an empty repository is left alone', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'car-check-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const todo = fakeTodo();
  const out = await run(dir, '2026-12-31', todo, fakeIssues());
  assert.match(out.skipped, /no records/);
  assert.equal(todo.reads, 0);
  assert.equal((await ledgerIn(dir)).checked, '2026-12-31');
});

test('the odometer email goes out once, early in a month that follows one with nothing typed', async (t) => {
  const state = oilCar();
  state.car.rules.oil = { off: true };
  const dir = await folder(state, t);
  const issues = fakeIssues();
  const todo = fakeTodo();
  assert.equal((await run(dir, '2026-03-01', todo, issues)).asked, '2026-03');
  assert.equal(issues.list.length, 1);
  assert.equal(issues.list[0].title, 'Car: odometer check, March 2026');
  assert.match(issues.list[0].body, /typed into the Car app in February/);
  assert.match(issues.list[0].body, /The last reading the app has is 40,000 mi on Jan 10, 2026\./);
  assert.equal((await run(dir, '2026-03-02', todo, issues)).asked, null);
  assert.equal(issues.list.length, 1);
  assert.deepEqual((await ledgerIn(dir)).asked, { '2026-03': { on: '2026-03-01', issue: 1 } });
  assert.equal((await run(dir, '2026-04-01', todo, issues)).asked, '2026-04');
  assert.equal(todo.reads, 0);
});

test('an email that was sent but never put on record is not sent a second time', async (t) => {
  const state = oilCar();
  state.car.rules.oil = { off: true };
  const dir = await folder(state, t);
  const issues = fakeIssues();
  await run(dir, '2026-03-01', null, issues);
  await rm(path.join(dir, LEDGER));
  await run(dir, '2026-03-02', null, issues);
  assert.equal(issues.list.length, 1);
  assert.equal((await ledgerIn(dir)).asked['2026-03'].issue, 1);
});

// ---------- replies ----------

const reply = (dir, issues, text, over = {}) => {
  const commits = [];
  return readReply({
    dir, text, commentId: '77', issue: 1, title: 'Car: odometer check, March 2026', today: '2026-03-02', now: '2026-03-02T15:00:00.000Z', issues,
    commit: async (message) => { commits.push(message); }, ...over,
  }).then((out) => ({ ...out, commits }));
};

test('a reply with the number is saved as a reading, answered, closed, and then removed', async (t) => {
  const dir = await folder(oilCar(), t);
  const issues = fakeIssues();
  await issues.open({ title: 'Car: odometer check, March 2026', body: '' });
  const out = await reply(dir, issues, '40,612\n\nSent from a phone\n> quoted text');
  assert.deepEqual([out.miles, out.saved, out.commits.length], [40612, true, 1]);
  const saved = readReadings(await readFile(path.join(dir, 'readings.json'), 'utf8'));
  assert.deepEqual(saved.map((r) => [r.date, r.miles, r.from]), [['2026-03-02', 40612, 'email']]);
  assert.deepEqual(issues.list[0].comments, ['Saved: 40,612 mi on Mar 2, 2026. The app shows it the next time it syncs.']);
  assert.equal(issues.list[0].open, false);
  assert.deepEqual(issues.removed, ['77'], 'only the number is kept, never the rest of the email');
  assert.equal((await loadRecords(dir)).state.readings.length, 1);
});

test('a reply that is not a plain number, or not a believable one, saves nothing and says why', async (t) => {
  const dir = await folder(oilCar(), t);
  const issues = fakeIssues();
  await issues.open({ title: 'x', body: '' });
  const words = await reply(dir, issues, 'I will check tonight');
  assert.deepEqual([words.saved, words.commits.length], [false, 0]);
  assert.match(issues.list[0].comments[0], /was not one number on its own/);
  const low = await reply(dir, issues, '39000');
  assert.equal(low.saved, false);
  assert.match(issues.list[0].comments[1], /^39,000 is lower than the last reading \(40,000 mi on Jan 10, 2026\)\. Nothing was saved\./);
  assert.equal(issues.list[0].open, true, 'left open, so another reply can follow');
  assert.deepEqual(issues.removed, ['77', '77']);
  assert.deepEqual(readReadings(await readFile(path.join(dir, 'readings.json'), 'utf8')), []);
});

test('a reading that cannot be sent to the repository is not called saved', async (t) => {
  const dir = await folder(oilCar(), t);
  const issues = fakeIssues();
  await issues.open({ title: 'x', body: '' });
  const out = await reply(dir, issues, '40612', { commit: async () => { throw new Error('rejected'); } });
  assert.equal(out.saved, false);
  assert.match(issues.list[0].comments[0], /could not be saved just now/);
  assert.equal(issues.list[0].open, true);
});

// ---------- trying it ----------

test('the test to-do says what it is, and the test email saves nothing when answered', async (t) => {
  const dir = await folder(oilCar(), t);
  const todo = fakeTodo();
  assert.equal(await testTodo({ todo, today: '2026-12-26', now: '2026-12-26T18:00:00.000Z' }), 'Car: test to-do, delete me');
  const [task] = todo.tasks();
  assert.deepEqual([task.id, task.title, task.date, task.reminder], ['car-test-20261226180000', 'Car: test to-do, delete me', '2026-12-26', null]);
  await assert.rejects(testTodo({ todo: null, today: '2026-12-26', now: '2026-12-26T18:00:00.000Z' }), /TODO_KEY/);

  const issues = fakeIssues();
  const number = await testEmail({ dir, today: '2026-12-26', issues, owner: OWNER, site: SITE });
  assert.equal(issues.list[0].title, 'Car: odometer check, December 2026 (test)');
  const out = await reply(dir, issues, '40500', { issue: number, title: issues.list[0].title, today: '2026-12-26' });
  assert.deepEqual([out.saved, out.commits.length], [false, 0]);
  assert.deepEqual(issues.list[0].comments, ['Read as 40,500 mi. This was a test, so nothing was saved.']);
  assert.equal(issues.list[0].open, false);
  assert.deepEqual(readReadings(await readFile(path.join(dir, 'readings.json'), 'utf8')), []);
  assert.equal(await readFile(path.join(dir, LEDGER), 'utf8').catch(() => null), null, 'a test leaves no record');
});

// ---------- the two GitHub clients, against canned answers ----------

function canned(routes) {
  const calls = [];
  const fetch = async (url, options = {}) => {
    const key = (options.method || 'GET') + ' ' + String(url).replace('https://api.github.com/repos/someone/todo-data', '');
    calls.push({ key, body: options.body ? JSON.parse(options.body) : null, auth: options.headers.Authorization });
    const [status, data] = routes[key] || [404, { message: 'Not Found' }];
    return { ok: status >= 200 && status < 300, status, json: async () => data };
  };
  return { fetch, calls };
}
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

test('ToDo’s file is read and written through GitHub with the key for that repository only', async () => {
  const hub = canned({
    'GET ': [200, { private: true }],
    'GET /contents/state.json': [200, { sha: 'abc', content: b64('{"a":1}\n') }],
    'PUT /contents/state.json': [200, {}],
  });
  const todo = todoClient({ repo: 'someone/todo-data', token: 'test-key', fetch: hub.fetch });
  assert.deepEqual(await todo.read(), { text: '{"a":1}\n', sha: 'abc' });
  assert.equal(await todo.write('{"a":2}\n', 'abc', 'Car: 1 to-do added'), true);
  const sent = hub.calls[hub.calls.length - 1];
  assert.deepEqual(sent.body, { message: 'Car: 1 to-do added', content: b64('{"a":2}\n'), sha: 'abc' });
  assert.ok(hub.calls.every((c) => c.auth === 'Bearer test-key'));
});

test('a large file, a missing file, a clash and a bad key each get their own answer', async () => {
  const big = canned({ 'GET ': [200, {}], 'GET /contents/state.json': [200, { sha: 'big', content: '' }], 'GET /git/blobs/big': [200, { content: b64('{"big":true}') }] });
  assert.deepEqual(await todoClient({ repo: 'someone/todo-data', token: 'k', fetch: big.fetch }).read(), { text: '{"big":true}', sha: 'big' });

  const none = canned({ 'GET ': [200, {}] });
  assert.equal(await todoClient({ repo: 'someone/todo-data', token: 'k', fetch: none.fetch }).read(), null);

  const clash = canned({ 'PUT /contents/state.json': [409, { message: 'does not match' }] });
  assert.equal(await todoClient({ repo: 'someone/todo-data', token: 'k', fetch: clash.fetch }).write('x', 'old', 'm'), 'conflict');

  const expired = canned({ 'GET ': [401, { message: 'Bad credentials' }] });
  await assert.rejects(todoClient({ repo: 'someone/todo-data', token: 'k', fetch: expired.fetch }).read(), (err) => err instanceof Trouble && err.sure && /TODO_KEY/.test(err.message));
  const shut = canned({});
  await assert.rejects(todoClient({ repo: 'someone/todo-data', token: 'k', fetch: shut.fetch }).read(), (err) => err instanceof Trouble && err.sure && /cannot reach/.test(err.message));
  const down = { fetch: async () => { throw new Error('offline'); } };
  await assert.rejects(todoClient({ repo: 'someone/todo-data', token: 'k', fetch: down.fetch }).read(), (err) => err instanceof Trouble && !err.sure);
});

test('issues are opened, found by title, answered, closed, and a reply removed', async () => {
  const hub = canned({
    'POST /issues': [201, { number: 12 }],
    'GET /issues?state=open&per_page=50': [200, [{ number: 4, title: 'Other' }, { number: 9, title: 'Car: x', pull_request: {} }, { number: 8, title: 'Car: x' }]],
    'POST /issues/12/comments': [201, {}],
    'PATCH /issues/12': [200, {}],
    'DELETE /issues/comments/77': [204, null],
  });
  const issues = issuesClient({ repo: 'someone/todo-data', token: 'run-key', fetch: hub.fetch });
  assert.equal(await issues.open({ title: 'Car: x', body: 'b' }), 12);
  assert.equal(await issues.find('Car: x'), 8);
  assert.equal(await issues.find('Car: y'), null);
  await issues.comment(12, 'Saved');
  await issues.close(12);
  await issues.removeComment('77');
  assert.deepEqual(hub.calls.map((c) => c.key), ['POST /issues', 'GET /issues?state=open&per_page=50', 'GET /issues?state=open&per_page=50', 'POST /issues/12/comments', 'PATCH /issues/12', 'DELETE /issues/comments/77']);
  assert.deepEqual(hub.calls[4].body, { state: 'closed' });
});
