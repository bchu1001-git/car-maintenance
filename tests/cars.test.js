// More than one car in one private repository: the first car's files where they always were, each
// other car in a folder of its own, and a round of syncing that goes through them all.

import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeGitHub } from './fake-github.js';
import { createClient } from '../js/sync/github.js';
import { syncRecords } from '../js/sync/sync.js';
import { syncAll, inFolder, folderOf, carOf, carFolders, removedCars, isCarId, FIRST } from '../js/sync/cars.js';
import * as F from '../js/sync/files.js';
import * as O from '../js/ops.js';
import { copyText, readCopy } from '../js/copy.js';
import { facts } from '../js/fuel.js';
import { visit, records, car } from './fixtures.js';

const T = (n) => `2026-05-0${n}T10:00:00.000Z`;
const WAGON = 'cwagon23456';
const TRUCK = 'ctruck23456';
const clientFor = (hub) => createClient({ owner: 'someone', repo: 'car-records', token: 'good-key', fetch: hub.fetch });
const v = (id, updated = T(1), over = {}) => visit('2026-04-11', 41000, 'oil', { id, updated, ...over });
const first = (visits = [v('va')]) => records(visits, { car: { ...car, rules: {}, updated: T(1) }, fillups: [] });
const other = (name, visits = []) => ({ ...O.newCar({ name }, { today: '2026-05-01', now: T(1) }), visits });

/** A device with any number of cars: what it holds for each, and a way to sync them all. */
function device(hub, name, cars = { [FIRST]: O.emptyState() }) {
  const d = {
    cars: Object.fromEntries(Object.entries(cars).map(([id, local]) => [id, { local, base: {}, outbox: [], asks: [] }])),
    last: null,
    async sync(now = T(9)) {
      const out = await syncAll({ client: clientFor(hub), cars: d.cars, device: name, now });
      for (const id of out.removed) delete d.cars[id];
      for (const [id, r] of Object.entries(out.cars)) {
        const mine = d.cars[id] || { outbox: [], asks: [] };
        d.cars[id] = { local: r.state, base: r.base, outbox: mine.outbox.filter((q) => !r.sentRequests.includes(q.id)), asks: mine.asks.filter((a) => !r.doneAsks.includes(a.id)) };
      }
      d.last = out;
      return out;
    },
    state: (id) => d.cars[id].local,
    change(id, fn) { d.cars[id].local = fn(d.cars[id].local); },
    add(id, state) { d.cars[id] = { local: state, base: {}, outbox: [], asks: [] }; },
    remove(id, now = T(5)) { delete d.cars[id]; d.change(FIRST, (s) => O.removeCar(s, id, now)); },
  };
  return d;
}
const paths = (hub, prefix = '') => [...hub.files().keys()].filter((p) => p.startsWith(prefix)).sort();
const rootFiles = (hub) => JSON.stringify([...hub.files()].filter(([p]) => !p.startsWith('cars/')).sort());
const ids = (state) => state.visits.map((x) => x.id).sort();

test('the first car has no folder, and every other car has one of its own', () => {
  assert.equal(folderOf(FIRST), '');
  assert.equal(folderOf(WAGON), 'cars/cwagon23456/');
  for (const bad of ['..', 'x', 'c', 'cars', 'c/../..', 'cABCDEFGH', 'vabcdefgh', 12, null]) {
    assert.equal(isCarId(bad), false);
    assert.throws(() => folderOf(bad));
  }
  assert.equal(carOf('car.json'), FIRST);
  assert.equal(carOf('visits/va.json'), FIRST);
  assert.equal(carOf('cars/cwagon23456/visits/va.json'), WAGON);
  assert.equal(carOf('cars/readme.txt'), FIRST);                 // not a car's file: nobody's
  assert.deepEqual(carFolders(new Map([['car.json', 1], ['cars/ctruck23456/car.json', 2], ['cars/cwagon23456/car.json', 3], ['cars/cwagon23456/visits/v.json', 4], ['cars/notes.txt', 5]])), [TRUCK, WAGON]);
  assert.equal(new Set([O.newId('c'), O.newId('c'), O.newId('c')].filter(isCarId)).size, 3);   // the ids the app makes are ones a folder can have
});

