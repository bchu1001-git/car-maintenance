// Whole rounds of syncing against a stand-in for GitHub: two devices, one private repository.

import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeGitHub } from './fake-github.js';
import { createClient, GitHubError } from '../js/sync/github.js';
import { syncRecords } from '../js/sync/sync.js';
import * as F from '../js/sync/files.js';
import * as O from '../js/ops.js';
import { statusOf } from '../js/model.js';
import { itemById } from '../js/items.js';
import { visit, records } from './fixtures.js';

const T0 = '2026-05-01T10:00:00.000Z';
const at = (n) => `2026-05-0${n}T10:00:00.000Z`;
const v = (id, updated = T0, over = {}) => visit('2026-04-11', 41000, 'oil', { id, updated, ...over });
const clientFor = (hub, token = 'good-key') => createClient({ owner: 'someone', repo: 'car-records', token, fetch: hub.fetch });

/** A device: its records, what it remembers of the last sync, and a way to sync. */
function device(hub, name, state = O.emptyState()) {
  const d = {
    state, base: {}, last: null,
    async sync(now = at(9)) {
      const out = await syncRecords({ client: clientFor(hub), local: d.state, base: d.base, device: name, now });
      d.state = out.state;
      d.base = out.base;
      d.last = out;
      return out;
    },
    change(fn) { d.state = fn(d.state); },
  };
  return d;
}
const ids = (state) => state.visits.map((x) => x.id).sort();
const paths = (hub) => [...hub.files().keys()].sort();

test('the first sync starts an empty repository and sends everything in one change', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', records([v('a'), v('b')]));
  const out = await mac.sync();
  assert.deepEqual(paths(hub), ['README.md', 'car.json', 'deleted.json', 'readings.json', 'visits/a.json', 'visits/b.json']);
  assert.deepEqual(hub.history(), ['Mac: 2 visits changed, car updated, odometer updated', 'Mac: start the records']);
  assert.equal(out.changed, false);                      // nothing on this device changed
  assert.equal(out.received, 0);
  assert.deepEqual(F.readVisit(hub.files().get('visits/a.json'), 'a'), v('a'));
});

test('a sync with nothing new makes no change and downloads no files', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', records([v('a'), v('b')]));
  await mac.sync();
  const before = hub.history().length;
  hub.forgetCalls();
  const out = await mac.sync();
  assert.equal(hub.history().length, before);
  assert.equal(out.sent, 0);
  assert.equal(out.changed, false);
  assert.deepEqual(hub.calls().filter((c) => /blobs|POST|PATCH|PUT/.test(c)), []);
});

test('a second device with nothing on it receives everything', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', O.setRule(records([v('a'), v('b')], { readings: [{ id: 'r1', date: '2026-05-01', miles: 41100, from: 'app', at: T0 }] }), 'oil', { every: { miles: 7500 } }, T0));
  await mac.sync();
  const phone = device(hub, 'iPhone');
  const before = hub.history().length;
  const out = await phone.sync();
  assert.equal(out.changed, true);
  assert.deepEqual(ids(phone.state), ['a', 'b']);
  assert.equal(phone.state.car.name, 'Test wagon');
  assert.deepEqual(phone.state.car.rules, { oil: { every: { miles: 7500 } } });
  assert.equal(phone.state.readings.length, 1);
  assert.equal(hub.history().length, before);            // the phone had nothing to send
  assert.equal(statusOf(phone.state, itemById('oil'), '2026-05-01').dueMiles, 48500);
});

test('an empty device that connects first does not wipe the car of the one that follows', async () => {
  const hub = fakeGitHub();
  const phone = device(hub, 'iPhone');
  await phone.sync();
  assert.equal(hub.files().has('car.json'), false);     // a car nobody set up is not sent
  const mac = device(hub, 'Mac', records([v('a')]));
  await mac.sync();
  assert.equal(mac.state.car.name, 'Test wagon');
  await phone.sync();
  assert.equal(phone.state.car.name, 'Test wagon');
  assert.equal(phone.state.car.inService, '2019-05-10');
  assert.deepEqual(ids(phone.state), ['a']);
});

