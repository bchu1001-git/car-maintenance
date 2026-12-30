// Fuel: add a fill-up, what the fill-ups add up to, the chart of miles per gallon, and every fill-up.
// Also a gas receipt: sending a picture of one to the reader, and checking what comes back.

import { h, icon } from './h.js';
import * as F from '../fuel.js';
import * as C from '../costs.js';
import * as D from '../dates.js';
import * as M from '../model.js';
import { saveFillup, removeFillup, setFuelFacts, checkReading, newId } from '../ops.js';
import { tidyStation } from '../receipt.js';
import { pref, setPref } from '../store.js';
import { status, receiptsNow, sendReceipt, askAbout, picturesKept, readerReady, ago } from '../sync/auto.js';
import { back, n0, saveFile, savedText } from './parts.js';
import { confirmSheet, show, typedMiles, oddReading } from './sheets.js';
import { invoice, pictureStrip } from './invoice.js';

// What is typed into the form on the tab. It lives here, not in the form, so that the tab can be
// redrawn (a sync arrived, the app came back into view) without losing it.
let draft = null;
let showAll = false;        // every fill-up, not only the newest
let picked = null;          // the point of the chart that is read out: { range, i }
const checking = new Map(); // a receipt's id -> what is typed on the screen where its reading is checked

/** Lets go of everything typed or picked here. Called when the app turns to another car. */
export function forgetFuel() {
  draft = null;
  showAll = false;
  picked = null;
  checking.clear();
}

const HISTORY = 20;

const blank = (ctx) => ({ date: ctx.today, miles: '', gallons: '', paid: '', station: F.stationNames(ctx.state)[0] || '', partial: false, missed: false });
/** True while a fill-up is half typed on the tab: reloading the app now would lose it. */
export const fuelDirty = () => !!draft && !!(draft.miles.trim() || draft.gallons.trim() || draft.paid.trim());
/** Starts a fill-up with the odometer already typed, as when the odometer question hands over. */
export function startFillup(ctx, miles) {
  draft = { ...blank(ctx), miles: miles == null ? '' : String(miles) };
}

// ---------- how the numbers are written ----------

const mpg = (x) => (x == null ? '' : x.toFixed(1));
const cents1 = (c) => `${c.toFixed(1)}¢`;
/** One fill-up's price is the pump's, to a tenth of a cent. An average is rounded to the cent. */
const pump = (c) => '$' + (c / 100).toFixed(3);
const avgPrice = (c) => '$' + (c / 100).toFixed(2);
const gal = (g) => g.toFixed(3);
const day = (iso, today) => (iso.slice(0, 4) === today.slice(0, 4) ? D.md(iso) : D.mdy(iso));
const count = (n, one, many) => `${n0(n)} ${n === 1 ? one : many}`;

/** Gallons from what was typed ("11.842"), or null. */
export function typedGallons(text) {
  const s = String(text).replace(/[,\s]/g, '');
  return /^\d{1,3}(\.\d{0,3})?$/.test(s) && Number(s) > 0 ? Number(s) : null;
}

// ---------- the form: one fill-up ----------

/**
 * The fields for one fill-up. `d` holds what is typed, as text. `old` is the fill-up being
 * changed, if any. `id` is the id a new one must get: a fill-up read from a receipt takes the
 * receipt's, which is how its picture stays with it. `done(saved, tank)` is called after a save.
 */
