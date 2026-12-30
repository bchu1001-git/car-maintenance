// Which Car to-dos are owed, what they say, when the odometer email is owed, and what a reply means.

import test from 'node:test';
import assert from 'node:assert/strict';
import { ITEMS } from '../js/items.js';
import { todayIn } from '../js/dates.js';
import * as A from '../js/alerts.js';
import { visit, records } from './fixtures.js';

/** Records where only the named items can raise an alert, so each test looks at one thing. */
function car(visits, alerting, extra = {}) {
  const rules = {};
  for (const item of ITEMS) if (item.rule && !alerting.includes(item.id)) rules[item.id] = { off: true };
  const state = records(visits, extra);
  state.car.rules = rules;
  return state;
}
const typed = (date, miles, from = 'app') => ({ id: 'r' + date.replace(/-/g, '') + from, date, miles, from, at: date + 'T12:00:00.000Z' });
const oilLog = () => [visit('2025-01-10', 35000, ['oil']), visit('2026-01-10', 40000, ['oil'], { shop: 'Corner Garage', jobs: [{ item: 'oil', amount: 8950 }] })];

test('an item inside its lead time owes a to-do dated the day it is due', () => {
  const [a] = A.alertsNow(car(oilLog(), ['oil']), '2026-12-20');
  assert.equal(a.key, 'oil-20260110-soon');
  assert.equal(a.kind, 'soon');
  assert.equal(a.title, 'Car: Oil and filter, due Jan 10');
  assert.equal(a.date, '2027-01-10');
  const lines = a.note.split('\n');
  assert.equal(lines[0], 'Due by Jan 10, 2027 or at 45,000 mi, whichever comes first.');
  assert.match(lines[1], /^The odometer is at about 44,\d{3} mi\.$/);
  assert.equal(lines[2], 'Last done Jan 10, 2026 at 40,000 mi (Corner Garage, $89.50).');
  assert.equal(lines[lines.length - 1], 'When it is done, log it in the Car app. Ticking this off does not log it.');
});

test('nothing is owed while an item is further off than the lead time', () => {
  assert.deepEqual(A.alertsNow(car(oilLog(), ['oil']), '2026-11-01'), []);
});

test('once the day has come it owes a second one, under its own key, dated the day it fell due', () => {
  const [a] = A.alertsNow(car(oilLog(), ['oil']), '2027-01-15');
  assert.equal(a.key, 'oil-20260110-due');
  assert.equal(a.title, 'Car: Oil and filter, due now');
  assert.equal(a.date, '2027-01-10');
});

test('doing the service again starts a new count, and so a new to-do', () => {
  const log = [...oilLog(), visit('2027-01-20', 44900, ['oil'])];
  assert.deepEqual(A.alertsNow(car(log, ['oil']), '2027-02-01'), []);
  assert.equal(A.alertsNow(car(log, ['oil']), '2028-01-05')[0].key, 'oil-20270120-soon');
});

test('a mileage limit that comes first is dated the day the pace reaches it, and says about', () => {
  const log = [visit('2026-01-10', 40000, ['rotation']), visit('2026-12-10', 46700, ['other'])];
  const [a] = A.alertsNow(car(log, ['rotation']), '2026-12-12');
  assert.equal(a.key, 'rotation-20260110-soon');
  assert.match(a.title, /^Car: Rotation and balance, due about (Dec|Jan) \d+$/);
  assert.match(a.date, /^202[67]-\d\d-\d\d$/);
  assert.ok(a.date > '2026-12-12');
  assert.match(a.note, /^Due at 47,000 mi\.\n/);
  assert.match(a.note, /\nAt Costco\.\n/);
});

test('a count that starts from another item says so, and never quotes that item’s cost as its own', () => {
  const log = [visit('2026-01-10', 40000, [{ item: 'tires', amount: 75296 }]), visit('2026-12-10', 46700, ['other'])];
  const [a] = A.alertsNow(car(log, ['rotation']), '2026-12-12');
  assert.match(a.note, /\nCounted from new tires, Jan 10, 2026 at 40,000 mi\.\n/);
  assert.ok(!a.note.includes('752.96'));
});

test('a yearly item is keyed by the day it is due, and says what was bought for it', () => {
  const log = [visit('2026-01-03', 40000, ['wipers']), visit('2026-12-05', 44000, [{ item: 'wipers', only: 'bought', amount: 3200 }])];
  const [a] = A.alertsNow(car(log, ['wipers']), '2026-12-20');
  assert.equal(a.key, 'wipers-20270101-soon');
  assert.equal(a.title, 'Car: Wipers, due Jan 1');
  assert.equal(a.date, '2027-01-01');
  assert.match(a.note, /^Due every year on January 1\.\n/);
  assert.match(a.note, /\nBought Dec 2026, not fitted yet\.\n/);
  assert.match(a.note, /\nOne you do yourself\.\n/);
  assert.equal(A.alertsNow(car(log, ['wipers']), '2027-01-09')[0].key, 'wipers-20270101-due');
});

