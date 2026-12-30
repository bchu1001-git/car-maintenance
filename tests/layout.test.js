// The safeguard for a later change to how the records are filed: every copy of the app and of the
// robots stands down, writing nothing, when the records say they are in a layout it does not know.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fakeGitHub } from './fake-github.js';
import { createClient } from '../js/sync/github.js';
import { syncRecords } from '../js/sync/sync.js';
import * as F from '../js/sync/files.js';
import * as O from '../js/ops.js';
import { processRequests } from '../robots/read-invoice.mjs';
import { dailyCheck, loadRecords } from '../robots/daily-check.mjs';
import { visit, records } from './fixtures.js';
import { fakeTodo, fakeIssues, todoFile } from './fake-todo.js';

const NOW = '2026-05-09T10:00:00.000Z';
const clientFor = (hub) => createClient({ owner: 'someone', repo: 'car-records', token: 'good-key', fetch: hub.fetch });
const sync = (hub, local, base = {}) => syncRecords({ client: clientFor(hub), local, base, device: 'Phone', now: NOW });
const snapshot = (hub) => JSON.stringify([...hub.files()].sort());

test('no layout file, and layout 1, are both today’s layout', () => {
  assert.equal(F.LAYOUT, 1);
  assert.doesNotThrow(() => F.checkLayout(null));
  assert.doesNotThrow(() => F.checkLayout(undefined));
  assert.doesNotThrow(() => F.checkLayout('{ "layout": 1 }'));
});

test('a later layout, or a layout file nobody can read, stops everything', () => {
  for (const source of ['{ "layout": 2 }', '{ "layout": 40 }', '{ "layout": 0 }', '{ "layout": "2" }', '{}', '[]', 'not json', '']) {
    assert.throws(() => F.checkLayout(source), F.NewerRecords, source);
  }
  assert.match(new F.NewerRecords().message, /newer version of the app/);
});

test('sync leaves records in a later layout completely alone, and this device’s records too', async () => {
  const hub = fakeGitHub();
  const phone = records([visit('2026-04-11', 41000, 'oil', { id: 'a', updated: NOW })]);
  const first = await sync(hub, phone);
  // A newer version of the app moves everything and says so.
  hub.write('layout.json', '{\n  "layout": 2\n}\n', 'A newer app');
  hub.write('visits/a.json', null, 'A newer app');
  hub.write('cars/one/visits/a.json', F.serializeVisit(phone.visits[0]), 'A newer app');
  const before = snapshot(hub);

  // The old copy has a change to send, and would otherwise take the moved visit for a removed one.
  const changed = O.addReading(phone, { date: '2026-05-08', miles: 41200 }, NOW);
  await assert.rejects(() => sync(hub, changed, first.base), F.NewerRecords);
  assert.equal(snapshot(hub), before, 'nothing was written');
});

test('sync carries on as usual when the file says layout 1, and leaves that file alone', async () => {
  const hub = fakeGitHub();
  const phone = records([visit('2026-04-11', 41000, 'oil', { id: 'a', updated: NOW })]);
  await sync(hub, phone);
  hub.write('layout.json', '{ "layout": 1 }', 'Someone');
  const out = await sync(hub, O.addReading(phone, { date: '2026-05-08', miles: 41200 }, NOW));
  assert.equal(out.state.readings.length, 1);
  assert.equal(hub.files().get('layout.json'), '{ "layout": 1 }');
  assert.ok(hub.files().has('readings.json'));
});

async function folderWith(files, t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'car-layout-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), text);
  }
  return dir;
}
const listing = async (dir) => (await readdir(dir, { recursive: true })).sort().join('\n');

test('the reader robot does nothing in records of a later layout', async (t) => {
  const dir = await folderWith({
    'layout.json': '{ "layout": 2 }',
    'inbox/vabc1234567.json': F.serializeRequest({ v: 1, id: 'vabc1234567', at: NOW, day: '2026-05-09', by: 'Phone', pages: 1, shop: '' }),
    'inbox/vabc1234567/1.jpg': 'not really a picture',
  }, t);
  const before = await listing(dir);
  let asked = 0;
  await assert.rejects(() => processRequests(dir, { read: async () => { asked += 1; return {}; } }), F.NewerRecords);
  assert.equal(asked, 0, 'the reader was not asked');
  assert.equal(await listing(dir), before);
});

test('the daily check does nothing in records of a later layout: no to-do, no email, no file', async (t) => {
  const state = records([visit('2025-01-10', 35000, ['oil'], { id: 'va1' }), visit('2026-01-10', 40000, ['oil'], { id: 'va2' })]);
  const dir = await folderWith({
    'layout.json': '{ "layout": 2 }',
    'car.json': F.serializeCar(state.car, state.itemNotes),
    'visits/va1.json': F.serializeVisit(state.visits[0]),
    'visits/va2.json': F.serializeVisit(state.visits[1]),
  }, t);
  const before = await listing(dir);
  const todo = fakeTodo(todoFile());
  const issues = fakeIssues();
  await assert.rejects(() => loadRecords(dir), F.NewerRecords);
  await assert.rejects(() => dailyCheck({ dir, today: '2026-12-20', now: '2026-12-20T10:00:00.000Z', todo, issues, owner: 'someone' }), F.NewerRecords);
  assert.equal(todo.writes.length, 0);
  assert.equal(issues.list.length, 0);
  assert.equal(await listing(dir), before);
});
