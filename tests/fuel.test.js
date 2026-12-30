// Fuel: fill-ups, the tanks they make, the numbers on the Fuel tab, and how fill-ups travel.
// Everything here is made up.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as F from '../js/fuel.js';
import * as O from '../js/ops.js';
import * as M from '../js/model.js';
import * as A from '../js/alerts.js';
import * as Files from '../js/sync/files.js';
import { mergeRecords } from '../js/sync/merge.js';
import { syncRecords } from '../js/sync/sync.js';
import { createClient } from '../js/sync/github.js';
import { copyText, readCopy, compareCopy, loadCopy } from '../js/copy.js';
import { loadRecords } from '../robots/daily-check.mjs';
import { fakeGitHub } from './fake-github.js';
import { visit, records } from './fixtures.js';

const NOW = '2026-06-20T10:00:00.000Z';
const at = (n) => `2026-06-2${n}T10:00:00.000Z`;
/** A fill-up. Gallons and dollars are given as plain numbers. */
const fill = (id, date, miles, gallons, dollars, over = {}) => ({ id, date, miles, gallons, paid: Math.round(dollars * 100), station: 'Corner Gas', updated: NOW, ...over });
const withFills = (list, extra = {}) => records([], { fillups: list, ...extra });
const near = (a, b, eps = 0.005) => assert.ok(Math.abs(a - b) < eps, `${a} is not about ${b}`);

// ---------- tanks ----------

test('a tank runs from one full fill-up to the next', () => {
  const ts = F.tanks([fill('a', '2026-05-01', 40000, 12, 42), fill('b', '2026-05-10', 40300, 10, 35), fill('c', '2026-05-20', 40630, 11, 38.5)]);
  assert.equal(ts.length, 2);
  assert.deepEqual({ ...ts[0], mpg: undefined }, { id: 'b', date: '2026-05-10', from: '2026-05-01', days: 9, miles: 300, gallons: 10, paid: 3500, mpg: undefined, fills: 1, station: 'Corner Gas' });
  near(ts[0].mpg, 30);
  near(ts[1].mpg, 30);
});

test('the first fill-up only starts the count', () => {
  assert.deepEqual(F.tanks([fill('a', '2026-05-01', 40000, 12, 42)]), []);
  assert.deepEqual(F.tanks([]), []);
});

test('a fill-up that was not full adds its gallons to the tank it is part of', () => {
  const ts = F.tanks([
    fill('a', '2026-05-01', 40000, 12, 42),
    fill('b', '2026-05-06', 40150, 4, 14, { partial: true }),
    fill('c', '2026-05-12', 40300, 6, 21),
  ]);
  assert.equal(ts.length, 1);
  assert.equal(ts[0].miles, 300);
  assert.equal(ts[0].gallons, 10);
  assert.equal(ts[0].paid, 3500);
  assert.equal(ts[0].fills, 2);
  near(ts[0].mpg, 30);
});

test('a fill-up marked as following a missed one ends the count before it and starts a new one', () => {
  const ts = F.tanks([
    fill('a', '2026-05-01', 40000, 12, 42),
    fill('b', '2026-05-20', 40600, 10, 35, { missed: true }),       // 600 miles on 10 gallons would be 60 mpg
    fill('c', '2026-05-29', 40900, 10, 35),
  ]);
  assert.deepEqual(ts.map((t) => t.id), ['c']);
  near(ts[0].mpg, 30);
});

test('a partial fill-up after a missed one waits for the next full tank', () => {
  const ts = F.tanks([
    fill('a', '2026-05-01', 40000, 12, 42),
    fill('b', '2026-05-10', 40300, 4, 14, { partial: true, missed: true }),
    fill('c', '2026-05-15', 40450, 9, 31),
    fill('d', '2026-05-24', 40750, 10, 35),
  ]);
  assert.deepEqual(ts.map((t) => t.id), ['d']);
});

test('gallons are added up to the thousandth', () => {
  const t = F.together(F.tanks([fill('a', '2026-05-01', 40000, 12, 42), fill('b', '2026-05-10', 40300, 10.1, 35), fill('c', '2026-05-20', 40600, 10.2, 36)]));
  assert.equal(t.gallons, 20.3);
  assert.equal(t.miles, 600);
  near(t.mpg, 600 / 20.3);
  near(t.perMile, 7100 / 600);
  near(t.perDollar, 600 / 71);
});

