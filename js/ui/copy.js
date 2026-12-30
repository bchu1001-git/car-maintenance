// Settings › Load a saved copy: choose the file, see what it would change, then bring records back.
// Loading a copy never removes anything, and how the records were just before is kept on the
// device, so that a load can be looked at again and gone back on.
// A file may hold every car. The screen lists them and works on the one that is showing; a car
// that is in the file and not on this device can be added from it.

import { h, icon } from './h.js';
import * as C from '../costs.js';
import * as D from '../dates.js';
import { back, n0, jobNames, saveFile, savedText } from './parts.js';
import { beforeLoad, keepBeforeLoad, syncConfig } from '../store.js';
import { confirmSheet } from './sheets.js';
import { copyText, readCopy, compareCopy, loadCopy, differences, carFromCopy, idForAdded, standing, MAX_COPY } from '../copy.js';
import { isBlankCar } from '../sync/merge.js';
import { removedCars, FIRST } from '../sync/cars.js';
import { newId } from '../ops.js';

// The file that was chosen, while this screen is open: { name, cars: [{ copy, skipped }], lost }.
// It lives only here.
let chosen = null;
// True while this screen itself turns the app to another car of the same file.
let holding = false;

/** Lets go of the file that was chosen. Called when the app turns to another car. */
export function forgetCopy() {
  if (!holding) chosen = null;
}

const count = (n, one, many) => `${n0(n)} ${n === 1 ? one : many}`;
const title = (v) => [D.recorded(v.date, v.approx), v.shop].filter(Boolean).join(' · ');
const line = (v) => [jobNames(v), v.miles != null ? `${n0(v.miles)} mi` : '', C.visitTotal(v) ? C.money(C.visitTotal(v)) : ''].filter(Boolean).join(' · ');
const listOf = (parts) => (parts.length < 2 ? parts.join('') : parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1]);

