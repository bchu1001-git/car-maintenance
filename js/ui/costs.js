// Costs: the total, by year and by item, and the whole log as a spreadsheet file.

import { h, icon } from './h.js';
import * as C from '../costs.js';
import * as D from '../dates.js';
import { bar, back, n0, visitRow, newestFirst, saveFile, savedText } from './parts.js';
import { fuelCosts } from './fuel.js';

let allItems = false;

export function costs(ctx) {
  const { state, today } = ctx;
  const t = C.totals(state);
  if (!t.visits) return h('div', null, h('h1', null, 'Costs'), h('div', { class: 'empty' }, h('b', null, 'Nothing to add up yet'), 'Costs appear here once a visit has one.'), fuelCosts(ctx, null));
  const top = Math.max(...t.byYear.map((r) => r.total), 1);
  const things = t.byItem.filter((r) => !r.id.startsWith('~'));
  const extras = t.byItem.filter((r) => r.id.startsWith('~'));
  const shown = allItems ? things : things.slice(0, 6);
  const since = state.car.bought ? D.my(state.car.bought.date) : '';
  const perMile = t.perMile == null ? '' : `${t.perMile.toFixed(2)}¢ a mile`;

  return h('div', null,
    h('h1', { class: 'quiet-h' }, 'Costs'),
    h('p', { class: 'hero' }, C.money(t.total)),
    h('p', { class: 'sub' }, [perMile, t.miles ? `${n0(t.miles)} miles${since ? ' since ' + since : ''}` : ''].filter(Boolean).join(' · ')),
    t.pending ? h('p', { class: 'foot' }, h('span', { class: 'tag soon' }, 'cost to add'), ` ${t.pending === 1 ? 'One visit is' : t.pending + ' visits are'} still waiting for a cost, so the total will grow.`) : null,

    fuelCosts(ctx, t.perMile),

    h('h2', { class: 'label' }, 'By year'),
    h('section', { class: 'list' }, t.byYear.slice().reverse().map((r) => h('a', { class: 'row yr', href: '#/costs/' + r.year },
      h('span', { class: 'y' }, r.year), bar(r.total / top), h('span', { class: 'num' }, C.money(r.total))))),

    h('h2', { class: 'label' }, 'By item'),
    h('section', { class: 'list' },
      shown.map((r) => h('a', { class: 'row', href: '#/item/' + r.id },
        h('div', { class: 'row-line' }, h('span', { class: 'row-name' }, r.name), h('span', { class: 'amt' }, C.money(r.total))),
        h('div', { class: 'row-sub' }, r.times === 1 ? 'once' : `${r.times} times`))),
      things.length > shown.length ? h('button', { class: 'more', type: 'button', onclick: () => { allItems = true; ctx.redraw(); } }, `${things.length - shown.length} more`) : null,
      extras.map((r) => h('div', { class: 'row' }, h('div', { class: 'row-line' }, h('span', { class: 'row-name' }, r.name), h('span', { class: 'amt' }, C.money(r.total)))))),
    h('p', { class: 'foot' }, 'Fees and tax are kept as lines of their own, as they are printed. Costs from before you owned the car are left out.'),

    h('div', { class: 'actions' },
      h('button', { class: 'btn', type: 'button', onclick: async () => { const said = savedText(await saveFile(`car-log-${today}.csv`, C.toCsv(state), 'text/csv;charset=utf-8')); if (said) ctx.toast(said); } }, 'Save as a spreadsheet')));
}

/** One year's visits. */
export function costYear(ctx, y) {
  const year = Number(y);
  const visits = newestFirst(C.owned(ctx.state).filter((v) => D.year(v.date) === year));
  const total = visits.reduce((a, v) => a + C.visitTotal(v), 0);
  return h('div', null,
    back('Costs', '#/costs'),
    h('h1', null, String(year)),
    h('p', { class: 'sub' }, `${C.money(total)} · ${visits.length} ${visits.length === 1 ? 'visit' : 'visits'}`),
    visits.length ? h('section', { class: 'list' }, visits.map(visitRow)) : h('div', { class: 'empty' }, 'Nothing logged that year.'),
    h('a', { class: 'more', href: '#/log' }, 'The whole log', icon('next')));
}
