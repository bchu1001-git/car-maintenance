// Two devices change the same visit before either syncs: the newer change wins, the other is set
// aside in the repository, every device learns of it, and the owner's choice clears it away.

import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeGitHub } from './fake-github.js';
import { createClient } from '../js/sync/github.js';
import { syncRecords } from '../js/sync/sync.js';
import * as F from '../js/sync/files.js';
import * as O from '../js/ops.js';
import { visit, records } from './fixtures.js';

const at = (n) => `2026-05-0${n}T10:00:00.000Z`;
const clientFor = (hub) => createClient({ owner: 'someone', repo: 'car-records', token: 'good-key', fetch: hub.fetch });
function device(hub, name, state = O.emptyState()) {
  const d = {
    state, base: {}, asks: [],
    async sync(now = at(9)) {
      const out = await syncRecords({ client: clientFor(hub), local: d.state, base: d.base, device: name, now, asks: d.asks });
      d.state = out.state;
      d.base = out.base;
      d.asks = d.asks.filter((a) => !out.doneAsks.includes(a.id));
      return out;
    },
  };
  return d;
}
const shopOf = (d, id) => d.state.visits.find((x) => x.id === id).shop;
const clashFiles = (hub) => [...hub.files().keys()].filter((p) => p.startsWith('clashes/'));

/** Two devices that both changed visit `a` before syncing: the Mac at 10:00 on the 2nd, the phone on the 3rd. */
async function clashed() {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', records([visit('2026-04-11', 41000, 'oil', { id: 'a', updated: at(1) })]));
  const phone = device(hub, 'Phone');
  await mac.sync(at(1));
  await phone.sync(at(1));
  mac.state = O.saveVisit(mac.state, { ...mac.state.visits[0], shop: 'From the Mac' }, at(2));
  phone.state = O.saveVisit(phone.state, { ...phone.state.visits[0], shop: 'From the phone' }, at(3));
  await phone.sync(at(3));
  await mac.sync(at(4));
  return { hub, mac, phone };
}

test('the path of a version that was set aside, and nothing else, is recognised', () => {
  const v = { id: 'vabc', updated: '2026-05-02T10:00:00.000Z' };
  assert.equal(F.clashPath(v), 'clashes/vabc-20260502100000.json');
  assert.equal(F.clashIdOf(F.clashPath(v)), 'vabc');
  assert.equal(F.clashIdOf(F.clashPath({ id: 'vabc' })), 'vabc');
  for (const path of ['visits/vabc.json', 'clashes/vabc.json', 'clashes/../visits/vabc-1.json', 'clashes/vabc-1.txt', 'clashes/sub/vabc-1.json', 'car.json']) {
    assert.equal(F.clashIdOf(path), null, path);
  }
});

test('the version that lost is set aside, and both devices are told about it', async () => {
  const { hub, mac, phone } = await clashed();
  assert.equal(shopOf(mac, 'a'), 'From the phone');
  const [path] = clashFiles(hub);
  assert.equal(path, 'clashes/a-20260502100000.json');
  assert.equal(mac.base.clashes[path].visit.shop, 'From the Mac', 'the device that lost knows at once');
  assert.deepEqual(Object.keys(phone.base.clashes), [], 'the other has not synced since');
  await phone.sync(at(5));
  assert.equal(phone.base.clashes[path].visit.shop, 'From the Mac');
  assert.equal(shopOf(phone, 'a'), 'From the phone');
});

test('the same change made on both devices is not two versions', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', records([visit('2026-04-11', 41000, 'oil', { id: 'a', updated: at(1) })]));
  const phone = device(hub, 'Phone');
  await mac.sync(at(1));
  await phone.sync(at(1));
  mac.state = O.saveVisit(mac.state, { ...mac.state.visits[0], shop: 'Same Shop' }, at(2));
  phone.state = O.saveVisit(phone.state, { ...phone.state.visits[0], shop: 'Same Shop' }, at(3));
  await phone.sync(at(3));
  await mac.sync(at(4));
  assert.deepEqual(clashFiles(hub), []);
  assert.deepEqual(mac.base.clashes, {});
  assert.equal(shopOf(mac, 'a'), 'Same Shop');
});

test('keeping the one in the log removes the version that was set aside, and only that', async () => {
  const { hub, mac, phone } = await clashed();
  const [path] = clashFiles(hub);
  const others = [...hub.files().keys()].filter((p) => p !== path).sort();
  mac.asks = [{ id: path, what: 'settled' }];
  const out = await mac.sync(at(5));
  assert.deepEqual(out.doneAsks, [path]);
  assert.deepEqual(clashFiles(hub), []);
  assert.deepEqual([...hub.files().keys()].sort(), others);
  assert.deepEqual(mac.base.clashes, {});
  assert.equal(shopOf(mac, 'a'), 'From the phone');
  await phone.sync(at(6));
  assert.deepEqual(phone.base.clashes, {});
});

test('using the other one puts it in the log everywhere', async () => {
  const { hub, mac, phone } = await clashed();
  const [path] = clashFiles(hub);
  await phone.sync(at(5));
  phone.state = O.restoreVisit(phone.state, phone.base.clashes[path].visit, at(6), { force: true });
  phone.asks = [{ id: path, what: 'settled' }];
  await phone.sync(at(6));
  assert.equal(shopOf(phone, 'a'), 'From the Mac');
  assert.deepEqual(clashFiles(hub), []);
  await mac.sync(at(7));
  assert.equal(shopOf(mac, 'a'), 'From the Mac');
  assert.deepEqual(mac.base.clashes, {});
  assert.deepEqual(clashFiles(hub), [], 'putting it back is not a clash of its own');
});

test('a choice never removes any other file, whatever its id says', async () => {
  const { hub, mac } = await clashed();
  const before = [...hub.files().keys()].sort();
  mac.asks = [{ id: 'visits/a.json', what: 'settled' }, { id: 'car.json', what: 'settled' }, { id: 'clashes/../car.json', what: 'settled' }, { id: 'clashes/zz-1.json', what: 'settled' }];
  const out = await mac.sync(at(5));
  assert.equal(out.doneAsks.length, 4, 'they are not asked again');
  assert.deepEqual([...hub.files().keys()].sort(), before);
});

test('a set-aside file that cannot be read is not shown and not touched', async () => {
  const { hub, mac } = await clashed();
  hub.write('clashes/a-20260101000000.json', 'not a visit', 'Someone');
  await mac.sync(at(5));
  assert.equal(Object.keys(mac.base.clashes).length, 1);
  assert.equal(hub.files().get('clashes/a-20260101000000.json'), 'not a visit');
});

test('a version set aside for a visit that was since removed can still be brought back', async () => {
  const { hub, mac, phone } = await clashed();
  const [path] = clashFiles(hub);
  phone.state = O.removeVisit(phone.state, 'a', at(5));
  await phone.sync(at(5));
  await mac.sync(at(6));
  assert.deepEqual(mac.state.visits, []);
  assert.ok(mac.base.clashes[path], 'still there to choose');
  mac.state = O.restoreVisit(mac.state, mac.base.clashes[path].visit, at(7), { force: true });
  mac.asks = [{ id: path, what: 'settled' }];
  await mac.sync(at(7));
  await phone.sync(at(8));
  assert.equal(shopOf(phone, 'a'), 'From the Mac');
  assert.deepEqual(clashFiles(hub), []);
});
