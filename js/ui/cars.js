// More than one car: the car's name on Home, the sheet that changes car, the Cars part of
// Settings, the screen that adds a car, and Home's line for another car with something due.

import { h, icon } from './h.js';
import * as M from '../model.js';
import { newCar } from '../ops.js';
import { back, n0 } from './parts.js';
import { show, confirmSheet, typedMiles } from './sheets.js';
import { syncConfig } from '../store.js';
import { checkNotes } from '../sync/auto.js';

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** "2018 Example Wagon · 41,300 mi", from what is known about a car. */
function about(car, today) {
  const odo = M.odometer(car.state, today);
  return [car.model, odo.last ? `${n0(odo.last.miles)} mi` : ''].filter(Boolean).join(' · ');
}

/**
 * The car's name at the top of Home. With one car it leads to Settings, as it always did. With
 * more than one it opens the sheet that changes car, and Settings is reached from that sheet:
 * a phone has no room beside the odometer for a second button.
 */
export function carName(ctx) {
  const name = ctx.state.car.name;
  const text = h('span', { class: 'car-name' }, name);
  if (ctx.cars.length < 2) return h('a', { class: 'car', href: '#/settings', 'aria-label': `${name}: settings` }, text, icon('sliders'));
  return h('button', { class: 'car', type: 'button', 'aria-haspopup': 'dialog', 'aria-label': `${name}: change car, or open settings`, onclick: () => carSheet(ctx) }, text, icon('swap'));
}

/** The sheet that changes which car the app shows. */
export function carSheet(ctx) {
  const pick = (c) => h('button', { class: 'pick-car', type: 'button', 'aria-pressed': String(c.shown), onclick: () => { dlg.close(); if (!c.shown) ctx.switchCar(c.id); } },
    h('span', { class: 'pick-text' }, h('b', null, c.name), about(c, ctx.today) ? h('span', null, about(c, ctx.today)) : null),
    c.shown ? icon('check') : null);
  const dlg = h('dialog', { class: 'sheet', 'aria-label': 'Which car' },
    h('h2', null, 'Which car?'),
    h('div', { class: 'picks' }, ctx.cars.map(pick)),
    h('a', { class: 'more', href: '#/settings', onclick: () => dlg.close() }, `Settings for ${ctx.state.car.name}`, icon('sliders')),
    h('div', { class: 'actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Close'),
      h('a', { class: 'btn', href: '#/cars/new', onclick: () => dlg.close() }, 'Add a car')));
  show(dlg);
}

/** Home's line for each other car that has something due now. Pressing it shows that car. */
export function othersDue(ctx) {
  return ctx.cars.filter((c) => !c.shown).map((c) => {
    const due = M.scheduled(c.state, ctx.today).filter((row) => row.status.state === 'due').length;
    if (!due) return null;
    return h('button', { class: 'more', type: 'button', onclick: () => ctx.switchCar(c.id) }, `${c.name}: ${count(due, 'thing', 'things')} due now`, icon('next'));
  });
}

