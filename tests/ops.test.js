import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as O from '../js/ops.js';
import { logged, odometer, statusOf, ruleFor, ruleText } from '../js/model.js';
import { ITEMS, itemById } from '../js/items.js';
import { visit, records } from './fixtures.js';

const NOW = '2026-05-01T12:00:00Z';

test('a new visit is tidied, given an id and a time, and added without touching the old records', () => {
  const before = O.emptyState();
  const after = O.saveVisit(before, { date: '2026-05-01', miles: '41250', shop: '  Corner   Garage ', jobs: [{ item: 'oil', amount: 8900, note: ' 5 qts ' }], fees: 0, tax: 534 }, NOW);
  assert.equal(before.visits.length, 0);
  const v = after.visits[0];
  assert.match(v.id, /^v[a-z2-9]{10}$/);
  assert.deepEqual({ ...v, id: 'x' }, { id: 'x', date: '2026-05-01', miles: 41250, shop: 'Corner Garage', jobs: [{ item: 'oil', note: '5 qts', amount: 8900 }], tax: 534, source: 'hand', updated: NOW });
});

test('saving a visit that has an id replaces that visit', () => {
  const s1 = O.saveVisit(O.emptyState(), { date: '2026-05-01', miles: 41250, jobs: [{ item: 'oil', amount: 8900 }] }, NOW);
  const id = s1.visits[0].id;
  const s2 = O.saveVisit(s1, { id, date: '2026-05-02', miles: 41260, jobs: [{ item: 'oil', amount: 9100 }] }, '2026-05-02T08:00:00Z');
  assert.equal(s2.visits.length, 1);
  assert.equal(s2.visits[0].date, '2026-05-02');
  assert.equal(s2.visits[0].jobs[0].amount, 9100);
});

test('empty lines are dropped, and lines replace the single amount', () => {
  const s = O.saveVisit(O.emptyState(), { date: '2026-05-01', jobs: [{ item: 'oil', amount: 1, lines: [{ kind: 'part', text: 'Oil', qty: '5', each: 1248, amount: 6240 }, { kind: '', text: '', amount: null }, { kind: 'weird', text: 'Disposal', amount: 300 }] }] }, NOW);
  assert.deepEqual(s.visits[0].jobs[0], { item: 'oil', lines: [{ kind: 'part', part: '', text: 'Oil', qty: 5, each: 1248, amount: 6240 }, { kind: 'other', part: '', text: 'Disposal', qty: null, each: null, amount: 300 }] });
});

test('a visit that cannot be right is refused with a sentence that says why', () => {
  const bad = (input, why) => assert.throws(() => O.saveVisit(O.emptyState(), input, NOW), (e) => e instanceof O.Problem && why.test(e.message));
  bad({ date: '2026-02-30', jobs: [{ item: 'oil' }] }, /date/);
  bad({ date: '2026-05-01', jobs: [] }, /at least one job/);
  bad({ date: '2026-05-01', jobs: [{ item: 'nothing' }] }, /no item/);
  bad({ date: '2026-05-01', miles: '41k', jobs: [{ item: 'oil' }] }, /mileage/);
  bad({ date: '2026-05-01', jobs: [{ item: 'oil', amount: -5 }] }, /amount/);
  bad({ date: '2026-05-01', jobs: [{ item: 'oil', amount: 12.5 }] }, /amount/);
});

test('removing a visit remembers that it was removed', () => {
  const s1 = records([visit('2026-01-01', 40000, 'oil')]);
  const id = s1.visits[0].id;
  const s2 = O.removeVisit(s1, id, NOW);
  assert.equal(s2.visits.length, 0);
  assert.deepEqual(s2.deleted, [{ kind: 'visit', id, at: NOW }]);
  assert.equal(O.removeVisit(s2, id, NOW), s2);
});

test('an odometer reading replaces an earlier one typed the same day', () => {
  let s = O.addReading(O.emptyState(), { date: '2026-05-01', miles: 41000 }, NOW);
  s = O.addReading(s, { date: '2026-05-01', miles: 41010 }, NOW);
  s = O.addReading(s, { date: '2026-05-02', miles: 41050 }, NOW);
  assert.deepEqual(s.readings.map((r) => [r.date, r.miles, r.from]), [['2026-05-01', 41010, 'app'], ['2026-05-02', 41050, 'app']]);
  assert.throws(() => O.addReading(s, { date: '2026-05-03', miles: 41.5 }, NOW), O.Problem);
});

