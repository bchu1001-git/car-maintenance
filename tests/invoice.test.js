// From the reader's answer to a visit waiting to be checked.

import test from 'node:test';
import assert from 'node:assert/strict';
import { visitFromReading, redact, READER_ITEMS } from '../js/invoice.js';
import { serializeVisit, readVisit } from '../js/sync/files.js';
import { visitTotal, totals } from '../js/costs.js';
import * as M from '../js/model.js';
import { saveVisit } from '../js/ops.js';
import { ITEMS } from '../js/items.js';
import { records, visit } from './fixtures.js';
import { reading } from './reading.js';

const NOW = '2026-11-05T09:00:00.000Z';
const from = (r, over = {}) => visitFromReading(r, { id: 'vabc2345678', pages: 2, shop: 'Corner Garage', sentOn: '2026-11-05', now: NOW, ...over });

test('a clean reading becomes a visit to check, with every amount as printed', () => {
  const { visit: v, empty } = from(reading());
  assert.equal(empty, false);
  assert.equal(v.id, 'vabc2345678');
  assert.equal(v.date, '2026-11-03');
  assert.equal(v.miles, 41250);
  assert.equal(v.shop, 'Corner Garage');
  assert.deepEqual(v.jobs.map((j) => j.item), ['oil', 'brake-fluid']);
  assert.deepEqual(v.jobs[0].lines[0], { kind: 'part', part: '0W20', text: 'SYNTHETIC OIL', qty: 5, each: 950, amount: 4750 });
  assert.equal(v.jobs[0].note, 'Changed the oil and filter. No leaks.');
  assert.equal(v.fees, 650);
  assert.equal(v.tax, 583);
  assert.equal(visitTotal(v), 22008);
  assert.equal(v.source, 'invoice');
  assert.equal(v.pictures, 2);
  assert.equal(v.review, true);
  assert.equal(v.updated, NOW);
  assert.deepEqual(v.reading, { checks: [], unsure: [], date: 'page' });
});

test('work the shop did not charge for becomes a note, not a job', () => {
  const { visit: v } = from(reading());
  assert.equal(v.note, 'Wiper blades are streaking. Front tires are worn to 3/32. Replace soon.');
  assert.ok(!v.jobs.some((j) => j.item === 'tires'));
});

test('a remark the reader gives twice is kept once, in its fuller form', () => {
  const { visit: v } = from(reading((r) => { r.notes = ['Front tires are worn to 3/32.', 'Wiper blades are streaking.', 'WIPER BLADES ARE STREAKING']; }));
  assert.equal(v.note, 'Wiper blades are streaking. Front tires are worn to 3/32. Replace soon.');
});

test('the visit can be written to its file and read back', () => {
  const { visit: v } = from(reading());
  assert.deepEqual(readVisit(serializeVisit(v), v.id), v);
});

test('a misread digit shows up as sums that do not agree', () => {
  const { visit: v } = from(reading((r) => { r.jobs[0].lines[1].amount = 17.25; }));
  assert.deepEqual(v.reading.checks, [
    '“OIL FILTER”: 1 at $12.25 does not come to $17.25.',
    'Oil and filter: the lines add up to $104.75, but the page prints $99.75 for this job.',
    'The parts lines add up to $82.75, but the totals on the page say $77.75.',
    'Everything read adds up to $225.08, but the invoice total is $220.08.',
  ]);
});

test('fees with no line of their own are worked out from the totals, and said so', () => {
  const { visit: v } = from(reading((r) => { r.totals.fees = null; }));
  assert.equal(v.fees, 650);
  assert.equal(visitTotal(v), 22008);
  assert.deepEqual(v.reading.checks, ['The fees ($6.50) were worked out from the totals on the page, not read from a line of their own.']);
});

test('with no total on the page, that is said rather than guessed', () => {
  const { visit: v } = from(reading((r) => { r.totals = { labor: null, parts: null, sublet: null, fees: null, subtotal: null, tax: null, total: null }; }));
  assert.equal(v.fees, undefined);
  assert.deepEqual(v.reading.checks, ['No invoice total could be read, so the amounts could not be checked against it.']);
});

test('a page with no date, or one that has not come yet, gets the day it was sent', () => {
  for (const date of ['', 'next week', '2027-01-01']) {
    const { visit: v } = from(reading((r) => { r.date = date; r.odometer = null; }));
    assert.equal(v.date, '2026-11-05');
    assert.equal(v.reading.date, 'sent');
    assert.equal(v.miles, null);
  }
});

