// From what the reader saw on an invoice to a visit waiting to be checked. Pure: no network, no
// storage, no screen. The reader robot uses it, and so do the tests.
//
// Nothing here trusts the reader. Every amount is added up again and compared with what the page
// prints, and anything that does not agree becomes a line for the owner to look at.

import { ITEMS } from './items.js';
import { isDate, daysBetween } from './dates.js';
import { cleanVisit } from './ops.js';
import { money, visitTotal } from './costs.js';

/** The names the reader may choose from: the app's own item names. */
export const READER_ITEMS = ITEMS.map((i) => i.name);
const ID_BY_NAME = new Map(ITEMS.map((i) => [i.name.toLowerCase(), i.id]));

const PHONE = /\(?\b\d{3}\)?[\s.\-]\s?\d{3}[\s.\-]\d{4}\b/g;
const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const VIN = /\b(?=[A-Z0-9]*\d[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z][A-Z0-9]*[A-Z])[A-Z0-9]{17}\b/g;

/**
 * Text with any phone number, email address or VIN taken out. The customer block is cut off the
 * picture before it is read, and the reader is told to copy none of this; this is the third guard.
 */
export function redact(text, { phones = true } = {}) {
  let out = String(text == null ? '' : text).replace(EMAIL, '').replace(VIN, '');
  if (phones) out = out.replace(PHONE, '');
  return out.replace(/\s+/g, ' ').trim();
}

const cents = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 100) : null);
const list = (x) => (Array.isArray(x) ? x : []);
const BOX = ['labor', 'parts', 'sublet', 'fees', 'subtotal', 'tax', 'total'];

/**
 * Turns the reader's answer into a visit marked `review`, for the owner to check and keep.
 *
 *   id       the request's id, which becomes the visit's id
 *   pages    how many pictures were sent; they are kept with the visit
 *   shop     where, as the owner chose it when sending (the reader is never asked for a name)
 *   sentOn   the day the pictures were sent, used when the page shows no date
 *   now      the time to stamp the visit with
 *
 * Returns { visit, empty }. `empty` is true when no charged work was found, and `visit` is then null.
 * The visit carries `reading`: { checks, unsure, date }, where `checks` are sentences about sums that
 * do not agree, `unsure` are the lines the reader found hard to read, and `date` says whether the
 * date came from the 'page' or is only the day it was 'sent'.
 */
/** The remarks without the ones that only repeat another, or the start of another. */
function distinct(remarks) {
  const plain = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const flat = remarks.map(plain);
  return remarks.filter((r, i) => flat[i] && !flat.some((other, k) => k !== i && other.includes(flat[i]) && (other.length > flat[i].length || k < i)));
}

