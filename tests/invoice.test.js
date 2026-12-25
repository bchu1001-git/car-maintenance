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
