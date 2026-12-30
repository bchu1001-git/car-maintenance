// A saved copy of every car: what the file holds, reading it back, and bringing back a car that
// is no longer on the device. Every car and visit here is made up.

import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeGitHub } from './fake-github.js';
import { createClient } from '../js/sync/github.js';
import { syncAll, removedCars, FIRST } from '../js/sync/cars.js';
import * as O from '../js/ops.js';
import { copyText, copyAllText, readCopy, compareCopy, loadCopy, carFromCopy, idForAdded, standing, COPY } from '../js/copy.js';
import { visit, records, car } from './fixtures.js';

const T = (n) => `2026-05-0${n}T10:00:00.000Z`;
const WAGON = 'cwagon23456';
const TRUCK = 'ctruck23456';
const clientFor = (hub) => createClient({ owner: 'someone', repo: 'car-records', token: 'good-key', fetch: hub.fetch });
const v = (id, updated = T(1), over = {}) => visit('2026-04-11', 41000, 'oil', { id, updated, ...over });
const first = (visits = [v('va')]) => records(visits, { car: { ...car, rules: {}, updated: T(1) }, fillups: [] });
const other = (name, visits = []) => ({ ...O.newCar({ name, miles: 52000 }, { today: '2026-05-01', now: T(1) }), visits });
const fill = (id, miles) => ({ id, date: '2026-04-20', miles, gallons: 11.842, paid: 4120, updated: T(1) });
const three = () => [
  { id: FIRST, state: first([v('va'), v('vb')]) },
  { id: WAGON, state: { ...other('Wagon', [v('vc'), v('vd')]), fillups: [fill('fa', 52100)] } },
  { id: TRUCK, state: other('Truck') },
];
const ids = (list) => list.map((x) => x.id).sort();

function device(hub, name, cars = { [FIRST]: O.emptyState() }) {
  const d = {
    cars: Object.fromEntries(Object.entries(cars).map(([id, local]) => [id, { local, base: {}, outbox: [], asks: [] }])),
    async sync(now = T(9)) {
      const out = await syncAll({ client: clientFor(hub), cars: d.cars, device: name, now });
      for (const id of out.removed) delete d.cars[id];
      for (const [id, r] of Object.entries(out.cars)) d.cars[id] = { local: r.state, base: r.base, outbox: [], asks: [] };
      return out;
    },
    state: (id) => d.cars[id].local,
    all: () => Object.keys(d.cars).sort().map((id) => ({ id, state: d.cars[id].local })),
    change(id, fn) { d.cars[id].local = fn(d.cars[id].local); },
    add(id, state) { d.cars[id] = { local: state, base: {}, outbox: [], asks: [] }; },
    remove(id, now = T(5)) { delete d.cars[id]; d.change(FIRST, (s) => O.removeCar(s, id, now)); },
  };
  return d;
}
const folders = (hub) => [...new Set([...hub.files().keys()].filter((p) => p.startsWith('cars/')).map((p) => p.split('/')[1]))].sort();

test('with one car, a copy of everything is the copy it always was', () => {
  const state = first();
  assert.equal(copyAllText([{ id: FIRST, state }], T(2)), copyText(state, T(2)));
  assert.equal(JSON.parse(copyAllText([{ id: FIRST, state }], T(2))).copy, 1);
  assert.throws(() => copyAllText([{ id: WAGON, state }], T(2)), /first car/);
  assert.throws(() => copyAllText([], T(2)), /first car/);
});

test('with more cars, one file holds them all and reads back car by car', () => {
  const text = copyAllText(three(), T(2));
  const data = JSON.parse(text);
  assert.deepEqual([data.app, data.copy, COPY], ['Car', 2, 2]);
  assert.deepEqual(data.others.map((o) => o.carId), [WAGON, TRUCK]);
  assert.equal('carId' in data, false);

  const got = readCopy(text);
  assert.equal(got.ok, true);
  assert.deepEqual([got.skipped, got.lost], [0, 0]);
  assert.deepEqual(got.cars.map((c) => c.copy.carId), [FIRST, WAGON, TRUCK]);
  assert.deepEqual(got.cars.map((c) => c.copy.car.name), [car.name, 'Wagon', 'Truck']);
  assert.deepEqual(got.cars.map((c) => c.copy.saved), [T(2), T(2), T(2)]);
  assert.deepEqual(ids(got.cars[0].copy.visits), ['va', 'vb']);
  assert.deepEqual(ids(got.cars[1].copy.visits), ['vc', 'vd']);
  assert.deepEqual(got.cars[1].copy.fillups, [fill('fa', 52100)]);
  assert.equal(got.cars[2].copy.readings[0].miles, 52000);
  assert.equal(got.copy, got.cars[0].copy);                      // the car at the top is the first car
});