// ---------- the numbers ----------

const YEAR = [
  fill('a', '2025-11-28', 38000, 12, 42, { station: 'Costco' }),
  fill('b', '2025-12-20', 38330, 11, 33, { station: 'Costco' }),
  fill('c', '2026-04-30', 40000, 12, 48, { station: 'Shell', missed: true }),
  fill('d', '2026-05-10', 40300, 10, 36, { station: 'Costco' }),
  fill('e', '2026-05-20', 40580, 10, 40, { station: 'shell' }),
  fill('f', '2026-06-01', 40900, 10, 35, { station: 'Costco' }),
  fill('g', '2026-06-12', 41210, 10, 37, { station: 'Costco' }),
];

test('the summary: last tank, the last few, all time', () => {
  const s = F.summary(withFills(YEAR), '2026-06-20');
  assert.equal(s.count, 7);
  assert.equal(s.first, '2025-11-28');
  assert.deepEqual(s.tanks.map((t) => t.id), ['b', 'd', 'e', 'f', 'g']);
  near(s.last.mpg, 31);
  assert.equal(s.recent.n, 5);
  near(s.all.mpg, (330 + 300 + 280 + 320 + 310) / 51);
  near(s.all.perMile, (3300 + 3600 + 4000 + 3500 + 3700) / 1540);
});

test('the summary: spending by month and year, and an average month', () => {
  const s = F.summary(withFills(YEAR), '2026-06-20');
  assert.equal(s.spend.month, 7200);
  assert.equal(s.spend.lastMonth, 7600);
  assert.equal(s.spend.year, 19600);
  assert.equal(s.spend.lastYear, 7500);
  assert.equal(s.spend.total, 27100);
  // The last 12 months hold everything, and run from the first fill-up: 204 days.
  near(s.spend.perMonth, 27100 / (204 / 30.4375), 0.01);
});

test('the summary: price a gallon, and the stations, cheapest first', () => {
  const s = F.summary(withFills(YEAR), '2026-06-20');
  near(s.price.last, 370);
  near(s.price.year, 19600 / 52);
  near(s.price.low, 300);
  near(s.price.high, 400);
  assert.deepEqual(s.stations.map((r) => [r.name, r.fills]), [['Costco', 5], ['shell', 2]]);
  near(s.stations[0].price, (4200 + 3300 + 3600 + 3500 + 3700) / 53);
  near(s.stations[0].last, 370);
  near(s.stations[1].price, 8800 / 22);
});

test('the summary: by year, and how far a tank goes', () => {
  const s = F.summary(withFills(YEAR), '2026-06-20');
  assert.deepEqual(s.byYear.map((r) => [r.year, r.fills, r.gallons, r.paid]), [[2026, 5, 52, 19600], [2025, 2, 23, 7500]]);
  near(s.byYear[0].mpg, 1210 / 40);
  near(s.byYear[1].mpg, 30);
  near(s.range, s.recent.mpg * 14.8);
  near(s.perTank, (330 + 300 + 280 + 320 + 310) / 5);
});

test('with nothing logged the summary is empty and breaks nothing', () => {
  const s = F.summary(records([]), '2026-06-20');
  assert.equal(s.count, 0);
  assert.equal(s.last, null);
  assert.equal(s.recent.mpg, null);
  assert.equal(s.range, null);
  assert.deepEqual(s.stations, []);
  assert.equal(s.spend.perMonth, null);
});

test('the car keeps its own tank and rating only where they differ from the usual ones', () => {
  const base = records([]);
  assert.deepEqual(F.facts(base), F.USUAL);
  const same = O.setFuelFacts(base, { tank: '14.8', combined: '27', city: '24', highway: '31' }, NOW);
  assert.equal(same.car.fuel, undefined);
  const mine = O.setFuelFacts(base, { tank: '15.3', combined: 28, city: '', highway: '31' }, NOW);
  assert.deepEqual(mine.car.fuel, { tank: 15.3, city: null, combined: 28 });
  assert.deepEqual(F.facts(mine), { tank: 15.3, city: null, highway: 31, combined: 28 });
  assert.equal(mine.car.updated, NOW);
  assert.throws(() => O.setFuelFacts(base, { tank: '', combined: '27' }, NOW), O.Problem);
  assert.throws(() => O.setFuelFacts(base, { tank: 'lots', combined: '27' }, NOW), O.Problem);
  // Putting the usual ones back removes the car's own.
  assert.equal(O.setFuelFacts(mine, { tank: 14.8, combined: 27, city: 24, highway: 31 }, NOW).car.fuel, undefined);
});

