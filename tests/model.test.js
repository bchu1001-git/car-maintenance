import { test } from 'node:test';
import assert from 'node:assert/strict';
import { itemById, ITEMS } from '../js/items.js';
import * as M from '../js/model.js';
import { visit, records } from './fixtures.js';

const oil = itemById('oil');
const status = (state, id, today) => M.statusOf(state, itemById(id), today);

// ---------- pace and odometer ----------

test('the pace comes from the last 12 months of readings only', () => {
  const state = records([
    visit('2022-06-01', 20000, 'oil'),      // a fast first year that must not count
    visit('2024-01-10', 60000, 'oil'),
    visit('2024-07-10', 61820, 'oil'),      // 182 days before the newest
    visit('2025-01-08', 63640, 'oil'),
  ]);
  const p = M.pace(M.readings(state));
  assert.equal(p.basis, '12 months');
  assert.equal(p.from.date, '2024-01-10');
  assert.equal(p.days, 364);
  assert.equal(p.perDay, 3640 / 364);
});

test('with under a month of recent readings the pace falls back to all of them, and to none with one reading', () => {
  const state = records([visit('2022-01-01', 10000, 'oil'), visit('2025-01-01', 40000, 'oil'), visit('2026-06-01', 50000, 'oil'), visit('2026-06-11', 50100, 'oil')]);
  // the only reading within a year of the newest is 10 days before it
  assert.equal(M.pace(M.readings(state)).basis, 'all');
  assert.equal(M.pace(M.readings(records([visit('2026-06-01', 50000, 'oil')]))).perDay, 0);
});

test('typed readings count beside visits, and a rough mileage does not', () => {
  const state = records([visit('2026-01-01', 30000, 'oil'), visit('2026-03-01', 31000, 'oil', { milesApprox: true }), visit('2026-04-01', null, 'wipers')], { readings: [{ id: 'r1', date: '2026-05-01', miles: 31200, from: 'app' }] });
  assert.deepEqual(M.readings(state).map((r) => r.miles), [30000, 31200]);
});

test('today\'s odometer is the last reading carried on at the pace', () => {
  const state = records([visit('2026-01-01', 30000, 'oil'), visit('2026-04-11', 31000, 'oil')]);   // 10 miles a day
  const odo = M.odometer(state, '2026-04-21');
  assert.equal(odo.last.miles, 31000);
  assert.equal(odo.miles, 31100);
  assert.equal(M.odometer(state, '2026-04-11').miles, 31000);
});

test('the mileage on a day between two readings is read off the line between them', () => {
  const rs = [{ date: '2026-01-01', miles: 1000 }, { date: '2026-01-11', miles: 2000 }];
  assert.equal(M.milesAt(rs, '2026-01-06'), 1500);
  assert.equal(M.milesAt(rs, '2026-01-11'), 2000);
  assert.equal(M.milesAt(rs, '2026-01-21', 10), 2100);
  assert.equal(M.milesAt(rs, '2025-12-22', 10), 900);
});

// ---------- miles and months ----------

// Ten miles a day makes the sums easy: readings 100 days apart, 1,000 miles apart.
const steady = (extra = []) => records([visit('2026-01-01', 40000, 'brakes'), visit('2026-04-11', 41000, 'oil'), ...extra]);

test('an item with miles and months falls due at whichever comes first', () => {
  // oil: 5,000 miles or 12 months from 41,000 on April 11. At 10 miles a day the miles come first.
  const s = status(steady(), 'oil', '2026-04-11');
  assert.equal(s.state, 'later');
  assert.equal(s.dueMiles, 46000);
  assert.equal(s.dueDate, '2027-04-11');
  assert.equal(s.projected, '2027-08-24');      // 500 days on
  assert.equal(s.by, 'time');
  assert.equal(s.when, '2027-04-11');
  assert.equal(s.main.text, '0 of 365 days');
});