test('the first car is at the top of the file, so a version from before says to update', () => {
  const data = JSON.parse(copyAllText(three(), T(2)));
  // What that version looked at before anything else: a list of visits and a car at the top, then the number.
  assert.equal(Array.isArray(data.visits) && typeof data.car === 'object' && data.copy > 1, true);
  assert.deepEqual(ids(data.visits), ['va', 'vb']);
  // And this version says the same about a shape it does not know.
  assert.match(readCopy(JSON.stringify({ ...data, copy: 3 })).why, /newer version/);
});

test('a reading nobody has checked is in no car’s part of a copy', () => {
  const cars = three();
  cars[1].state = { ...cars[1].state, visits: [...cars[1].state.visits, v('vz', T(1), { review: { sent: T(1) } })] };
  assert.deepEqual(ids(readCopy(copyAllText(cars, T(2))).cars[1].copy.visits), ['vc', 'vd']);
});

test('what cannot be read is left out and counted: an entry in its car, a car as a whole', () => {
  const data = JSON.parse(copyAllText(three(), T(2)));
  data.others[0].visits.push({ id: 'bad id', date: 'never' });
  data.others.push({ carId: '../x', car: { name: 'No' }, visits: [] });          // not an id the app could have made
  data.others.push({ carId: WAGON, car: { name: 'Twice' }, visits: [] });        // a second car under one id
  data.others.push({ carId: 'cnovisits23', car: { name: 'Odd' } });              // no list of visits
  data.others.push('nonsense');
  const got = readCopy(JSON.stringify(data));
  assert.equal(got.ok, true);
  assert.deepEqual(got.cars.map((c) => c.copy.carId), [FIRST, WAGON, TRUCK]);
  assert.deepEqual(got.cars.map((c) => c.skipped), [0, 1, 0]);
  assert.deepEqual([got.skipped, got.lost], [1, 4]);
});

test('a copy whose car has an id the app could not have made is refused', () => {
  const data = JSON.parse(copyText(first(), T(2)));
  assert.equal(readCopy(JSON.stringify({ ...data, carId: '../../x' })).ok, false);
  assert.equal(readCopy(JSON.stringify({ ...data, carId: 7 })).ok, false);
  assert.equal(readCopy(JSON.stringify({ ...data, carId: WAGON })).copy.carId, WAGON);
  // A copy of one car that lists others is from nothing this app wrote: the others are not taken.
  assert.equal(readCopy(JSON.stringify({ ...data, others: [JSON.parse(copyText(other('Wagon'), T(2), { car: WAGON }))] })).cars.length, 1);
});

test('each car’s part is compared and loaded with that car alone', () => {
  const cars = three();
  const got = readCopy(copyAllText(cars, T(2)));
  // Since the copy: a visit removed from the wagon, and one added to the first car.
  const wagon = O.removeVisit(cars[1].state, 'vd', T(3));
  const mine = { ...cars[0].state, visits: [...cars[0].state.visits, v('ve', T(3))] };
  assert.deepEqual(standing(wagon, got.cars[1].copy), { missing: 1, different: 0 });
  assert.deepEqual(standing(mine, got.cars[0].copy), { missing: 0, different: 0 });
  assert.deepEqual(standing(cars[2].state, got.cars[2].copy), { missing: 0, different: 0 });
  const back = loadCopy(wagon, got.cars[1].copy, { now: T(4) });
  assert.deepEqual(ids(back.visits), ['vc', 'vd']);
  assert.deepEqual(compareCopy(mine, got.cars[0].copy).visits.extra.map((x) => x.id), ['ve']);
});