test('a change on one device reaches the other, in both directions', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', records([v('a')]));
  await mac.sync();
  const phone = device(hub, 'iPhone');
  await phone.sync();

  phone.change((s) => O.saveVisit(s, { ...s.visits[0], shop: 'Changed on the phone' }, at(2)));
  phone.change((s) => O.markDone(s, { item: 'wipers', date: '2026-05-02', miles: 41200, shop: '', cost: 2123 }, at(2)));
  await phone.sync();
  assert.equal(hub.history()[0], 'iPhone: 2 visits changed');
  await mac.sync();
  assert.equal(mac.state.visits.find((x) => x.id === 'a').shop, 'Changed on the phone');
  assert.equal(mac.state.visits.length, 2);

  mac.change((s) => O.setRule(s, 'battery', { every: { months: 48 } }, at(3)));
  mac.change((s) => O.addReading(s, { date: '2026-05-03', miles: 41300 }, at(3)));
  await mac.sync();
  assert.equal(hub.history()[0], 'Mac: car updated, odometer updated');
  await phone.sync();
  assert.deepEqual(phone.state.car.rules, { battery: { every: { months: 48 } } });
  assert.equal(phone.state.readings[0].miles, 41300);
  assert.deepEqual(phone.state, mac.state);
});

test('a visit removed on one device is removed from the repository and from the other device', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', records([v('a'), v('b')]));
  await mac.sync();
  const phone = device(hub, 'iPhone');
  await phone.sync();
  mac.change((s) => O.removeVisit(s, 'a', at(2)));
  await mac.sync();
  assert.equal(hub.history()[0], 'Mac: 1 visit removed');
  assert.equal(hub.files().has('visits/a.json'), false);
  await phone.sync();
  assert.deepEqual(ids(phone.state), ['b']);
  await phone.sync();
  assert.equal(hub.files().has('visits/a.json'), false); // and it does not come back
});

test('a reading replaced on the same day does not come back from the other device', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', records([v('a')]));
  mac.change((s) => O.addReading(s, { date: '2026-05-02', miles: 41200 }, at(2)));
  await mac.sync();
  const phone = device(hub, 'iPhone');
  await phone.sync();
  mac.change((s) => O.addReading(s, { date: '2026-05-02', miles: 41250 }, at(3)));   // a mistyped number put right
  await mac.sync();
  await phone.sync();
  await mac.sync();
  assert.deepEqual(mac.state.readings.map((r) => r.miles), [41250]);
  assert.deepEqual(phone.state.readings.map((r) => r.miles), [41250]);
});

test('each device changing a different visit keeps both changes', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', records([v('a'), v('b')]));
  await mac.sync();
  const phone = device(hub, 'iPhone');
  await phone.sync();
  mac.change((s) => O.saveVisit(s, { ...s.visits.find((x) => x.id === 'a'), shop: 'Mac' }, at(2)));
  phone.change((s) => O.saveVisit(s, { ...s.visits.find((x) => x.id === 'b'), shop: 'Phone' }, at(3)));
  await mac.sync();
  await phone.sync();
  await mac.sync();
  for (const d of [mac, phone]) {
    assert.equal(d.state.visits.find((x) => x.id === 'a').shop, 'Mac');
    assert.equal(d.state.visits.find((x) => x.id === 'b').shop, 'Phone');
  }
  assert.deepEqual(paths(hub).filter((p) => p.startsWith('clashes/')), []);
});

