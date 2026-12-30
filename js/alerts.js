// The daily check's rules: which Car to-dos are owed and what each one says, whether the odometer
// email is owed, and what a reply to it means. Pure: records in, answers out.
// Every rule here is about one car. The robot asks them of each car in turn, and gives the car's
// name only when there is more than one, so that with one car nothing reads differently.
// robots/daily-check.mjs does the fetching and the writing. The app reads the check's own file
// (alerts.json in the private repository) to show how it is going, and never writes it.

import { itemById } from './items.js';
import * as M from './model.js';
import * as D from './dates.js';
import { jobTotal, money } from './costs.js';
import { checkReading, addReading } from './ops.js';

/** The check's own file: what it has written and asked, so that nothing is written or asked twice. */
export const LEDGER = 'alerts.json';
/** A new Car to-do reminds at this time on the morning after it is written. */
export const REMIND_AT = '09:00';
/** The start of every Car to-do's id in the ToDo app's file. */
export const TASK_PREFIX = 'car-';
/** An issue whose title starts like this is the odometer email; a reply to it is read as a reading. */
export const ODOMETER_TITLE = 'Car: odometer';
export const TROUBLE_TITLE = 'Car: to-dos are not getting through';

const n0 = (n) => Math.round(n).toLocaleString('en-US');
const flat = (date) => date.replace(/-/g, '');

/**
 * The key of an alert, which fixes its to-do's id in ToDo. The first car's keys are as they were
 * when the app knew one car, so nothing of its is ever written twice. Another car's end in its
 * id: a key that ends "-soon" or "-due" can never equal one that ends in a car's id.
 */
export const alertKey = (item, cycle, kind, car = '') => `${item}-${cycle}-${kind}` + (car ? '-' + car : '');

// ---------- Car to-dos ----------

/**
 * What the count an alert belongs to started from. A to-do is written once for each: when the item
 * is done again the count starts over, and so does the to-do.
 */
function cycleOf(status) {
  if (status.rule.yearly) return flat(status.when);
  if (status.rule.after) return flat(status.cause.date);
  return status.last ? flat(status.last.date) : 'start';
}

function dueLine(status) {
  const rule = status.rule;
  if (rule.after) return `Due because new ${itemById(rule.after).name.toLowerCase()} went on ${D.recorded(status.cause.date, status.cause.visit.approx)}.`;
  if (rule.yearly) return `Due every year on ${D.monthDayLong(rule.yearly)}.`;
  const parts = [];
  if (status.dueDate) parts.push(`by ${D.mdy(status.dueDate)}`);
  if (status.dueMiles != null) parts.push(`at ${n0(status.dueMiles)} mi`);
  return `Due ${parts.join(' or ')}${parts.length === 2 ? ', whichever comes first' : ''}.`;
}

function lastLine(item, status) {
  const last = status.last;
  if (!last) {
    if (status.rule.after) return '';
    if (status.assumed) return 'Not in the log yet, so it is counted from when you got the car.';
    return status.rule.first ? 'Not done yet on this car.' : 'Not in the log yet.';
  }
  const when = D.recorded(last.date, last.visit.approx) + (last.miles != null ? ` at ${n0(last.miles)} mi` : '');
  if (last.job.item !== item.id) return `Counted from new ${itemById(last.job.item).name.toLowerCase()}, ${when}.`;
  const more = [];
  if (last.visit.shop) more.push(last.visit.shop);
  if (jobTotal(last.job) > 0) more.push(money(jobTotal(last.job)));
  return `Last done ${when}${more.length ? ` (${more.join(', ')})` : ''}.`;
}

function alertFor(state, item, status, today, odo, { car, name }) {
  const kind = status.state;       // 'soon' or 'due'
  const cycle = cycleOf(status);
  const lines = [dueLine(status)];
  if (status.dueMiles != null && odo.miles != null) lines.push(`The odometer is at about ${n0(odo.miles)} mi.`);
  lines.push(lastLine(item, status));
  const bought = M.boughtWaiting(state, item.id);
  if (bought) lines.push(`Bought ${D.my(bought.date)}, not fitted yet.`);
  if (item.where === 'costco') lines.push('At Costco.');
  if (item.where === 'self') lines.push('One you do yourself.');
  lines.push(`When it is done, log it in the Car app${name ? ', under ' + name : ''}. Ticking this off does not log it.`);

  const what = name ? `Car: ${name} · ${item.name}` : `Car: ${item.name}`;
  let title = `${what}, due now`;
  let date = status.when && status.when <= today ? status.when : today;
  if (kind === 'soon') {
    date = status.when || null;
    title = `${what}, due ` + (status.when ? (status.by === 'miles' ? 'about ' : '') + D.near(status.when, today) : `at ${n0(status.dueMiles)} mi`);
  }
  return { key: alertKey(item.id, cycle, kind, car), car, item: item.id, kind, cycle, title, note: lines.filter(Boolean).join('\n'), date };
}