// ---------- the chart ----------

/** `n` full tanks, `gap` days apart, ending on `end`. */
function many(n, gap, end) {
  const out = [];
  for (let i = n; i >= 0; i -= 1) {
    const date = new Date(Date.parse(end + 'T00:00:00Z') - i * gap * 86400000).toISOString().slice(0, 10);
    out.push(fill('t' + String(n - i).padStart(4, '0'), date, 30000 + (n - i) * 300, 10 + ((n - i) % 3), 35));
  }
  return out;
}

test('the chart shows one point a tank, in the range asked for', () => {
  const ts = F.tanks(YEAR);
  const all = F.chart(ts, 'all', '2026-06-20');
  assert.equal(all.unit, 'tank');
  assert.deepEqual(all.points.map((p) => p.date), ['2025-12-20', '2026-05-10', '2026-05-20', '2026-06-01', '2026-06-12']);
  assert.equal(all.from, '2025-12-20');
  assert.equal(all.to, '2026-06-20');
  const three = F.chart(ts, '3m', '2026-06-20');
  assert.equal(three.points.length, 4);
  near(three.together.mpg, 1210 / 40);
  assert.equal(F.chart(ts, '3m', '2027-06-20').points.length, 0);
  assert.equal(F.chart(ts, 'nonsense', '2026-06-20').points.length, 5, 'an unknown range is read as a year');
});

test('too many tanks are drawn a month at a time, and too many months a year at a time', () => {
  const weekly = F.tanks(many(150, 7, '2026-06-20'));
  assert.equal(F.chart(weekly, '1y', '2026-06-20').unit, 'tank');
  const byMonth = F.chart(weekly, 'all', '2026-06-20');
  assert.equal(byMonth.unit, 'month');
  assert.ok(byMonth.points.length <= F.MAX_POINTS && byMonth.points.length >= 34);
  assert.equal(byMonth.points.reduce((a, p) => a + p.n, 0), 150);
  const p = byMonth.points[byMonth.points.length - 1];
  assert.equal(p.label, 'Jun 2026');
  near(p.mpg, p.miles / p.gallons);
  const long = F.chart(F.tanks(many(700, 7, '2026-06-20')), 'all', '2026-06-20');
  assert.equal(long.unit, 'year');
  assert.equal(long.points[long.points.length - 1].label, '2026');
});

test('the side of the chart gets round numbers that take in every value', () => {
  const sc = F.scale([24.3, 27, 29.8]);
  assert.ok(sc.min <= 24.3 && sc.max >= 29.8);
  assert.ok(sc.ticks.length >= 3 && sc.ticks.length <= 8);
  assert.ok(sc.ticks.every((t) => Number.isInteger(t)));
  const flat = F.scale([27, 27]);
  assert.ok(flat.min < 27 && flat.max > 27);
  assert.deepEqual(F.scale([]).ticks, [0, 1]);
});

test('dates along the bottom fall on month or year starts, a few of them', () => {
  assert.deepEqual(F.dateTicks('2026-03-20', '2026-06-20').map((t) => t.label), ['Apr', 'May', 'Jun']);
  const year = F.dateTicks('2025-06-20', '2026-06-20', 4);
  assert.ok(year.length <= 4 && year.length >= 3);
  assert.ok(year.some((t) => /20\d\d/.test(t.label)));
  assert.deepEqual(F.dateTicks('2019-01-10', '2026-06-20', 4).map((t) => t.label), ['2020', '2022', '2024', '2026']);
  assert.deepEqual(F.dateTicks('2026-06-03', '2026-06-20').map((t) => t.label), ['Jun 3', 'Jun 20']);
});

// ---------- checking and saving ----------