test('both devices changing the same visit: the newer wins and the other is kept out of the way', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', records([v('a')]));
  await mac.sync();
  const phone = device(hub, 'iPhone');
  await phone.sync();
  phone.change((s) => O.saveVisit(s, { ...s.visits[0], shop: 'Phone, later' }, at(3)));
  mac.change((s) => O.saveVisit(s, { ...s.visits[0], shop: 'Mac, earlier' }, at(2)));
  await phone.sync();
  await mac.sync();
  assert.equal(mac.state.visits[0].shop, 'Phone, later');
  const kept = paths(hub).filter((p) => p.startsWith('clashes/'));
  assert.deepEqual(kept, ['clashes/a-20260502100000.json']);
  assert.equal(JSON.parse(hub.files().get(kept[0])).shop, 'Mac, earlier');
  await phone.sync();
  assert.deepEqual(ids(phone.state), ['a']);             // the copy kept out of the way is not a visit
});

test('another device syncing at the same moment is picked up by trying again', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', records([v('a')]));
  await mac.sync();
  mac.change((s) => O.saveVisit(s, { ...v('b'), id: 'b' }, at(2)));
  hub.onNextMove(() => hub.write('visits/c.json', F.serializeVisit(v('c', at(2))), 'iPhone: 1 visit changed'));
  await mac.sync();
  assert.deepEqual(ids(mac.state), ['a', 'b', 'c']);
  assert.deepEqual(paths(hub).filter((p) => p.startsWith('visits/')), ['visits/a.json', 'visits/b.json', 'visits/c.json']);
});

test('everything else in the repository is left exactly as it is', async () => {
  const hub = fakeGitHub({ empty: false });
  hub.write('.github/workflows/daily.yml', 'name: daily\n');
  hub.write('pictures/a-1.jpg', 'not really a picture');
  hub.write('visits/notes.txt', 'a note someone left');
  hub.write('inbox/job-1.json', '{"job":1}');
  const mac = device(hub, 'Mac', records([v('a')]));
  await mac.sync();
  mac.change((s) => O.removeVisit(s, 'a', at(2)));
  await mac.sync();
  const files = hub.files();
  assert.equal(files.get('.github/workflows/daily.yml'), 'name: daily\n');
  assert.equal(files.get('pictures/a-1.jpg'), 'not really a picture');
  assert.equal(files.get('visits/notes.txt'), 'a note someone left');
  assert.equal(files.get('inbox/job-1.json'), '{"job":1}');
  assert.equal(files.get('README.md'), '# records\n');
});

test('a visit file removed by hand on GitHub is removed here too', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', records([v('a'), v('b')]));
  await mac.sync();
  hub.write('visits/a.json', null);
  await mac.sync();
  assert.deepEqual(ids(mac.state), ['b']);
  assert.equal(hub.files().has('visits/a.json'), false);
  assert.deepEqual(F.readDeleted(hub.files().get('deleted.json')).map((d) => d.id), ['a']);
});

test('a repository that was emptied or made again never costs a device its records', async () => {
  const first = fakeGitHub();
  const mac = device(first, 'Mac', records([v('a'), v('b'), v('c')]));
  await mac.sync();
  const remembered = mac.base;

  // The same device, still remembering the old repository, meets a brand new one.
  const second = fakeGitHub({ empty: false });
  const out = await syncRecords({ client: clientFor(second), local: mac.state, base: remembered, device: 'Mac', now: at(5) });
  assert.deepEqual(ids(out.state), ['a', 'b', 'c']);
  assert.deepEqual(out.state.deleted, []);
  assert.deepEqual(paths(second).filter((p) => p.startsWith('visits/')), ['visits/a.json', 'visits/b.json', 'visits/c.json']);

  // The same when the history was replaced but the files were left out.
  const third = fakeGitHub({ empty: false });
  third.write('notes.txt', 'unrelated history');
  const again = await syncRecords({ client: clientFor(third), local: mac.state, base: { ...remembered, head: 'f'.repeat(40) }, device: 'Mac', now: at(5) });
  assert.deepEqual(ids(again.state), ['a', 'b', 'c']);
  assert.deepEqual(again.state.deleted, []);
});