export function visitFromReading(reading, { id, pages = 1, shop = '', sentOn, now }) {
  const r = reading && typeof reading === 'object' ? reading : {};
  const checks = [];
  const jobs = [];
  const asides = [];          // what the shop wrote about work it did not charge for
  let labor = 0;
  let parts = 0;

  for (const j of list(r.jobs)) {
    if (!j || typeof j !== 'object') continue;
    const item = ID_BY_NAME.get(String(j.item || '').toLowerCase()) || 'other';
    const name = ITEMS.find((i) => i.id === item).name;
    const lines = [];
    for (const l of list(j.lines)) {
      if (!l || typeof l !== 'object') continue;
      const text = redact(l.description);
      const part = redact(l.part_number, { phones: false });
      const qty = typeof l.quantity === 'number' && l.quantity > 0 && l.quantity < 10000 ? l.quantity : null;
      const each = cents(l.unit_price);
      let amount = cents(l.amount);
      if (amount == null && qty != null && each != null) amount = Math.round(qty * each);
      if (amount != null && qty != null && each != null && Math.abs(Math.round(qty * each) - amount) > 1) {
        checks.push(`“${text || part || 'A line'}”: ${qty} at ${money(each)} does not come to ${money(amount)}.`);
      }
      if (!amount && !text && !part) continue;
      const kind = ['part', 'labor', 'other'].includes(l.kind) ? l.kind : 'other';
      lines.push({ kind, part, text, qty, each: each != null && each >= 0 ? each : null, amount: amount || 0 });
      if (kind === 'labor') labor += amount || 0; else parts += amount || 0;
    }
    const said = redact(j.report) || redact(j.title);
    if (!lines.some((l) => l.amount)) {            // nothing was charged: it is a note, not a job
      if (said) asides.push(said);
      continue;
    }
    const sum = lines.reduce((a, l) => a + l.amount, 0);
    const printed = cents(j.printed_total);
    if (printed != null && printed !== sum) checks.push(`${name}: the lines add up to ${money(sum)}, but the page prints ${money(printed)} for this job.`);
    jobs.push({ item, note: said.slice(0, 400), lines });
  }
  if (!jobs.length) return { visit: null, empty: true };

  const t = r.totals && typeof r.totals === 'object' ? r.totals : {};
  const box = Object.fromEntries(BOX.map((key) => [key, cents(t[key])]));
  let fees = box.fees != null && box.fees > 0 ? box.fees : null;
  if (fees == null && box.subtotal != null) {
    const rest = box.subtotal - (box.labor != null ? box.labor : labor) - (box.parts != null ? box.parts : parts) - (box.sublet || 0);
    if (rest > 0) {
      fees = rest;
      checks.push(`The fees (${money(rest)}) were worked out from the totals on the page, not read from a line of their own.`);
    }
  }
  const tax = box.tax != null && box.tax > 0 ? box.tax : null;
  if (box.labor != null && box.labor !== labor) checks.push(`The labor lines add up to ${money(labor)}, but the totals on the page say ${money(box.labor)}.`);
  if (box.parts != null && box.parts !== parts) checks.push(`The parts lines add up to ${money(parts)}, but the totals on the page say ${money(box.parts)}.`);
  if (box.sublet) checks.push(`The page lists ${money(box.sublet)} of work sent out to another shop, which is not in any job here.`);
  const all = jobs.reduce((a, j) => a + j.lines.reduce((b, l) => b + l.amount, 0), 0) + (fees || 0) + (tax || 0);
  if (box.total == null) checks.push('No invoice total could be read, so the amounts could not be checked against it.');
  else if (box.total !== all) checks.push(`Everything read adds up to ${money(all)}, but the invoice total is ${money(box.total)}.`);

  const onPage = isDate(r.date) && r.date <= sentOn;
  const miles = Number.isInteger(r.odometer) && r.odometer > 0 && r.odometer < 2000000 ? r.odometer : null;
  const note = distinct([...list(r.notes).map((n) => redact(n)), ...asides]).join(' ');

  const visit = cleanVisit({ id, date: onPage ? r.date : sentOn, miles, shop: redact(shop), jobs, fees, tax, note, source: 'invoice', pictures: pages });
  visit.review = true;
  visit.reading = { checks, unsure: list(r.unsure).map((u) => redact(u)).filter(Boolean).slice(0, 20), date: onPage ? 'page' : 'sent' };
  visit.updated = now;
  return { visit, empty: false };
}

/**
 * The visits already in the log that a reading may be a second copy of: a visit typed in or brought
 * over before its receipt was read. Pure.
 *
 *   near     the logged visits within `within` days of the reading, the likeliest first (8 at most)
 *   likely   the one to offer without being asked, or null
 *
 * Only a visit that is plainly waiting for its receipt is offered unasked: one marked as cost still
 * to come, or one on the same day with no cost at all, that is for the same work or the same place.
 * Anything else is only listed, because taking the place of a full visit by mistake would lose it.
 */
export function alreadyLogged(reading, visits, { within = 45 } = {}) {
  if (!reading || !isDate(reading.date)) return { near: [], likely: null };
  const flat = (s) => String(s || '').trim().toLowerCase();
  const items = new Set((reading.jobs || []).map((j) => j.item));
  const shop = flat(reading.shop);
  const rows = (visits || [])
    .filter((v) => !v.review && v.id !== reading.id && isDate(v.date))
    .map((v) => {
      const days = Math.abs(daysBetween(v.date, reading.date));
      const same = (v.jobs || []).some((j) => items.has(j.item)) || (!!shop && flat(v.shop) === shop);
      const waiting = !!v.costPending || (days <= 1 && visitTotal(v) === 0);
      return { v, days, same, likely: same && waiting };
    })
    .filter((x) => x.days <= within)
    .sort((a, b) => (b.likely - a.likely) || (b.same - a.same) || (a.days - b.days) || (a.v.id < b.v.id ? -1 : 1));
  return { near: rows.slice(0, 8).map((x) => x.v), likely: rows.length && rows[0].likely ? rows[0].v : null };
}
