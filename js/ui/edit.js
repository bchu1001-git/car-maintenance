// Add a visit by hand, edit one that is already in the log, or check one the reader made.

import { h } from './h.js';
import * as C from '../costs.js';
import * as D from '../dates.js';
import * as M from '../model.js';
import { ITEMS } from '../items.js';
import { ONLY, ONLY_TEXT, Problem, cleanVisit, saveVisit, newId, checkReading } from '../ops.js';
import { back, n0 } from './parts.js';
import { typedMiles } from './sheets.js';

const text$ = (cents) => (cents == null ? '' : (cents / 100).toFixed(2));
const newLine = (kind) => ({ kind, text: kind === 'labor' ? 'Labor' : '', part: '', qtyText: '', eachText: '', amountText: '' });
const newJob = () => ({ item: '', only: '', note: '', amountText: '', lines: null });

function toDraft(v) {
  return {
    date: v.date, milesText: v.miles == null ? '' : String(v.miles), shop: v.shop || '',
    jobs: v.jobs.map((j) => ({
      item: j.item, only: j.only || '', note: j.note || '', amountText: text$(j.amount),
      // A line that takes money off is shown as a discount with the amount typed as a plain number,
      // because a phone's number pad has no minus key.
      lines: j.lines && j.lines.length ? j.lines.map((l) => {
        const off = (l.amount || 0) < 0;
        const plain = (c) => text$(c == null ? null : Math.abs(c));
        return { kind: off ? 'discount' : l.kind, text: l.text || '', part: l.part || '', qtyText: l.qty == null ? '' : String(l.qty), eachText: plain(l.each), amountText: plain(l.amount) };
      }) : null,
    })),
    feesText: text$(v.fees), taxText: text$(v.tax), costPending: !!v.costPending, note: v.note || '',
  };
}

/** What a line comes to while it is being typed: its amount, or quantity times price. */
function lineCents(l) {
  const sign = l.kind === 'discount' ? -1 : 1;
  const a = C.toCents(l.amountText);
  if (a != null) return sign * a;
  const q = Number(l.qtyText);
  const e = C.toCents(l.eachText);
  return q > 0 && e != null ? sign * Math.round(q * e) : 0;
}
const jobCents = (j) => (j.lines ? j.lines.reduce((a, l) => a + lineCents(l), 0) : C.toCents(j.amountText) || 0);

/**
 * `opts` is for a screen that reuses this form: { visit, title, leave, save, saved, top, extra,
 * apply, skip, hold, refuse }. `visit` is the visit to start from when it is not one in the log. `apply`
 * saves in the screen's own way, `skip` names a visit that this one takes the place of, and `hold`
 * is handed `fill`, which puts a date in and fills the mileage, the place and the note where empty.
 * `refuse` returns a sentence when the screen is not ready for the visit to be saved, or nothing.
 */