test('a fill-up is checked before it is saved', () => {
  const s = withFills([fill('a', '2026-05-01', 40000, 12, 42), fill('c', '2026-05-20', 40600, 10, 35)]);
  const ok = F.checkFillup(s, { date: '2026-06-01', miles: 40900, gallons: 10, paid: 3500 }, '2026-06-20');
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.asks, []);
  near(ok.tank.mpg, 30);
  const no = (input, re) => { const c = F.checkFillup(s, { date: '2026-06-01', miles: 40900, gallons: 10, paid: 3500, ...input }, '2026-06-20'); assert.equal(c.ok, false); assert.match(c.why, re); };
  no({ date: '2026-07-01' }, /not come yet/);
  no({ date: 'soon' }, /day/);
  no({ miles: 40600 }, /40,600 at your fill-up on May 20, 2026\. This one must be higher/);
  no({ miles: 39000 }, /must be higher/);
  no({ date: '2026-05-10', miles: 40700 }, /must be lower/);
  no({ gallons: 0 }, /gallons/);
  no({ paid: 35.5 }, /total/);
  no({ miles: 40900.5 }, /odometer/);
});

test('numbers that look odd are asked about, not refused', () => {
  const s = withFills([fill('a', '2026-05-01', 40000, 12, 42)]);
  const asks = (input) => F.checkFillup(s, { date: '2026-06-01', miles: 40300, gallons: 10, paid: 3500, ...input }, '2026-06-20').asks.join(' ');
  assert.equal(asks({}), '');
  assert.match(asks({ paid: 350 }), /\$0\.35 a gallon/);
  assert.match(asks({ gallons: 17 }), /more than the tank holds \(14\.8 gallons\)/);
  assert.match(asks({ miles: 40600 }), /60\.0 miles per gallon.*tick the box/);
  assert.match(asks({ miles: 40090 }), /9\.0 miles per gallon/);
  assert.equal(asks({ miles: 40900, missed: true }), '', 'no tank is worked out across a missed fill-up');
  assert.equal(asks({ gallons: 17, partial: true }).includes('miles per gallon'), false);
});

test('changing a fill-up is checked against the others, not against itself', () => {
  const s = withFills([fill('a', '2026-05-01', 40000, 12, 42), fill('b', '2026-05-10', 40300, 10, 35)]);
  const c = F.checkFillup(s, { id: 'b', date: '2026-05-10', miles: 40310, gallons: 10, paid: 3500 }, '2026-06-20');
  assert.equal(c.ok, true);
  near(c.tank.mpg, 31);
});

test('saving, changing and removing a fill-up', () => {
  let s = O.saveFillup(O.emptyState(), { date: '2026-05-01', miles: 40000, gallons: 11.8424, paid: 4120, station: '  Corner   Gas ' }, NOW);
  assert.equal(s.fillups.length, 1);
  const f = s.fillups[0];
  assert.match(f.id, /^f[a-z0-9]{10}$/);
  assert.deepEqual({ ...f, id: 'x' }, { id: 'x', date: '2026-05-01', miles: 40000, gallons: 11.842, paid: 4120, station: 'Corner Gas', updated: NOW });
  s = O.saveFillup(s, { ...f, paid: 4130, partial: true }, at(1));
  assert.equal(s.fillups.length, 1);
  assert.equal(s.fillups[0].paid, 4130);
  assert.equal(s.fillups[0].partial, true);
  assert.equal(s.fillups[0].updated, at(1));
  s = O.removeFillup(s, f.id, at(2));
  assert.deepEqual(s.fillups, []);
  assert.deepEqual(s.deleted, [{ kind: 'fillup', id: f.id, at: at(2) }]);
  assert.equal(O.removeFillup(s, 'nothing', at(3)), s);
  for (const bad of [{ miles: 40000, gallons: 10, paid: 1 }, { date: '2026-05-01', gallons: 10, paid: 1 }, { date: '2026-05-01', miles: 1, paid: 1 }, { date: '2026-05-01', miles: 1, gallons: 10 }, { date: '2026-05-01', miles: 1, gallons: -2, paid: 1 }]) {
    assert.throws(() => O.saveFillup(O.emptyState(), bad, NOW), O.Problem);
  }
});

// ---------- the odometer ----------