test('a car in a folder sees its own files only, and writes only inside the folder', async () => {
  const seen = [];
  const plain = {
    head: async () => ({ commit: 'c1', tree: 't1' }),
    tree: async () => new Map([['car.json', 'a'], ['visits/va.json', 'b'], ['layout.json', 'l'], ['.github/workflows/read-invoice.yml', 'r'], ['.github/workflows/car-check.yml', 'k'],
      ['.github/workflows/other.yml', 'o'], ['cars/cwagon23456/car.json', 'c'], ['cars/cwagon23456/visits/vb.json', 'd'], ['cars/ctruck23456/car.json', 'e']]),
    commit: async (what) => { seen.push(what); return 'c2'; },
  };
  const wagon = inFolder(plain, WAGON, { label: 'Wagon' });
  assert.deepEqual([...(await wagon.tree('t1'))].sort(), [['.github/workflows/car-check.yml', 'k'], ['.github/workflows/read-invoice.yml', 'r'], ['car.json', 'c'], ['layout.json', 'l'], ['visits/vb.json', 'd']]);
  await wagon.commit({ parent: 'c1', tree: 't1', entries: [{ path: 'car.json', content: 'x' }, { path: 'visits/vb.json', sha: null }], message: 'Phone: car updated' });
  assert.deepEqual(seen, [{ parent: 'c1', tree: 't1', entries: [{ path: 'cars/cwagon23456/car.json', content: 'x' }, { path: 'cars/cwagon23456/visits/vb.json', sha: null }], message: 'Phone: car updated (Wagon)' }]);
  assert.equal(inFolder(plain, FIRST), plain);                   // the first car goes straight through
});

test('a second car goes to a folder, and the first car’s files are exactly what they were', async () => {
  // One repository synced by the code as it was: one car, no folders.
  const before = fakeGitHub();
  await syncRecords({ client: clientFor(before), local: first([v('va'), v('vb')]), base: {}, device: 'Mac', now: T(9) });

  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', { [FIRST]: first([v('va'), v('vb')]), [WAGON]: other('Wagon', [v('vc', T(1), { miles: 9000 })]) });
  const out = await mac.sync();
  assert.equal(rootFiles(hub), rootFiles(before));
  assert.deepEqual(paths(hub, 'cars/'), ['cars/cwagon23456/car.json', 'cars/cwagon23456/deleted.json', 'cars/cwagon23456/readings.json', 'cars/cwagon23456/visits/vc.json']);
  assert.equal(F.readCar(hub.files().get('cars/cwagon23456/car.json')).car.name, 'Wagon');
  assert.deepEqual(hub.history().slice(0, 2), ['Mac: 1 visit changed, car updated, odometer updated (Wagon)', 'Mac: 2 visits changed, car updated, odometer updated']);
  assert.deepEqual(out.found, []);
  assert.deepEqual(out.removed, []);
  assert.equal(out.sent, out.cars[FIRST].sent + out.cars[WAGON].sent);
});

test('a car added on one device appears on the other, with its own records', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', { [FIRST]: first([v('va')]), [WAGON]: other('Wagon', [v('vc', T(1), { miles: 9000 })]) });
  await mac.sync();
  const phone = device(hub, 'iPhone');
  const out = await phone.sync();
  assert.deepEqual(out.found, [WAGON]);
  assert.equal(phone.state(WAGON).car.name, 'Wagon');
  assert.deepEqual(ids(phone.state(WAGON)), ['vc']);
  assert.deepEqual(ids(phone.state(FIRST)), ['va']);
  assert.equal(phone.state(FIRST).car.name, car.name);
  // The tank size and the rating are a car's own: the second car has none until someone gives them.
  assert.deepEqual(facts(phone.state(WAGON)), { tank: null, city: null, highway: null, combined: null });
  assert.equal(facts(phone.state(FIRST)).tank, 14.8);

  // And the other way: a visit logged for the wagon on the phone reaches the Mac, in the wagon.
  phone.change(WAGON, (s) => ({ ...s, visits: [...s.visits, v('vd', T(3), { miles: 9500 })] }));
  await phone.sync();
  const back = await mac.sync();
  assert.deepEqual(ids(mac.state(WAGON)), ['vc', 'vd']);
  assert.deepEqual(ids(mac.state(FIRST)), ['va']);
  assert.equal(back.cars[WAGON].changed, true);
  assert.equal(back.cars[FIRST].changed, false);
  assert.equal(hub.history()[0], 'iPhone: 1 visit changed (Wagon)');
});