function fillupForm(ctx, d, { old = null, id = undefined, done, extra = null }) {
  const { state, today } = ctx;
  let agreed = null;
  const others = F.fillups(state).filter((f) => !old || f.id !== old.id);
  // The odometer is checked against every other reading, so leave this fill-up's own out of them.
  const rest = old ? { ...state, fillups: (state.fillups || []).filter((f) => f.id !== old.id) } : state;
  const odo = M.odometer(rest, today);

  const bind = (key, props = {}) => h('input', { type: 'text', autocomplete: 'off', value: d[key], oninput: (e) => { d[key] = e.target.value; }, ...props });
  const tick = (key, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: d[key], onchange: (e) => { d[key] = e.target.checked; } }), label);
  const dateIn = bind('date', { type: 'date', max: today });
  const milesIn = bind('miles', { inputmode: 'numeric', enterkeyhint: 'next' });
  const gallonsIn = bind('gallons', { inputmode: 'decimal', enterkeyhint: 'next' });
  const paidIn = bind('paid', { inputmode: 'decimal', enterkeyhint: 'next' });
  const stationIn = bind('station', { autocapitalize: 'words', enterkeyhint: 'done' });
  const preview = h('p', { class: 'preview', hidden: true });
  const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
  const save = h('button', { class: 'btn main', type: 'submit' }, old ? 'Save' : 'Save fill-up');
  const say = (text, again) => { problem.textContent = text; problem.hidden = !text; save.textContent = again ? 'Save it anyway' : old ? 'Save' : 'Save fill-up'; };

  const read = () => {
    const input = { id: old ? old.id : id, date: d.date, miles: typedMiles(d.miles), gallons: typedGallons(d.gallons), paid: C.toCents(d.paid), station: d.station, partial: d.partial, missed: d.missed };
    let bad = '';
    if (!D.isDate(input.date)) bad = 'Pick the day you filled up.';
    else if (input.date > today) bad = 'That day has not come yet.';
    else if (input.miles == null) bad = 'Type the number on the odometer, in whole miles.';
    else if (input.gallons == null) bad = 'Type the gallons the pump shows, like 11.842.';
    else if (input.paid == null) bad = 'Type the total you paid, like 41.20.';
    return { input, bad };
  };

  // What the numbers typed so far come to, so that a slip shows before it is saved.
  const refresh = () => {
    agreed = null;
    say('');
    const { input, bad } = read();
    const parts = [];
    if (input.gallons != null && input.paid != null) parts.push(`${pump(input.paid / input.gallons)} a gallon`);
    if (input.miles != null && D.isDate(input.date)) {
      const prev = others.filter((f) => f.date <= input.date).pop();
      if (prev && input.miles > prev.miles) parts.push(`${n0(input.miles - prev.miles)} miles since the fill-up before`);
    }
    if (!bad) {
      const c = F.checkFillup(state, input, today);
      if (c.ok && c.tank) parts.push(`${mpg(c.tank.mpg)} mpg on this tank`);
    }
    preview.textContent = parts.join(' · ');
    preview.hidden = !parts.length;
  };

  const submit = async (e) => {
    e.preventDefault();
    const { input, bad } = read();
    if (bad) return say(bad);
    const c = F.checkFillup(state, input, today);
    if (!c.ok) return say(c.why);
    const asks = [...c.asks];
    if (odo.last && input.date >= odo.last.date) {
      const k = checkReading(rest, input.miles, input.date);
      if (k.ask) asks.unshift(oddReading(k, input.miles, today));
    }
    const key = JSON.stringify(input);
    if (asks.length && agreed !== key) { agreed = key; return say(asks.join(' '), true); }
    try { await ctx.apply((s) => saveFillup(s, input, ctx.now())); } catch (err) { return say(err.message); }
    done(input, c.tank);
  };

  // The last few stations, to pick with one press. The newest is already in the field.
  const names = F.stationNames(state).slice(0, 4);
  const chips = names.length > 1 ? h('div', { class: 'chips', role: 'group', 'aria-label': 'Stations you have used' },
    names.map((name) => h('button', { class: 'chip', type: 'button', onclick: () => { d.station = name; stationIn.value = name; typed(); } }, name))) : null;

  const typed = () => { d.touched = true; refresh(); };
  const form = h('form', { onsubmit: submit, oninput: typed, onchange: typed, novalidate: true },
    h('div', { class: 'pair' },
      h('label', { class: 'field first' }, h('span', null, 'Date'), dateIn),
      h('label', { class: 'field first' }, h('span', null, 'Odometer'), milesIn)),
    odo.last ? h('p', { class: 'foot hint' }, `Last reading: ${n0(odo.last.miles)} on ${D.near(odo.last.date, today)}.`) : null,
    h('div', { class: 'pair' },
      h('label', { class: 'field' }, h('span', null, 'Gallons'), gallonsIn),
      h('label', { class: 'field' }, h('span', null, 'Total paid'), h('span', { class: 'money' }, paidIn))),
    h('label', { class: 'field' }, h('span', null, 'Station ', h('em', null, 'optional')), stationIn),
    chips,
    tick('partial', 'Not a full tank'),
    tick('missed', 'A fill-up before this one was not logged'),
    preview, problem,
    h('div', { class: 'actions' }, extra, save));
  refresh();
  return form;
}

// ---------- the tab ----------

