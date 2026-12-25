// Pieces that more than one screen draws.

import { h, icon } from './h.js';
import * as M from '../model.js';
import * as C from '../costs.js';
import * as D from '../dates.js';
import { itemName } from '../items.js';
import { ONLY_TEXT } from '../ops.js';

export const n0 = (n) => Math.round(n).toLocaleString('en-US');

/** The thin bar: how far through its limit an item is. */
export function bar(frac, tone) {
  const fill = h('i');
  fill.style.setProperty('--f', String(Math.max(0, Math.min(1, frac || 0))));
  return h('div', { class: 'bar' + (tone ? ' ' + tone : '') }, fill);
}

export const tone = (status) => (status.state === 'due' ? 'due' : status.state === 'soon' ? 'soon' : '');

export function back(label, href) {
  return h('a', { class: 'back', href }, icon('back'), label);
}

/** "Bought Dec 2026, not fitted yet", when a part is waiting. */
export function waitingText(state, itemId) {
  const e = M.boughtWaiting(state, itemId);
  return e ? `Bought ${D.recorded(e.date, 'month')}, not fitted yet` : '';
}

/** One item on Home. With `when`, the right side says when it is due; without, how far along it is. */
export function itemRow(state, row, today, { when = false } = {}) {
  const s = row.status;
  const g = s.main;
  const hint = waitingText(state, row.item.id);
  return h('a', { class: 'row', href: '#/item/' + row.item.id },
    h('div', { class: 'row-line' },
      h('span', { class: 'row-name' }, row.item.name),
      when ? h('span', { class: 'when ' + tone(s) }, M.whenLabel(s, today)) : h('span', { class: 'amt' }, g ? g.text : '')),
    when && g ? h('div', { class: 'row-sub' }, g.text) : null,
    g ? bar(g.frac, tone(s)) : null,
    hint ? h('div', { class: 'row-hint' }, hint) : null);
}

/** The jobs of a visit in a few words: "Oil and filter, Transmission". */
export const jobNames = (v) => [...new Set((v.jobs || []).map((j) => itemName(j.item)))].join(', ');

/** One visit in a list. */
export function visitRow(v) {
  const total = C.visitTotal(v);
  const only = (v.jobs || []).length && v.jobs.every((j) => j.only) ? ONLY_TEXT[v.jobs[0].only].toLowerCase() : '';
  const sub = [jobNames(v), v.miles != null ? `${v.milesApprox ? 'about ' : ''}${n0(v.miles)} mi` : '', only].filter(Boolean).join(' · ');
  return h('a', { class: 'row', href: '#/visit/' + v.id },
    h('div', { class: 'row-line' },
      h('span', { class: 'row-name' }, [D.recorded(v.date, v.approx, false), v.shop].filter(Boolean).join(' · ')),
      v.costPending ? h('span', { class: 'tag soon' }, 'cost to add') : total ? h('span', { class: 'amt' }, C.money(total)) : null),
    h('div', { class: 'row-sub' }, sub, v.owned === false ? [' ', h('span', { class: 'tag' }, 'previous owner')] : null));
}

/** Newest first; on the same day, the higher mileage first. */
export const newestFirst = (visits) => visits.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.miles || 0) - (a.miles || 0) || a.id.localeCompare(b.id)));

/** Hands the person a file to keep. */
export function saveFile(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
