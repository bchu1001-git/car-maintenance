import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../js/costs.js';
import { visit, records } from './fixtures.js';

const line = (kind, text, amount, more = {}) => ({ kind, part: '', text, qty: null, each: null, amount, ...more });

const log = () => records([
  visit('2021-11-02', 15000, [{ item: 'oil', amount: 6000 }], { owned: false }),          // before the car was bought
  visit('2022-06-01', 22000, [{ item: 'oil', lines: [line('part', 'Oil', 4000, { qty: 5, each: 800 }), line('part', 'Filter', 1050, { part: 'F-100' }), line('labor', 'Labor', 3500)] }]),
  visit('2023-06-01', 30000, [{ item: 'oil', amount: 9000 }, { item: 'rotation', amount: 2500 }], { fees: 310, tax: 487 }),
  visit('2023-07-04', null, [{ item: 'wipers', amount: 1999, only: 'bought' }], { shop: 'Web, "Store"' }),
  visit('2023-09-01', 32000, [{ item: 'tires' }], { costPending: true }),
]);

test('a job costs the sum of its lines, or the one amount recorded for it', () => {
  const v = log().visits;
  assert.equal(C.jobTotal(v[1].jobs[0]), 8550);
  assert.equal(C.jobTotal(v[2].jobs[0]), 9000);
  assert.equal(C.jobTotal(v[4].jobs[0]), 0);
});

test('a visit costs its jobs, then fees, then tax', () => {
  assert.equal(C.visitTotal(log().visits[2]), 9000 + 2500 + 310 + 487);
});

test('totals count only the visits since the car was bought, with fees and tax as rows of their own', () => {
  const t = C.totals(log());
  assert.equal(t.total, 8550 + 12297 + 1999);
  assert.deepEqual(t.byYear, [{ year: 2022, total: 8550 }, { year: 2023, total: 14296 }]);
  assert.deepEqual(t.byItem.map((r) => [r.name, r.total, r.times]), [
    ['Oil and filter', 17550, 2],
    ['Rotation and balance', 2500, 1],
    ['Wipers', 1999, 1],
    ['Tax', 487, 0],
    ['Fees', 310, 0],
  ]);
  assert.equal(t.byItem.reduce((a, r) => a + r.total, 0), t.total);
  assert.equal(t.pending, 1);
  assert.equal(t.visits, 4);
});

test('cents a mile is the total over the miles driven since the car was bought', () => {
  const t = C.totals(log());
  assert.equal(t.miles, 12000);              // bought at 20,000, last reading 32,000
  assert.equal(t.perMile, 22846 / 12000);
  assert.equal(C.totals(records([])).perMile, null);
});

test('money reads the way a receipt does', () => {
  assert.equal(C.money(308778), '$3,087.78');
  assert.equal(C.money(5), '$0.05');
  assert.equal(C.money(0), '$0.00');
  assert.equal(C.money(-1250), '-$12.50');
  assert.equal(C.dollars(44325), '$443');
});

test('typed amounts become cents, and anything else is refused', () => {
  assert.equal(C.toCents('1,202.73'), 120273);
  assert.equal(C.toCents('$49'), 4900);
  assert.equal(C.toCents('49.5'), 4950);
  assert.equal(C.toCents('.99'), 99);
  assert.equal(C.toCents('19.99'), 1999);     // no stray cent from the arithmetic
  assert.equal(C.toCents(''), null);
  assert.equal(C.toCents('12.345'), null);
  assert.equal(C.toCents('abc'), null);
  assert.equal(C.toCents('-5'), null);
});

test('the spreadsheet has a row for every line, then fees and tax, oldest first', () => {
  const rows = C.toCsv(log()).replace(/^\ufeff/, '').trimEnd().split('\r\n');
  assert.equal(rows[0], 'Date,Miles,Where,Item,Kind,Part number,Description,Quantity,Each,Amount,Note');
  assert.equal(rows[1], '2021-11-02,15000,Corner Garage,Oil and filter,,,,,,60.00,');
  assert.equal(rows[2], '2022-06-01,22000,Corner Garage,Oil and filter,part,,Oil,5,8.00,40.00,');
  assert.equal(rows[3], '2022-06-01,22000,Corner Garage,Oil and filter,part,F-100,Filter,,,10.50,');
  assert.equal(rows[7], '2023-06-01,30000,Corner Garage,Fees,,,,,,3.10,');
  assert.equal(rows[8], '2023-06-01,30000,Corner Garage,Tax,,,,,,4.87,');
  assert.equal(rows[9], '2023-07-04,,"Web, ""Store""",Wipers,,,,,,19.99,"bought, not fitted yet"');
  assert.equal(rows[10], '2023-09-01,32000,Corner Garage,Tires,,,,,,,');
  assert.equal(rows.length, 11);
});

test('a visit that only knows its month is written as a month', () => {
  const csv = C.toCsv(records([visit('2024-01-01', null, 'wipers', { approx: 'month' })]));
  assert.match(csv, /\r\n2024-01,,Corner Garage,Wipers,/);
});