export function fuel(ctx) {
  const { state, today } = ctx;
  if (!draft || !(draft.touched || fuelDirty())) draft = blank(ctx);
  const sum = F.summary(state, today);

  const form = [
    receiptRows(ctx),
    h('section', { class: 'panel' },
      h('div', { class: 'kicker' }, 'Add a fill-up'),
      fillupForm(ctx, draft, {
        done: (saved, tank) => {
          draft = null;
          if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
          ctx.toast(tank ? `Saved. ${mpg(tank.mpg)} mpg on that tank.` : 'Saved.');
          ctx.redraw();
          window.scrollTo(0, 0);
        },
      }),
      h('a', { class: 'btn quiet under', href: '#/fuel/receipt' }, 'Or read it from a picture of the receipt')),
  ];

  if (!sum.count) {
    return h('div', null, h('h1', null, 'Fuel'), form,
      h('p', { class: 'foot' }, 'Miles per gallon is worked out from one full tank to the next, so it appears with your second fill-up. The odometer you type here also updates the one on Home.'));
  }

  const list = F.fillups(state).reverse();
  const closed = new Map(sum.tanks.map((t) => [t.id, t]));
  const shown = showAll ? list : list.slice(0, HISTORY);
  const oldest = list[list.length - 1];

  return h('div', null,
    h('h1', null, 'Fuel'),
    form,
    sum.last ? stats(sum) : h('p', { class: 'foot' }, 'Miles per gallon is worked out from one full tank to the next, so it appears with your next full fill-up.'),
    sum.last ? [
      h('h2', { class: 'label' }, 'Miles per gallon'),
      mpgChart(ctx, sum)] : null,
    h('h2', { class: 'label' }, 'More numbers'),
    more(ctx, sum),
    sum.byYear.length > 1 ? [
      h('h2', { class: 'label' }, 'By year'),
      h('section', { class: 'list' }, h('table', { class: 'hist' },
        h('thead', null, h('tr', null, h('th', null, 'Year'), h('th', null, 'mpg'), h('th', null, 'Gallons'), h('th', null, 'Spent'))),
        h('tbody', null, sum.byYear.map((r) => h('tr', null,
          h('td', null, String(r.year)), h('td', null, r.mpg == null ? '' : mpg(r.mpg)), h('td', { class: 'dim' }, n0(r.gallons)), h('td', null, C.dollars(r.paid)))))))] : null,
    sum.stations.length ? [
      h('h2', { class: 'label' }, 'By station · last 12 months'),
      h('section', { class: 'list' }, h('table', { class: 'hist' },
        h('thead', null, h('tr', null, h('th', null, 'Station'), h('th', null, 'A gallon'), h('th', null, 'Last'), h('th', null, 'Fill-ups'))),
        h('tbody', null, sum.stations.map((r) => h('tr', null,
          h('td', { class: 'name' }, r.name), h('td', null, avgPrice(r.price)), h('td', { class: 'dim' }, avgPrice(r.last)), h('td', { class: 'dim' }, n0(r.fills))))))),
      sum.stations.length > 1 ? h('p', { class: 'foot' }, 'Cheapest first, by what you paid a gallon on average.') : null] : null,

    h('h2', { class: 'label' }, `Fill-ups · ${n0(list.length)}`),
    h('section', { class: 'list' },
      shown.map((f) => fillupRow(f, closed.get(f.id), today, f === oldest)),
      list.length > shown.length ? h('button', { class: 'more', type: 'button', onclick: () => { showAll = true; ctx.redraw(); } }, `${n0(list.length - shown.length)} more`) : null),
    h('p', { class: 'foot' }, 'Tap a fill-up to change or remove it.'),
    h('div', { class: 'actions' },
      h('button', { class: 'btn', type: 'button', onclick: async () => { const said = savedText(await saveFile(`car-fuel-${today}.csv`, F.toCsv(state), 'text/csv;charset=utf-8')); if (said) ctx.toast(said); } }, 'Save as a spreadsheet')));
}

function fillupRow(f, tank, today, first) {
  const each = F.pricePerGallon(f);
  return h('a', { class: 'row', href: '#/fuel/' + f.id },
    h('div', { class: 'row-line' },
      h('span', { class: 'row-name' }, [day(f.date, today), f.station].filter(Boolean).join(' · ')),
      tank ? h('span', { class: 'amt strong' }, `${mpg(tank.mpg)} mpg`) : null),
    h('div', { class: 'row-sub' }, [`${n0(f.miles)} mi`, `${gal(f.gallons)} gal`, C.money(f.paid), each == null ? '' : `${pump(each)}/gal`].filter(Boolean).join(' · '),
      f.partial ? [' ', h('span', { class: 'tag' }, 'not full')] : null,
      f.missed ? [' ', h('span', { class: 'tag' }, 'one before not logged')] : null,
      picturesKept(f.id) ? [' ', h('span', { class: 'tag' }, 'receipt')] : null,
      !tank && !f.partial && !f.missed && first ? [' ', h('span', { class: 'tag' }, 'where the count starts')] : null));
}

/** The four numbers looked at most. */
function stats(sum) {
  const stat = (label, value, unit, sub) => h('div', { class: 'stat' },
    h('small', null, label), h('b', null, value, unit ? h('span', null, ' ' + unit) : null), sub ? h('small', null, sub) : null);
  const r = sum.recent;
  return h('section', { class: 'stats' },
    stat('Last tank', mpg(sum.last.mpg), 'mpg', `${n0(sum.last.miles)} miles on ${gal(sum.last.gallons)} gal`),
    stat(r.n === 1 ? 'So far' : `Last ${r.n} tanks`, mpg(r.mpg), 'mpg', against(r.mpg, sum.facts.combined)),
    stat('Fuel, a mile', r.perMile == null ? '' : cents1(r.perMile), '', r.perDollar == null ? '' : `${r.perDollar.toFixed(1)} miles for a dollar`),
    stat('This month', C.dollars(sum.spend.month), '', sum.spend.lastMonth ? `${C.dollars(sum.spend.lastMonth)} last month` : sum.spend.perMonth != null ? `${C.dollars(sum.spend.perMonth)} in an average month` : ''));
}

/** "0.4 above its rating of 27" */
function against(value, rated) {
  if (value == null || !rated) return '';
  const diff = Math.round((value - rated) * 10) / 10;
  return diff === 0 ? `the same as its rating of ${rated}` : `${Math.abs(diff).toFixed(1)} ${diff > 0 ? 'above' : 'below'} its rating of ${rated}`;
}