test('at a faster pace the mileage decides the day', () => {
  const state = records([visit('2026-01-01', 38000, 'brakes'), visit('2026-04-11', 41000, 'oil')]);   // 30 miles a day
  const s = status(state, 'oil', '2026-04-21');
  assert.equal(s.by, 'miles');
  assert.equal(s.when, '2026-09-25');           // 4,700 miles left at 30 a day is 157 days
  assert.equal(s.main.text, '300 of 5,000 mi');
  assert.equal(M.whenLabel(s, '2026-04-21'), 'About Sep 25');
});

test('an alert is owed from 500 miles or 30 days ahead, and not a mile or a day sooner', () => {
  // by the miles: a transmission service at 41,000 is due at 91,000. The car is driven so little here
  // that 500 miles is months away, so only the mileage rule can be what raises it.
  const at = (miles) => status(records([visit('2020-01-01', 41000, 'transmission'), visit('2026-01-01', 90000, 'brakes')], { readings: [{ id: 'r', date: '2026-06-01', miles, from: 'app' }] }), 'transmission', '2026-06-01').state;
  assert.equal(at(90499), 'later');     // 501 miles left
  assert.equal(at(90500), 'soon');      // 500 left
  assert.equal(at(91000), 'due');
  // by the calendar: due 2027-04-11
  const slow = (today) => status(records([visit('2026-01-01', 40990, 'brakes'), visit('2026-04-11', 41000, 'oil')]), 'oil', today).state;
  assert.equal(slow('2027-03-11'), 'later');          // 31 days left
  assert.equal(slow('2027-03-12'), 'soon');           // 30 days left
  assert.equal(slow('2027-04-11'), 'due');
});

test('years are shown for a long limit and capped once it has passed', () => {
  const state = steady([visit('2023-04-01', 20000, 'brake-fluid')]);
  assert.equal(status(state, 'brake-fluid', '2026-04-11').main.text, '3 of 3 years');
  assert.equal(status(state, 'brake-fluid', '2026-04-11').state, 'due');
  assert.equal(status(state, 'brake-fluid', '2024-06-13').main.text, '1.2 of 3 years');     // 439 days
  assert.equal(M.whenLabel(status(state, 'brake-fluid', '2024-06-13'), '2024-06-13'), 'By Apr 1, 2026');
});

test('a rotation counts from new tires as well as from the last rotation', () => {
  const state = steady([visit('2025-06-01', 33000, 'rotation'), visit('2026-04-11', 41000, 'tires')]);
  assert.equal(status(state, 'rotation', '2026-04-11').dueMiles, 48000);
  const later = steady([visit('2026-04-11', 41000, 'tires'), visit('2026-12-01', 43300, 'rotation')]);
  assert.equal(status(later, 'rotation', '2026-12-01').dueMiles, 50300);
});

test('a visit with no mileage is placed on the line between the readings around it', () => {
  const state = records([visit('2026-01-01', 40000, 'oil'), visit('2026-02-20', null, 'transmission'), visit('2026-04-11', 41000, 'oil')]);
  assert.equal(status(state, 'transmission', '2026-04-11').dueMiles, 40500 + 50000);
});

// ---------- the first one counts from new ----------

test('coolant counts from the day the car was new, then from the last change', () => {
  const state = steady();
  const first = status(state, 'coolant', '2026-04-11');
  assert.equal(first.dueDate, '2029-05-10');          // ten years from in service
  assert.equal(first.dueMiles, 120012);
  assert.equal(first.main.text, '6.9 of 10 years');
  const changed = steady([visit('2026-04-11', 41000, 'coolant')]);
  const next = status(changed, 'coolant', '2026-04-11');
  assert.equal(next.dueMiles, 101000);
  assert.equal(next.dueDate, '2031-04-11');
});

test('an inspection or a purchase does not restart the count', () => {
  const inspected = steady([visit('2026-04-11', 41000, [{ item: 'coolant', only: 'checked', note: 'level low' }])]);
  assert.equal(status(inspected, 'coolant', '2026-04-11').dueDate, '2029-05-10');
  assert.equal(M.logged(inspected, 'coolant').length, 1);
  assert.equal(M.lastDone(inspected, ['coolant']), null);
});

