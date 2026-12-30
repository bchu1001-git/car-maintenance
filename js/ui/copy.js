// Settings › Load a saved copy: choose the file, see what it would change, then bring records back.
// Loading a copy never removes anything, and how the records were just before is kept on the
// device, so that a load can be looked at again and gone back on.

import { h } from './h.js';
import * as C from '../costs.js';
import * as D from '../dates.js';
import { back, n0, jobNames, saveFile, savedText } from './parts.js';
import { beforeLoad, keepBeforeLoad } from '../store.js';
import { confirmSheet } from './sheets.js';
import { copyText, readCopy, compareCopy, loadCopy, differences, MAX_COPY } from '../copy.js';
import { isBlankCar } from '../sync/merge.js';

// The copy that was chosen, while this screen is open: { name, copy, skipped }. It lives only here.
let chosen = null;

/** Lets go of the copy that was chosen. Called when the app turns to another car. */
export function forgetCopy() {
  chosen = null;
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
    // A copy holds one car. Loading it into another would mix two cars' records for good.
    if (got.copy.carId !== ctx.carId) {
      const named = got.copy.car && got.copy.car.name ? `“${got.copy.car.name}”` : 'another car';
      const here = ctx.cars.some((c) => c.id === got.copy.carId);
      return say(`That copy is of ${named}, not of ${ctx.state.car.name}. ` + (here ? 'Change to that car on Home, then load it.' : 'That car is not on this device, so the copy cannot be loaded here.'));
    }
    chosen = { name: file.name, copy: got.copy, skipped: got.skipped };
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
            h('button', { class: 'btn', type: 'button', onclick: () => { chosen = { name: 'Your records before the last load', copy: was.copy, skipped: was.skipped }; ctx.redraw(); } }, 'See what it would change'),
            h('button', { class: 'btn', type: 'button', onclick: async () => { const said = savedText(await saveFile(`car-records-before-loading-${day}.json`, kept.text, 'application/json')); if (said) ctx.toast(said); } }, 'Save it as a file')))] : null);
  }

  const { copy, skipped } = chosen;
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

  const leave = () => { chosen = null; ctx.go('#/settings'); };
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
    chosen = null;
    ctx.toast(had ? 'Loaded. How your records were is kept under Load a saved copy.' : 'Loaded.');
    ctx.go('#/log');
  };

  const saved = copy.saved && D.isDate(copy.saved.slice(0, 10)) ? `Saved ${D.mdy(D.today(new Date(copy.saved)))}. ` : '';
  const summary = h('div', { class: 'panel' },
    h('div', { class: 'kicker' }, chosen.name),
    h('p', { class: 'note' }, saved, `It holds ${listOf([count(copy.visits.length, 'visit', 'visits'), count(copy.readings.length, 'odometer reading', 'odometer readings'), copy.fillups.length ? count(copy.fillups.length, 'fill-up', 'fill-ups') : ''].filter(Boolean))}.`),
    skipped ? h('p', { class: 'note' }, count(skipped, 'entry in the file could not be read and is left out.', 'entries in the file could not be read and are left out.')) : null,
    copy.car ? null : h('p', { class: 'note' }, 'The car’s details in the file could not be read, so they are left out.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { chosen = null; ctx.redraw(); } }, 'Choose another file')));

  if (!some && !more && !(blank && found.car)) {
    return h('div', null, head, summary,
      h('div', { class: 'panel' },
        h('div', { class: 'kicker' }, 'Nothing to bring back'),
        h('p', { class: 'note' }, 'Your records already hold everything in this copy',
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
