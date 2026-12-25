// The log, and one visit opened up.

import { h, icon } from './h.js';
import * as C from '../costs.js';
import * as D from '../dates.js';
import { itemName } from '../items.js';
import { ONLY_TEXT, removeVisit } from '../ops.js';
import { back, n0, visitRow, newestFirst } from './parts.js';
import { jobLines } from './item.js';
import { confirmSheet } from './sheets.js';
import { pictureStrip } from './invoice.js';

let olderOpen = false;      // whether the older years have been opened, until the page is reloaded

export function log(ctx) {
  const { state, today } = ctx;
  const visits = newestFirst(state.visits);
  if (!visits.length) return h('div', null, h('h1', null, 'Log'), h('div', { class: 'empty' }, h('b', null, 'No visits yet'), 'Add one with the + button.'));
  const years = [...new Set(visits.map((v) => D.year(v.date)))];
  const cut = D.year(today) - 1;            // this year and last year are open; the rest wait behind one line
  const recent = years.filter((y) => y >= cut);
  const older = years.filter((y) => y < cut);
  const block = (y) => {
    const mine = visits.filter((v) => D.year(v.date) === y);
    const total = mine.filter((v) => v.owned !== false).reduce((a, v) => a + C.visitTotal(v), 0);
    return [
      h('h2', { class: 'label' }, h('span', null, y), total ? h('span', { class: 'num' }, C.money(total)) : null),
      h('section', { class: 'list' }, mine.map(visitRow)),
    ];
  };
  return h('div', null,
    h('h1', null, 'Log'),
    h('p', { class: 'sub' }, `${visits.length} ${visits.length === 1 ? 'visit' : 'visits'}`),
    recent.map(block),
    older.length && !olderOpen && recent.length
      ? h('button', { class: 'more', type: 'button', onclick: () => { olderOpen = true; ctx.redraw(); } }, `${older[0]} and earlier`, icon('next'))
      : older.map(block));
}

export function visit(ctx, id) {
  const { state } = ctx;
  const v = state.visits.find((x) => x.id === id);
  if (!v) return h('div', null, back('Log', '#/log'), h('div', { class: 'empty' }, h('b', null, 'No such visit'), 'It may have been deleted.'));
  const total = C.visitTotal(v);
  const jobsSum = (v.jobs || []).reduce((a, j) => a + C.jobTotal(j), 0);

  const remove = async () => {
    const yes = await confirmSheet({ title: 'Delete this visit?', text: `${D.recorded(v.date, v.approx)}${v.shop ? ' · ' + v.shop : ''}${total ? ' · ' + C.money(total) : ''}. This cannot be undone.`, yes: 'Delete', danger: true });
    if (!yes) return;
    await ctx.apply((s) => removeVisit(s, id, ctx.now()));
    ctx.toast('Deleted.');
    ctx.go('#/log');
  };

  return h('div', null,
    back('Log', '#/log'),
    h('h1', null, D.recorded(v.date, v.approx)),
    h('p', { class: 'sub' }, [v.shop, v.miles != null ? `${v.milesApprox ? 'about ' : ''}${n0(v.miles)} mi` : '', v.owned === false ? 'previous owner' : ''].filter(Boolean).join(' · ') || 'No shop or mileage recorded'),
    v.costPending ? h('p', { class: 'foot' }, h('span', { class: 'tag soon' }, 'cost to add'), ' Open Edit to type the cost in when you have the receipt.') : null,
    pictureStrip(ctx, v),
    (v.jobs || []).map((job) => {
      const cost = C.jobTotal(job);
      return [
        h('h2', { class: 'label' }, h('a', { href: '#/item/' + job.item }, itemName(job.item), ' ›'), cost ? h('span', { class: 'num' }, C.money(cost)) : null),
        (job.lines && job.lines.length) || job.note || job.only
          ? h('section', { class: 'list' },
            job.lines && job.lines.length ? jobLines(job) : null,
            job.note ? h('p', { class: 'row note' }, job.note) : null,
            job.only ? h('p', { class: 'row note' }, ONLY_TEXT[job.only] + ': this does not restart the count.') : null)
          : null,
      ];
    }),
    total ? [
      h('h2', { class: 'label' }, 'Total'),
      h('section', { class: 'list' },
        v.fees || v.tax ? h('div', { class: 'sum' }, h('span', null, 'Jobs'), h('span', { class: 'num' }, C.money(jobsSum))) : null,
        v.fees ? h('div', { class: 'sum' }, h('span', null, 'Fees'), h('span', { class: 'num' }, C.money(v.fees))) : null,
        v.tax ? h('div', { class: 'sum' }, h('span', null, 'Tax'), h('span', { class: 'num' }, C.money(v.tax))) : null,
        h('div', { class: 'sum total' }, h('span', null, 'Total'), h('span', { class: 'num' }, C.money(total)))),
    ] : null,
    v.note ? [h('h2', { class: 'label' }, 'Note'), h('section', { class: 'list' }, h('p', { class: 'row note' }, v.note))] : null,
    h('div', { class: 'actions' },
      h('a', { class: 'btn main', href: '#/edit/' + v.id }, 'Edit'),
      h('button', { class: 'btn danger', type: 'button', onclick: remove }, 'Delete')));
}
