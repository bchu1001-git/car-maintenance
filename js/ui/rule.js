// The sheet that changes when an item is due: its interval, a yearly day, after new tires, or no alert.

import { h } from './h.js';
import * as M from '../model.js';
import { itemById } from '../items.js';
import { Problem, setRule, resetRule, usualRule } from '../ops.js';
import { show, typedMiles, nextText } from './sheets.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Months the way a person would say them: 36 is 3 years, 18 stays 18 months. */
const timeParts = (months) => (months == null ? { n: '', unit: 'months' } : months >= 24 && months % 12 === 0 ? { n: String(months / 12), unit: 'years' } : { n: String(months), unit: 'months' });

/** What the fields say, as a limit such as { miles: 5000, months: 12 }. */
function limitFrom(milesText, time, what) {
  const out = {};
  if (milesText.trim()) {
    const miles = typedMiles(milesText);
    if (miles == null || miles < 1) throw new Problem(`${what}: type the miles as a whole number.`);
    out.miles = miles;
  }
  if (time.n.trim()) {
    const n = Number(time.n.replace(/,/g, ''));
    const months = time.unit === 'years' ? n * 12 : n;
    if (!Number.isInteger(months) || months < 1) throw new Problem(`${what}: type the time as a whole number of ${time.unit}.`);
    out.months = months;
  }
  return out;
}

