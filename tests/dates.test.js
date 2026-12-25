import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../js/dates.js';

test('a month is added to the same day, and a short month ends on its last day', () => {
  assert.equal(D.addMonths('2026-12-22', 12), '2027-12-22');
  assert.equal(D.addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(D.addMonths('2024-01-31', 1), '2024-02-29');
  assert.equal(D.addMonths('2026-03-15', -12), '2025-03-15');
  assert.equal(D.addMonths('2017-08-30', 120), '2027-08-30');
});

test('days are counted across a leap day', () => {
  assert.equal(D.daysBetween('2027-12-24', '2028-06-16'), 175);
  assert.equal(D.addDays('2026-12-24', 540), '2028-06-16');
  assert.equal(D.daysBetween('2026-12-24', '2026-12-22'), -2);
});

test('the next January 1 is this year only on the day itself', () => {
  assert.equal(D.nextOn('01-01', '2026-01-01'), '2026-01-01');
  assert.equal(D.nextOn('01-01', '2026-01-02'), '2027-01-01');
  assert.equal(D.nextOn('07-04', '2026-01-02'), '2026-07-04');
});

test('only real days count as dates', () => {
  assert.equal(D.isDate('2026-02-28'), true);
  assert.equal(D.isDate('2026-02-30'), false);
  assert.equal(D.isDate('2026-2-3'), false);
  assert.equal(D.isDate(''), false);
});

test('a near day is said without its year, a far one with it', () => {
  assert.equal(D.near('2027-01-01', '2026-12-24'), 'Jan 1');
  assert.equal(D.near('2027-12-22', '2026-12-24'), 'Dec 22, 2027');
  assert.equal(D.recorded('2024-01-01', 'month'), 'Jan 2024');
  assert.equal(D.recorded('2024-01-16'), 'Jan 16, 2024');
});

test('today is the local day', () => {
  assert.equal(D.today(new Date(2026, 11, 24, 23, 30)), '2026-12-24');
});
