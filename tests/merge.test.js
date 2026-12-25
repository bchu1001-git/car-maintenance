// How two copies of the records become one, and how each record is written to its file.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeRecords, isBlankCar, time } from '../js/sync/merge.js';
import * as F from '../js/sync/files.js';
import { emptyState } from '../js/ops.js';
import { car, visit, records } from './fixtures.js';

const T1 = '2026-05-01T10:00:00.000Z';
const T2 = '2026-05-02T10:00:00.000Z';
const T3 = '2026-05-03T10:00:00.000Z';
const v = (id, updated, over = {}) => visit('2026-04-11', 41000, 'oil', { id, updated, ...over });
const side = (visits, extra = {}) => records(visits, { car: { ...car, rules: {}, updated: T1 }, ...extra });
const ids = (state) => state.visits.map((x) => x.id);
const reading = (id, date, miles, at, from = 'app') => ({ id, date, miles, from, at });

test('a visit on one side only ends up on both', () => {
  const out = mergeRecords(side([v('a', T1)]), side([v('b', T1)]));
  assert.deepEqual(ids(out.state).sort(), ['a', 'b']);
  assert.deepEqual(out.clashes, []);
});

test('the newer version of a visit wins, whichever side has it', () => {
  const older = v('a', T1, { shop: 'Old' });
  const newer = v('a', T2, { shop: 'New' });
  assert.equal(mergeRecords(side([older]), side([newer])).state.visits[0].shop, 'New');
  assert.equal(mergeRecords(side([newer]), side([older])).state.visits[0].shop, 'New');
});

test('times are compared as moments, with or without the fraction of a second', () => {
  assert.equal(time('2026-12-24T00:00:00Z'), time('2026-12-24T00:00:00.000Z'));
  assert.equal(time(undefined), 0);
  const whole = v('a', '2026-12-24T00:00:00Z', { shop: 'Whole' });
  const half = v('a', '2026-12-24T00:00:00.500Z', { shop: 'Half a second later' });
  assert.equal(mergeRecords(side([whole]), side([half])).state.visits[0].shop, 'Half a second later');
});

test('a visit removed on one side stays removed, and the removal is remembered', () => {
  const out = mergeRecords(side([v('a', T1)]), side([], { deleted: [{ kind: 'visit', id: 'a', at: T2 }] }));
  assert.deepEqual(ids(out.state), []);
  assert.deepEqual(out.state.deleted, [{ kind: 'visit', id: 'a', at: T2 }]);
});

test('a visit changed after it was removed comes back, and the removal is forgotten', () => {
  const out = mergeRecords(side([v('a', T3)]), side([], { deleted: [{ kind: 'visit', id: 'a', at: T2 }] }));
  assert.deepEqual(ids(out.state), ['a']);
  assert.deepEqual(out.state.deleted, []);
});

test('a file removed by hand on GitHub is respected, unless this device changed the visit since', () => {
  const path = F.visitPath('a');
  const untouched = mergeRecords(side([v('a', T1)]), side([]), { base: { [path]: 'h1' }, hashes: { mine: new Map([[path, 'h1']]), theirs: new Map() }, now: T3 });
  assert.deepEqual(ids(untouched.state), []);
  assert.deepEqual(untouched.state.deleted, [{ kind: 'visit', id: 'a', at: T3 }]);
  const changed = mergeRecords(side([v('a', T2)]), side([]), { base: { [path]: 'h1' }, hashes: { mine: new Map([[path, 'h2']]), theirs: new Map() }, now: T3 });
  assert.deepEqual(ids(changed.state), ['a']);
  const never = mergeRecords(side([v('a', T1)]), side([]), { now: T3 });       // never synced: it is simply new
  assert.deepEqual(ids(never.state), ['a']);
});

test('when both sides changed the same visit, the newer wins and the other is handed back', () => {
  const path = F.visitPath('a');
  const mine = v('a', T2, { shop: 'Mine' });
  const theirs = v('a', T3, { shop: 'Theirs' });
  const hashes = { mine: new Map([[path, 'm']]), theirs: new Map([[path, 't']]) };
  const out = mergeRecords(side([mine]), side([theirs]), { base: { [path]: 'was' }, hashes });
  assert.equal(out.state.visits[0].shop, 'Theirs');
  assert.deepEqual(out.clashes, [mine]);
  const behind = mergeRecords(side([mine]), side([theirs]), { base: { [path]: 'm' }, hashes });   // this device was only behind
  assert.deepEqual(behind.clashes, []);
});

test('a visit whose file could not be read keeps this device’s copy', () => {
  const mine = v('a', T1);
  const out = mergeRecords(side([mine]), side([]), { base: { [F.visitPath('a')]: 'h' }, hashes: { mine: new Map([[F.visitPath('a'), 'h']]), theirs: new Map() }, unreadable: new Set(['a']) });
  assert.deepEqual(out.state.visits, [mine]);
  assert.deepEqual(out.state.deleted, []);
});