/**
 * Every alert a car owes today: one for each item that is inside its lead time ('soon') or due.
 * Each is { key, car, item, kind, cycle, title, note, date }, where `date` is the day the service
 * is due. Visits nobody has checked yet count for nothing, as everywhere else.
 *   car    the car's id: '' for the first car, whose keys are as they always were
 *   name   the car's name, given only when there is more than one car; it then goes in the title
 */
export function alertsNow(state, today, { car = '', name = '' } = {}) {
  const odo = M.odometer(state, today);
  const out = [];
  for (const { item, status } of M.scheduled(state, today)) {
    if (status.state === 'due' || status.state === 'soon') out.push(alertFor(state, item, status, today, odo, { car, name }));
  }
  return out;
}

/**
 * The alerts to write now, given what has been written before and ToDo's file as it stands.
 * A 'soon' alert is written once. A 'due' alert is written once too, but not while the to-do that
 * said it was coming is still open in ToDo: that one already carries the day it is due.
 */
export function owed(alerts, ledger, todo) {
  const written = new Set((ledger.todos || []).map((t) => t.key));
  const open = (key) => ((todo && todo.tasks) || []).some((t) => t && t.id === TASK_PREFIX + key && !t.completed);
  return alerts.filter((a) => !written.has(a.key) && !(a.kind === 'due' && open(alertKey(a.item, a.cycle, 'soon', a.car))));
}

/** An alert as the to-do the feed writes: with its reminder, the morning after `today`. */
export const todoFor = (alert, today) => ({ key: alert.key, title: alert.title, note: alert.note, date: alert.date, remindAt: `${D.addDays(today, 1)}T${REMIND_AT}` });

// ---------- the check's own file ----------

export function emptyLedger() {
  return { v: 1, checked: null, at: null, todos: [], asked: {}, failing: null };
}

const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

/** The file's contents, or null when it is not one this version understands. */
export function readLedger(text) {
  let l;
  try { l = JSON.parse(text); } catch { return null; }
  if (!isObject(l) || l.v !== 1 || !Array.isArray(l.todos) || !isObject(l.asked)) return null;
  if (l.todos.some((t) => !isObject(t) || typeof t.key !== 'string')) return null;
  if (l.failing != null && !(isObject(l.failing) && typeof l.failing.what === 'string')) return null;
  return { v: 1, checked: D.isDate(l.checked) ? l.checked : null, at: typeof l.at === 'string' ? l.at : null, todos: l.todos, asked: l.asked, failing: l.failing || null };
}

export function serializeLedger(l) {
  const todo = (t) => ({ key: t.key, item: t.item, kind: t.kind, title: t.title, date: t.date || null, written: t.written });
  const asked = {};
  for (const month of Object.keys(l.asked || {}).sort()) asked[month] = { on: l.asked[month].on, issue: l.asked[month].issue == null ? null : l.asked[month].issue };
  const f = l.failing;
  return JSON.stringify({
    v: 1, checked: l.checked || null, at: l.at || null,
    failing: f ? { what: f.what, since: f.since, checks: f.checks, issue: f.issue == null ? null : f.issue } : null,
    asked,
    todos: (l.todos || []).map(todo),
  }, null, 2) + '\n';
}

// ---------- the odometer email ----------

/**
 * Whether the odometer email is owed: once a month, when the month before had no mileage typed
 * into the app (as a reading or on a visit) and none has been typed this month either. A reading
 * that came from a reply to the email does not count, so a month answered only by email is asked
 * again the next month. Returns { month, before, last } or null.
 */
export function odometerOwed(state, today, ledger) {
  const month = today.slice(0, 7);
  if ((ledger.asked || {})[month]) return null;
  const before = D.addMonths(month + '-01', -1);
  const all = M.readings(state);
  if (!all.length) return null;                                   // nothing is known about this car yet
  if (all.some((r) => r.from !== 'email' && r.date >= before && r.date <= today)) return null;
  return { month, before, last: all[all.length - 1] };
}

