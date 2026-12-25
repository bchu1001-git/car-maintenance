// Money. Every amount is whole cents, added up as written: fees and tax are lines of their own and
// are never spread across the jobs. Pure functions, used by the screens and the tests.

import { itemName } from './items.js';
import { readings } from './model.js';
import * as D from './dates.js';

const sum = (list, f) => list.reduce((a, x) => a + (f(x) || 0), 0);

/** A job's cost: its lines when it has any, otherwise the one amount recorded for it. */
export const jobTotal = (job) => (job.lines && job.lines.length ? sum(job.lines, (l) => l.amount) : job.amount || 0);

/** Everything a visit cost: its jobs, then fees, then tax. */
export const visitTotal = (v) => sum(v.jobs || [], jobTotal) + (v.fees || 0) + (v.tax || 0);

/** "$1,202.73" */
export function money(cents) {
  const neg = cents < 0;
  const s = (Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (neg ? '-$' : '$') + s;
}

/** "$443": for bars and other tight places. */
export const dollars = (cents) => '$' + Math.round(cents / 100).toLocaleString('en-US');

/** Typed text to cents, or null if it is not an amount. "1,202.73", "$49", "49.5" all work. */
export function toCents(text) {
  const s = String(text == null ? '' : text).replace(/[$,\s]/g, '');
  if (!/^\d*(\.\d{0,2})?$/.test(s) || s === '' || s === '.') return null;
  return Math.round(parseFloat(s) * 100);
}

/** The visits whose costs count: the ones since the car was bought. */
export const owned = (state) => (state.visits || []).filter((v) => v.owned !== false && !v.review);

/**
 * The cost screen's figures.
 *   total, byYear [{ year, total }], byItem [{ id, name, total, times }] with fees and tax as rows of their own,
 *   perMile (cents, not rounded) over the miles driven since the car was bought,
 *   pending: visits still waiting for their cost.
 */
export function totals(state) {
  const visits = owned(state);
  const years = new Map();
  const items = new Map();
  const add = (id, name, cents, counts) => {
    const row = items.get(id) || { id, name, total: 0, times: 0 };
    row.total += cents;
    if (counts) row.times += 1;
    items.set(id, row);
  };
  let total = 0;
  for (const v of visits) {
    const t = visitTotal(v);
    total += t;
    const y = D.year(v.date);
    years.set(y, (years.get(y) || 0) + t);
    for (const job of v.jobs || []) add(job.item, itemName(job.item), jobTotal(job), true);
    if (v.fees) add('~fees', 'Fees', v.fees, false);
    if (v.tax) add('~tax', 'Tax', v.tax, false);
  }
  const byYear = [...years.entries()].sort((a, b) => a[0] - b[0]).map(([year, t]) => ({ year, total: t }));
  const byItem = [...items.values()].filter((r) => r.total > 0).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const rs = readings(state);
  const start = state.car && state.car.bought ? state.car.bought.miles : rs.length ? rs[0].miles : null;
  const driven = rs.length && start != null ? rs[rs.length - 1].miles - start : 0;
  return { total, byYear, byItem, miles: driven, perMile: driven > 0 ? total / driven : null, pending: visits.filter((v) => v.costPending).length, visits: visits.length };
}

// ---------- the spreadsheet file ----------

const cell = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const amount = (cents) => (cents == null ? '' : (cents / 100).toFixed(2));
const ONLY_NOTE = { bought: 'bought, not fitted yet', checked: 'checked only', part: 'part of the job only' };

/**
 * The whole log as a spreadsheet file (comma-separated, which Numbers, Excel and Google Sheets all open).
 * One row for each line of each job, then a row each for a visit's fees and tax, oldest visit first.
 */
export function toCsv(state) {
  const rows = [['Date', 'Miles', 'Where', 'Item', 'Kind', 'Part number', 'Description', 'Quantity', 'Each', 'Amount', 'Note']];
  const visits = (state.visits || []).filter((v) => !v.review).sort((a, b) => a.date.localeCompare(b.date));
  for (const v of visits) {
    const head = [v.approx === 'month' ? v.date.slice(0, 7) : v.date, v.miles == null ? '' : v.miles, v.shop || ''];
    for (const job of v.jobs || []) {
      const name = itemName(job.item);
      const note = [job.only ? ONLY_NOTE[job.only] || '' : '', job.note || ''].filter(Boolean).join('; ');
      if (job.lines && job.lines.length) {
        for (const l of job.lines) rows.push([...head, name, l.kind || '', l.part || '', l.text || '', l.qty == null ? '' : l.qty, amount(l.each), amount(l.amount), note]);
      } else {
        rows.push([...head, name, '', '', '', '', '', job.amount == null ? '' : amount(job.amount), note]);
      }
    }
    if (v.fees) rows.push([...head, 'Fees', '', '', '', '', '', amount(v.fees), '']);
    if (v.tax) rows.push([...head, 'Tax', '', '', '', '', '', amount(v.tax), '']);
  }
  return '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