export function ruleSheet(ctx, itemId) {
  const { state, today } = ctx;
  const item = itemById(itemId);
  const rule = M.ruleFor(state, item);
  const changed = !!(state.car.rules && state.car.rules[itemId]);
  const usual = usualRule(itemId);
  // Fields that are empty start from the usual rule, so switching the kind does not begin from nothing.
  const seed = (rule && rule.every) || (item.rule && item.rule.every) || {};
  const seedFirst = (rule && rule.first) || (item.rule && item.rule.first) || {};
  const yearly = (rule && rule.yearly) || (item.rule && item.rule.yearly) || '01-01';
  const tiresToo = !!(item.rule && item.rule.countFrom && item.rule.countFrom.includes('tires'));

  const d = {
    kind: !rule ? 'every' : rule.after ? 'after' : rule.yearly ? 'yearly' : 'every',     // with no alert yet, start on giving it one
    miles: seed.miles == null ? '' : seed.miles.toLocaleString('en-US'),
    time: timeParts(seed.months),
    hasFirst: !!(rule && rule.first),
    firstMiles: seedFirst.miles == null ? '' : seedFirst.miles.toLocaleString('en-US'),
    firstTime: timeParts(seedFirst.months),
    month: yearly.slice(0, 2),
    day: String(Number(yearly.slice(3))),
    alsoTires: rule && rule.every ? !!(rule.countFrom && rule.countFrom.includes('tires')) : tiresToo,
  };

  /** The rule as the sheet has it, or a Problem that says what to fix. */
  const build = () => {
    if (d.kind === 'off') return { off: true };
    if (d.kind === 'after') return { after: 'tires' };
    if (d.kind === 'yearly') {
      const day = Number(d.day);
      if (!Number.isInteger(day) || day < 1 || day > 31) throw new Problem('Type the day of the month as a number.');
      return { yearly: `${d.month}-${String(day).padStart(2, '0')}` };
    }
    const out = { every: limitFrom(d.miles, d.time, 'The interval') };
    if (d.hasFirst) out.first = limitFrom(d.firstMiles, d.firstTime, 'The first one');
    if (d.alsoTires && itemId !== 'tires') out.countFrom = [itemId, 'tires'];
    return out;
  };

  const fields = h('div');
  const preview = h('p', { class: 'preview', hidden: true });
  const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
  const say = (text) => { problem.textContent = text; problem.hidden = !text; };

  const refresh = () => {
    say('');
    let text = '';
    try {
      const next = setRule(state, itemId, build(), null);
      const sentence = M.ruleText(M.ruleFor(next, item), itemId);
      const s = M.statusOf(next, item, today);
      const then = s.state === 'none' ? '' : s.state === 'due' ? 'That makes it due now.' : s.state === 'waiting' ? 'Nothing to do until the next new tires.' : nextText(next, item, today);
      text = [sentence.endsWith('.') ? sentence : sentence + '.', then].filter(Boolean).join(' ');
    } catch { text = ''; }
    preview.textContent = text;
    preview.hidden = !text;
  };

  const text = (obj, key, label) => h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', 'aria-label': label, value: obj[key], oninput: (e) => { obj[key] = e.target.value; } });
  const span = (title, milesKey, time) => h('div', { class: 'pair' },
    h('label', { class: 'field' }, h('span', null, `${title}: miles`), text(d, milesKey, `${title}: miles`)),
    h('div', { class: 'field' }, h('span', null, `${title}: time`),
      h('div', { class: 'unit' },
        text(time, 'n', `${title}: how long`),
        h('select', { value: time.unit, 'aria-label': `${title}: months or years`, onchange: (e) => { time.unit = e.target.value; refresh(); } }, h('option', { value: 'months' }, 'months'), h('option', { value: 'years' }, 'years')))));
  const tick = (key, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: d[key], onchange: (e) => { d[key] = e.target.checked; draw(); } }), label);

  function draw() {
    let body = null;
    if (d.kind === 'every') {
      body = [
        span('Every', 'miles', d.time),
        h('p', { class: 'foot' }, 'Fill in one or both. With both, whichever comes first.'),
        tiresToo || d.alsoTires ? tick('alsoTires', 'New tires restart the count too') : null,
        tick('hasFirst', 'The first one is different, counted from when the car was new'),
        d.hasFirst ? span('First at', 'firstMiles', d.firstTime) : null,
      ];
    } else if (d.kind === 'yearly') {
      body = h('div', { class: 'pair' },
        h('label', { class: 'field' }, h('span', null, 'Month'), h('select', { value: d.month, onchange: (e) => { d.month = e.target.value; refresh(); } }, MONTHS.map((m, i) => h('option', { value: String(i + 1).padStart(2, '0') }, m)))),
        h('label', { class: 'field' }, h('span', null, 'Day'), text(d, 'day', 'Day of the month')));
    } else if (d.kind === 'after') {
      body = h('p', { class: 'foot' }, 'It comes due each time new tires are logged, and stays due until it is marked done.');
    } else {
      body = h('p', { class: 'foot' }, 'It stays in your log and your costs, and never shows as due.');
    }
    fields.replaceChildren(...[].concat(body).filter(Boolean));
    refresh();
  }

  const submit = async (e) => {
    e.preventDefault();
    try {
      const mine = build();
      await ctx.apply((s) => setRule(s, itemId, mine, ctx.now()));
    } catch (err) {
      if (err instanceof Problem) return say(err.message);
      throw err;
    }
    dlg.close();
    ctx.toast('Rule saved.');
  };
  const backToUsual = async () => {
    await ctx.apply((s) => resetRule(s, itemId, ctx.now()));
    dlg.close();
    ctx.toast('Back to the usual rule.');
  };

  const usualText = M.ruleText(usual.off ? null : usual, itemId);
  const dlg = h('dialog', { class: 'sheet', 'aria-label': `When ${item.name} is due` },
    h('form', { onsubmit: submit, oninput: refresh, novalidate: true },
      h('h2', null, item.name),
      h('p', { class: 'sub' }, 'When the app should bring it up.'),
      h('label', { class: 'field' }, h('span', null, 'Alert'),
        h('select', { value: d.kind, onchange: (e) => { d.kind = e.target.value; draw(); } },
          h('option', { value: 'every' }, 'Every so many miles or months'),
          h('option', { value: 'yearly' }, 'Once a year, on a set day'),
          itemId === 'tires' ? null : h('option', { value: 'after' }, 'When new tires go on'),
          h('option', { value: 'off' }, 'No alert, just log it'))),
      fields, preview, problem,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel'), h('button', { class: 'btn main', type: 'submit' }, 'Save')),
      changed ? [
        h('p', { class: 'foot' }, `The usual rule: ${usualText.replace(/\.$/, '')}.`),
        h('button', { class: 'btn quiet', type: 'button', onclick: backToUsual }, 'Go back to the usual rule'),
      ] : null));
  draw();
  show(dlg);
  return dlg;
}