test('odometer readings from both sides are kept, and a removed one stays removed', () => {
  const a = reading('r1', '2026-05-01', 41000, T1);
  const b = reading('r2', '2026-05-09', 41200, T2);
  const out = mergeRecords(side([], { readings: [a] }), side([], { readings: [a, b], deleted: [{ kind: 'reading', id: 'r1', at: T3 }] }));
  assert.deepEqual(out.state.readings, [b]);
});

test('two readings typed on the same day on two devices: the later one stays, on both', () => {
  const first = reading('r1', '2026-05-01', 41000, T1);
  const second = reading('r2', '2026-05-01', 41010, T2);
  const emailed = reading('r3', '2026-05-01', 41005, T1, 'email');
  const one = mergeRecords(side([], { readings: [first] }), side([], { readings: [second, emailed] }));
  const other = mergeRecords(side([], { readings: [second, emailed] }), side([], { readings: [first] }));
  assert.deepEqual(one.state.readings, [second, emailed]);
  assert.deepEqual(one.state, other.state);
  assert.deepEqual(one.state.deleted, [{ kind: 'reading', id: 'r1', at: T2 }]);
});

test('the car: the newer one wins, a tie goes to the other side, and its notes travel with it', () => {
  const mine = side([], { car: { ...car, name: 'Mine', updated: T2 }, itemNotes: { wipers: 'mine' } });
  const theirs = side([], { car: { ...car, name: 'Theirs', updated: T1 }, itemNotes: { wipers: 'theirs' } });
  assert.equal(mergeRecords(mine, theirs).state.car.name, 'Mine');
  assert.deepEqual(mergeRecords(mine, theirs).state.itemNotes, { wipers: 'mine' });
  assert.equal(mergeRecords(theirs, mine).state.car.name, 'Mine');
  assert.deepEqual(mergeRecords(theirs, mine).state.itemNotes, { wipers: 'mine' });
  const tie = side([], { car: { ...car, name: 'Tie', updated: T2 } });
  assert.equal(mergeRecords(mine, tie).state.car.name, 'Tie');
});

test('a car nobody has set up never replaces a real one', () => {
  const blank = emptyState();
  const real = records([]);                                    // the made-up car, with no time on it
  assert.equal(isBlankCar(blank.car), true);
  assert.equal(isBlankCar(real.car), false);
  assert.equal(isBlankCar({ name: 'Renamed', rules: {}, updated: T1 }), false);
  assert.equal(mergeRecords(blank, real).state.car.name, 'Test wagon');
  assert.equal(mergeRecords(real, blank).state.car.name, 'Test wagon');
  assert.equal(mergeRecords(real, { ...blank, car: null }).state.car.name, 'Test wagon');
  assert.equal(mergeRecords(blank, { ...blank, car: null }).state.car.name, 'My car');
});

test('merging does not depend on which device does it', () => {
  const a = side([v('a', T1), v('b', T3, { shop: 'B from A' })], { readings: [reading('r1', '2026-05-01', 41000, T1)], deleted: [{ kind: 'visit', id: 'c', at: T2 }] });
  const b = side([v('b', T2, { shop: 'B from B' }), v('c', T1), v('d', T1)], { readings: [reading('r2', '2026-05-04', 41100, T2)] });
  assert.deepEqual(mergeRecords(a, b).state, mergeRecords(b, a).state);
  assert.deepEqual(ids(mergeRecords(a, b).state), ['a', 'b', 'd']);
});

// ---------- the files ----------

test('a visit reads back from its file exactly as it was written', () => {
  const full = visit('2026-04-11', 41000, [{ item: 'oil', lines: [{ kind: 'part', part: '00123', text: 'Oil filter', qty: 1, each: 1569, amount: 1569 }, { kind: 'labor', part: '', text: 'Labor', qty: null, each: null, amount: 4900 }] }, { item: 'wipers', only: 'bought', note: 'For next year', amount: 2123 }],
    { id: 'vfull', fees: 350, tax: 212, note: 'Paid by card', costPending: true, approx: 'month', milesApprox: true, owned: false, updated: T1 });
  assert.deepEqual(F.readVisit(F.serializeVisit(full), 'vfull'), full);
});

