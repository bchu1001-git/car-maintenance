// Two versions of a visit: what to show when the same visit was changed on two devices before
// either synced. The newer change is the one in the log; the other was set aside in the private
// repository, and here the owner picks between them.

import { h, icon } from './h.js';
import * as C from '../costs.js';
import * as D from '../dates.js';
import { back, n0, jobNames } from './parts.js';
import { clashesNow, settleClash } from '../sync/auto.js';
import { differences } from '../copy.js';

const title = (v) => [D.recorded(v.date, v.approx), v.shop].filter(Boolean).join(' · ');
const line = (v) => [jobNames(v), v.miles != null ? `${n0(v.miles)} mi` : '', C.visitTotal(v) ? C.money(C.visitTotal(v)) : ''].filter(Boolean).join(' · ');
const listOf = (parts) => (parts.length < 2 ? parts.join('') : parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1]);
const savedOn = (v) => (v.updated && D.isDate(String(v.updated).slice(0, 10)) ? D.mdy(D.today(new Date(v.updated))) : '');

/** A line on Home when there is something to settle. */
export function versionsNote() {
  const n = clashesNow().length;
  if (!n) return null;
  return h('a', { class: 'more', href: '#/versions' }, n === 1 ? 'A visit was changed on two devices' : `${n} visits were changed on two devices`, icon('next'));
}

export function versions(ctx) {
  const all = clashesNow();
  const head = [back('Home', '#/'), h('h1', null, 'Two versions of a visit')];
  if (!all.length) {
    return h('div', null, head, h('div', { class: 'empty' }, h('b', null, 'Nothing to settle'), 'When the same visit is changed on two devices before they sync, both versions show here.'));
  }
  const settle = (c, use, said) => async () => {
    await settleClash(c.path, { use });
    ctx.toast(said);
    if (clashesNow().length) ctx.redraw(); else ctx.go('#/');
  };
  const button = (label, onclick, cls = 'btn') => h('button', { class: cls, type: 'button', onclick }, label);

  return h('div', null, head,
    h('p', { class: 'sub' }, 'The same visit was changed on two devices before they synced. The newer change is in your log. The other was set aside, and you can use it instead.'),
    all.map((c) => {
      const { current, lost } = c;
      const when = savedOn(lost);
      if (!current) {
        return [
          h('h2', { class: 'label' }, title(lost)),
          h('div', { class: 'panel' },
            h('div', { class: 'kicker' }, 'No longer in your log'),
            h('p', { class: 'note' }, 'This visit was removed. A version of it was set aside', when ? `, last changed ${when}` : '', ': ', line(lost), '.'),
            h('div', { class: 'actions' }, button('Leave it out', settle(c, false, 'Left out.'), 'btn main'), button('Bring it back', settle(c, true, 'Brought back.'))))];
      }
      const same = differences(current, lost);
      return [
        h('h2', { class: 'label' }, title(current)),
        h('div', { class: 'panel' },
          h('div', { class: 'kicker' }, 'In your log'),
          h('p', { class: 'note' }, [title(current), line(current)].filter(Boolean).join(' · ')),
          h('div', { class: 'actions' }, button('Keep this one', settle(c, false, 'Kept the one in the log.'), 'btn main')),
          h('div', { class: 'kicker gap' }, 'Set aside', when ? `, last changed ${when}` : ''),
          h('p', { class: 'note' }, [title(lost), line(lost)].filter(Boolean).join(' · ')),
          h('p', { class: 'note' }, `It differs in ${listOf(same)}.`),
          h('div', { class: 'actions' }, button('Use this one instead', settle(c, true, 'That version is in the log now.'))),
          h('a', { class: 'more', href: '#/visit/' + current.id }, 'Open the visit in the log', icon('next')))];
    }),
    h('p', { class: 'foot' }, 'Either way the version you do not pick is removed from your private repository.'));
}
