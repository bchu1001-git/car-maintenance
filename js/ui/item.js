// One item: its rule, when it is next due, what was bought last time, and its history.

import { h } from './h.js';
import * as M from '../model.js';
import * as C from '../costs.js';
import * as D from '../dates.js';
import { itemById } from '../items.js';
import { ONLY_TEXT } from '../ops.js';
import { bar, back, n0, tone, waitingText } from './parts.js';

const shownAll = new Set();     // items whose whole history has been opened, until the page is reloaded

export function item(ctx, id) {
  const { state, today } = ctx;
  const it = itemById(id);
  if (!it) return h('div', null, back('Home', '#/'), h('div', { class: 'empty' }, h('b', null, 'No such item'), 'That page does not exist.'));
  const odo = M.odometer(state, today);
  const s = M.statusOf(state, it, today, odo);
  const rule = M.ruleFor(state, it);
  const all = M.logged(state, id);
  const waiting = waitingText(state, id);
  const mine = !!(state.car.rules && state.car.rules[id]);

  return h('div', null,
    back(rule ? 'Home' : 'Logged only', rule ? '#/' : '#/items'),
    h('h1', null, it.name),
    h('p', { class: 'sub' }, M.ruleText(rule, id), mine ? [' ', h('span', { class: 'tag' }, 'your rule')] : null),
    h('button', { class: 'btn quiet rule-edit', type: 'button', onclick: () => ctx.editRule(id) }, rule ? 'Change the rule' : 'Give it an alert'),
    rule ? nextPanel(s, today, odo) : null,
    waiting ? h('p', { class: 'foot' }, waiting + '.') : null,
    h('div', { class: 'actions' }, h('button', { class: 'btn main', type: 'button', onclick: () => ctx.markDone(id) }, rule ? 'Mark done' : 'Log it')),
    lastTime(all),
    history(ctx, id, all));
}

function nextPanel(s, today, odo) {
  let big;
  let small = '';
  if (s.by === 'after') {
    big = s.state === 'due' ? 'Due now' : 'With the next new tires';
    small = s.state === 'due' ? `New tires went on ${D.mdy(s.cause.date)}.` : s.last ? `Last done ${D.mdy(s.last.date)}.` : '';
  } else if (s.by === 'yearly') {
    big = D.mdy(s.when);
  } else {
    const parts = [];
    if (s.dueMiles != null) parts.push(`${n0(s.dueMiles)} mi`);
    if (s.dueDate) parts.push(D.mdy(s.dueDate));
    big = parts.join(' or ');
    if (s.dueMiles != null && s.dueDate) small = 'Whichever comes first.';
    if (s.dueMiles != null && s.projected && s.projected > today) small += `${small ? ' ' : ''}At your pace the mileage comes about ${D.daysBetween(today, s.projected) > 730 ? D.my(s.projected) : D.mdy(s.projected)}.`;
    else if (s.dueMiles != null && !s.projected && odo.perDay === 0) small += `${small ? ' ' : ''}Two odometer readings a month apart will let the app guess the day.`;
    if (s.assumed) small += `${small ? ' ' : ''}Never logged, so this counts from the day you got the car.`;
  }
  return h('section', { class: 'panel ' + tone(s) },
    h('div', { class: 'kicker' }, s.state === 'due' && s.by !== 'after' ? 'Due now' : s.state === 'soon' ? 'Coming up' : 'Next'),
    h('div', { class: 'big' }, big),
    small ? h('p', { class: 'note' }, small) : null,
    s.by === 'after' ? null : s.gauges.map((g) => h('div', { class: 'gauge' },
      h('div', { class: 'row-line' }, h('span', null, g.kind === 'miles' ? 'By miles' : 'By time'), h('span', { class: 'amt' }, g.text)),
      bar(g.frac, g.frac >= 1 ? 'due' : g === s.main ? tone(s) : ''))));
}

/** What was bought the last time this item was paid for. */
function lastTime(all) {
  const e = all.find((x) => C.jobTotal(x.job) > 0 || (x.job.lines && x.job.lines.length) || x.job.note);
  if (!e) return null;
  const total = C.jobTotal(e.job);
  const hasLines = !!(e.job.lines && e.job.lines.length);
  return [
    h('h2', { class: 'label' }, h('span', null, ['Last time', e.visit.shop, D.recorded(e.date, e.visit.approx)].filter(Boolean).join(' · ')), total ? h('span', { class: 'num' }, C.money(total)) : null),
    hasLines || e.job.note || e.job.only
      ? h('section', { class: 'list' },
        hasLines ? jobLines(e.job) : null,
        e.job.note ? h('p', { class: 'row note' }, e.job.note) : null,
        e.job.only ? h('p', { class: 'row note' }, ONLY_TEXT[e.job.only] + '.') : null)
      : null,
  ];
}

/** A job's parts and labor, one to a line. */
export function jobLines(job) {
  return h('ul', { class: 'lines' }, job.lines.map((l) => h('li', null,
    h('span', null,
      l.qty != null && l.qty !== 1 ? `${l.qty} × ` : '', l.text || (l.kind === 'labor' ? 'Labor' : 'Part'),
      h('small', null, [l.each != null && l.qty != null && l.qty !== 1 ? `${C.money(l.each)} each` : '', l.kind === 'labor' && l.text !== 'Labor' ? 'labor' : '', l.part ? `no. ${l.part}` : ''].filter(Boolean).join(' · '))),
    h('span', { class: 'amt' }, C.money(l.amount)))));
}

function history(ctx, id, all) {
  if (!all.length) return h('p', { class: 'foot' }, 'Not in your log yet.');
  const open = shownAll.has(id);
  const rows = open ? all : all.slice(0, 5);
  const since = (i) => {
    const e = all[i];
    if (e.miles == null) return '';
    const older = all.slice(i + 1).find((x) => x.miles != null);
    return older ? '+' + n0(e.miles - older.miles) : '';
  };
  const withCost = all.filter((e) => C.jobTotal(e.job) > 0);
  const sum = withCost.reduce((a, e) => a + C.jobTotal(e.job), 0);
  return [
    h('h2', { class: 'label' }, 'History'),
    h('section', { class: 'list' },
      h('table', { class: 'hist' },
        h('thead', null, h('tr', null, h('th', null, 'When'), h('th', null, 'Miles'), h('th', null, 'Since last'), h('th', null, 'Cost'))),
        h('tbody', null, rows.map((e) => {
          const i = all.indexOf(e);
          const cost = C.jobTotal(e.job);
          return h('tr', null,
            h('td', null, h('a', { href: '#/visit/' + e.visit.id }, D.recorded(e.date, e.visit.approx), e.job.only ? h('small', null, ONLY_TEXT[e.job.only]) : e.visit.shop ? h('small', null, e.visit.shop) : null)),
            h('td', null, e.miles != null ? (e.visit.milesApprox ? '~' : '') + n0(e.miles) : ''),
            h('td', { class: 'dim' }, since(i)),
            h('td', null, cost ? C.money(cost) : ''));
        }))),
      all.length > rows.length ? h('button', { class: 'more', type: 'button', onclick: () => { shownAll.add(id); ctx.redraw(); } }, `${all.length - rows.length} more`) : null),
    h('p', { class: 'foot' }, [`Logged ${all.length === 1 ? 'once' : all.length + ' times'}`, withCost.length ? `${withCost.length} with a cost` : '', sum ? C.money(sum) : ''].filter(Boolean).join(' · ')),
  ];
}