test('a car that is not on the device is made from its part of the copy, stamps and all', () => {
  const got = readCopy(copyAllText(three(), T(2)));
  const made = carFromCopy(got.cars[1].copy, T(8));
  assert.equal(made.car.name, 'Wagon');
  assert.equal(made.car.updated, T(1));
  assert.deepEqual(made.car.fuel, three()[1].state.car.fuel);
  assert.deepEqual(ids(made.visits), ['vc', 'vd']);
  assert.equal(made.visits.find((x) => x.id === 'vc').updated, T(1));
  assert.deepEqual(made.fillups, [fill('fa', 52100)]);
  assert.equal(made.readings[0].miles, 52000);
  assert.deepEqual(made.deleted, []);
  assert.throws(() => carFromCopy({ ...got.cars[1].copy, car: null }, T(8)), /details/);
});

test('a car comes back under its own id, unless the records say it was removed', () => {
  const fresh = () => 'cnew2345678';
  assert.equal(idForAdded(WAGON, new Set(), fresh), WAGON);
  assert.equal(idForAdded(WAGON, new Set([WAGON]), fresh), 'cnew2345678');
  assert.equal(idForAdded(TRUCK, new Set([WAGON]), fresh), TRUCK);
  assert.equal(idForAdded('', new Set(), fresh), 'cnew2345678');      // never the first car's place
});

test('a removed car is brought back from a copy as a new car, on GitHub and on the other device', async () => {
  const hub = fakeGitHub();
  const mac = device(hub, 'Mac', Object.fromEntries(three().map((c) => [c.id, c.state])));
  await mac.sync();
  const phone = device(hub, 'Phone');
  await phone.sync();
  assert.deepEqual(folders(hub), [TRUCK, WAGON].sort());
  const saved = copyAllText(mac.all(), T(3));

  mac.remove(WAGON);
  await mac.sync();
  await phone.sync();
  assert.deepEqual(folders(hub), [TRUCK]);
  assert.equal(WAGON in phone.cars, false);

  // The copy is loaded on the Mac: the wagon is not there, and its id is spent.
  const got = readCopy(saved);
  const part = got.cars.find((c) => c.copy.carId === WAGON).copy;
  const removed = removedCars(mac.state(FIRST));
  assert.equal(removed.has(WAGON), true);
  const id = idForAdded(part.carId, removed, () => 'cback234567');
  assert.equal(id, 'cback234567');
  mac.add(id, carFromCopy(part, T(6)));
  await mac.sync();
  assert.deepEqual(folders(hub), ['cback234567', TRUCK].sort());
  assert.equal(hub.files().has(`cars/${id}/visits/vc.json`), true);
  assert.equal(hub.files().has(`cars/${id}/fillups.json`), true);

  await phone.sync();
  assert.equal(phone.state(id).car.name, 'Wagon');
  assert.deepEqual(ids(phone.state(id).visits), ['vc', 'vd']);
  assert.equal(phone.state(id).fillups.length, 1);
  // The old id stays removed everywhere, and nothing else moved.
  await mac.sync();
  assert.equal(WAGON in mac.cars, false);
  assert.deepEqual(ids(mac.state(FIRST).visits), ['va', 'vb']);
  assert.equal(mac.state(TRUCK).car.name, 'Truck');
});

test('a device with nothing on it takes every car from a copy, and two such devices end up with one of each', async () => {
  const saved = copyAllText(three(), T(3));
  const hub = fakeGitHub();
  const take = (name) => {
    const d = device(hub, name);
    const got = readCopy(saved);
    d.change(FIRST, (s) => loadCopy(s, got.cars[0].copy, { now: T(6) }));
    for (const c of got.cars.slice(1)) d.add(idForAdded(c.copy.carId, removedCars(d.state(FIRST)), () => { throw new Error('no new id is needed'); }), carFromCopy(c.copy, T(6)));
    return d;
  };
  const a = take('Phone A');
  const b = take('Phone B');
  assert.equal(a.state(FIRST).car.name, car.name);
  await a.sync();
  await b.sync();
  await a.sync();
  assert.deepEqual(folders(hub), [TRUCK, WAGON].sort());
  for (const d of [a, b]) {
    assert.deepEqual(Object.keys(d.cars).sort(), [FIRST, TRUCK, WAGON].sort());
    assert.deepEqual(ids(d.state(FIRST).visits), ['va', 'vb']);
    assert.deepEqual(ids(d.state(WAGON).visits), ['vc', 'vd']);
    assert.equal(d.state(TRUCK).readings.length, 1);
  }
});