test('equal records make the same file, whatever order their fields were written in', () => {
  const a = { id: 'a', date: '2026-04-11', miles: 41000, shop: 'S', jobs: [{ item: 'oil', amount: 100, note: 'n' }], source: 'hand', updated: T1 };
  const b = { updated: T1, source: 'hand', jobs: [{ note: 'n', amount: 100, item: 'oil' }], shop: 'S', miles: 41000, date: '2026-04-11', id: 'a' };
  assert.equal(F.serializeVisit(a), F.serializeVisit(b));
  assert.match(F.serializeVisit(a), /^\{\n  "id": "a",\n  "date": "2026-04-11",/);
  const rules = { oil: { every: { months: 6, miles: 7500 } }, battery: { every: { months: 48 } } };
  const flipped = { battery: { every: { months: 48 } }, oil: { every: { miles: 7500, months: 6 } } };
  const { rules: none, ...rest } = car;
  assert.deepEqual(none, {});
  assert.equal(F.serializeCar({ ...car, rules }, { b: '2', a: '1' }), F.serializeCar({ rules: flipped, ...rest }, { a: '1', b: '2' }));
  assert.equal(F.serializeReadings([reading('r2', '2026-05-04', 2, T1), reading('r1', '2026-05-01', 1, T1)]), F.serializeReadings([reading('r1', '2026-05-01', 1, T1), reading('r2', '2026-05-04', 2, T1)]));
});

test('a name typed on a device that has not synced yet does not wipe what is known about the car', () => {
  const { rules: _, ...facts } = car;
  const known = { ...facts, rules: { oil: { every: { miles: 7500 } } } };            // as uploaded: no `updated`
  const github = records([v('a', T1)], { car: known, itemNotes: { oil: 'Uses 0W-20' } });
  const phone = { ...emptyState(), car: { name: 'Mazda', rules: {}, updated: T3 } };  // renamed before connecting

  for (const [mine, theirs] of [[phone, github], [github, phone]]) {
    const out = mergeRecords(mine, theirs, {}).state;
    assert.equal(out.car.name, 'Mazda');
    assert.equal(out.car.updated, T3);
    for (const key of ['model', 'inService', 'inServiceMiles', 'bought']) assert.deepEqual(out.car[key], car[key], key);
    assert.deepEqual(out.car.rules, known.rules);
    assert.deepEqual(out.itemNotes, { oil: 'Uses 0W-20' });
  }

  // A rule and a note typed there before connecting are kept as well, on top of the rest.
  const busy = { ...phone, car: { ...phone.car, rules: { coolant: { off: true } } }, itemNotes: { wipers: '22 inch' } };
  const out = mergeRecords(busy, github, {}).state;
  assert.deepEqual(out.car.rules, { oil: { every: { miles: 7500 } }, coolant: { off: true } });
  assert.deepEqual(out.itemNotes, { oil: 'Uses 0W-20', wipers: '22 inch' });
  assert.equal(out.car.inService, car.inService);

  // Between two devices that both know the car, the newer copy still wins whole: a rule taken
  // back off on one of them stays off.
  const older = records([], { car: { ...known, updated: T1 } });
  const newer = records([], { car: { ...facts, rules: {}, updated: T2 } });
  assert.deepEqual(mergeRecords(newer, older, {}).state.car.rules, {});
  assert.deepEqual(mergeRecords(older, newer, {}).state.car.rules, {});
});

test('the car, the readings and the removals read back as written', () => {
  const mine = { ...car, rules: { oil: { every: { miles: 7500 } }, battery: { off: true } }, updated: T1 };
  assert.deepEqual(F.readCar(F.serializeCar(mine, { wipers: '2027 set bought' })), { car: mine, itemNotes: { wipers: '2027 set bought' } });
  const rs = [reading('r1', '2026-05-01', 41000, T1)];
  assert.deepEqual(F.readReadings(F.serializeReadings(rs)), rs);
  const gone = [{ kind: 'visit', id: 'a', at: T1 }];
  assert.deepEqual(F.readDeleted(F.serializeDeleted(gone)), gone);
});

test('a file that is not what it should be is refused, not guessed at', () => {
  const good = v('a', T1);
  const bad = (change) => F.readVisit(JSON.stringify({ ...good, ...change }), 'a');
  assert.deepEqual(F.readVisit(JSON.stringify(good), 'a'), good);
  assert.equal(F.readVisit('not json', 'a'), null);
  assert.equal(F.readVisit(JSON.stringify(good), 'b'), null);                 // the name and the id inside disagree
  assert.equal(bad({ date: '2026-13-40' }), null);
  assert.equal(bad({ miles: '41000' }), null);
  assert.equal(bad({ jobs: [] }), null);
  assert.equal(bad({ jobs: [{ item: 'flux-capacitor' }] }), null);
  assert.equal(bad({ jobs: [{ item: 'oil', amount: 12.5 }] }), null);
  assert.equal(bad({ jobs: [{ item: 'oil', lines: [{ text: 'x' }] }] }), null);
  assert.equal(bad({ tax: '2.12' }), null);
  assert.equal(F.readCar('[]'), null);
  assert.equal(F.readCar(JSON.stringify({ car: { name: 'X', rules: { oil: { every: { miles: -1 } } } } })), null);
  assert.equal(F.readCar(JSON.stringify({ car: { name: 'X', rules: { nothing: { off: true } } } })), null);
  assert.equal(F.readReadings(JSON.stringify([{ id: 'r', date: '2026-05-01', miles: 'many' }])), null);
  assert.equal(F.readDeleted(JSON.stringify({})), null);
});

test('only visit files in the visits folder count as visits', () => {
  assert.equal(F.visitIdOf('visits/h20231223a.json'), 'h20231223a');
  assert.equal(F.visitIdOf('visits/sub/a.json'), null);
  assert.equal(F.visitIdOf('clashes/a-20260501.json'), null);
  assert.equal(F.visitIdOf('visits/A.json'), null);
  assert.equal(F.visitIdOf('car.json'), null);
});
