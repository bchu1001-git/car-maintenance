// The sheets that slide up over a screen: the odometer question, marking an item done, and a yes-or-no.

import { h } from './h.js';
import * as M from '../model.js';
import * as C from '../costs.js';
import * as D from '../dates.js';
import { itemById } from '../items.js';
import { addReading, checkReading, markDone } from '../ops.js';
import { n0 } from './parts.js';

export const anyOpen = () => !!document.querySelector('dialog[open]');

/** Puts a sheet on screen. It removes itself when it closes. */
export function show(dlg) {
  document.body.append(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => {
    if (e.target !== dlg) return;
    const r = dlg.getBoundingClientRect();           // a tap on the dimmed page behind, not on the sheet's own edge
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close();
  });
  dlg.showModal();
  return dlg;
}

/** Whole miles from what was typed ("81,759" is fine), or null. */
export function typedMiles(text) {
  const s = String(text).replace(/[,\s]/g, '');
  return /^\d{1,7}$/.test(s) ? Number(s) : null;
}

export const oddReading = (c, miles, today) => (c.ask === 'lower'
  ? `That is lower than your last reading (${n0(c.last.miles)} on ${D.near(c.last.date, today)}).`
  : `That is ${n0(miles - c.last.miles)} miles more than your last reading on ${D.near(c.last.date, today)}.`);

/** Asks what the odometer says. `asked` is true when the app brought it up itself. */
export function odometerSheet(ctx, { asked = false } = {}) {
  const { state, today } = ctx;
  const odo = M.odometer(state, today);
  let agreed = null;
  const input = h('input', { class: 'big-in', inputmode: 'numeric', autocomplete: 'off', enterkeyhint: 'done', 'aria-label': 'Odometer, in miles' });
  const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
  const save = h('button', { class: 'btn main', type: 'submit' }, 'Save');
  const say = (text, again) => { problem.textContent = text; problem.hidden = !text; save.textContent = again ? 'Save it anyway' : 'Save'; };
  input.addEventListener('input', () => { agreed = null; say(''); });

  const submit = async (e) => {
    e.preventDefault();
    const miles = typedMiles(input.value);
    const c = miles == null ? { ok: false, why: 'Type the number on the odometer, in whole miles.' } : checkReading(state, miles, today);
    if (!c.ok) return say(c.why);
    if (c.ask && agreed !== miles) { agreed = miles; return say(oddReading(c, miles, today), true); }
    await ctx.apply((s) => addReading(s, { date: today, miles }, ctx.now()));
    dlg.close();
    ctx.toast(`Odometer set to ${n0(miles)}.`);
  };

  const dlg = h('dialog', { class: 'sheet', 'aria-label': 'Odometer' },
    h('form', { onsubmit: submit, novalidate: true },
      // With more than one car, say whose odometer is meant.
      ctx.cars && ctx.cars.length > 1 ? h('div', { class: 'kicker' }, state.car.name) : null,
      h('h2', null, 'What does the odometer say?'),
      odo.last
        ? h('p', { class: 'sub' }, `Last reading: ${n0(odo.last.miles)} on ${D.near(odo.last.date, today)}.`, odo.miles > odo.last.miles ? ` The app's guess for today is about ${n0(odo.miles)}.` : '')
        : h('p', { class: 'sub' }, 'The app counts miles from here.'),
      input, problem,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, asked ? 'Skip' : 'Cancel'), save),
      // At the pump the same number goes on the fill-up, which sets the odometer too.
      h('button', { class: 'btn quiet under', type: 'button', onclick: () => { const miles = typedMiles(input.value); dlg.close(); ctx.fillUp(miles); } }, 'Filling up? Add it under Fuel')));
  show(dlg);
  input.focus();
  return dlg;
}

/** The next due point in a sentence: "Next one: 86,721 mi or Dec 22, 2027." */
export function nextText(state, item, today) {
  const s = M.statusOf(state, item, today);
  if (s.state === 'none') return '';
  if (s.by === 'after') return 'Then nothing until the next new tires.';
  if (s.by === 'yearly') return `Next one: ${D.mdy(s.when)}.`;
  const parts = [];
  if (s.dueMiles != null) parts.push(`${n0(s.dueMiles)} mi`);
  if (s.dueDate) parts.push(D.mdy(s.dueDate));
  return parts.length ? `Next one: ${parts.join(' or ')}.` : '';
}