/** What goes between the title's opening words and its month when the email is about one car of several. */
const NAMED = ' check for ';

/**
 * The email, as the issue GitHub turns into one. `owner` is the account to tell; `site` is the
 * app's address. `name` is the car's name, given only when there is more than one car: each car
 * is then asked about in an email of its own, with its name in the title.
 */
export function odometerEmail({ owner, site, owed: o, test = false, name = '' }) {
  const title = `${ODOMETER_TITLE}${name ? NAMED + name : ' check'}, ${D.monthLong(o.month + '-01')} ${o.month.slice(0, 4)}${test ? ' (test)' : ''}`;
  const open = name ? `Open the app, change to ${name}, and tap the big number` : 'Open the app and tap the big number';
  const lines = [
    `@${owner} ` + (test ? 'This is a test of the odometer email from your car records.' : `No odometer reading was typed into the Car app${name ? ' for ' + name : ''} in ${D.monthLong(o.before)}.`),
    '',
    name ? `What does the odometer of ${name} read today?` : 'What does the odometer read today?',
    '',
    site ? `- ${open}: ${site}` : `- ${open}.`,
    '- Or reply to this email with only the number.',
  ];
  if (o.last) lines.push('', `The last reading the app has${name ? ' for ' + name : ''} is ${n0(o.last.miles)} mi on ${D.mdy(o.last.date)}.`);
  lines.push('', test
    ? 'Because this is a test, a reply is read and answered but nothing is saved.'
    : 'A reply is saved as a reading. It does not count as one typed in the app, so a month answered only by email is asked again.');
  return { title, body: lines.join('\n') };
}

/** Whether an issue's title marks it as a test of the odometer email. */
export const isTestTitle = (title) => /\(test\)\s*$/.test(String(title || ''));
/** Whether an issue's title is of an email about one car of several: it then carries that car's name. */
export const isNamedTitle = (title) => String(title || '').startsWith(ODOMETER_TITLE + NAMED);

/**
 * The mileage in a reply: the first line that says anything must hold one number and nothing that
 * looks like another. "82,450", "82450 miles" and "About 82450" are read; "82450 on the 2nd" is not.
 */
export function milesFromReply(text) {
  const line = String(text || '').split(/\r?\n/).map((l) => l.trim()).find((l) => l) || '';
  if (!line || line.startsWith('>') || line.length > 60) return null;
  const numbers = line.match(/\d[\d,]*(?:\.\d+)?/g) || [];
  if (numbers.length !== 1) return null;
  const whole = numbers[0].split('.')[0];
  if (!/^(\d{1,3}(,\d{3})+|\d+)$/.test(whole)) return null;
  const miles = Number(whole.replace(/,/g, ''));
  return Number.isInteger(miles) && miles > 0 && miles <= 2000000 ? miles : null;
}

/**
 * A reading that came by email, checked the way the app checks one. Nobody is there to be asked
 * "are you sure?", so a number that would raise that question in the app is refused instead.
 * Returns { ok: true, state } or { ok: false, why }.
 */
export function replyReading(state, miles, today, now) {
  const look = checkReading(state, miles, today);
  if (!look.ok) return { ok: false, why: 'That is not a number an odometer can show.' };
  const last = look.last ? `${n0(look.last.miles)} mi on ${D.mdy(look.last.date)}` : '';
  if (look.ask === 'lower') return { ok: false, why: `${n0(miles)} is lower than the last reading (${last}).` };
  if (look.ask === 'jump') return { ok: false, why: `${n0(miles)} is a long way above the last reading (${last}).` };
  return { ok: true, state: addReading(state, { date: today, miles, from: 'email' }, now) };
}

// ---------- when to-dos cannot be written ----------

/** A reason the to-dos could not be written. `sure` means trying again tomorrow will not fix it. */
export class Trouble extends Error {
  constructor(message, sure = false) {
    super(message);
    this.sure = sure;
  }
}

export function troubleEmail({ owner, what }) {
  return {
    title: TROUBLE_TITLE,
    body: [
      `@${owner} The daily check could not write Car to-dos into the ToDo app.`,
      '',
      what,
      '',
      'Nothing is lost: the Car app still shows what is due, and the to-dos are written as soon as this is fixed. This closes by itself then.',
    ].join('\n'),
  };
}