export function loadACopy(ctx) {
  const head = [back('Settings', '#/settings'), h('h1', null, 'Load a saved copy')];
  const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
  const say = (text) => { problem.textContent = text; problem.hidden = false; };

  const input = h('input', { type: 'file', accept: 'application/json,.json', onchange: async () => {
    const file = input.files[0];
    if (!file) return;
    problem.hidden = true;
    if (file.size > MAX_COPY) return say('That file is too large to be a copy saved by this app.');
    let text;
    try { text = await file.text(); } catch { return say('That file could not be opened.'); }
    const got = readCopy(text);
    if (!got.ok) return say(got.why);
    chosen = { name: file.name, cars: got.cars, lost: got.lost };
    ctx.redraw();
  } });
  const picker = (label) => h('label', { class: 'pick' }, h('b', null, label), 'A file saved with “Save a copy of everything”. Its name starts with car-records.', input);

  if (!chosen) {
    // How the records were before the last load, kept on this device.
    const kept = beforeLoad();
    const was = kept ? readCopy(kept.text) : null;
    const day = was && was.ok ? D.today(new Date(kept.at)) : '';
    return h('div', null, head,
      h('p', { class: 'sub' }, 'Brings records back from a copy you saved. You see what it would change before anything happens, and it never removes a visit.'),
      picker('Choose the file'), problem,
      was && was.ok ? [
        h('h2', { class: 'label' }, 'Before the last load'),
        h('div', { class: 'panel' },
          h('p', { class: 'note' }, `Your records as they were on ${D.mdy(day)}, just before a copy was loaded, are kept on this device: ${count(was.copy.visits.length, 'visit', 'visits')}.`),
          h('div', { class: 'actions' },
            h('button', { class: 'btn', type: 'button', onclick: () => { chosen = { name: 'Your records before the last load', cars: [{ copy: was.copy, skipped: was.skipped }], lost: 0 }; ctx.redraw(); } }, 'See what it would change'),
            h('button', { class: 'btn', type: 'button', onclick: async () => { const said = savedText(await saveFile(`car-records-before-loading-${day}.json`, kept.text, 'application/json')); if (said) ctx.toast(said); } }, 'Save it as a file')))] : null);
  }

  // Each part of the file belongs to one car, by its id: a part is never loaded into another car,
  // which would mix two cars' records for good.
  const several = chosen.cars.length > 1;
  const mine = chosen.cars.find((c) => c.copy.carId === ctx.carId) || null;
  const firstCar = ctx.cars.find((c) => c.id === FIRST);
  const removed = removedCars(firstCar ? firstCar.state : null);
  const skippedAll = chosen.cars.reduce((n, c) => n + c.skipped, 0);
  const holds = (copy) => listOf([copy.visits.length ? count(copy.visits.length, 'visit', 'visits') : '', copy.fillups.length ? count(copy.fillups.length, 'fill-up', 'fill-ups') : ''].filter(Boolean))
    || (copy.readings.length ? count(copy.readings.length, 'odometer reading', 'odometer readings') : 'nothing logged yet');

  // The same file goes on being shown for the car that is turned to.
  const turnTo = (id) => { holding = true; try { ctx.switchCar(id, '#/copy'); } finally { holding = false; } };
  const add = async (c) => {
    const name = c.copy.car.name;
    problem.hidden = true;
    if (ctx.cars.some((x) => x.name.toLowerCase() === name.toLowerCase())) {
      return say(`A car called “${name}” is on this device already. If this is another car, rename that one in Settings first, then add this one.`);
    }
    const gone = removed.has(c.copy.carId);
    const yes = await confirmSheet({
      title: `Add ${name} from the copy?`,
      text: `${name} is not on this device${gone ? ', because it was removed' : ''}. It is added as a car, with ${holds(c.copy)} from the copy.`
        + (syncConfig() ? ' It goes to your private repository, and to every connected device, at the next sync.' : ''),
      yes: 'Add this car',
    });
    if (!yes) return;
    const id = idForAdded(c.copy.carId, removed, () => newId('c'));
    holding = true;
    try {
      await ctx.addCar(carFromCopy(c.copy, ctx.now()), id);
    } catch (err) {
      ctx.toast(err.message);
      return ctx.redraw();
    } finally {
      holding = false;
    }
    // From here on this part of the file answers to the car it was added as.
    c.copy = { ...c.copy, carId: id };
    ctx.toast(`Added ${name}. It is the car showing now.`);
    ctx.redraw();
  };
  const carRow = (c) => {
    const here = ctx.cars.find((x) => x.id === c.copy.carId);
    const inCopy = c.copy.car ? c.copy.car.name : '';
    const row = (attrs, name, mark, sub) => h('button', { class: 'row car-row', type: 'button', ...attrs },
      h('div', { class: 'row-line' }, h('span', { class: 'row-name' }, name), mark),
      h('div', { class: 'row-sub' }, sub));
    if (here) {
      const other = inCopy && inCopy !== here.name ? ` · called “${inCopy}” in the copy` : '';
      if (here.shown) return row({ disabled: true }, here.name, h('span', { class: 'tag' }, 'showing'), holds(c.copy) + other);
      const s = standing(here.state, c.copy);
      const says = s.missing ? `${count(s.missing, 'thing', 'things')} to bring back` : s.different ? 'differs from your records' : 'nothing to bring back';
      return row({ onclick: () => turnTo(here.id) }, here.name, icon('next'), `${holds(c.copy)} · ${says}${other}`);
    }
    if (!c.copy.car) return row({ disabled: true }, 'A car whose details could not be read', null, `${holds(c.copy)} · not on this device, and it cannot be added without its details`);
    return row({ onclick: () => add(c) }, inCopy, h('span', { class: 'tag' }, 'add'), `${holds(c.copy)} · not on this device${removed.has(c.copy.carId) ? ', it was removed' : ''}`);
  };
  const leave = () => { chosen = null; ctx.go('#/settings'); };
  const fileSaved = chosen.cars[0].copy.saved;
  const savedOn = fileSaved && D.isDate(fileSaved.slice(0, 10)) ? `Saved ${D.mdy(D.today(new Date(fileSaved)))}. ` : '';
  const one = chosen.cars[0].copy;
  const top = [
    h('div', { class: 'panel' },
      h('div', { class: 'kicker' }, chosen.name),
      h('p', { class: 'note' }, savedOn, several
        ? `It holds ${count(chosen.cars.length, 'car', 'cars')}.`
        : `It holds ${listOf([count(one.visits.length, 'visit', 'visits'), count(one.readings.length, 'odometer reading', 'odometer readings'), one.fillups.length ? count(one.fillups.length, 'fill-up', 'fill-ups') : ''].filter(Boolean))}.`),
      skippedAll ? h('p', { class: 'note' }, count(skippedAll, 'entry in the file could not be read and is left out.', 'entries in the file could not be read and are left out.')) : null,
      chosen.lost ? h('p', { class: 'note' }, count(chosen.lost, 'car in the file could not be read and is left out.', 'cars in the file could not be read and are left out.')) : null,
      mine && !mine.copy.car ? h('p', { class: 'note' }, 'The car’s details in the file could not be read, so they are left out.') : null,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { chosen = null; ctx.redraw(); } }, 'Choose another file'))),
    several || !mine ? [
      h('h2', { class: 'label' }, several ? `Cars in this copy · ${n0(chosen.cars.length)}` : 'The car in this copy'),
      h('section', { class: 'list' }, chosen.cars.map(carRow)),
      problem] : null,
  ];

  if (!mine) {
    return h('div', null, head, top,
      h('div', { class: 'panel' },
        h('div', { class: 'kicker' }, `Nothing for ${ctx.state.car.name}`),
        h('p', { class: 'note' }, 'This copy is of another car. Press a car above: one that is on this device is shown, with what the copy would change, and one that is not can be added from the copy.'),
        h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: leave }, 'Done'))));
  }

  const { copy } = mine;
  const found = compareCopy(ctx.all, copy);
  const missing = found.visits.missing;
  const different = found.visits.different;
  const readings = found.readings.missing.length;
  const readingsOff = found.readings.different.length;
  const fills = found.fillups.missing.length;
  const fillsOff = found.fillups.different.length;
  const some = missing.length + readings + fills;
  // A device with nothing on it simply takes the copy: there is nothing here to go back from.
  const had = (ctx.all.visits || []).length || (ctx.all.readings || []).length || (ctx.all.fillups || []).length;
  const blank = !had && isBlankCar(ctx.all.car);
  const more = blank ? 0 : different.length + readingsOff + fillsOff + (found.car ? 1 : 0);

  const load = async (all) => {
    if (all) {
      const what = [
        different.length ? count(different.length, 'visit that differs is', 'visits that differ are') + ' put back as the copy has ' + (different.length === 1 ? 'it' : 'them') : '',
        missing.length ? count(missing.length, 'missing visit comes', 'missing visits come') + ' back' : '',
        found.car ? 'the car’s details, your rules and the notes kept with items go back to the copy’s' : '',
        readings + readingsOff ? count(readings + readingsOff, 'odometer reading is', 'odometer readings are') + ' put back' : '',
        fills + fillsOff ? count(fills + fillsOff, 'fill-up is', 'fill-ups are') + ' put back' : '',
      ].filter(Boolean);
      const text = what.join('; ');
      const yes = await confirmSheet({
        title: 'Go back to the copy?',
        text: text.charAt(0).toUpperCase() + text.slice(1) + '. What was changed in those since the copy was saved is replaced. Visits that are not in the copy stay.',
        yes: 'Go back', danger: true,
      });
      if (!yes) return;
    }
    const now = ctx.now();
    // A way back from this, in case the wrong file was chosen: how the records are now is kept first.
    if (had) await keepBeforeLoad(copyText(ctx.all, now, { car: ctx.carId }), now);
    await ctx.apply((s) => loadCopy(s, copy, { all, now }));
    const said = had ? 'Loaded. How your records were is kept under Load a saved copy.' : 'Loaded.';
    // A file of several cars stays open, so that the next car can be looked at.
    if (several) { ctx.toast(`${ctx.state.car.name}: ${said}`); return ctx.redraw(); }
    chosen = null;
    ctx.toast(said);
    ctx.go('#/log');
  };

  // The first car has the same id in every set of records, so a file from someone else's would fit here.
  const renamed = !blank && copy.car && copy.car.name !== ctx.state.car.name
    ? h('p', { class: 'foot' }, `In the copy this car is called “${copy.car.name}”. Here it is ${ctx.state.car.name}. Load it only if they are the same car.`) : null;
  const summary = [top, several ? h('h2', { class: 'label' }, `For ${ctx.state.car.name}`) : null, renamed];

  if (!some && !more && !(blank && found.car)) {
    return h('div', null, head, summary,
      h('div', { class: 'panel' },
        h('div', { class: 'kicker' }, 'Nothing to bring back'),
        h('p', { class: 'note' }, several ? `Your records of ${ctx.state.car.name} already hold everything the copy has for it` : 'Your records already hold everything in this copy',
          found.visits.extra.length ? `, and ${count(found.visits.extra.length, 'visit', 'visits')} added since.` : '.'),
        h('div', { class: 'actions' }, h('button', { class: 'btn main', type: 'button', onclick: leave }, 'Done'))));
  }

  const row = (v, sub) => h('div', { class: 'row' }, h('div', { class: 'row-name' }, title(v)), h('div', { class: 'row-sub' }, sub));
  const other = blank ? '' : [
    readings ? count(readings, 'odometer reading is', 'odometer readings are') + ' missing here' : '',
    readingsOff ? count(readingsOff, 'odometer reading differs', 'odometer readings differ') : '',
    fills ? count(fills, 'fill-up is', 'fill-ups are') + ' missing here' : '',
    fillsOff ? count(fillsOff, 'fill-up differs', 'fill-ups differ') : '',
    found.car ? 'the car’s details, your rules or the notes kept with items differ' : '',
  ].filter(Boolean).join('; ');
  const coming = listOf([missing.length ? count(missing.length, 'visit', 'visits') : '', readings ? count(readings, 'odometer reading', 'odometer readings') : '', fills ? count(fills, 'fill-up', 'fill-ups') : ''].filter(Boolean));

  return h('div', null, head, summary,
    missing.length ? [
      h('h2', { class: 'label' }, blank ? `In the copy · ${n0(missing.length)}` : `In the copy, not in your records · ${n0(missing.length)}`),
      h('section', { class: 'list' }, missing.map((v) => row(v, line(v))))] : null,
    different.length ? [
      h('h2', { class: 'label' }, `Different in the copy · ${n0(different.length)}`),
      h('section', { class: 'list' }, different.map(({ now, then }) => row(then, `The copy differs in ${listOf(differences(now, then))}. In the copy: ${line(then)}`)))] : null,
    other ? h('p', { class: 'foot' }, other.charAt(0).toUpperCase() + other.slice(1) + '.') : null,
    h('p', { class: 'foot' },
      found.visits.same ? `${count(found.visits.same, 'visit is', 'visits are')} the same in both. ` : '',
      found.visits.extra.length ? `${count(found.visits.extra.length, 'visit', 'visits')} in your records ${found.visits.extra.length === 1 ? 'is' : 'are'} not in the copy, and ${found.visits.extra.length === 1 ? 'stays' : 'stay'}.` : ''),

    h('div', { class: 'panel' },
      blank ? [
        h('div', { class: 'kicker' }, 'Load this copy'),
        h('p', { class: 'note' }, some
          ? [coming, some === 1 ? ' comes in' : ' come in', copy.car ? ', with the car’s details, your rules and the notes kept with items.' : '.']
          : 'The car’s details, your rules and the notes kept with items come in.'),
        h('div', { class: 'actions' }, h('button', { class: 'btn main', type: 'button', onclick: () => load(false) }, 'Load this copy'))]
      : some ? [
        h('div', { class: 'kicker' }, 'Bring back what is missing'),
        h('p', { class: 'note' }, coming, some === 1 ? ' comes back. ' : ' come back. ', 'Nothing that is in your records now is changed.'),
        h('div', { class: 'actions' }, h('button', { class: 'btn main', type: 'button', onclick: () => load(false) }, 'Bring back what is missing'))] : null,
      more ? [
        h('div', { class: some ? 'kicker gap' : 'kicker' }, 'Go back to the copy'),
        h('p', { class: 'note' }, 'Also puts back what differs, as the copy has it. Use it when records were changed by mistake. What was changed since the copy was saved is replaced.'),
        h('div', { class: 'actions' }, h('button', { class: 'btn danger', type: 'button', onclick: () => load(true) }, 'Go back to the copy'))] : null),
    h('p', { class: 'foot' }, blank
      ? 'A copy holds the records only, not the pictures kept with a visit.'
      : 'Either way, how your records are now is kept on this device first, and no visit is removed. A copy holds the records only: pictures kept with a visit that was removed do not come back.'));
}