test('the odometer typed at the pump is a reading like any other', () => {
  const s = records([visit('2026-04-11', 39000, 'oil')], { fillups: [fill('a', '2026-05-01', 40000, 12, 42), fill('b', '2026-05-21', 40600, 10, 35)] });
  const rs = M.readings(s);
  assert.deepEqual(rs.map((r) => [r.date, r.miles, r.from]), [['2026-04-11', 39000, 'visit'], ['2026-05-01', 40000, 'fuel'], ['2026-05-21', 40600, 'fuel']]);
  const odo = M.odometer(s, '2026-05-31');
  assert.equal(odo.last.miles, 40600);
  assert.ok(odo.miles > 40600, 'the guess for today carries on at the pace');
});

test('a fill-up counts as mileage typed in the app, so the odometer email is not sent', () => {
  const old = records([visit('2026-10-02', 43000, ['oil'])]);
  assert.ok(A.odometerOwed(old, '2027-01-01', A.emptyLedger()));
  const filled = { ...old, fillups: [fill('a', '2026-12-14', 44000, 12, 42)] };
  assert.equal(A.odometerOwed(filled, '2027-01-01', A.emptyLedger()), null);
});

test('the daily check reads the fill-ups from the folder', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'car-fuel-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const s = records([visit('2026-04-11', 39000, 'oil', { id: 'v1' })], { fillups: [fill('a', '2026-05-01', 40000, 12, 42)] });
  await mkdir(path.join(dir, 'visits'), { recursive: true });
  await writeFile(path.join(dir, 'car.json'), Files.serializeCar(s.car, s.itemNotes));
  await writeFile(path.join(dir, 'visits', 'v1.json'), Files.serializeVisit(s.visits[0]));
  const before = await loadRecords(dir);
  assert.deepEqual(before.state.fillups, []);
  await writeFile(path.join(dir, Files.FILLUPS), Files.serializeFillups(s.fillups));
  const got = await loadRecords(dir);
  assert.deepEqual(got.unreadable, []);
  assert.equal(M.odometer(got.state, '2026-05-01').last.miles, 40000);
  await writeFile(path.join(dir, Files.FILLUPS), '{ not a list }');
  assert.deepEqual((await loadRecords(dir)).unreadable, [Files.FILLUPS]);
});

// ---------- the file, and syncing ----------

test('the fuel file is written the same way every time, oldest first', () => {
  const a = fill('a', '2026-05-01', 40000, 12, 42);
  const b = fill('b', '2026-05-10', 40300, 10.25, 35.5, { partial: true });
  const text = Files.serializeFillups([b, a]);
  assert.equal(text, Files.serializeFillups([{ ...a }, Object.fromEntries(Object.entries(b).reverse())]));
  assert.deepEqual(Files.readFillups(text), [a, b]);
  assert.ok(text.indexOf('"id"') < text.indexOf('"date"') && text.indexOf('"gallons"') < text.indexOf('"paid"'));
  assert.equal(Files.serializeFillups([]), '[]\n');
  for (const bad of ['{}', 'nope', '[{"id":"a"}]', JSON.stringify([{ ...a, gallons: '12' }]), JSON.stringify([{ ...a, paid: 4.2 }]), JSON.stringify([{ ...a, miles: -1 }])]) {
    assert.equal(Files.readFillups(bad), null);
  }
});

test('two copies of the fill-ups become one: the newer version wins and a removal holds', () => {
  const a = fill('a', '2026-05-01', 40000, 12, 42, { updated: at(1) });
  const b = fill('b', '2026-05-10', 40300, 10, 35, { updated: at(1) });
  const mine = records([], { fillups: [a, { ...b, paid: 3600, updated: at(3) }] });
  const theirs = records([], { fillups: [{ ...a, gallons: 12.5, updated: at(2) }, b, fill('c', '2026-05-20', 40600, 10, 35, { updated: at(2) })] });
  const merged = mergeRecords(mine, theirs).state;
  assert.deepEqual(merged.fillups.map((f) => [f.id, f.gallons, f.paid]), [['a', 12.5, 4200], ['b', 10, 3600], ['c', 10, 3500]]);

  const removed = mergeRecords({ ...mine, fillups: [a], deleted: [{ kind: 'fillup', id: 'b', at: at(4) }] }, theirs).state;
  assert.deepEqual(removed.fillups.map((f) => f.id), ['a', 'c']);
  assert.deepEqual(removed.deleted, [{ kind: 'fillup', id: 'b', at: at(4) }]);

  // Changed after it was removed: it is back, and the removal is forgotten.
  const back = mergeRecords({ ...mine, fillups: [a], deleted: [{ kind: 'fillup', id: 'b', at: at(2) }] }, { ...theirs, fillups: [{ ...b, updated: at(5) }] }).state;
  assert.deepEqual(back.fillups.map((f) => f.id), ['a', 'b']);
  assert.deepEqual(back.deleted, []);
});