function more(ctx, sum) {
  const row = (label, value) => (value ? h('div', { class: 'sum' }, h('span', null, label), h('span', { class: 'num' }, value)) : null);
  const f = sum.facts;
  const recent = sum.tanks.slice(-F.RECENT);
  const gapDays = recent.length ? recent.reduce((a, t) => a + t.days, 0) / recent.length : null;
  const rating = [f.combined ? `${f.combined} combined` : '', f.city ? `${f.city} city` : '', f.highway ? `${f.highway} highway` : ''].filter(Boolean).join(' · ');
  const year = ctx.today.slice(0, 4);
  return [
    h('section', { class: 'list facts' },
      row('All time', sum.all.mpg == null ? '' : `${mpg(sum.all.mpg)} mpg · ${cents1(sum.all.perMile)} a mile`),
      row('On a full tank', sum.range == null ? '' : `about ${n0(Math.round(sum.range / 10) * 10)} miles`),
      row('Between fill-ups', sum.perTank == null ? '' : `about ${n0(sum.perTank)} miles${gapDays ? ', ' + count(Math.round(gapDays), 'day', 'days') : ''}`),
      row('Price a gallon, last fill-up', sum.price.last == null ? '' : pump(sum.price.last)),
      row(`Price a gallon, ${year}`, sum.price.year == null ? '' : avgPrice(sum.price.year)),
      row('Low and high, 12 months', sum.price.low == null || sum.price.low === sum.price.high ? '' : `${avgPrice(sum.price.low)} to ${avgPrice(sum.price.high)}`),
      row(`Spent in ${year}`, sum.spend.year ? C.dollars(sum.spend.year) : ''),
      row(`Spent in ${Number(year) - 1}`, sum.spend.lastYear ? C.dollars(sum.spend.lastYear) : ''),
      row('An average month', sum.spend.perMonth == null ? '' : C.dollars(sum.spend.perMonth)),
      row('Spent since ' + D.my(sum.first), sum.spend.total !== sum.spend.year ? C.dollars(sum.spend.total) : '')),
    // A car that was added later has no tank size or rating until someone gives them.
    h('p', { class: 'foot' }, f.tank && rating ? `The car is rated ${rating}, with a ${f.tank} gallon tank. ` : 'The tank size and the rating are not set for this car yet. ',
      h('button', { class: 'btn quiet', type: 'button', onclick: () => factsSheet(ctx) }, f.tank && rating ? 'Change' : 'Set them')),
  ];
}

// ---------- the chart ----------

const NS = 'http://www.w3.org/2000/svg';
function s(tag, attrs, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, String(v));
  for (const k of kids.flat(Infinity)) if (k != null) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}