test('two devices each add a car before either syncs, and both cars reach both', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', { [FIRST]: first() });
  await mac.sync();
  const phone = device(hub, 'iPhone');
  await phone.sync();
  mac.add(WAGON, other('Wagon'));
  phone.add(TRUCK, other('Truck'));
  await mac.sync();
  const out = await phone.sync();
  assert.deepEqual(out.found, [WAGON]);
  assert.deepEqual((await mac.sync()).found, [TRUCK]);
  assert.deepEqual(Object.keys(mac.cars).sort(), [FIRST, TRUCK, WAGON]);
  assert.deepEqual(Object.keys(phone.cars).sort(), [FIRST, TRUCK, WAGON]);
  assert.equal(mac.state(TRUCK).car.name, 'Truck');
});

test('a round with nothing new changes nothing, and lists the repository once', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', { [FIRST]: first([v('va')]), [WAGON]: other('Wagon', [v('vc')]), [TRUCK]: other('Truck') });
  await mac.sync();
  const before = hub.history().length;
  hub.forgetCalls();
  const out = await mac.sync();
  assert.equal(hub.history().length, before);
  assert.equal(out.sent, 0);
  assert.equal(out.received, 0);
  assert.deepEqual(hub.calls().filter((c) => /blobs|POST|PATCH|PUT/.test(c)), []);
  assert.equal(hub.calls().filter((c) => /git\/trees/.test(c)).length, 1);
});

test('removing a car removes its folder, and every other device lets go of it', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', { [FIRST]: first([v('va')]), [WAGON]: other('Wagon', [v('vc')]), [TRUCK]: other('Truck', [v('ve')]) });
  await mac.sync();
  const phone = device(hub, 'iPhone');
  await phone.sync();
  const root = rootFiles(hub);

  mac.remove(WAGON);
  const out = await mac.sync();
  assert.deepEqual(out.removed, [WAGON]);
  assert.deepEqual(paths(hub, 'cars/cwagon23456/'), []);
  assert.equal(paths(hub, 'cars/ctruck23456/').length, 4);                  // the other car is not touched
  assert.equal(hub.history()[0], 'Mac: a car removed');
  assert.deepEqual(F.readDeleted(hub.files().get('deleted.json')).filter((d) => d.kind === 'car'), [{ kind: 'car', id: WAGON, at: T(5) }]);
  // Only the line about the removal changed among the first car's files.
  assert.deepEqual(JSON.parse(rootFiles(hub)).filter(([p]) => p !== 'deleted.json'), JSON.parse(root).filter(([p]) => p !== 'deleted.json'));

  // The phone still has the wagon, and has even logged a visit for it since.
  phone.change(WAGON, (s) => ({ ...s, visits: [...s.visits, v('vz', T(6))] }));
  const there = await phone.sync();
  assert.deepEqual(there.removed, [WAGON]);
  assert.deepEqual(Object.keys(there.cars).sort(), [FIRST, TRUCK]);
  assert.deepEqual(Object.keys(phone.cars).sort(), [FIRST, TRUCK]);
  assert.deepEqual(paths(hub, 'cars/cwagon23456/'), []);                    // and it did not bring it back
  // Nor does a device that only now arrives.
  const tablet = device(hub, 'iPad');
  assert.deepEqual((await tablet.sync()).found, [TRUCK]);
});

test('a car removed while its device was out of reach is removed by the next device that syncs', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', { [FIRST]: first(), [WAGON]: other('Wagon', [v('vc')]) });
  await mac.sync();
  // The line about the removal arrives by another road: a version from before, which knows one car.
  const old = await syncRecords({ client: clientFor(hub), local: O.emptyState(), base: {}, device: 'Old phone', now: T(9) });
  await syncRecords({ client: clientFor(hub), local: O.removeCar(old.state, WAGON, T(5)), base: old.base, device: 'Old phone', now: T(9) });
  assert.equal(paths(hub, 'cars/cwagon23456/').length, 4);                  // that version leaves cars/ alone
  const out = await mac.sync();
  assert.deepEqual(out.removed, [WAGON]);
  assert.deepEqual(paths(hub, 'cars/'), []);
});