export function edit(ctx, id, opts = {}) {
  const { state, today } = ctx;
  const old = opts.visit || (id ? state.visits.find((v) => v.id === id) : null);
  if (id && !old) return h('div', null, back('Log', '#/log'), h('div', { class: 'empty' }, h('b', null, 'No such visit'), 'It may have been deleted.'));
  const draft = old ? toDraft(old) : { date: today, milesText: '', shop: '', jobs: [newJob()], feesText: '', taxText: '', costPending: false, note: '' };
  const shops = [...new Set(state.visits.map((v) => v.shop).filter(Boolean))].sort();
  const leave = opts.leave || (old ? '#/visit/' + old.id : '#/add');
  let agreed = null;

  const bind = (obj, key, props = {}) => h('input', { type: 'text', autocomplete: 'off', value: obj[key], oninput: (e) => { obj[key] = e.target.value; }, ...props });
  const money = (obj, key, props = {}) => h('span', { class: 'money' }, bind(obj, key, { inputmode: 'decimal', ...props }));
  const dateIn = bind(draft, 'date', { type: 'date', max: today });
  const milesIn = bind(draft, 'milesText', { inputmode: 'numeric' });
  const shopIn = bind(draft, 'shop', { list: 'edit-shops' });
  const noteIn = h('textarea', { value: draft.note, oninput: (e) => { draft.note = e.target.value; } });
  if (opts.hold) {
    opts.hold.fill = ({ date, miles, shop, note } = {}) => {
      if (date) { draft.date = date; dateIn.value = date; }
      if (miles != null && !draft.milesText.trim()) { draft.milesText = String(miles); milesIn.value = draft.milesText; }
      if (shop && !draft.shop.trim()) { draft.shop = shop; shopIn.value = shop; }
      if (note && !draft.note.trim()) { draft.note = note; noteIn.value = note; }
    };
  }
  const field = (label, control, optional) => h('label', { class: 'field' }, h('span', null, label, optional ? [' ', h('em', null, 'optional')] : null), control);

  const jobsBox = h('div');
  const totalOut = h('span', { class: 'num' });
  const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
  const say = (text) => { problem.textContent = text; problem.hidden = !text; if (text) problem.scrollIntoView({ block: 'center' }); };

  const refresh = () => {
    const total = draft.jobs.reduce((a, j) => a + jobCents(j), 0) + (C.toCents(draft.feesText) || 0) + (C.toCents(draft.taxText) || 0);
    totalOut.textContent = C.money(total);
    for (const out of jobsBox.querySelectorAll('[data-job-total]')) out.textContent = C.money(jobCents(draft.jobs[Number(out.dataset.jobTotal)]));
  };

  const itemSelect = (job) => {
    const opt = (i) => h('option', { value: i.id }, i.name);
    return h('select', { value: job.item, onchange: (e) => { job.item = e.target.value; } },
      h('option', { value: '' }, 'Choose an item'),
      h('optgroup', { label: 'On a schedule' }, ITEMS.filter((i) => M.ruleFor(state, i)).map(opt)),
      h('optgroup', { label: 'Everything else' }, ITEMS.filter((i) => !M.ruleFor(state, i)).map(opt)));
  };

  const lineBox = (job, l, i) => h('div', { class: 'ln' },
    h('div', { class: 'ln-main' },
      bind(l, 'text', { placeholder: 'What it was', 'aria-label': 'What it was' }),
      money(l, 'amountText', { placeholder: 'Amount', 'aria-label': 'Amount' })),
    h('div', { class: 'ln-more' },
      h('select', { value: l.kind, 'aria-label': 'Kind', onchange: (e) => { l.kind = e.target.value; } }, h('option', { value: 'part' }, 'Part'), h('option', { value: 'labor' }, 'Labor'), h('option', { value: 'other' }, 'Other'), h('option', { value: 'discount' }, 'Discount')),
      bind(l, 'qtyText', { inputmode: 'decimal', placeholder: 'Qty', 'aria-label': 'Quantity' }),
      money(l, 'eachText', { placeholder: 'Each', 'aria-label': 'Price each' }),
      bind(l, 'part', { placeholder: 'Part no.', 'aria-label': 'Part number' })),
    h('button', { class: 'btn quiet ln-x', type: 'button', onclick: () => { job.lines.splice(i, 1); if (!job.lines.length) job.lines = null; drawJobs(); } }, 'Remove this line'));

  const jobBox = (job, i) => h('section', { class: 'job' },
    h('div', { class: 'job-head' },
      h('span', null, draft.jobs.length > 1 ? `Job ${i + 1}` : 'The job'),
      draft.jobs.length > 1 ? h('button', { class: 'btn quiet', type: 'button', onclick: () => { draft.jobs.splice(i, 1); drawJobs(); } }, 'Remove') : null),
    field('Item', itemSelect(job)),
    field('What happened', h('select', { value: job.only, onchange: (e) => { job.only = e.target.value; } },
      h('option', { value: '' }, 'Done'), ONLY.map((k) => h('option', { value: k }, ONLY_TEXT[k])))),
    job.lines
      ? [
        job.lines.map((l, k) => lineBox(job, l, k)),
        h('div', { class: 'sum total' }, h('span', null, 'This job'), h('span', { class: 'num', 'data-job-total': String(i) })),
        h('div', { class: 'actions' },
          h('button', { class: 'btn quiet', type: 'button', onclick: () => { job.lines.push(newLine('part')); drawJobs(); } }, 'Add a line'),
          h('button', { class: 'btn quiet', type: 'button', onclick: () => { if (!job.amountText && jobCents(job)) job.amountText = text$(jobCents(job)); job.lines = null; drawJobs(); } }, 'Use one cost instead')),
      ]
      : [
        field('Cost', money(job, 'amountText'), true),
        h('button', { class: 'btn quiet', type: 'button', onclick: () => { job.lines = [newLine('part'), newLine('labor')]; job.amountText = ''; drawJobs(); } }, 'List the parts and labor instead'),
      ],
    field('Note', bind(job, 'note'), true));

  function drawJobs() {
    jobsBox.replaceChildren(...draft.jobs.map(jobBox));
    refresh();
  }

  /** The visit as typed, or a Problem that says what to fix. */
  const build = () => {
    const cents = (text, what) => {
      if (!String(text).trim()) return null;
      const c = C.toCents(text);
      if (c == null) throw new Problem(`${what} is not an amount: “${String(text).trim()}”. Type it like 21.23.`);
      return c;
    };
    if (!D.isDate(draft.date)) throw new Problem('Pick the day of the visit.');
    if (draft.date > today) throw new Problem('That day has not come yet.');
    let miles = null;
    if (draft.milesText.trim()) {
      miles = typedMiles(draft.milesText);
      if (miles == null) throw new Problem('Type the mileage as a whole number, or leave it empty.');
    }
    const jobs = draft.jobs.map((j) => {
      if (!j.item) throw new Problem('Choose an item for each job.');
      const out = { item: j.item, only: j.only || undefined, note: j.note };
      if (j.lines) {
        out.lines = j.lines.map((l) => {
          const qty = l.qtyText.trim() ? Number(l.qtyText) : null;
          if (qty != null && !(qty > 0)) throw new Problem(`A quantity is not a number: “${l.qtyText.trim()}”.`);
          const each = cents(l.eachText, 'A price');
          let amount = cents(l.amountText, 'An amount');
          if (amount == null && qty != null && each != null) amount = Math.round(qty * each);
          if (l.kind === 'discount') return { kind: 'other', text: l.text, part: l.part, qty, each: each == null ? null : -each, amount: amount == null ? null : -amount };
          return { kind: l.kind, text: l.text, part: l.part, qty, each, amount };
        });
      } else {
        out.amount = cents(j.amountText, 'A cost');
      }
      return out;
    });
    const input = {
      id: old ? old.id : newId('v'), date: draft.date, miles, shop: draft.shop, jobs,
      fees: cents(draft.feesText, 'The fees'), tax: cents(draft.taxText, 'The tax'),
      costPending: draft.costPending, note: draft.note, source: old ? old.source : 'hand',
    };
    if (old) {
      if (old.owned === false) input.owned = false;
      if (old.approx && old.date === draft.date) input.approx = old.approx;
      if (old.milesApprox && old.miles === miles) input.milesApprox = true;
      if (old.pictures) input.pictures = old.pictures;
    }
    cleanVisit(input);          // throws a Problem if anything else is wrong
    return input;
  };

  const submit = async (e) => {
    e.preventDefault();
    let input;
    const no = opts.refuse && opts.refuse();
    if (no) return say(no);
    try { input = build(); } catch (err) { if (err instanceof Problem) return say(err.message); throw err; }
    // Compare with every other reading, not with this visit's own earlier mileage.
    const skip = new Set([old && old.id, opts.skip && opts.skip()].filter(Boolean));
    const others = skip.size ? { ...state, visits: state.visits.filter((v) => !skip.has(v.id)) } : state;
    const last = M.odometer(others, today).last;
    const changed = !old || old.miles !== input.miles;
    if (input.miles != null && changed && last && input.date >= last.date && agreed !== input.miles) {
      const c = checkReading(others, input.miles, input.date);
      if (c.ask === 'lower') { agreed = input.miles; return say(`That mileage is lower than your last reading (${n0(c.last.miles)} on ${D.near(c.last.date, today)}). Press Save again to keep it.`); }
    }
    const said = typeof opts.saved === 'function' ? opts.saved() : opts.saved;
    await ctx.apply((s) => (opts.apply ? opts.apply(s, input, ctx.now()) : saveVisit(s, input, ctx.now())));
    ctx.toast(said || 'Saved.');
    ctx.go('#/visit/' + input.id, { replace: true });
  };

  drawJobs();
  return h('form', { onsubmit: submit, oninput: () => { say(''); refresh(); }, novalidate: true },
    back('Back', leave),
    h('h1', null, opts.title || (old ? 'Edit visit' : 'Type in a visit')),
    opts.top || null,
    h('div', { class: 'pair' },
      field('Date', dateIn),
      field('Miles', milesIn, true)),
    field('Where', shopIn, true),
    h('datalist', { id: 'edit-shops' }, shops.map((s) => h('option', { value: s }))),
    jobsBox,
    h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { draft.jobs.push(newJob()); drawJobs(); } }, 'Add another job')),
    h('div', { class: 'pair' },
      field('Fees', money(draft, 'feesText'), true),
      field('Tax', money(draft, 'taxText'), true)),
    h('div', { class: 'sum total' }, h('span', null, 'Total'), totalOut),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: draft.costPending, onchange: (e) => { draft.costPending = e.target.checked; } }), 'The cost is still to come'),
    field('Note', noteIn, true),
    problem,
    h('div', { class: 'actions' },
      h('a', { class: 'btn', href: leave }, 'Cancel'),
      h('button', { class: 'btn main', type: 'submit' }, opts.save || 'Save')),
    opts.extra || null);
}