test('a part bought since the item was last done is waiting to be fitted', () => {
  const bought = steady([visit('2026-01-01', null, 'wipers'), visit('2026-12-10', null, [{ item: 'wipers', only: 'bought' }])]);
  assert.equal(M.boughtWaiting(bought, 'wipers').date, '2026-12-10');
  const fitted = steady([visit('2026-12-10', null, [{ item: 'wipers', only: 'bought' }]), visit('2027-01-01', null, 'wipers')]);
  assert.equal(M.boughtWaiting(fitted, 'wipers'), null);
  assert.equal(M.boughtWaiting(steady(), 'wipers'), null);
});

// ---------- once a year ----------

test('a yearly item is due each January 1, and doing it a little early still counts for that year', () => {
  const on = (doneOn, today) => status(steady([visit(doneOn, null, 'wipers')]), 'wipers', today);
  assert.equal(on('2026-01-01', '2026-12-24').when, '2027-01-01');
  assert.equal(on('2026-01-01', '2026-12-24').state, 'soon');
  assert.equal(on('2026-01-01', '2026-12-24').main.text, '357 of 365 days');
  assert.equal(M.whenLabel(on('2026-01-01', '2026-12-24'), '2026-12-24'), 'Jan 1');
  assert.equal(on('2026-01-01', '2026-06-01').state, 'later');
  assert.equal(on('2026-01-01', '2027-01-03').state, 'due');
  assert.equal(on('2026-12-28', '2026-12-29').when, '2028-01-01');     // fitted four days early
  assert.equal(on('2026-01-16', '2026-02-01').when, '2027-01-01');     // fitted two weeks late
});

test('a yearly item never logged is due at the next January 1', () => {
  assert.equal(status(steady(), 'cabin-filter', '2026-04-11').when, '2027-01-01');
});

// ---------- due after something else ----------

test('alignment is due once tires are newer than the last alignment, and not before', () => {
  assert.equal(status(steady([visit('2025-01-01', 30000, 'alignment')]), 'alignment', '2026-04-11').state, 'waiting');
  const owed = steady([visit('2025-01-01', 30000, 'alignment'), visit('2026-04-10', 40990, 'tires')]);
  assert.equal(status(owed, 'alignment', '2026-04-11').state, 'due');
  assert.equal(status(owed, 'alignment', '2026-04-11').main.text, 'new tires');
  const done = steady([visit('2026-04-10', 40990, 'tires'), visit('2026-04-11', 41000, 'alignment')]);
  assert.equal(status(done, 'alignment', '2026-04-11').state, 'waiting');
  assert.equal(status(steady(), 'alignment', '2026-04-11').state, 'waiting');
});

// ---------- a car's own rules ----------

test('a car can switch a rule off or replace it', () => {
  const state = steady();
  state.car.rules = { oil: { off: true }, transmission: { every: { miles: 30000 } }, battery: { every: { months: 48 } } };
  assert.equal(status(state, 'oil', '2026-04-11').state, 'none');
  assert.equal(status(steady([visit('2026-01-01', 40000, 'transmission')]), 'transmission', '2026-04-11').dueMiles, 90000);
  const mine = steady([visit('2026-01-01', 40000, 'transmission')]);
  mine.car.rules = { transmission: { every: { miles: 30000 } } };
  assert.equal(status(mine, 'transmission', '2026-04-11').dueMiles, 70000);
  assert.equal(M.ruleFor(state, itemById('battery')).every.months, 48);
});

test('an item with a rule but no visit counts from the day the car was bought, and says so', () => {
  const s = status(steady(), 'spark-plugs', '2026-04-11');
  assert.equal(s.dueMiles, 95000);
  assert.equal(s.assumed, true);
});