test('a typed reading can be removed, and the removal is remembered', () => {
  const s1 = O.addReading(O.emptyState(), { date: '2026-05-01', miles: 41000 }, NOW);
  const id = s1.readings[0].id;
  const s2 = O.removeReading(s1, id, NOW);
  assert.equal(s2.readings.length, 0);
  assert.deepEqual(s2.deleted, [{ kind: 'reading', id, at: NOW }]);
  assert.equal(O.removeReading(s2, id, NOW), s2);
});

test('a reading lower than the last one, or a very big jump, is asked about before it is saved', () => {
  const s = records([visit('2026-01-01', 40000, 'oil'), visit('2026-04-11', 41000, 'oil')]);
  assert.deepEqual(O.checkReading(s, 41200, '2026-05-01'), { ok: true });
  assert.equal(O.checkReading(s, 40900, '2026-05-01').ask, 'lower');
  assert.equal(O.checkReading(s, 40900, '2026-05-01').last.miles, 41000);
  assert.equal(O.checkReading(s, 51000, '2026-05-01').ask, 'jump');           // 10,000 miles in 20 days
  assert.deepEqual(O.checkReading(s, 42900, '2026-05-01'), { ok: true });     // a road trip is fine
  assert.equal(O.checkReading(s, -1, '2026-05-01').ok, false);
  assert.equal(O.checkReading(s, 41000.5, '2026-05-01').ok, false);
  assert.deepEqual(O.checkReading(O.emptyState(), 12, '2026-05-01'), { ok: true });
});

test('marking an item done makes a visit of its own, and the reading in it moves the odometer', () => {
  const s1 = records([visit('2026-01-01', 40000, 'oil'), visit('2026-04-11', 41000, 'oil')]);
  const s2 = O.markDone(s1, { item: 'wipers', date: '2026-05-01', miles: 41180, shop: '', cost: 2123 }, NOW);
  const v = s2.visits[s2.visits.length - 1];
  assert.equal(v.source, 'done');
  assert.deepEqual(v.jobs, [{ item: 'wipers', amount: 2123 }]);
  assert.equal(logged(s2, 'wipers')[0].done, true);
  assert.equal(odometer(s2, '2026-05-01').last.miles, 41180);
  const s3 = O.markDone(s1, { item: 'wipers', date: '2026-05-01', miles: null, shop: '', cost: null }, NOW);
  assert.deepEqual(s3.visits[s3.visits.length - 1].jobs, [{ item: 'wipers' }]);
});

test('a job can be kept in the log without counting as done', () => {
  const s = O.saveVisit(O.emptyState(), { date: '2026-05-01', jobs: [{ item: 'wipers', only: 'bought', amount: 2123 }, { item: 'oil', only: 'nonsense' }] }, NOW);
  assert.equal(s.visits[0].jobs[0].only, 'bought');
  assert.equal('only' in s.visits[0].jobs[1], false);
  assert.equal(logged(s, 'wipers')[0].done, false);
});

test('an item can carry a note, and empty text removes it', () => {
  let s = O.setItemNote(O.emptyState(), 'wipers', ' 2027 set bought ');
  assert.deepEqual(s.itemNotes, { wipers: '2027 set bought' });
  s = O.setItemNote(s, 'wipers', '  ');
  assert.deepEqual(s.itemNotes, {});
});

test('the car can be renamed, but not to nothing', () => {
  assert.equal(O.renameCar(O.emptyState(), '  Blue   wagon ').car.name, 'Blue wagon');
  assert.throws(() => O.renameCar(O.emptyState(), '   '), O.Problem);
});

// ---------- this car's own rules ----------

const base = () => records([visit('2026-01-01', 40000, 'brakes'), visit('2026-04-11', 41000, ['oil', 'battery'])]);

test('every usual rule is already in the tidy shape', () => {
  for (const item of ITEMS) {
    if (item.rule) assert.deepEqual(O.cleanRule(item.rule, item.id), item.rule, item.id);
    else assert.deepEqual(O.usualRule(item.id), { off: true });
  }
});

