// Settings: the look, the car's name, the pace the app works from, the rules, and copies of the records.

import { h, icon } from './h.js';
import * as M from '../model.js';
import * as D from '../dates.js';
import { ITEMS } from '../items.js';
import { renameCar, removeReading } from '../ops.js';
import { back, n0, saveFile, savedText, handsOver } from './parts.js';
import { confirmSheet } from './sheets.js';
import { syncPanel } from './sync.js';
import { syncConfig } from '../store.js';
import { BUILD } from '../version.js';
import { copyAllText } from '../copy.js';
import { carsPanel } from './cars.js';

export function settings(ctx) {
  const { state, today } = ctx;
  const look = window.carLook.get();
  const odo = M.odometer(state, today);
  const p = odo.pace;
  const setLook = (v) => () => { window.carLook.set(v); ctx.redraw(); };
  const lookButton = (v, label) => h('button', { type: 'button', 'aria-pressed': String(look === v), onclick: setLook(v) }, label);

  const name = h('input', { type: 'text', value: state.car.name, maxlength: '40', autocomplete: 'off' });
  const rename = async (e) => {
    e.preventDefault();
    try { await ctx.apply((s) => renameCar(s, name.value, ctx.now())); ctx.toast('Name saved.'); } catch (err) { ctx.toast(err.message); }
  };

  const several = ctx.cars.length > 1;
  // One file holds every car. With one car it is the file it always was.
  const copyName = `car-records-${today}.json`;
  const everyCar = () => copyAllText(ctx.cars.map((c) => ({ id: c.id, state: c.state })), ctx.now());
  const names = ctx.cars.map((c) => c.name);
  const startOver = async () => {
    const yes = await confirmSheet({ title: 'Start over from the files?', text: 'Everything typed into this browser is replaced by the records kept in the folder on this Mac.', yes: 'Start over', danger: true });
    if (!yes) return;
    ctx.toast((await ctx.loadLocal()) ? 'Loaded the records from this Mac.' : 'There are no records on this Mac to load.');
  };

  return h('div', null,
    back('Home', '#/'),
    h('h1', null, 'Settings'),

    h('h2', { class: 'label' }, 'Look'),
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Look' }, lookButton('auto', 'Match the device'), lookButton('light', 'Light'), lookButton('dark', 'Dark')),

    h('h2', { class: 'label' }, several ? 'This car' : 'Car'),
    h('form', { class: 'panel', onsubmit: rename, novalidate: true },
      h('label', { class: 'field first' }, h('span', null, 'Name'), name),
      state.car.model ? h('p', { class: 'foot' }, state.car.model) : null,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'submit' }, 'Save the name'))),
    carsPanel(ctx),

    h('h2', { class: 'label' }, 'Your pace'),
    h('section', { class: 'panel' },
      p.perDay > 0
        ? [h('div', { class: 'big' }, `${n0(p.perDay * 365)} miles a year`),
          h('p', { class: 'note' }, `${n0(p.miles)} miles in ${n0(p.days)} days, from ${D.mdy(p.from.date)} to ${D.mdy(p.to.date)}. `, p.basis === '12 months' ? 'Only the last 12 months of readings count.' : 'There is less than a month of recent readings, so every reading counts for now.')]
        : h('p', { class: 'note' }, 'Two odometer readings at least a month apart will let the app work out your pace and guess dates.')),
    h('a', { class: 'more', href: '#/readings' }, 'Odometer readings', icon('next')),

    h('h2', { class: 'label' }, 'What raises an alert'),
    h('section', { class: 'list' }, ITEMS.filter((i) => M.ruleFor(state, i)).map((i) => h('a', { class: 'row', href: '#/item/' + i.id },
      h('div', { class: 'row-name' }, i.name, state.car.rules && state.car.rules[i.id] ? [' ', h('span', { class: 'tag' }, 'your rule')] : null),
      h('div', { class: 'row-sub' }, M.ruleText(M.ruleFor(state, i), i.id))))),
    h('a', { class: 'more', href: '#/items' }, 'Give another item an alert', icon('next')),
    h('p', { class: 'foot' }, `Open an item to change its rule. An item shows as coming up ${n0(M.LEAD_MILES)} miles or ${M.LEAD_DAYS} days ahead, whichever is sooner.`),

    h('h2', { class: 'label' }, 'Sync'),
    syncPanel(ctx),
    h('a', { class: 'more', href: '#/reader' }, 'Reading invoices', icon('next')),
    h('a', { class: 'more', href: '#/alerts' }, 'To-dos and the email', icon('next')),
    syncConfig() ? h('a', { class: 'more', href: '#/phones' }, 'Connect another phone', icon('next')) : null,

    h('h2', { class: 'label' }, 'Your records'),
    h('section', { class: 'panel' },
      h('p', { class: 'note' }, syncConfig()
        ? 'Your records are kept on this device and in your private repository on GitHub. A saved copy holds the records only, never the key.'
        : 'Everything is kept in this browser on this device. Nothing is sent anywhere.'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: async () => { const said = savedText(await saveFile(copyName, everyCar(), 'application/json')); if (said) ctx.toast(said); } }, 'Save a copy of everything'),
        ctx.local && !syncConfig() && ctx.firstCar ? h('button', { class: 'btn danger', type: 'button', onclick: startOver }, 'Start over from the files on this Mac') : null),
      several ? h('p', { class: 'note' }, `One file holds every car: ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}.`) : null,
      handsOver() ? h('p', { class: 'note' }, 'A sheet opens to ask where the copy goes. Choose Save to Files, then a folder you will find again.') : null),
    h('a', { class: 'more', href: '#/copy' }, 'Load a saved copy', icon('next')),

    h('p', { class: 'foot' }, `Version ${BUILD}`));
}

/** Every odometer reading the app knows, newest first. The ones typed into the app can be removed. */
export function readings(ctx) {
  const { state } = ctx;
  const typed = new Map((state.readings || []).map((r) => [r.date + ':' + r.miles, r]));
  const all = M.readings(state).slice().reverse();
  const remove = (r) => async () => {
    const yes = await confirmSheet({ title: 'Remove this reading?', text: `${n0(r.miles)} miles on ${D.mdy(r.date)}.`, yes: 'Remove', danger: true });
    if (!yes) return;
    await ctx.apply((s) => removeReading(s, r.id, ctx.now()));
    ctx.toast('Removed.');
  };
  return h('div', null,
    back('Settings', '#/settings'),
    h('h1', null, 'Odometer readings'),
    h('p', { class: 'sub' }, 'From your visits, your fill-ups, the ones typed into the app, and any sent as a reply to the odometer email.'),
    all.length
      ? h('section', { class: 'list' }, all.map((r) => {
        const mine = r.from === 'visit' || r.from === 'fuel' ? null : typed.get(r.date + ':' + r.miles);
        return h('div', { class: 'row' },
          h('div', { class: 'row-line' }, h('span', { class: 'row-name num' }, n0(r.miles)), h('span', { class: 'amt' }, D.mdy(r.date))),
          h('div', { class: 'row-line' }, h('span', { class: 'row-sub' }, r.from === 'visit' ? 'From a visit' : r.from === 'fuel' ? 'From a fill-up' : r.from === 'email' ? 'From a reply to the odometer email' : 'Typed in'),
            mine ? h('button', { class: 'btn quiet danger', type: 'button', onclick: remove(mine) }, 'Remove') : null));
      }))
      : h('div', { class: 'empty' }, h('b', null, 'No readings yet'), 'Tap the big number on Home to set the odometer.'));
}