test('nothing personal gets through, even if the reader copies it', () => {
  const mail = 'pat' + '@' + 'example.com';
  const { visit: v } = from(reading((r) => {
    r.jobs[0].report = 'Call 555-867-5309 or ' + mail + ' when ready. VIN JM3KFACM1H0123456 checked.';
    r.jobs[0].lines[0].description = 'OIL (555) 867-5309';
    r.notes = ['Write to ' + mail];
    r.unsure = ['line near 555.867.5309'];
  }), { shop: 'Corner Garage 555-867-5309' });
  const all = JSON.stringify(v);
  for (const bad of ['867', 'example', 'JM3KFACM1H0123456']) assert.ok(!all.includes(bad), bad);
  assert.equal(v.jobs[0].note, 'Call or when ready. VIN checked.');
  assert.equal(redact('a  b'), 'a b');
});

test('an item the reader names oddly is Other, and a discount is kept as printed', () => {
  const { visit: v } = from(reading((r) => {
    r.jobs = [{ item: 'Flux capacitor', title: 'TIRES', report: '', printed_total: 650, lines: [
      { kind: 'part', part_number: 'T-1', description: 'TIRE', quantity: 4, unit_price: 200, amount: 800 },
      { kind: 'other', part_number: '', description: 'INSTANT SAVINGS', quantity: null, unit_price: null, amount: -150 },
    ] }];
    r.totals = { labor: null, parts: null, sublet: null, fees: null, subtotal: 650, tax: 39, total: 689 };
  }));
  assert.equal(v.jobs[0].item, 'other');
  assert.equal(v.jobs[0].note, 'TIRES');
  assert.equal(v.jobs[0].lines[1].amount, -15000);
  assert.equal(visitTotal(v), 68900);
  assert.deepEqual(v.reading.checks, []);
});

test('a reading with no charged work is empty', () => {
  assert.deepEqual(from(reading((r) => { r.jobs = [r.jobs[2]]; })), { visit: null, empty: true });
  assert.deepEqual(from(null), { visit: null, empty: true });
  assert.deepEqual(from({ jobs: 'none' }), { visit: null, empty: true });
});

test('the reader chooses from the app’s own item names', () => {
  assert.deepEqual(READER_ITEMS, ITEMS.map((i) => i.name));
  assert.ok(READER_ITEMS.includes('Other'));
});

test('a visit waiting to be checked counts for nothing until it is kept', () => {
  const before = records([visit('2026-04-11', 40000, 'oil', { id: 'vold', updated: NOW })]);
  const waiting = { ...before, visits: [...before.visits, from(reading()).visit] };
  assert.deepEqual(M.toCheck(waiting).map((v) => v.id), ['vabc2345678']);
  assert.deepEqual(M.kept(waiting).map((v) => v.id), ['vold']);
  assert.deepEqual(M.logged(waiting, 'brake-fluid'), []);
  assert.deepEqual(M.readings(waiting), M.readings(before));
  assert.deepEqual(totals(waiting), totals(before));
  assert.deepEqual(M.everything(waiting, '2026-11-05'), M.everything(before, '2026-11-05'));

  // Keeping it is an ordinary save: the mark and the reader's remarks go, the pictures stay.
  const { review, reading: remarks, ...checked } = waiting.visits[1];
  const after = saveVisit(waiting, checked, NOW);
  const v = after.visits.find((x) => x.id === 'vabc2345678');
  assert.equal(v.review, undefined);
  assert.equal(v.reading, undefined);
  assert.equal(v.pictures, 2);
  assert.equal(M.logged(after, 'brake-fluid').length, 1);
  assert.equal(totals(after).total, totals(before).total + 22008);
});

// ---------- a reading of a visit that is already in the log ----------

import { alreadyLogged } from '../js/invoice.js';
import { saveInPlaceOf } from '../js/ops.js';

const readingOf = (date, items, over = {}) => ({ ...visit(date, null, items), id: 'vreading0001', review: true, source: 'invoice', reading: { checks: [], unsure: [], date: 'page' }, ...over });

test('a logged visit that is waiting for its cost is offered as the same visit', () => {
  const placeholder = { ...visit('2026-12-24', 81759, ['tires']), id: 'vold00000001', shop: 'Tire Barn', costPending: true };
  const other = { ...visit('2026-12-22', 81721, [{ item: 'oil', amount: 8900 }]), id: 'vold00000002', shop: 'Corner Garage' };
  const far = { ...visit('2026-06-01', 78000, [{ item: 'tires', amount: 2000 }]), id: 'vold00000003' };
  const found = alreadyLogged(readingOf('2026-12-24', ['tires']), [other, far, placeholder]);
  assert.equal(found.likely.id, 'vold00000001');
  assert.deepEqual(found.near.map((v) => v.id), ['vold00000001', 'vold00000002']);      // the far one is not listed
});