const clientFor = (hub) => createClient({ owner: 'someone', repo: 'car-records', token: 'good-key', fetch: hub.fetch });
function device(hub, name, state = O.emptyState()) {
  const d = {
    state, base: {}, last: null,
    async sync(now = at(9)) {
      const out = await syncRecords({ client: clientFor(hub), local: d.state, base: d.base, device: name, now });
      d.state = out.state; d.base = out.base; d.last = out;
      return out;
    },
    change(fn) { d.state = fn(d.state); },
  };
  return d;
}
const paths = (hub) => [...hub.files().keys()].sort();

test('the fuel file is only made once there is a fill-up', async () => {
  const hub = fakeGitHub();
  const phone = device(hub, 'Phone', records([visit('2026-04-11', 39000, 'oil', { id: 'a', updated: NOW })]));
  await phone.sync();
  assert.equal(paths(hub).includes(Files.FILLUPS), false);
  const again = await phone.sync();
  assert.equal(again.sent, 0);
  assert.equal(again.changed, false);
});

test('a fill-up typed on one device reaches the other, and so does its removal', async () => {
  const hub = fakeGitHub();
  const phone = device(hub, 'Phone', records([visit('2026-04-11', 39000, 'oil', { id: 'a', updated: NOW })]));
  const mac = device(hub, 'Mac');
  await phone.sync();
  await mac.sync();

  phone.change((s) => O.saveFillup(s, { id: 'f1', date: '2026-05-01', miles: 40000, gallons: 12, paid: 4200, station: 'Costco' }, at(1)));
  await phone.sync();
  assert.ok(paths(hub).includes(Files.FILLUPS));
  assert.equal(hub.history()[0], 'Phone: fuel updated');
  const got = await mac.sync();
  assert.equal(got.changed, true);
  assert.deepEqual(mac.state.fillups.map((f) => [f.id, f.station]), [['f1', 'Costco']]);
  assert.equal(M.odometer(mac.state, '2026-05-01').last.miles, 40000);

  // Both change it before syncing: the later change wins everywhere.
  mac.change((s) => O.saveFillup(s, { ...s.fillups[0], gallons: 12.4 }, at(2)));
  phone.change((s) => O.saveFillup(s, { ...s.fillups[0], paid: 4300 }, at(3)));
  await mac.sync();
  await phone.sync();
  await mac.sync();
  assert.deepEqual([mac.state.fillups[0].gallons, mac.state.fillups[0].paid], [12, 4300]);
  assert.deepEqual(phone.state.fillups, mac.state.fillups);

  mac.change((s) => O.removeFillup(s, 'f1', at(4)));
  await mac.sync();
  await phone.sync();
  assert.deepEqual(phone.state.fillups, []);
  assert.equal(hub.files().get(Files.FILLUPS), '[]\n', 'the file stays, empty, once it exists');
  const quiet = await phone.sync();
  assert.equal(quiet.sent, 0);
  assert.equal(quiet.changed, false);
});

test('a fuel file that cannot be read is left alone, and this device keeps its own fill-ups', async () => {
  const hub = fakeGitHub();
  const phone = device(hub, 'Phone', records([visit('2026-04-11', 39000, 'oil', { id: 'a', updated: NOW })], { fillups: [fill('f1', '2026-05-01', 40000, 12, 42)] }));
  await phone.sync();
  hub.write(Files.FILLUPS, 'not what the app wrote');
  phone.change((s) => O.saveFillup(s, { id: 'f2', date: '2026-05-10', miles: 40300, gallons: 10, paid: 3500 }, at(1)));
  const out = await phone.sync();
  assert.deepEqual(out.unreadable, [Files.FILLUPS]);
  assert.equal(hub.files().get(Files.FILLUPS), 'not what the app wrote');
  assert.deepEqual(phone.state.fillups.map((f) => f.id).sort(), ['f1', 'f2']);
});