test('a changed interval is kept with the car and moves the due point', () => {
  const s = O.setRule(base(), 'oil', { every: { months: 6, miles: 7500 } }, NOW);
  assert.deepEqual(s.car.rules, { oil: { every: { miles: 7500, months: 6 } } });
  assert.equal(s.car.updated, NOW);
  const st = statusOf(s, itemById('oil'), '2026-04-11');
  assert.equal(st.dueMiles, 48500);
  assert.equal(st.dueDate, '2026-10-11');
  assert.equal(ruleText(ruleFor(s, itemById('oil')), 'oil'), 'Every 7,500 miles or 6 months, whichever comes first');
});

test('an item that was only logged can be given an alert, and one with an alert can lose it', () => {
  let s = O.setRule(base(), 'battery', { every: { months: 48 } }, NOW);
  assert.equal(statusOf(s, itemById('battery'), '2026-04-11').dueDate, '2030-04-11');
  s = O.setRule(s, 'oil', { off: true }, NOW);
  assert.deepEqual(s.car.rules.oil, { off: true });
  assert.equal(statusOf(s, itemById('oil'), '2026-04-11').state, 'none');
});

test('a rule the same as the usual one is not kept as a change', () => {
  let s = O.setRule(base(), 'oil', { every: { miles: 7500 } }, NOW);
  s = O.setRule(s, 'oil', { every: { miles: 5000, months: 12 } }, NOW);
  assert.deepEqual(s.car.rules, {});
  s = O.setRule(s, 'battery', { off: true }, NOW);                                   // it never had one
  assert.deepEqual(s.car.rules, {});
  s = O.setRule(s, 'rotation', { every: { miles: 7000 }, countFrom: ['tires'] }, NOW);
  assert.deepEqual(s.car.rules, {});
});

test('a rule can go back to the usual one', () => {
  const s1 = O.setRule(base(), 'oil', { every: { miles: 7500 } }, NOW);
  const s2 = O.resetRule(s1, 'oil', NOW);
  assert.deepEqual(s2.car.rules, {});
  assert.equal(O.resetRule(s2, 'oil', NOW), s2);
});

test('the other kinds of rule are kept in one shape', () => {
  assert.deepEqual(O.cleanRule({ yearly: '07-04' }, 'wipers'), { yearly: '07-04' });
  assert.deepEqual(O.cleanRule({ after: 'tires' }, 'alignment'), { after: 'tires' });
  assert.deepEqual(O.cleanRule({ every: { months: 60, miles: 60000 }, first: { months: 120 } }, 'coolant'), { first: { months: 120 }, every: { miles: 60000, months: 60 } });
  assert.deepEqual(O.cleanRule({ every: { miles: 6000 }, countFrom: ['tires', 'rotation', 'tires', 'nothing'] }, 'rotation'), { every: { miles: 6000 }, countFrom: ['rotation', 'tires'] });
  assert.deepEqual(O.cleanRule(null, 'oil'), { off: true });
});

test('a rule that cannot work is refused with a sentence that says why', () => {
  const bad = (rule, id, why) => assert.throws(() => O.setRule(base(), id, rule, NOW), (e) => e instanceof O.Problem && why.test(e.message));
  bad({ every: {} }, 'oil', /miles, in time, or both/);
  bad({ every: { miles: 0 } }, 'oil', /whole number above zero/);
  bad({ every: { miles: 5000.5 } }, 'oil', /whole number above zero/);
  bad({ every: { months: -3 } }, 'oil', /whole number above zero/);
  bad({ every: { miles: 5000 }, first: {} }, 'oil', /first one/);
  bad({ yearly: '02-30' }, 'wipers', /every year/);
  bad({ yearly: '02-29' }, 'wipers', /every year/);
  bad({ yearly: 'Jan 1' }, 'wipers', /every year/);
  bad({ after: 'tires' }, 'tires', /other item/);
  bad({ after: 'nothing' }, 'alignment', /other item/);
  bad({ every: { miles: 5000 } }, 'nothing', /No such item/);
});

test('ids are short, safe in a file name, and different each time', () => {
  const ids = new Set(Array.from({ length: 500 }, () => O.newId('v')));
  assert.equal(ids.size, 500);
  for (const id of ids) assert.match(id, /^v[a-z2-9]{10}$/);
});
