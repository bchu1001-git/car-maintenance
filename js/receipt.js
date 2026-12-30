// A picture of a gas station receipt, as the reader answered it, into the numbers of a fill-up for
// the owner to check. Pure: no page, no clock, no device.
//
// The reader is asked for what is printed and nothing else. What is worked out from it (an amount
// from the gallons and the price, say) is worked out here, and every such step is said in `checks`.

import { isDate, addDays, mdy } from './dates.js';
import { redact } from './invoice.js';

/** The fields the reader may say it was unsure of, in the owner's words. */
const FIELDS = {
  gallons: 'the gallons',
  price_per_gallon: 'the price a gallon',
  fuel_total: 'the amount for the fuel',
  total: 'the total',
  station: 'the station',
  date: 'the date',
};

const amount = (n, most) => (typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= most ? n : null);
const cents = (dollars) => Math.round(dollars * 100);
const thousandths = (g) => Math.round(g * 1000) / 1000;
const money = (c) => '$' + (c / 100).toFixed(2);

/** A station's name as printed, without a store number, an address or anything personal. */
function stationOf(text) {
  return redact(String(text == null ? '' : text))
    .replace(/(?:#|\bno\.?\s*|\bstore\s*#?\s*)\d+\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

/**
 * Turns the reader's answer into what a fill-up needs, for the owner to check. `sentOn` is the date
 * on the device when the picture was sent; it stands in for a date the receipt does not show.
 *
 * Returns { empty: true } when neither gallons nor an amount could be read. Otherwise
 * { fuel: { date, dated, gallons, paid, station, agree, checks, unsure } } where
 *   dated    'receipt' when the date was read, 'sent' when the day it was sent was used
 *   gallons  to a thousandth, or null when they could not be had
 *   paid     whole cents for the fuel alone, or null
 *   agree    true when gallons times the price a gallon comes to the amount printed, false when it
 *            does not, null when the receipt does not print all three
 *   checks   sentences about anything that was worked out, left out or does not add up
 *   unsure   what the reader found hard to read, in plain words
 */
export function fillupFromReading(reading, { sentOn }) {
  const said = reading && typeof reading === 'object' ? reading : {};
  const printedGallons = amount(said.gallons, 200);
  const each = amount(said.price_per_gallon, 20);
  const fuel = amount(said.fuel_total, 2000);
  const total = amount(said.total, 2000);
  const more = said.other_items === true;
  const checks = [];

  let gallons = printedGallons == null ? null : thousandths(printedGallons);
  let paid = null;
  if (fuel != null) {
    paid = cents(fuel);
    if (total != null && cents(total) !== paid) {
      checks.push(more
        ? `The receipt has other things on it as well. Only the fuel, ${money(paid)}, is filled in. The receipt’s total is ${money(cents(total))}.`
        : `The receipt prints ${money(paid)} for the fuel and ${money(cents(total))} as its total. The amount for the fuel is filled in.`);
    }
  } else if (total != null && !more) {
    paid = cents(total);
  } else if (gallons != null && each != null) {
    paid = cents(gallons * each);
    checks.push('The receipt prints no amount for the fuel alone, so it is worked out from the gallons and the price a gallon.');
  } else if (total != null) {
    paid = cents(total);
    checks.push('The receipt has other things on it as well, and no amount for the fuel alone. The whole total is filled in: change it to what the fuel cost.');
  }
  if (gallons == null && paid != null && each != null) {
    gallons = thousandths(paid / 100 / each);
    checks.push('The receipt prints no gallons, so they are worked out from the amount and the price a gallon.');
  }
  if (gallons == null && paid == null) return { empty: true };
  if (gallons == null) checks.push('No gallons could be read. Type them in from the picture.');
  if (paid == null) checks.push('No amount could be read. Type in what the fuel cost.');

  // Three printed numbers that fit each other are very unlikely to have been misread.
  let agree = null;
  if (printedGallons != null && each != null && fuel != null) {
    agree = Math.abs(cents(printedGallons * each) - cents(fuel)) <= 2;
    if (!agree) checks.push('The gallons, the price a gallon and the amount for the fuel, as they were read, do not fit each other. Check each one against the picture.');
  }

  let date = sentOn;
  let dated = 'sent';
  if (isDate(said.date)) {
    if (said.date > sentOn) checks.push(`The date was read as ${mdy(said.date)}, which is after the day the picture was sent, so the day it was sent is filled in.`);
    else if (said.date < addDays(sentOn, -366)) checks.push(`The date was read as ${mdy(said.date)}, more than a year before the picture was sent, so the day it was sent is filled in. Change it if the receipt is that old.`);
    else { date = said.date; dated = 'receipt'; }
  }

  const unsure = [...new Set((Array.isArray(said.unsure) ? said.unsure : []).map((f) => FIELDS[f]).filter(Boolean))];
  return { fuel: { date, dated, gallons, paid, station: stationOf(said.station), agree, checks, unsure } };
}

/**
 * The station to fill in: the owner's own spelling when the receipt names one already used
 * ("COSTCO WHOLESALE" for "Costco"), otherwise the printed name with capitals calmed down.
 * `known` are the names already in the records, most recent first.
 */
export function tidyStation(printed, known = []) {
  const name = String(printed || '').replace(/\s+/g, ' ').trim();
  if (!name) return '';
  const low = name.toLowerCase();
  const words = (s) => s.toLowerCase().split(' ');
  const starts = (long, short) => short.length && short.every((w, i) => long[i] === w);
  for (const k of known) if (k.toLowerCase() === low) return k;
  for (const k of known) if (starts(words(name), words(k)) || starts(words(k), words(name))) return k;
  if (name !== name.toUpperCase()) return name;
  return name.split(' ').map((w) => (w.length <= 2 || /\d/.test(w) ? w : w[0] + w.slice(1).toLowerCase())).join(' ');
}