/** Marks one item done without an invoice: date, miles, where and cost. */
export function doneSheet(ctx, itemId) {
  const { state, today } = ctx;
  const item = itemById(itemId);
  const odo = M.odometer(state, today);
  const rule = M.ruleFor(state, item);
  const before = M.logged(state, itemId).find((e) => e.visit.shop);
  const shops = [...new Set(state.visits.map((v) => v.shop).filter(Boolean))].sort();
  const waiting = M.boughtWaiting(state, itemId);
  let agreed = null;

  const date = h('input', { type: 'date', value: today, max: today, required: true });
  const miles = h('input', { inputmode: 'numeric', autocomplete: 'off' });
  const where = h('input', { type: 'text', list: 'done-shops', autocomplete: 'off', value: item.where === 'costco' ? 'Costco' : item.where === 'self' ? '' : before ? before.visit.shop : '' });
  const cost = h('input', { inputmode: 'decimal', autocomplete: 'off' });
  const guess = h('p', { class: 'foot' });
  const preview = h('p', { class: 'preview', hidden: !rule });
  const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
  const save = h('button', { class: 'btn main', type: 'submit' }, 'Done');
  const say = (text, again) => { problem.textContent = text; problem.hidden = !text; save.textContent = again ? 'Save it anyway' : 'Done'; };

  const read = () => {
    const out = { item: itemId, date: date.value, shop: where.value, miles: null, cost: null, bad: '' };
    if (!D.isDate(out.date)) out.bad = 'Pick the day it was done.';
    else if (out.date > today) out.bad = 'That day has not come yet.';
    if (miles.value.trim()) { out.miles = typedMiles(miles.value); if (out.miles == null && !out.bad) out.bad = 'Type the mileage as a whole number, or leave it empty.'; }
    if (cost.value.trim()) { out.cost = C.toCents(cost.value); if (out.cost == null && !out.bad) out.bad = 'Type the cost like 21.23, or leave it empty.'; }
    return out;
  };
  const refresh = () => {
    agreed = null;
    say('');
    const r = read();
    const there = D.isDate(r.date) ? M.milesAt(odo.readings, r.date, odo.perDay) : null;
    guess.textContent = there != null && r.miles == null ? `Leave it empty and the app will use its guess for that day, about ${n0(there)}.` : '';
    if (rule) {
      let text = '';
      if (!r.bad) { try { text = nextText(markDone(state, r, ctx.now()), item, today); } catch { text = ''; } }
      preview.textContent = text;
      preview.hidden = !text;
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    const r = read();
    if (r.bad) return say(r.bad);
    if (r.miles != null && odo.last && r.date >= odo.last.date) {
      const c = checkReading(state, r.miles, r.date);
      if (c.ask && agreed !== r.miles) { agreed = r.miles; return say(oddReading(c, r.miles, today), true); }
    }
    let after;
    try { after = await ctx.apply((s) => markDone(s, r, ctx.now())); } catch (err) { return say(err.message); }
    dlg.close();
    ctx.toast(['Logged.', nextText(after, item, today)].filter(Boolean).join(' '));
  };

  const dlg = h('dialog', { class: 'sheet', 'aria-label': `Mark ${item.name} done` },
    h('form', { onsubmit: submit, oninput: refresh, novalidate: true },
      h('h2', null, item.name),
      h('p', { class: 'sub' }, rule ? 'Mark it done. This restarts its count.' : 'Add it to your log.'),
      h('div', { class: 'pair' },
        h('label', { class: 'field' }, h('span', null, 'Date'), date),
        h('label', { class: 'field' }, h('span', null, 'Miles ', h('em', null, 'optional')), miles)),
      guess,
      h('div', { class: 'pair' },
        h('label', { class: 'field' }, h('span', null, 'Where ', h('em', null, 'optional')), where),
        h('label', { class: 'field' }, h('span', null, 'Cost ', h('em', null, 'optional')), h('span', { class: 'money' }, cost))),
      h('datalist', { id: 'done-shops' }, shops.map((s) => h('option', { value: s }))),
      waiting ? h('p', { class: 'foot' }, `The one you bought in ${D.recorded(waiting.date, 'month')} is already in your log with its cost, so leave the cost empty if this is that one.`) : null,
      preview, problem,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel'), save)));
  show(dlg);
  refresh();
  return dlg;
}

/** A yes-or-no question. Resolves true only when the person says yes. */
export function confirmSheet({ title, text, yes, danger = false }) {
  return new Promise((resolve) => {
    let answer = false;
    const dlg = h('dialog', { class: 'sheet', 'aria-label': title },
      h('h2', null, title),
      h('p', { class: 'sub' }, text),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel'),
        h('button', { class: 'btn main' + (danger ? ' danger-main' : ''), type: 'button', onclick: () => { answer = true; dlg.close(); } }, yes)));
    dlg.addEventListener('close', () => resolve(answer));
    show(dlg);
  });
}