test('only a line that names a car removes anything', async () => {
  const hub = fakeGitHub();
  const start = first();
  const odd = { ...start, deleted: [{ kind: 'car', id: '..', at: T(2) }, { kind: 'car', id: '', at: T(2) }, { kind: 'car', id: 'visits', at: T(2) }, { kind: 'visit', id: WAGON, at: T(2) }] };
  assert.deepEqual([...removedCars(odd)], []);
  const mac = device(hub, 'Mac', { [FIRST]: odd, [WAGON]: other('Wagon', [v('vc')]) });
  await mac.sync();
  const all = paths(hub);
  const out = await mac.sync();
  assert.deepEqual(out.removed, []);
  assert.deepEqual(paths(hub), all);
  assert.ok(all.includes('visits/va.json') && all.includes('cars/cwagon23456/visits/vc.json'));
});

test('a version of the app from before leaves the other cars alone and passes a removal on', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', { [FIRST]: first([v('va')]), [WAGON]: other('Wagon', [v('vc')]), [TRUCK]: other('Truck') });
  await mac.sync();
  mac.remove(TRUCK);
  await mac.sync();
  const folders = JSON.stringify([...hub.files()].filter(([p]) => p.startsWith('cars/')).sort());

  // The old version: one car, the repository's top level, nothing else.
  const old = { state: O.emptyState(), base: {} };
  const round = async () => { const out = await syncRecords({ client: clientFor(hub), local: old.state, base: old.base, device: 'Old phone', now: T(9) }); old.state = out.state; old.base = out.base; return out; };
  const got = await round();
  assert.deepEqual(got.unreadable, []);
  assert.deepEqual(ids(old.state), ['va']);
  old.state = { ...old.state, visits: [...old.state.visits, v('vb', T(7))] };
  await round();
  assert.equal(JSON.stringify([...hub.files()].filter(([p]) => p.startsWith('cars/')).sort()), folders);
  assert.ok(F.readDeleted(hub.files().get('deleted.json')).some((d) => d.kind === 'car' && d.id === TRUCK));
  assert.ok(old.state.deleted.some((d) => d.kind === 'car' && d.id === TRUCK));

  // And the new version takes the old one's visit as usual.
  await mac.sync();
  assert.deepEqual(ids(mac.state(FIRST)), ['va', 'vb']);
});

test('records in a later layout stop every car, and nothing is written', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', { [FIRST]: first(), [WAGON]: other('Wagon', [v('vc')]) });
  await mac.sync();
  hub.write('layout.json', '{ "layout": 2 }\n');
  const all = JSON.stringify([...hub.files()].sort());
  mac.change(WAGON, (s) => ({ ...s, visits: [...s.visits, v('vd', T(3))] }));
  await assert.rejects(mac.sync(), F.NewerRecords);
  assert.equal(JSON.stringify([...hub.files()].sort()), all);
  // The folder is guarded by itself too, not only because the first car goes first.
  await assert.rejects(syncRecords({ client: inFolder(clientFor(hub), WAGON), local: mac.state(WAGON), base: {}, device: 'Mac', now: T(9) }), F.NewerRecords);
  assert.equal(JSON.stringify([...hub.files()].sort()), all);
});

test('a picture sent for a car in a folder goes into that car’s folder', async () => {
  const hub = fakeGitHub();
  const phone = device(hub, 'iPhone', { [FIRST]: first(), [WAGON]: other('Wagon') });
  await phone.sync();
  const page = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 1, 1]);
  phone.cars[WAGON].outbox.push({ id: 'vabc2345678', at: T(4), day: '2026-05-04', shop: 'Corner Garage', pictures: [page.toString('base64')] });
  const out = await phone.sync();
  assert.deepEqual(paths(hub, 'cars/cwagon23456/inbox/'), ['cars/cwagon23456/inbox/vabc2345678.json', 'cars/cwagon23456/inbox/vabc2345678/1.jpg']);
  assert.deepEqual(paths(hub, 'inbox/'), []);
  assert.deepEqual(hub.bytes('cars/cwagon23456/inbox/vabc2345678/1.jpg'), page);
  assert.deepEqual(out.cars[WAGON].sentRequests, ['vabc2345678']);
  assert.deepEqual(phone.cars[WAGON].outbox, []);
  assert.deepEqual(Object.keys(out.cars[WAGON].base.inbox), ['inbox/vabc2345678.json']);
  assert.deepEqual(out.cars[FIRST].base.inbox, {});
});