test('an item that follows another is owed once, from the day the other was done', () => {
  const log = [visit('2026-12-24', 44000, ['tires'])];
  const [a] = A.alertsNow(car(log, ['alignment']), '2026-12-26');
  assert.equal(a.key, 'alignment-20261224-due');
  assert.equal(a.date, '2026-12-24');
  assert.match(a.note, /^Due because new tires went on Dec 24, 2026\.\n/);
  assert.deepEqual(A.alertsNow(car([...log, visit('2026-12-30', 44050, ['alignment'])], ['alignment']), '2027-01-02'), []);
});

test('an item never logged says it is counted from when the car was bought', () => {
  const [a] = A.alertsNow(car([visit('2026-12-01', 44000, ['other'])], ['brake-fluid']), '2026-12-20');
  assert.equal(a.key, 'brake-fluid-start-due');
  assert.match(a.note, /\nNot in the log yet, so it is counted from when you got the car\.\n/);
});

test('a reading nobody has checked raises nothing and settles nothing', () => {
  const unchecked = visit('2027-01-05', 44900, ['oil'], { review: true });
  const [a] = A.alertsNow(car([...oilLog(), unchecked], ['oil']), '2027-01-15');
  assert.equal(a.key, 'oil-20260110-due');
});

test('a switched-off rule raises nothing', () => {
  assert.deepEqual(A.alertsNow(car(oilLog(), []), '2027-01-15'), []);
});

// ---------- which to write ----------

const soon = { key: 'oil-20260110-soon', item: 'oil', cycle: '20260110', kind: 'soon' };
const due = { key: 'oil-20260110-due', item: 'oil', cycle: '20260110', kind: 'due' };
const ledgerWith = (...keys) => ({ ...A.emptyLedger(), todos: keys.map((key) => ({ key })) });
const todoWith = (...tasks) => ({ tasks, archive: [], deleted: [] });

test('an alert already written is never owed again', () => {
  assert.deepEqual(A.owed([soon], ledgerWith(), todoWith()), [soon]);
  assert.deepEqual(A.owed([soon], ledgerWith(soon.key), todoWith()), []);
  assert.deepEqual(A.owed([due], ledgerWith(soon.key, due.key), todoWith()), []);
});

test('the second to-do waits while the first is still open, and is written once it is not', () => {
  const open = { id: 'car-' + soon.key, completed: false };
  assert.deepEqual(A.owed([due], ledgerWith(soon.key), todoWith(open)), []);
  assert.deepEqual(A.owed([due], ledgerWith(soon.key), todoWith()), [due]);                       // completed or deleted in ToDo
  assert.deepEqual(A.owed([due], ledgerWith(soon.key), todoWith({ ...open, completed: true })), [due]);
  assert.deepEqual(A.owed([due], ledgerWith(), todoWith()), [due]);                               // it was due before the check ever ran
  const other = { id: 'car-brake-fluid-start-soon', completed: false };
  assert.deepEqual(A.owed([due], ledgerWith(), todoWith(other)), [due]);
});

test('a to-do reminds at nine on the morning after it is written', () => {
  const t = A.todoFor({ key: 'k', title: 'Car: x', note: 'n', date: '2027-01-10' }, '2026-12-31');
  assert.deepEqual(t, { key: 'k', title: 'Car: x', note: 'n', date: '2027-01-10', remindAt: '2027-01-01T09:00' });
});

// ---------- the check's own file ----------

test('the check’s file reads back as it was written, and anything else is refused', () => {
  const l = A.emptyLedger();
  l.checked = '2026-12-26';
  l.at = '2026-12-26T11:17:00.000Z';
  l.todos.push({ key: 'oil-20260110-soon', item: 'oil', kind: 'soon', title: 'Car: Oil and filter, due Jan 10', date: '2027-01-10', written: '2026-12-26' });
  l.asked['2027-02'] = { on: '2027-02-01', issue: 7 };
  l.failing = { what: 'No key', since: '2026-12-26', checks: 2, issue: 9 };
  const text = A.serializeLedger(l);
  assert.deepEqual(A.readLedger(text), l);
  assert.equal(A.serializeLedger(A.readLedger(text)), text);
  for (const bad of ['', 'not json', '[]', '{"v":2,"todos":[],"asked":{}}', '{"v":1,"todos":[{}],"asked":{}}', '{"v":1,"todos":[],"asked":[]}']) assert.equal(A.readLedger(bad), null);
});

// ---------- the odometer email ----------