test('something more than two years off is given as a mileage or a month, not a day', () => {
  const state = steady([visit('2026-04-11', 41000, ['transmission', 'tires'])]);
  assert.equal(M.whenLabel(status(state, 'transmission', '2026-04-11'), '2026-04-11'), 'At 91,000 mi');
  assert.equal(M.whenLabel(status(state, 'tires', '2026-04-11'), '2026-04-11'), 'By Apr 2036');
});

// ---------- the rule in words ----------

test('each kind of rule reads as a plain sentence', () => {
  const text = (id) => M.ruleText(itemById(id).rule, id);
  assert.equal(text('oil'), 'Every 5,000 miles or 12 months, whichever comes first');
  assert.equal(text('rotation'), 'Every 7,000 miles, counted from new tires too');
  assert.equal(text('air-filter'), 'Every 37,500 miles or 3 years, whichever comes first');
  assert.equal(text('brake-fluid'), 'Every 3 years');
  assert.equal(text('coolant'), 'At 120,000 miles or 10 years, whichever comes first. After that, every 60,000 miles or 5 years.');
  assert.equal(text('wipers'), 'Every year on January 1');
  assert.equal(text('alignment'), 'When new tires go on');
  assert.equal(text('tires'), 'Every 10 years');
  assert.equal(M.ruleText(null), 'Logged only. No alert.');
});

// ---------- Home ----------

test('Next visits groups what is due by who does it and when, soonest first', () => {
  const state = steady([
    visit('2023-04-01', 20000, 'brake-fluid'),          // due: 3 years up
    visit('2023-04-05', 20040, 'air-filter'),           // due: 3 years up
    visit('2026-01-01', null, ['wipers', 'cabin-filter']),
    visit('2026-04-10', 40990, 'tires'),                // makes alignment due
  ]);
  const errands = M.nextVisits(state, '2026-04-11');
  assert.deepEqual(errands.map((e) => `${e.title} / ${e.label}: ${e.rows.map((r) => r.item.name).join(', ')}`), [
    'Do it yourself / Due now: Engine air filter',
    'Shop visit / Due now: Brake fluid, Alignment',        // the longest overdue first
    'Do it yourself / Jan 1, 2027: Cabin air filter, Wipers',
    'Shop visit / By Apr 11, 2027: Oil and filter',
    'Costco / About Mar 10, 2028: Rotation and balance',   // 6,990 miles at 10 a day is 699 days
  ]);
  assert.equal(errands[0].state, 'due');
});

test('Next visits leaves out what is more than two years off and what is waiting on something else', () => {
  const names = M.nextVisits(steady(), '2026-04-11').flatMap((e) => e.rows.map((r) => r.item.id));
  assert.ok(!names.includes('transmission'));     // 50,000 miles at 10 a day
  assert.ok(!names.includes('alignment'));        // waiting for tires
  assert.ok(names.includes('oil'));
});

test('Everything puts every scheduled item in a band and lists the rest as logged only', () => {
  const state = steady([visit('2023-04-01', 20000, 'brake-fluid'), visit('2026-01-01', null, 'wipers'), visit('2025-08-01', 39000, 'battery')]);
  const all = M.everything(state, '2026-12-24');
  assert.deepEqual(all.bands.map((b) => b.title), ['Due now', 'Next 6 months', 'Later']);
  const scheduled = all.bands.flatMap((b) => b.rows.map((r) => r.item.id));
  assert.equal(scheduled.length, 11);
  assert.equal(all.loggedOnly.length + scheduled.length, ITEMS.length);
  const battery = all.loggedOnly.find((r) => r.item.id === 'battery');
  assert.equal(battery.times, 1);
  assert.equal(battery.last.date, '2025-08-01');
  assert.ok(all.bands[1].rows.some((r) => r.item.id === 'wipers'));
});

test('there are 38 items and Other, 11 of them with a rule', () => {
  assert.equal(ITEMS.length, 39);
  assert.equal(ITEMS.filter((i) => i.rule).length, 11);
  assert.equal(new Set(ITEMS.map((i) => i.id)).size, 39);
  assert.equal(oil.name, 'Oil and filter');
});