test('the receipt may be read days later, and the place alone is enough for a visit that is waiting', () => {
  const placeholder = { ...visit('2026-12-24', 81759, ['tires']), id: 'vold00000001', shop: 'Tire Barn', costPending: true };
  assert.equal(alreadyLogged(readingOf('2027-01-05', ['tires']), [placeholder]).likely.id, 'vold00000001');
  assert.equal(alreadyLogged(readingOf('2026-12-24', ['other'], { shop: 'tire barn ' }), [placeholder]).likely.id, 'vold00000001');
  assert.equal(alreadyLogged(readingOf('2026-12-24', ['other']), [placeholder]).likely, null);
  assert.equal(alreadyLogged(readingOf('2026-12-24', ['other']), [placeholder]).near.length, 1);      // still listed, to choose by hand
});

test('a full visit is never offered unasked, but one on the same day for the same work makes the app ask', () => {
  const full = { ...visit('2026-12-24', 81759, [{ item: 'tires', amount: 80000 }]), id: 'vold00000001', shop: 'Tire Barn' };
  const found = alreadyLogged(readingOf('2026-12-24', ['tires'], { shop: 'Tire Barn' }), [full]);
  assert.equal(found.likely, null);
  assert.deepEqual(found.near.map((v) => v.id), ['vold00000001']);
  assert.equal(found.ask, true);                                       // the cost was typed in by hand before the receipt was read
  assert.deepEqual(found.doubt.map((v) => v.id), ['vold00000001']);
});

test('a full visit is asked about when the total is the same, and not when it is days away or shares nothing', () => {
  const full = { ...visit('2026-12-24', 81759, [{ item: 'other', amount: 75296 }]), id: 'vold00000001', shop: 'Somewhere' };
  const priced = (date, items) => ({ ...readingOf(date, [], { shop: '' }), jobs: items });
  assert.equal(alreadyLogged(priced('2026-12-25', [{ item: 'tires', amount: 75296 }]), [full]).ask, true);       // same total, a day apart
  assert.equal(alreadyLogged(priced('2026-12-24', [{ item: 'tires', amount: 5000 }]), [full]).ask, false);       // same day, nothing in common
  const week = { ...full, date: '2026-12-10', jobs: [{ item: 'tires', amount: 75296 }] };
  assert.equal(alreadyLogged(priced('2026-12-24', [{ item: 'tires', amount: 75296 }]), [week]).ask, false);      // two weeks apart: only listed
  assert.equal(alreadyLogged(priced('2026-12-24', [{ item: 'tires', amount: 75296 }]), [week]).near.length, 1);
});

test('a visit on the same day with no cost at all counts as waiting; an older free one does not', () => {
  const free = { ...visit('2026-12-24', 81759, ['tires']), id: 'vold00000001' };
  assert.equal(alreadyLogged(readingOf('2026-12-24', ['tires']), [free]).likely.id, 'vold00000001');
  assert.equal(alreadyLogged(readingOf('2026-12-30', ['tires']), [free]).likely, null);
});

test('a reading is never matched with itself or with another unchecked reading', () => {
  const self = readingOf('2026-12-24', ['tires']);
  const another = { ...readingOf('2026-12-24', ['tires']), id: 'vreading0002' };
  assert.deepEqual(alreadyLogged(self, [self, another]), { near: [], likely: null, doubt: [], ask: false });
});

test('keeping a reading in place of a logged visit leaves one visit and remembers the removal', () => {
  const placeholder = { ...visit('2026-12-24', 81759, ['tires']), id: 'vold00000001', shop: 'Tire Barn', costPending: true, milesApprox: true };
  const kept = { ...visit('2026-12-22', 81721, [{ item: 'oil', amount: 8900 }]), id: 'vold00000002' };
  const before = records([placeholder, kept, readingOf('2026-12-24', ['tires'])]);
  const input = { id: 'vreading0001', date: '2026-12-24', miles: 81759, shop: 'Tire Barn', jobs: [{ item: 'tires', amount: 81234 }], tax: 5400, source: 'invoice', pictures: 2 };
  const after = saveInPlaceOf(before, input, 'vold00000001', NOW);
  assert.deepEqual(after.visits.map((v) => v.id).sort(), ['vold00000002', 'vreading0001']);
  const v = after.visits.find((x) => x.id === 'vreading0001');
  assert.equal(v.review, undefined);
  assert.equal(v.costPending, undefined);
  assert.equal(v.pictures, 2);
  assert.equal(v.milesApprox, true);                                   // the mileage was a guess, and still is
  assert.equal(visitTotal(v), 86634);
  assert.deepEqual(after.deleted.filter((d) => d.id === 'vold00000001'), [{ kind: 'visit', id: 'vold00000001', at: NOW }]);
  assert.equal(M.kept(after).length, 2);
  assert.equal(before.visits.length, 3);                               // the records handed in are not touched
});