/** Miles per gallon over time: a range to choose, the chart, what the chosen point says, and the range's average. */
function mpgChart(ctx, sum) {
  const saved = pref('fuelRange');
  const rangeId = F.RANGES.some((r) => r.id === saved) ? saved : '1y';
  const c = F.chart(sum.tanks, rangeId, ctx.today);
  const rated = sum.facts.combined || null;
  const avg = c.points.length > 1 ? c.together.mpg : null;

  const seg = h('div', { class: 'seg chart-range', role: 'group', 'aria-label': 'How far back the chart goes' },
    F.RANGES.map((r) => h('button', { type: 'button', 'aria-pressed': String(r.id === rangeId), onclick: () => { setPref('fuelRange', r.id); picked = null; ctx.redraw(); } }, r.label)));
  if (!c.points.length) return [seg, h('div', { class: 'empty' }, 'No full tank in this range.')];

  const what = c.unit === 'tank' ? 'tank' : c.unit;
  const readout = h('p', { class: 'chart-read', 'aria-live': 'polite' });
  const describe = (p) => (c.unit === 'tank'
    ? [h('b', null, `${mpg(p.mpg)} mpg`), ` · ${p.label} · ${n0(p.miles)} miles on ${gal(p.gallons)} gal`]
    : [h('b', null, `${mpg(p.mpg)} mpg`), ` · ${p.label} · ${count(p.n, 'tank', 'tanks')}, ${n0(p.miles)} miles`]);
  let at = picked && picked.range === rangeId && picked.i < c.points.length ? picked.i : c.points.length - 1;

  const box = h('div', { class: 'chart' });
  const paint = () => {
    const W = Math.max(240, Math.round(box.clientWidth || 320));
    const H = 200;
    const m = { l: 30, r: 8, t: 16, b: 24 };
    const pw = W - m.l - m.r;
    const ph = H - m.t - m.b;
    const sc = F.scale([...c.points.map((p) => p.mpg), rated, avg].filter((v) => v != null));
    const span = D.daysBetween(c.from, c.to);
    const x = (date) => (span <= 0 ? m.l + pw / 2 : m.l + 10 + (D.daysBetween(c.from, date) / span) * (pw - 20));
    const y = (v) => m.t + ((sc.max - v) / (sc.max - sc.min)) * ph;
    const px = c.points.map((p) => [x(p.date), y(p.mpg)]);

    const grid = sc.ticks.map((t) => [
      s('line', { class: 'grid', x1: m.l, x2: W - m.r, y1: y(t), y2: y(t) }),
      s('text', { class: 'tick', x: m.l - 6, y: y(t), 'text-anchor': 'end', 'dominant-baseline': 'middle' }, t)]);
    const dates = F.dateTicks(c.from, c.to, W < 420 ? 4 : 6).map((t) => {
      const tx = x(t.date);
      return s('text', { class: 'tick', x: tx, y: H - 6, 'text-anchor': tx < m.l + 16 ? 'start' : tx > W - m.r - 16 ? 'end' : 'middle' }, t.label);
    });
    // A line across for the car's rating and for the average of what is shown, each named where it ends.
    // When the two lines run close together, the upper one is named above itself and the lower one below.
    const close = rated != null && avg != null && Math.abs(y(rated) - y(avg)) < 20;
    const across = (value, label, side, other) => {
      if (value == null) return null;
      const ly = y(value);
      const above = close ? value >= other : ly - m.t > 16;
      return {
        rule: s('line', { class: 'ref', x1: m.l, x2: W - m.r, y1: ly, y2: ly }),
        name: s('text', { class: 'ref-name', x: side === 'left' ? m.l + 4 : W - m.r - 2, y: above ? ly - 5 : ly + 13, 'text-anchor': side === 'left' ? 'start' : 'end' }, label),
      };
    };
    const refs = [across(rated, `Rated ${rated}`, 'right', avg), across(avg, `Average ${mpg(avg)}`, 'left', rated)].filter(Boolean);
    const line = px.length > 1 ? s('path', { class: 'line', d: px.map(([a, b], i) => `${i ? 'L' : 'M'}${a.toFixed(1)} ${b.toFixed(1)}`).join(' ') }) : null;
    const dots = px.length <= 24 ? px.map(([a, b]) => s('circle', { class: 'dot', cx: a, cy: b, r: 4 })) : null;
    const cross = s('line', { class: 'cross', y1: m.t, y2: m.t + ph });
    const mark = s('circle', { class: 'dot on', r: 5.5 });

    const pick = (i) => {
      at = Math.max(0, Math.min(c.points.length - 1, i));
      picked = { range: rangeId, i: at };
      cross.setAttribute('x1', px[at][0]);
      cross.setAttribute('x2', px[at][0]);
      mark.setAttribute('cx', px[at][0]);
      mark.setAttribute('cy', px[at][1]);
      readout.replaceChildren(...describe(c.points[at]).map((k) => (k instanceof Node ? k : document.createTextNode(k))));
    };
    const nearest = (e) => {
      const r = svg.getBoundingClientRect();
      const mx = (e.clientX - r.left) * (W / (r.width || W));
      let best = 0;
      px.forEach(([a], i) => { if (Math.abs(a - mx) < Math.abs(px[best][0] - mx)) best = i; });
      pick(best);
    };
    const svg = s('svg', {
      viewBox: `0 0 ${W} ${H}`, width: W, height: H, tabindex: 0, role: 'group',
      'aria-label': `Miles per gallon, one point for each ${what}: ${c.points.length} of them, from ${mpg(Math.min(...c.points.map((p) => p.mpg)))} to ${mpg(Math.max(...c.points.map((p) => p.mpg)))}. The arrow keys read each one. The fill-ups below list the same numbers.`,
    // The dashed lines run under the tanks, and their names sit on top of everything, where they can be read.
    }, grid, dates, refs.map((r) => r.rule), line, cross, dots, mark, refs.map((r) => r.name),
    s('rect', { class: 'hit', x: 0, y: 0, width: W, height: H }));
    svg.addEventListener('pointerdown', nearest);
    svg.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || e.buttons || e.pressure > 0) nearest(e); });
    svg.addEventListener('keydown', (e) => {
      const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: c.points.length - 1 }[e.key];
      if (to == null) return;
      e.preventDefault();
      pick(to);
    });
    box.replaceChildren(svg);
    pick(at);
  };
  // The chart is drawn at the width it is given, so that its words stay the size of the page's.
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (box.isConnected) paint(); }).observe(box);
  else requestAnimationFrame(paint);

  const t = c.together;
  return [seg, box, readout,
    h('p', { class: 'foot' },
      avg == null ? '' : `${mpg(t.mpg)} mpg over these ${count(t.n, 'tank', 'tanks')}: ${n0(t.miles)} miles, ${C.dollars(t.paid)} of fuel. `,
      c.unit === 'tank' ? 'Each point is one tank, on the day it was refilled.' : `There are too many tanks to show one by one, so each point is a ${c.unit}.`,
      rated ? ` The dashed line marked Rated is the car's combined rating.` : '')];
}

// ---------- the car's tank and rating ----------