test('a file nobody can read in a car’s folder is reported with its folder, and left alone', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', { [FIRST]: first(), [WAGON]: other('Wagon', [v('vc')]) });
  await mac.sync();
  hub.write('cars/cwagon23456/visits/vbad.json', 'not a visit');
  const out = await mac.sync();
  assert.deepEqual(out.unreadable, ['cars/cwagon23456/visits/vbad.json']);
  assert.equal(hub.files().get('cars/cwagon23456/visits/vbad.json'), 'not a visit');
});

test('another device syncing in the middle of a round is waited for, car by car', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', { [FIRST]: first(), [WAGON]: other('Wagon', [v('vc')]) });
  await mac.sync();
  const phone = device(hub, 'iPhone');
  await phone.sync();
  mac.change(WAGON, (s) => ({ ...s, visits: [...s.visits, v('vm', T(3))] }));
  phone.change(WAGON, (s) => ({ ...s, visits: [...s.visits, v('vp', T(4))] }));
  hub.onNextMove(() => hub.write('cars/cwagon23456/visits/vq.json', F.serializeVisit(v('vq', T(2)))));
  await mac.sync();
  await phone.sync();
  await mac.sync();
  assert.deepEqual(ids(mac.state(WAGON)), ['vc', 'vm', 'vp', 'vq']);
  assert.deepEqual(ids(phone.state(WAGON)), ['vc', 'vm', 'vp', 'vq']);
});

test('adding a car: a name is needed, and the rest may wait', () => {
  const when = { today: '2026-05-01', now: T(1) };
  assert.throws(() => O.newCar({ name: '   ' }, when), /needs a name/);
  const plain = O.newCar({ name: '  Blue   wagon ' }, when);
  assert.deepEqual(plain.car, { name: 'Blue wagon', rules: {}, fuel: { tank: null, city: null, highway: null, combined: null }, updated: T(1) });
  assert.deepEqual(plain.visits, []);
  assert.deepEqual(plain.readings, []);
  const full = O.newCar({ name: 'Truck', model: '2015 Example Hauler', miles: 88000, tank: '23', combined: '19' }, when);
  assert.equal(full.car.model, '2015 Example Hauler');
  assert.equal(full.readings.length, 1);
  assert.equal(full.readings[0].miles, 88000);
  assert.equal(facts(full).tank, 23);
  assert.equal(facts(full).combined, 19);
  assert.equal(facts(full).city, null);
  assert.throws(() => O.newCar({ name: 'Truck', tank: '23' }, when), /both/);
  assert.throws(() => O.newCar({ name: 'Truck', miles: -4 }, when), /whole miles/);
  // What a new car is survives the trip to its file and back.
  const again = F.readCar(F.serializeCar(full.car, full.itemNotes));
  assert.deepEqual(facts({ car: again.car }), facts(full));
});

test('removing a car is one line in the first car’s records, written once', () => {
  const start = first();
  const gone = O.removeCar(start, WAGON, T(5));
  assert.deepEqual(gone.deleted, [{ kind: 'car', id: WAGON, at: T(5) }]);
  assert.equal(O.removeCar(gone, WAGON, T(6)), gone);
  assert.throws(() => O.removeCar(start, '', T(5)));
  assert.throws(() => O.removeCar(start, '../x', T(5)));
  assert.deepEqual([...removedCars(gone)], [WAGON]);
});

test('a saved copy says which car it is of', () => {
  const wagon = other('Wagon', [v('vc')]);
  assert.equal(readCopy(copyText(wagon, T(2), { car: WAGON })).copy.carId, WAGON);
  assert.equal(readCopy(copyText(first(), T(2))).copy.carId, FIRST);
  assert.equal('carId' in JSON.parse(copyText(first(), T(2))), false);      // the first car's copy is written as it always was
  const old = JSON.parse(copyText(first(), T(2)));
  delete old.copy;
  assert.equal(readCopy(JSON.stringify(old)).copy.carId, FIRST);            // and a copy from before is the first car's
});