// ---------- a saved copy ----------

test('a saved copy holds the fill-ups and brings back the ones that are missing', () => {
  const a = fill('a', '2026-05-01', 40000, 12, 42);
  const b = fill('b', '2026-05-10', 40300, 10, 35);
  const then = records([visit('2026-04-11', 39000, 'oil', { id: 'v1', updated: NOW })], { fillups: [a, b] });
  const got = readCopy(copyText(then, NOW));
  assert.equal(got.ok, true);
  assert.deepEqual(got.copy.fillups, [a, b]);

  // b was removed, and a was changed, since the copy was saved.
  let now = O.removeFillup(then, 'b', at(1));
  now = O.saveFillup(now, { ...a, paid: 4300 }, at(2));
  const found = compareCopy(now, got.copy);
  assert.deepEqual(found.fillups.missing.map((f) => f.id), ['b']);
  assert.deepEqual(found.fillups.different.map((f) => f.id), ['a']);

  const some = loadCopy(now, got.copy, { now: at(3) });
  assert.deepEqual(some.fillups.map((f) => [f.id, f.paid, f.updated]).sort(), [['a', 4300, at(2)], ['b', 3500, at(3)]]);
  assert.deepEqual(some.deleted, [], 'it comes back stamped now, and its removal is forgotten');
  const all = loadCopy(now, got.copy, { all: true, now: at(3) });
  assert.deepEqual(all.fillups.map((f) => [f.id, f.paid]).sort(), [['a', 4200], ['b', 3500]]);
  const after = compareCopy(all, got.copy);
  assert.deepEqual([after.fillups.missing.length, after.fillups.different.length], [0, 0]);
});

test('a copy from before the app kept fill-ups is still read, and a bad fill-up in a copy is left out', () => {
  const then = records([visit('2026-04-11', 39000, 'oil', { id: 'v1', updated: NOW })]);
  const old = JSON.parse(copyText(then, NOW));
  delete old.fillups;
  const got = readCopy(JSON.stringify(old));
  assert.equal(got.ok, true);
  assert.deepEqual(got.copy.fillups, []);
  assert.deepEqual(compareCopy(then, got.copy).fillups, { missing: [], different: [] });

  const mixed = JSON.parse(copyText({ ...then, fillups: [fill('a', '2026-05-01', 40000, 12, 42)] }, NOW));
  mixed.fillups.push({ id: 'b', date: 'sometime', miles: 1, gallons: 1, paid: 1 }, { id: 'a', date: '2026-05-02', miles: 2, gallons: 1, paid: 1 });
  const read = readCopy(JSON.stringify(mixed));
  assert.deepEqual(read.copy.fillups.map((f) => f.id), ['a']);
  assert.equal(read.skipped, 2);
});

// ---------- the spreadsheet file ----------

test('the spreadsheet file lists every fill-up with the tank it closed', () => {
  const csv = F.toCsv(withFills([fill('a', '2026-05-01', 40000, 12, 42, { station: 'Gas, and "more"' }), fill('b', '2026-05-10', 40300, 10, 35), fill('c', '2026-05-15', 40450, 4, 14.4, { partial: true })]));
  const rows = csv.replace(/^\ufeff/, '').trim().split('\r\n');
  assert.equal(rows.length, 4);
  assert.equal(rows[0], 'Date,Odometer,Gallons,Total paid,Price a gallon,Station,Full tank,Missed the one before,Miles on this tank,Gallons for this tank,Miles per gallon');
  assert.equal(rows[1], '2026-05-01,40000,12.000,42.00,3.500,"Gas, and ""more""",yes,,,,');
  assert.equal(rows[2], '2026-05-10,40300,10.000,35.00,3.500,Corner Gas,yes,,300,10.000,30.0');
  assert.equal(rows[3], '2026-05-15,40450,4.000,14.40,3.600,Corner Gas,no,,,,');
});

test('the year is written along the bottom where it changes', () => {
  assert.deepEqual(F.dateTicks('2026-11-05', '2027-02-10').map((t) => t.label), ['Dec', 'Jan 2027', 'Feb']);
  assert.deepEqual(F.dateTicks('2025-06-20', '2026-12-30', 4).map((t) => t.label), ['Jul 2025', 'Dec', 'May 2026', 'Oct']);
});