/** In Settings: the cars on this device, how to add one, and how to remove the one that is shown. */
export function carsPanel(ctx) {
  const mine = ctx.cars.find((c) => c.shown);
  const remove = async () => {
    const yes = await confirmSheet({
      title: `Remove ${mine.name}?`,
      text: 'Every visit, fill-up and reading logged for it is removed from this device'
        + (syncConfig() ? ', from your private repository, and from every other device at its next sync.' : '.')
        + ' This cannot be undone here: the only way back is a copy saved beforehand (Settings, Save a copy of everything). Your other cars are not touched.'
        // The daily check only ever adds to ToDo, so what it wrote for this car is the owner's to clear.
        + (((checkNotes() || {}).todos || []).length ? ' Car to-dos already written for it stay in ToDo until you delete them there.' : ''),
      yes: 'Remove this car', danger: true,
    });
    if (!yes) return;
    const name = mine.name;
    await ctx.removeCar(mine.id);
    ctx.toast(`Removed ${name}.`);
    ctx.go('#/settings');
  };
  const several = ctx.cars.length > 1;
  return [
    several ? h('h2', { class: 'label' }, 'Your cars') : null,
    several ? h('section', { class: 'list' }, ctx.cars.map((c) => h('button', { class: 'row car-row', type: 'button', disabled: c.shown, onclick: () => ctx.switchCar(c.id, '#/settings') },
      h('div', { class: 'row-line' }, h('span', { class: 'row-name' }, c.name), c.shown ? h('span', { class: 'tag' }, 'showing') : icon('next')),
      about(c, ctx.today) ? h('div', { class: 'row-sub' }, about(c, ctx.today)) : null))) : null,
    h('a', { class: 'more', href: '#/cars/new' }, 'Add a car', icon('next')),
    several && !ctx.firstCar ? h('button', { class: 'more danger', type: 'button', onclick: remove }, `Remove ${mine.name}`, icon('next')) : null,
    several && ctx.firstCar ? h('p', { class: 'foot' }, `${mine.name} is the first car in your records, so it cannot be removed in the app.`) : null,
  ];
}

/** The screen that adds a car. */
export function addACar(ctx) {
  const name = h('input', { type: 'text', maxlength: '40', autocomplete: 'off', required: true });
  const model = h('input', { type: 'text', maxlength: '80', autocomplete: 'off' });
  const miles = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off' });
  const tank = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off' });
  const combined = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off' });
  const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
  const say = (text) => { problem.textContent = text; problem.hidden = !text; };
  const button = h('button', { class: 'btn main', type: 'submit' }, 'Add this car');

  const submit = async (e) => {
    e.preventDefault();
    say('');
    const typed = miles.value.trim();
    const odometer = typed ? typedMiles(typed) : undefined;
    if (typed && odometer == null) return say('Type the number on the odometer, in whole miles, or leave it empty.');
    if (ctx.cars.some((c) => c.name.toLowerCase() === name.value.trim().toLowerCase())) return say('Another car has that name already. Give this one a name of its own.');
    let state;
    try {
      state = newCar({ name: name.value, model: model.value, miles: odometer, tank: tank.value, combined: combined.value }, { today: ctx.today, now: ctx.now() });
    } catch (err) {
      return say(err.message);
    }
    button.disabled = true;
    await ctx.addCar(state);
    ctx.toast(`Added ${state.car.name}. It is the car showing now.`);
    ctx.go('#/', { replace: true });
  };

  return h('div', null,
    back('Settings', '#/settings'),
    h('h1', null, 'Add a car'),
    h('p', { class: 'sub' }, 'Each car has its own log, costs, fuel and rules. Change car with its name at the top of Home.'),
    h('form', { class: 'panel', onsubmit: submit, novalidate: true },
      h('label', { class: 'field first' }, h('span', null, 'Name'), name),
      h('label', { class: 'field' }, h('span', null, 'Year, make and model ', h('em', null, 'optional')), model),
      h('label', { class: 'field' }, h('span', null, 'Odometer today ', h('em', null, 'optional')), miles),
      h('div', { class: 'pair' },
        h('label', { class: 'field' }, h('span', null, 'Tank, in gallons'), tank),
        h('label', { class: 'field' }, h('span', null, 'Rated mpg, combined'), combined)),
      h('p', { class: 'foot hint' }, 'Optional. These two are for the Fuel tab. Give both, or set them there later.'),
      problem,
      h('div', { class: 'actions' }, h('a', { class: 'btn', href: '#/settings' }, 'Cancel'), button)),
    h('p', { class: 'foot' }, 'It starts with the usual service rules. Change them for this car in Settings, under What raises an alert.',
      syncConfig() ? ' It goes to your private repository, and to every connected device, at the next sync.' : ''));
}