test('the check on the repository’s history is only made when a file has gone missing', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', records([v('a'), v('b')]));
  await mac.sync();
  hub.forgetCalls();
  mac.change((s) => O.saveVisit(s, { ...s.visits[0], shop: 'Changed' }, at(2)));
  await mac.sync();
  assert.deepEqual(hub.calls().filter((c) => c.includes('/compare/')), []);
  hub.write('visits/b.json', null);
  hub.forgetCalls();
  await mac.sync();
  assert.equal(hub.calls().filter((c) => c.includes('/compare/')).length, 1);
  assert.deepEqual(ids(mac.state), ['a']);
});

test('a file the app cannot read is reported and left alone, and the rest still syncs', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', records([v('a'), v('b')]));
  await mac.sync();
  const broken = '{ "id": "a", "date": "some day in spring" }\n';
  hub.write('visits/a.json', broken);
  hub.write('visits/z.json', 'not json at all');
  hub.write('car.json', '{ "car": 7 }\n');
  mac.change((s) => O.saveVisit(s, { ...s.visits.find((x) => x.id === 'b'), shop: 'Still syncs' }, at(2)));
  mac.change((s) => O.renameCar(s, 'Renamed', at(2)));
  const out = await mac.sync();
  assert.deepEqual(out.unreadable.sort(), ['car.json', 'visits/a.json', 'visits/z.json']);
  assert.deepEqual(ids(mac.state), ['a', 'b']);          // this device keeps its own copy
  assert.equal(mac.state.car.name, 'Renamed');
  const files = hub.files();
  assert.equal(files.get('visits/a.json'), broken);
  assert.equal(files.get('visits/z.json'), 'not json at all');
  assert.equal(files.get('car.json'), '{ "car": 7 }\n');
  assert.equal(JSON.parse(files.get('visits/b.json')).shop, 'Still syncs');
  const again = await mac.sync();
  assert.equal(again.sent, 0);
});

test('a wrong key, or one that may only read, fails with what GitHub said and changes nothing', async () => {
  const hub = fakeGitHub({ empty: false });
  const local = records([v('a')]);
  await assert.rejects(() => syncRecords({ client: clientFor(hub, 'wrong-key'), local }), (e) => e instanceof GitHubError && e.status === 401);
  const readOnly = fakeGitHub({ empty: false, canWrite: false });
  await assert.rejects(() => syncRecords({ client: clientFor(readOnly), local }), (e) => e instanceof GitHubError && e.status === 403);
  assert.deepEqual(paths(readOnly), ['README.md']);
  const offline = createClient({ owner: 'someone', repo: 'car-records', token: 'k', fetch: async () => { throw new TypeError('Failed to fetch'); } });
  await assert.rejects(() => syncRecords({ client: offline, local }), (e) => e instanceof GitHubError && e.status === 0);
});

test('the client can tell a private repository from a public one, and whether the key may write', async () => {
  assert.deepEqual(await clientFor(fakeGitHub()).about(), { branch: 'main', canWrite: true, isPrivate: true });
  assert.deepEqual(await clientFor(fakeGitHub({ isPrivate: false, canWrite: false })).about(), { branch: 'main', canWrite: false, isPrivate: false });
});

test('the key goes to GitHub in the request’s header and nowhere else', async () => {
  const hub = fakeGitHub();
  const seen = [];
  const client = createClient({ owner: 'someone', repo: 'car-records', token: 'good-key', fetch: (url, options) => { seen.push({ url, options }); return hub.fetch(url, options); } });
  await syncRecords({ client, local: records([v('a')]), device: 'Mac' });
  assert.ok(seen.length > 4);
  for (const { url, options } of seen) {
    assert.ok(url.startsWith('https://api.github.com/repos/someone/car-records'));
    assert.equal(url.includes('good-key'), false);
    assert.equal((options.body || '').includes('good-key'), false);
    assert.equal(options.headers.Authorization, 'Bearer good-key');
  }
  assert.equal([...hub.files().values()].join('').includes('good-key'), false);
  assert.equal(hub.history().join('').includes('good-key'), false);
});