function factsSheet(ctx) {
  const f = F.facts(ctx.state);
  const field = (value) => h('input', { inputmode: 'decimal', autocomplete: 'off', value: value == null ? '' : String(value) });
  const tank = field(f.tank);
  const combined = field(f.combined);
  const city = field(f.city);
  const highway = field(f.highway);
  const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
  const submit = async (e) => {
    e.preventDefault();
    try {
      await ctx.apply((st) => setFuelFacts(st, { tank: tank.value.trim(), combined: combined.value.trim(), city: city.value.trim(), highway: highway.value.trim() }, ctx.now()));
    } catch (err) { problem.textContent = err.message; problem.hidden = false; return; }
    dlg.close();
    ctx.redraw();
  };
  const dlg = h('dialog', { class: 'sheet', 'aria-label': 'The tank and the rating' },
    h('form', { onsubmit: submit, novalidate: true },
      h('h2', null, 'The tank and the rating'),
      h('p', { class: 'sub' }, 'The tank size gives the miles on a full tank. The combined rating is the dashed line on the chart.'),
      h('div', { class: 'pair' },
        h('label', { class: 'field' }, h('span', null, 'Tank, in gallons'), tank),
        h('label', { class: 'field' }, h('span', null, 'Rated mpg, combined'), combined)),
      h('div', { class: 'pair' },
        h('label', { class: 'field' }, h('span', null, 'City ', h('em', null, 'optional')), city),
        h('label', { class: 'field' }, h('span', null, 'Highway ', h('em', null, 'optional')), highway)),
      problem,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel'), h('button', { class: 'btn main', type: 'submit' }, 'Save'))));
  show(dlg);
  return dlg;
}

// ---------- one fill-up, to change or remove ----------

export function fillupEdit(ctx, id) {
  const old = (ctx.state.fillups || []).find((f) => f.id === id);
  if (!old) return h('div', null, back('Fuel', '#/fuel'), h('div', { class: 'empty' }, h('b', null, 'No such fill-up'), 'It may have been removed.'));
  const d = { date: old.date, miles: String(old.miles), gallons: gal(old.gallons), paid: (old.paid / 100).toFixed(2), station: old.station || '', partial: !!old.partial, missed: !!old.missed };
  const remove = async () => {
    const yes = await confirmSheet({ title: 'Remove this fill-up?', text: `${D.mdy(old.date)}: ${gal(old.gallons)} gallons, ${C.money(old.paid)}. The odometer reading that came with it goes too${picturesKept(old.id) ? ', and so does the picture of its receipt' : ''}.`, yes: 'Remove', danger: true });
    if (!yes) return;
    await ctx.apply((st) => removeFillup(st, old.id, ctx.now()));
    ctx.toast('Removed.');
    ctx.go('#/fuel');
  };
  return h('div', null,
    back('Fuel', '#/fuel'),
    h('h1', null, 'Fill-up'),
    pictureStrip(ctx, { id: old.id, pictures: picturesKept(old.id) }, 'Receipt'),
    fillupForm(ctx, d, {
      old,
      extra: h('button', { class: 'btn danger', type: 'button', onclick: remove }, 'Remove'),
      done: () => { ctx.toast('Saved.'); ctx.go('#/fuel'); },
    }));
}

// ---------- a gas receipt ----------

const button = (label, onclick, cls = 'btn') => h('button', { class: cls, type: 'button', onclick }, label);

/** Sending a picture of a receipt to the reader: the same choosing, cutting and looking over as for an invoice. */
export function receipt(ctx) {
  if (!draft) draft = blank(ctx);
  const d = draft;
  const odo = M.odometer(ctx.state, ctx.today);
  return invoice(ctx, {
    key: 'fuel', home: '#/fuel', title: 'Read a receipt', another: 'Add another picture', where: false,
    intro: 'Take a picture of the gas receipt, or choose one. Next you cut out whatever is personal, and only what is left is sent. The gallons, the amount, the date and the station are read from it.',
    choose: 'Take or choose a picture', from: 'From the camera, your photos or your files',
    connect: 'The picture of a receipt is kept only in your private repository, and that is also where it is read. Connect this device under Sync, then come back.',
    setup: 'A receipt is read by the same reader as an invoice. It needs three small things added to your private repository, once. It takes a few minutes.',
    personal: 'Nothing of a name, a card number, or a member or loyalty number should show.',
    before: () => [
      h('label', { class: 'field' }, h('span', null, 'Odometer ', h('em', null, 'optional')),
        h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', enterkeyhint: 'done', value: d.miles, oninput: (e) => { d.miles = e.target.value; d.touched = true; } })),
      h('p', { class: 'foot hint' }, (odo.last ? `Last reading: ${n0(odo.last.miles)} on ${D.near(odo.last.date, ctx.today)}. ` : '')
        + 'A receipt does not show the odometer. Type it now if you are at the car, or add it when you check the reading.'),
    ],
    check: () => {
      if (!d.miles.trim()) return null;
      const miles = typedMiles(d.miles);
      const k = miles == null ? { ok: false } : checkReading(ctx.state, miles, ctx.today);
      if (!k.ok) return { stop: 'Type the odometer in whole miles, or leave it empty.' };
      return k.ask ? { ask: oddReading(k, miles, ctx.today), key: miles } : null;
    },
    send: async (pictures) => {
      const went = await sendReceipt({ id: newId('f'), miles: typedMiles(d.miles), pictures });
      draft = null;
      return went;
    },
    sent: 'Sent. It usually takes about a minute to be read.',
  });
}

const throwAway = (ctx, id, after, unsent = false) => async () => {
  // One that has not left this device yet is only here, so the question says that and no more.
  const yes = await confirmSheet(unsent
    ? { title: 'Remove this receipt before it is sent?', text: 'It has not been sent yet. Its picture is removed from this device.', yes: 'Remove it', danger: true }
    : { title: 'Throw this receipt away?', text: 'Its picture and what was read from it are removed from your private repository. This cannot be undone.', yes: 'Throw away', danger: true });
  if (!yes) return;
  checking.delete(id);
  // It may have gone while the question was open, so the answer comes from what was really done.
  const was = await askAbout(id, 'discard');
  ctx.toast(was === 'unsent' ? 'Removed. Nothing was sent.' : 'Thrown away.');
  after();
};

/** What the reader made of a receipt, in a line: "Dec 30 · 12.004 gal · $41.76 · Costco". */
function readLine(ctx, said) {
  return [
    D.isDate(said.date) ? day(said.date, ctx.today) : '',
    typeof said.gallons === 'number' ? `${gal(said.gallons)} gal` : '',
    Number.isInteger(said.paid) ? C.money(said.paid) : '',
    tidyStation(said.station, F.stationNames(ctx.state)),
  ].filter(Boolean).join(' · ');
}

/** The receipts that are on their way to the reader, with it, back from it, or that it could not read. */
function receiptRows(ctx) {
  const all = receiptsNow();
  if (!all.length) return null;
  return [
    h('h2', { class: 'label first' }, all.length === 1 ? 'Your receipt' : 'Your receipts'),
    h('section', { class: 'list' }, all.map((w) => {
      if (w.state === 'read') {
        return h('a', { class: 'row', href: '#/fuel/check/' + w.id },
          h('div', { class: 'row-line' }, h('span', { class: 'row-name' }, 'Ready to check'), icon('next')),
          h('div', { class: 'row-sub' }, readLine(ctx, w.reading) || 'Open it to see what was read.'));
      }
      const minutes = (Date.now() - Date.parse(w.at)) / 60000;
      const ask = (what, done) => async () => { await askAbout(w.id, what); ctx.toast(done); ctx.redraw(); };
      const discard = throwAway(ctx, w.id, () => ctx.redraw(), w.state === 'queued');
      const again = button('Send it again', ask('again', 'Sent to be read again.'));
      let line;
      let sub;
      let actions = [];
      if (w.state === 'queued') {
        line = 'Waiting to be sent';
        sub = status.failed ? status.message : 'It goes as soon as this device syncs.';
        actions = [button('Cancel', discard)];
      } else if (w.state === 'failed') {
        line = 'Could not be read';
        sub = w.error;
        actions = [again, button('Throw away', discard, 'btn danger')];
      } else {
        line = 'Being read…';
        sub = minutes < 5 ? `Sent ${ago(Date.parse(w.at))}. It usually takes about a minute.`
          : readerReady() ? `Sent ${ago(Date.parse(w.at))}. This is taking longer than usual.`
            : 'The reader is not set up in your private repository yet.';
        if (minutes >= 5) actions = [again, button('Throw away', discard, 'btn danger')];
      }
      return h('div', { class: 'row' },
        h('div', { class: 'row-line' }, h('span', { class: 'row-name' }, line), w.miles == null ? null : h('span', { class: 'tag' + (w.state === 'failed' ? ' due' : '') }, `${n0(w.miles)} mi`)),
        h('div', { class: 'row-sub' }, sub),
        actions.length ? h('div', { class: 'actions' }, actions) : null);
    })),
  ];
}

/** A line for Home when a receipt is waiting for the owner, or on its way. */
export function receiptNote() {
  const all = receiptsNow();
  const ready = all.filter((r) => r.state === 'read');
  if (ready.length) {
    return h('a', { class: 'more', href: ready.length === 1 ? '#/fuel/check/' + ready[0].id : '#/fuel' },
      ready.length === 1 ? 'A gas receipt is ready to check' : `${ready.length} gas receipts are ready to check`, icon('next'));
  }
  if (all.some((r) => r.state === 'failed')) return h('a', { class: 'more', href: '#/fuel' }, 'A gas receipt could not be read', icon('next'));
  if (all.length && all.every((r) => r.state === 'queued')) return h('a', { class: 'more', href: '#/fuel' }, 'A gas receipt is waiting to be sent', icon('next'));
  if (all.length) return h('a', { class: 'more', href: '#/fuel' }, 'A gas receipt is being read…', icon('next'));
  return null;
}

/** What the reader made of one receipt, beside its picture, to check and save as a fill-up. */
export function receiptCheck(ctx, id) {
  const r = receiptsNow().find((x) => x.id === id && x.state === 'read');
  if (!r) return h('div', null, back('Fuel', '#/fuel'), h('div', { class: 'empty' }, h('b', null, 'Nothing to check here'), 'It may have been saved or thrown away already.'));
  const said = r.reading;
  if (!checking.has(id)) {
    checking.set(id, {
      date: D.isDate(said.date) && said.date <= ctx.today ? said.date : ctx.today,
      miles: r.miles == null ? '' : String(r.miles),
      gallons: typeof said.gallons === 'number' && said.gallons > 0 ? gal(said.gallons) : '',
      paid: Number.isInteger(said.paid) && said.paid >= 0 ? (said.paid / 100).toFixed(2) : '',
      station: tidyStation(said.station, F.stationNames(ctx.state)),
      partial: false, missed: false, touched: true,
    });
  }
  const d = checking.get(id);

  const remarks = [];
  if (said.dated !== 'receipt') remarks.push('No date could be read from the receipt, so the day it was sent is filled in. Change it to the day you filled up.');
  if (r.miles == null) remarks.push('A receipt does not show the odometer. Type what it said when you filled up.');
  for (const c of Array.isArray(said.checks) ? said.checks : []) if (typeof c === 'string') remarks.push(c);
  const unsure = (Array.isArray(said.unsure) ? said.unsure : []).filter((u) => typeof u === 'string');
  if (unsure.length) remarks.push('The reader was not sure about ' + unsure.join(', ') + '.');

  const done = (saved, tank) => {
    checking.delete(id);
    ctx.toast(tank ? `Saved. ${mpg(tank.mpg)} mpg on that tank.` : 'Saved.');
    ctx.go('#/fuel', { replace: true });
  };
  return h('div', null,
    back('Fuel', '#/fuel'),
    h('h1', null, 'Check the reading'),
    pictureStrip(ctx, { id, pictures: picturesKept(id) }, 'Receipt'),
    remarks.length
      ? h('div', { class: 'panel soon' }, h('div', { class: 'kicker' }, 'Look at these first'), h('ul', { class: 'remarks' }, remarks.map((t) => h('li', null, t))))
      : h('div', { class: 'panel' },
        h('div', { class: 'kicker' }, said.agree === true ? 'The numbers fit each other' : 'Check it against the picture'),
        h('p', { class: 'note' }, said.agree === true
          ? 'The gallons times the price a gallon come to the amount on the receipt. Check them, and the date, against the picture.'
          : 'Check the gallons, the amount and the date against the picture.')),
    h('section', { class: 'panel' },
      fillupForm(ctx, d, {
        id,
        done,
        extra: button('Throw away', throwAway(ctx, id, () => ctx.go('#/fuel', { replace: true })), 'btn danger'),
      })));
}

// ---------- on other screens ----------

/** Home's small link to the Fuel tab: the miles per gallon of the last few tanks. */
export function fuelChip(ctx) {
  const r = F.summary(ctx.state, ctx.today).recent;
  if (r.mpg == null) return null;
  return h('a', { class: 'car mpg', href: '#/fuel', 'aria-label': `${mpg(r.mpg)} miles per gallon over the last ${count(r.n, 'tank', 'tanks')}: fuel` }, `${mpg(r.mpg)} mpg`);
}

/**
 * The fuel figures on Costs. `maintenance` is what the visits cost a mile, in cents, or null when the
 * app cannot say. Returns nothing until there is a fill-up.
 */
export function fuelCosts(ctx, maintenance) {
  const sum = F.summary(ctx.state, ctx.today);
  if (!sum.count) return null;
  const a = sum.all;
  const row = (label, value, sub) => h('div', { class: 'row' },
    h('div', { class: 'row-line' }, h('span', { class: 'row-name' }, label), h('span', { class: 'amt strong' }, value)),
    sub ? h('div', { class: 'row-sub' }, sub) : null);
  const run = a.perMile != null && maintenance != null ? a.perMile + maintenance : null;
  return [
    h('h2', { class: 'label' }, 'Fuel'),
    h('section', { class: 'list' },
      run == null ? null : row('Cost to run, a mile', cents1(run), `Maintenance ${cents1(maintenance)} + fuel ${cents1(a.perMile)}`),
      a.mpg == null ? null : row('Miles per gallon', mpg(sum.recent.mpg), sum.recent.n === 1 ? 'the last tank' : `the last ${sum.recent.n} tanks · ${mpg(a.mpg)} all time`),
      a.perMile == null ? null : row('Fuel, a mile', cents1(a.perMile), `${a.perDollar.toFixed(1)} miles for a dollar`),
      row('Spent on fuel', C.money(sum.spend.total), `since ${D.mdy(sum.first)} · ${count(sum.count, 'fill-up', 'fill-ups')}${sum.spend.year && sum.spend.year !== sum.spend.total ? ` · ${C.dollars(sum.spend.year)} in ${ctx.today.slice(0, 4)}` : ''}`),
      h('a', { class: 'more', href: '#/fuel' }, 'All the fuel numbers', icon('next'))),
    h('p', { class: 'foot' }, 'Fuel is counted from your first fill-up in the app, and is not part of the total above.'),
  ];
}