test('with no logged visit chosen, or one that has gone, the reading is simply kept', () => {
  const before = records([readingOf('2026-12-24', ['tires'])]);
  const input = { id: 'vreading0001', date: '2026-12-24', miles: 81759, jobs: [{ item: 'tires', amount: 100 }], source: 'invoice' };
  for (const oldId of ['', 'vgone0000001', 'vreading0001']) {
    const after = saveInPlaceOf(before, input, oldId, NOW);
    assert.equal(after.visits.length, 1);
    assert.equal((after.deleted || []).length, 0);
  }
});

test('a visit from before the car was bought stays marked that way when a reading takes its place', () => {
  const old = { ...visit('2021-04-02', 15000, ['oil']), id: 'vold00000001', owned: false, approx: 'month' };
  const input = { id: 'vreading0001', date: '2021-04-02', miles: 15000, jobs: [{ item: 'oil', amount: 5000 }], source: 'invoice' };
  const v = saveInPlaceOf(records([old]), input, 'vold00000001', NOW).visits[0];
  assert.equal(v.owned, false);
  assert.equal(v.approx, 'month');
});

// ---------- a receipt whose rows come back split up, or read twice ----------

const row = (kind, description, quantity, unit_price, amount, part_number = '') => ({ kind, part_number, description, quantity, unit_price, amount });
const tireReceipt = (over = {}) => ({
  jobs: [
    { item: 'Tires', title: 'TIRES', report: '', printed_total: null, lines: [
      row('part', 'ALL SEASON TIRE 225/65R17', 4, 189.99, 759.96, '12345'),
      row('labor', 'INSTALLATION', 4, 21.99, 87.96),
      row('other', 'TIRE DISPOSAL FEE', 4, 2.25, 9),
    ] },
    { item: 'Other', title: 'DISCOUNT', report: '', printed_total: null, lines: [row('other', 'INSTANT SAVINGS', null, null, -150)] },
  ],
  notes: [], unsure: [], date: '2026-12-24', odometer: null,
  totals: { labor: null, parts: null, sublet: null, fees: 9, subtotal: 706.92, tax: 42.42, total: 749.34 },
  ...over,
});
const late = (r) => from(r, { sentOn: '2026-12-24' });

test('a fee printed once but read twice, as a line and as fees, is counted once', () => {
  const { visit: v } = late(tireReceipt());
  assert.equal(v.fees, undefined);
  assert.equal(v.tax, 4242);
  assert.equal(visitTotal(v), 74934);                                  // the total printed on the receipt
  assert.equal(v.reading.checks.length, 1);
  assert.match(v.reading.checks[0], /\$9\.00 of fees was read twice/);
  assert.ok(v.jobs[0].lines.some((l) => l.text === 'TIRE DISPOSAL FEE' && l.amount === 900));      // the line stays
});

test('with no total to go by, a fee line of exactly that amount settles it', () => {
  const r = tireReceipt();
  r.totals = { ...r.totals, subtotal: null, total: null };
  const { visit: v } = late(r);
  assert.equal(v.fees, undefined);
  assert.ok(v.reading.checks.some((c) => /read twice/.test(c)));
});

test('fees that stand only in the totals box are kept', () => {
  const r = tireReceipt();
  r.jobs[0].lines.pop();                                               // no disposal line among the items
  r.totals = { ...r.totals, subtotal: 706.92, total: 749.34 };
  const { visit: v } = late(r);
  assert.equal(v.fees, 900);
  assert.equal(visitTotal(v), 74934);
  assert.deepEqual(v.reading.checks, []);
});

test('tax read twice keeps its own place and loses the line that repeats it', () => {
  const r = tireReceipt();
  r.totals = { ...r.totals, fees: null };
  r.jobs[0].lines.push(row('other', 'SALES TAX', null, null, 42.42));
  const { visit: v } = late(r);
  assert.equal(v.tax, 4242);
  assert.ok(!v.jobs[0].lines.some((l) => /tax/i.test(l.text)));
  assert.equal(visitTotal(v), 74934);
  assert.ok(v.reading.checks.some((c) => /tax was read twice/.test(c)));
});

