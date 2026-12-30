// Home: the odometer, then either the next errands or every scheduled item.

import { h, icon } from './h.js';
import * as M from '../model.js';
import * as D from '../dates.js';
import { ITEMS } from '../items.js';
import { pref, setPref, syncConfig } from '../store.js';
import { itemRow, n0, back } from './parts.js';
import { syncNote } from './sync.js';
import { invoiceNote } from './invoice.js';
import { versionsNote } from './versions.js';
import { fuelChip, receiptNote } from './fuel.js';
import { carName, othersDue } from './cars.js';

export function home(ctx) {
  const { state, today } = ctx;
  const odo = M.odometer(state, today);
  const view = pref('home') === 'all' ? 'all' : 'next';
  const pick = (v) => () => { setPref('home', v === 'all' ? 'all' : null); ctx.redraw(); };

  const header = h('header', { class: 'top' },
    h('button', { class: 'odo', type: 'button', onclick: () => ctx.askOdometer() },
      h('span', { class: 'od' }, odo.last ? n0(odo.last.miles) : 'No miles yet'),
      // The space is where the line may break when a long car name needs the room.
      odo.last ? [' ', h('span', { class: 'od-unit' }, `mi · ${D.near(odo.last.date, today)}`)] : null,
      h('span', { class: 'od-guess' }, !odo.last ? 'Set the odometer' : odo.miles > odo.last.miles ? `About ${n0(odo.miles)} today · Update` : 'Update')),
    h('div', { class: 'top-side' },
      carName(ctx),
      fuelChip(ctx)));

  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'What to show' },
    h('button', { type: 'button', 'aria-pressed': String(view === 'next'), onclick: pick('next') }, 'Next visits'),
    h('button', { type: 'button', 'aria-pressed': String(view === 'all'), onclick: pick('all') }, 'Everything'));

  // A device with nothing on it: say how to start, and how to get records that exist already.
  if (!state.visits.length) {
    return h('div', null, header, syncNote(), invoiceNote(ctx), receiptNote(), versionsNote(), othersDue(ctx),
      h('div', { class: 'empty' }, h('b', null, 'Nothing logged yet'), 'Add your first visit with the + button, and the app will start counting from it.'),
      syncConfig() || ctx.cars.length > 1 ? null : h('a', { class: 'more', href: '#/settings' }, 'Get records you already have', icon('next')));
  }
  const body = view === 'next' ? nextVisits(ctx, odo) : everything(ctx);

  return h('div', null, header, syncNote(), invoiceNote(ctx), receiptNote(), versionsNote(), othersDue(ctx), seg, body);
}

function nextVisits(ctx, odo) {
  const { state, today } = ctx;
  const errands = M.nextVisits(state, today);
  if (!errands.length) return h('div', { class: 'empty' }, h('b', null, 'Nothing coming up'), 'Nothing is due in the next two years.');
  return [
    errands.map((e) => h('section', { class: 'card ' + (e.state === 'due' ? 'due' : e.state === 'soon' ? 'soon' : '') },
      h('div', { class: 'card-head' }, h('h2', null, e.title), h('span', { class: 'when' }, e.label)),
      e.rows.map((row) => itemRow(state, row, today)))),
    odo.perDay > 0 ? h('p', { class: 'foot' }, `Dates marked “About” come from your pace: ${n0(odo.perDay * 365)} miles a year over the last ${odo.pace.basis === '12 months' ? '12 months' : 'readings'}.`) : null,
  ];
}

function everything(ctx) {
  const { state, today } = ctx;
  const all = M.everything(state, today);
  const named = all.loggedOnly.filter((r) => r.item.id !== 'other').length;
  return [
    all.bands.map((band) => [
      h('h2', { class: 'label' }, h('span', { class: band.title === 'Due now' ? 'due' : '' }, band.title)),
      h('section', { class: 'card' + (band.title === 'Due now' ? ' due' : '') }, band.rows.map((row) => itemRow(state, row, today, { when: true }))),
    ]),
    h('a', { class: 'more', href: '#/items' }, `Logged only · ${named} items`, icon('next')),
  ];
}

/** The items that never alert: each with how often it has been logged. */
export function items(ctx) {
  const { state, today } = ctx;
  const all = M.everything(state, today).loggedOnly;
  const seen = all.filter((r) => r.times).sort((a, b) => b.last.date.localeCompare(a.last.date));
  const never = all.filter((r) => !r.times);
  const row = (r) => h('a', { class: 'row', href: '#/item/' + r.item.id },
    h('div', { class: 'row-line' },
      h('span', { class: 'row-name' }, r.item.name),
      r.times ? h('span', { class: 'amt' }, D.recorded(r.last.date, r.last.visit.approx)) : null));
  return h('div', null,
    back('Home', '#/'),
    h('h1', null, 'Logged only'),
    h('p', { class: 'sub' }, `These ${ITEMS.length - M.scheduled(state, today).length - 1} items and “Other” can be logged, but never raise an alert. Open one to give it an alert.`),
    seen.length ? [h('h2', { class: 'label' }, 'In your log'), h('div', { class: 'list' }, seen.map(row))] : null,
    h('h2', { class: 'label' }, seen.length ? 'Not logged yet' : 'All of them'),
    h('div', { class: 'list' }, never.map(row)));
}