test('the email is owed when the month before had nothing typed, and only once a month', () => {
  const log = [visit('2026-10-05', 43000, ['oil'])];
  const state = records(log, { readings: [typed('2026-11-20', 43500)] });
  const o = A.odometerOwed(state, '2027-01-01', A.emptyLedger());
  assert.equal(o.month, '2027-01');
  assert.equal(o.before, '2026-12-01');
  assert.deepEqual([o.last.miles, o.last.date], [43500, '2026-11-20']);
  assert.equal(A.odometerOwed(state, '2027-01-04', { ...A.emptyLedger(), asked: { '2027-01': { on: '2027-01-01', issue: 3 } } }), null);
  assert.ok(A.odometerOwed(state, '2027-01-04', A.emptyLedger()), 'a check that missed the 1st still asks');
});

test('a reading or a visit with its mileage in the month before means no email', () => {
  assert.equal(A.odometerOwed(records([], { readings: [typed('2026-12-02', 44000)] }), '2027-01-01', A.emptyLedger()), null);
  assert.equal(A.odometerOwed(records([visit('2026-12-30', 44100, ['oil'])]), '2027-01-01', A.emptyLedger()), null);
  assert.equal(A.odometerOwed(records([], { readings: [typed('2026-11-02', 43000), typed('2027-01-01', 44200)] }), '2027-01-01', A.emptyLedger()), null, 'typed today, before the check ran');
});

test('a reading that came from a reply, or from an unchecked invoice, does not count', () => {
  const byEmail = records([], { readings: [typed('2026-11-02', 43000), typed('2026-12-01', 43600, 'email')] });
  assert.equal(A.odometerOwed(byEmail, '2027-01-01', A.emptyLedger()).month, '2027-01');
  const unchecked = records([visit('2026-11-02', 43000, ['oil']), visit('2026-12-15', 43900, ['other'], { review: true })]);
  assert.equal(A.odometerOwed(unchecked, '2027-01-01', A.emptyLedger()).month, '2027-01');
});

test('a car with no mileage at all is not asked', () => {
  assert.equal(A.odometerOwed(records([]), '2027-01-01', A.emptyLedger()), null);
});

test('the email names the month, links the app, and mentions whoever owns the records', () => {
  const owed = { month: '2027-01', before: '2026-12-01', last: { miles: 43500, date: '2026-11-20' } };
  const mail = A.odometerEmail({ owner: 'someone', site: 'https://someone.github.io/car-maintenance/', owed });
  assert.equal(mail.title, 'Car: odometer check, January 2027');
  assert.ok(mail.title.startsWith(A.ODOMETER_TITLE));
  assert.match(mail.body, /^@someone No odometer reading was typed into the Car app in December\.\n/);
  assert.match(mail.body, /https:\/\/someone\.github\.io\/car-maintenance\/\n/);
  assert.match(mail.body, /The last reading the app has is 43,500 mi on Nov 20, 2026\./);
  const trial = A.odometerEmail({ owner: 'someone', site: '', owed, test: true });
  assert.ok(A.isTestTitle(trial.title) && !A.isTestTitle(mail.title));
  assert.match(trial.body, /nothing is saved/);
});

test('a reply is read only when its first line is one number', () => {
  const yes = { '82450': 82450, '82,450': 82450, ' 82450 miles\n\n-- \nA signature 555 0100': 82450, 'About 82450 mi': 82450, '82450.6': 82450, '\n\n82450\n> On Jan 1, someone wrote:': 82450 };
  for (const [text, miles] of Object.entries(yes)) assert.equal(A.milesFromReply(text), miles, text);
  for (const text of ['', 'no idea', '82450 on the 2nd', '82 450', '> 82450', '0', '82,45', '12345678', 'x'.repeat(80) + ' 82450']) assert.equal(A.milesFromReply(text), null, text);
});

test('a reading from a reply is saved as one that came by email, unless the app would have asked about it', () => {
  const state = records([visit('2026-12-10', 44000, ['oil'])]);
  const ok = A.replyReading(state, 44210, '2027-01-02', '2027-01-02T14:00:00.000Z');
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.state.readings.map((r) => [r.date, r.miles, r.from]), [['2027-01-02', 44210, 'email']]);
  assert.match(A.replyReading(state, 43000, '2027-01-02', 'now').why, /^43,000 is lower than the last reading \(44,000 mi on Dec 10, 2026\)\.$/);
  assert.match(A.replyReading(state, 144210, '2027-01-02', 'now').why, /a long way above/);
});

test('today is worked out where the car is, not where GitHub is', () => {
  const at = new Date('2027-01-01T05:00:00Z');
  assert.equal(todayIn('America/Los_Angeles', at), '2026-12-31');
  assert.equal(todayIn('Asia/Tokyo', at), '2027-01-01');
  assert.equal(todayIn('UTC', at), '2027-01-01');
  assert.equal(todayIn('Nowhere/At_All', at), null);
});
