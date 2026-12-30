// Dates are plain 'YYYY-MM-DD' text everywhere in the app. Only today() looks at the clock.
// Nothing here touches the page, so the tests and the robots can use it too.

const DAY = 86400000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const toMs = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
export const fromMs = (ms) => new Date(ms).toISOString().slice(0, 10);

/** True for a real calendar day written as YYYY-MM-DD. */
export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && fromMs(toMs(s)) === s;

export const addDays = (iso, n) => fromMs(toMs(iso) + Math.round(n) * DAY);

/** Whole days from a to b. Negative when b is earlier. */
export const daysBetween = (a, b) => Math.round((toMs(b) - toMs(a)) / DAY);

/** The same day n months on. The 31st becomes the last day of a shorter month. */
export function addMonths(iso, n) {
  let y = +iso.slice(0, 4);
  let m = +iso.slice(5, 7) - 1 + n;
  const d = +iso.slice(8, 10);
  y += Math.floor(m / 12);
  m = ((m % 12) + 12) % 12;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return fromMs(Date.UTC(y, m, Math.min(d, last)));
}

/** The first 'MM-DD' that falls on or after the given day. */
export function nextOn(monthDay, onOrAfter) {
  const y = +onOrAfter.slice(0, 4);
  const thisYear = `${y}-${monthDay}`;
  return thisYear >= onOrAfter ? thisYear : `${y + 1}-${monthDay}`;
}

/** Today where the person is, not in UTC. */
export function today(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/**
 * The day it is in a named time zone ('America/Chicago') at the moment `now`. A robot on GitHub runs
 * on a clock set to UTC, so it has to be told where the car is. Null for a zone nobody knows.
 */
export function todayIn(zone, now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const get = (type) => parts.find((x) => x.type === type).value;
    const day = `${get('year')}-${get('month')}-${get('day')}`;
    return isDate(day) ? day : null;
  } catch { return null; }
}

export const year = (iso) => +iso.slice(0, 4);
/** "December" */
export const monthLong = (iso) => LONG[+iso.slice(5, 7) - 1];

/** "Dec 22" */
export const md = (iso) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}`;
/** "Dec 22, 2026" */
export const mdy = (iso) => `${md(iso)}, ${iso.slice(0, 4)}`;
/** "Dec 2026" */
export const my = (iso) => `${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
/** "January 1" from 'MM-DD' */
export const monthDayLong = (monthDay) => `${LONG[+monthDay.slice(0, 2) - 1]} ${+monthDay.slice(3, 5)}`;

/** A day said the short way when it is close (within about six months either side), with its year when it is not. */
export function near(iso, todayIso) {
  return Math.abs(daysBetween(todayIso, iso)) <= 183 ? md(iso) : mdy(iso);
}

/** A visit's day as it was recorded: some old entries only know the month. */
export function recorded(iso, approx, withYear = true) {
  if (approx === 'month') return withYear ? my(iso) : MONTHS[+iso.slice(5, 7) - 1];
  return withYear ? mdy(iso) : md(iso);
}