test('a discount read as a job of its own goes into the job it was taken off', () => {
  const { visit: v } = late(tireReceipt());
  assert.deepEqual(v.jobs.map((j) => j.item), ['tires']);
  assert.deepEqual(v.jobs[0].lines.map((l) => l.amount), [75996, 8796, 900, -15000]);
});

test('rows for one item that come back as several jobs are one job, in the order printed', () => {
  const r = tireReceipt();
  r.jobs = [
    { item: 'Tires', title: 'TIRES', report: '', printed_total: null, lines: [r.jobs[0].lines[0]] },
    { item: 'Tires', title: 'FITTING', report: '', printed_total: null, lines: [r.jobs[0].lines[1], r.jobs[0].lines[2]] },
    { item: 'Tires', title: 'DISCOUNT', report: '', printed_total: null, lines: r.jobs[1].lines },
  ];
  const { visit: v } = late(r);
  assert.equal(v.jobs.length, 1);
  assert.equal(v.jobs[0].lines.length, 4);
  assert.equal(v.jobs[0].note, 'TIRES · FITTING · DISCOUNT');
  assert.equal(visitTotal(v), 74934);
});

test('a discount stays a job of its own when it is not clear which job it belongs to', () => {
  const r = tireReceipt();
  r.jobs.splice(1, 0, { item: 'Alignment', title: 'ALIGNMENT', report: '', printed_total: null, lines: [row('labor', 'FOUR WHEEL ALIGNMENT', 1, 100, 100)] });
  r.totals = { ...r.totals, fees: null, subtotal: null, tax: null, total: 806.92 };
  const { visit: v } = late(r);
  assert.deepEqual(v.jobs.map((j) => j.item), ['tires', 'alignment', 'other']);
  assert.equal(visitTotal(v), 80692);
});

test('two jobs filed under Other are left apart', () => {
  const r = { ...tireReceipt(), jobs: [
    { item: 'Other', title: 'MIRROR', report: '', printed_total: null, lines: [row('part', 'MIRROR GLASS', 1, 40, 40)] },
    { item: 'Other', title: 'KEY', report: '', printed_total: null, lines: [row('part', 'KEY BATTERY', 1, 6, 6)] },
  ], totals: { labor: null, parts: null, sublet: null, fees: null, subtotal: null, tax: null, total: 46 } };
  assert.equal(late(r).visit.jobs.length, 2);
});

test('a visit waiting for its cost is a candidate whatever its date, and the owner is asked when nothing ties it to the reading', () => {
  const placeholder = { ...visit('2026-12-24', 81759, ['tires']), id: 'vold00000001', shop: 'Tire Barn', costPending: true };
  // The date on the receipt was misread by two years: the same work still finds it.
  const misdated = alreadyLogged(readingOf('2024-12-26', ['tires'], { shop: '' }), [placeholder]);
  assert.equal(misdated.likely.id, 'vold00000001');
  assert.equal(misdated.ask, false);
  // A different item and no place given: it is listed, nothing is assumed, and the owner must say.
  const unsure = alreadyLogged(readingOf('2026-12-24', ['rotation'], { shop: '' }), [placeholder]);
  assert.equal(unsure.likely, null);
  assert.equal(unsure.ask, true);
  assert.deepEqual(unsure.near.map((v) => v.id), ['vold00000001']);
  // Far away in time and only the place in common is not enough to assume.
  assert.equal(alreadyLogged(readingOf('2025-03-01', ['battery'], { shop: 'Tire Barn' }), [placeholder]).likely, null);
});

test('the place matches when one name is the longer form of the other', () => {
  const placeholder = { ...visit('2026-12-24', 81759, ['tires']), id: 'vold00000001', shop: 'Tire Barn', costPending: true };
  assert.equal(alreadyLogged(readingOf('2026-12-24', ['other'], { shop: 'Tire Barn #482, Anytown' }), [placeholder]).likely.id, 'vold00000001');
  assert.equal(alreadyLogged(readingOf('2026-12-24', ['other'], { shop: 'tire-barn' }), [placeholder]).likely.id, 'vold00000001');
  assert.equal(alreadyLogged(readingOf('2026-12-24', ['other'], { shop: 'Corner Garage' }), [placeholder]).likely, null);
});

test('with nothing waiting for a cost, nobody is asked', () => {
  const full = { ...visit('2026-12-22', 81721, [{ item: 'oil', amount: 8900 }]), id: 'vold00000002' };
  const found = alreadyLogged(readingOf('2026-12-24', ['tires']), [full]);
  assert.deepEqual([found.likely, found.ask, found.near.length], [null, false, 1]);
});
