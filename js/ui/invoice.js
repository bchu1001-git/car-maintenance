// Reading an invoice: choose a PDF or pictures, cut off the part that names the customer, look over
// what is left, send it to the reader, and check what comes back.
//
// The whole page is only ever held in this screen's memory. What is stored, sent and kept is the
// cut picture.

import { h, icon } from './h.js';
import * as C from '../costs.js';
import * as D from '../dates.js';
import * as store from '../store.js';
import { newId, removeVisit, saveInPlaceOf } from '../ops.js';
import { alreadyLogged } from '../invoice.js';
import { itemName } from '../items.js';
import { keptPicture, MAX_PAGES } from '../sync/files.js';
import { pagesFrom, turned, cutPicture, keptParts, anyCut, drawPart, drawJoin, JOIN, toBase64, isPdf, NoReader } from '../pages.js';
import { status, syncNow, invoicesNow, readerReady, readerStarts, readerCovers, sendInvoice, askAbout, loadPicture, ago } from '../sync/auto.js';
import { KEY_PAGE, SECRET_NAME, READER_FILE, FIRST_PATH, FOLDERS_PATH, appName, workflowText, setupLinks } from '../reader-setup.js';
import { back, n0, jobNames } from './parts.js';
import { show, confirmSheet } from './sheets.js';
import { edit } from './edit.js';

// What pressing Check again on the reader's setup screen found, kept for the one redraw that follows.
let justLooked = null;

const pct = (share) => (share * 100).toFixed(3) + '%';
const clamp = (n) => Math.min(1, Math.max(0, n));
const pagesText = (n) => (n === 1 ? '1 page' : n + ' pages');
const button = (label, onclick, cls = 'btn') => h('button', { class: cls, type: 'button', onclick }, label);

// ---------- Add a visit: the two ways in, and the invoices that are on their way ----------

const way = (href, title, sub) => h('a', { class: 'row', href },
  h('div', { class: 'row-line' }, h('span', { class: 'row-name' }, title), icon('next')),
  h('div', { class: 'row-sub' }, sub));

const readyRow = (v) => h('a', { class: 'row', href: '#/check/' + v.id },
  h('div', { class: 'row-line' }, h('span', { class: 'row-name' }, 'Ready to check'), h('span', { class: 'amt' }, C.money(C.visitTotal(v)))),
  h('div', { class: 'row-sub' }, [v.shop, [...new Set(v.jobs.map((j) => itemName(j.item)))].join(', ')].filter(Boolean).join(' · ')));

function waitingRow(ctx, w) {
  const minutes = (Date.now() - Date.parse(w.at)) / 60000;
  const ask = (what, done) => async () => { await askAbout(w.id, what); ctx.toast(done); ctx.redraw(); };
  const unsent = w.state === 'queued';
  const discard = async () => {
    // One that has not left this device yet is only here, so the question says that and no more.
    const yes = await confirmSheet(unsent
      ? { title: 'Remove this invoice before it is sent?', text: 'It has not been sent yet. Its pictures are removed from this device.', yes: 'Remove it', danger: true }
      : { title: 'Throw this invoice away?', text: 'Its pictures are removed from your private repository. This cannot be undone.', yes: 'Throw away', danger: true });
    if (!yes) return;
    // It may have gone while the question was open, so the answer comes from what was really done.
    const was = await askAbout(w.id, 'discard');
    ctx.toast(was === 'unsent' ? 'Removed. Nothing was sent.' : 'Thrown away.');
    ctx.redraw();
  };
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
    h('div', { class: 'row-line' }, h('span', { class: 'row-name' }, line), h('span', { class: 'tag' + (w.state === 'failed' ? ' due' : '') }, pagesText(w.pages))),
    h('div', { class: 'row-sub' }, [w.shop, sub].filter(Boolean).join(' · ')),
    actions.length ? h('div', { class: 'actions' }, actions) : null);
}

export function add(ctx) {
  const waiting = invoicesNow();
  const ready = ctx.state.toCheck;
  return h('div', null,
    h('h1', null, 'Add a visit'),
    h('section', { class: 'list' },
      way('#/invoice', 'Read an invoice', 'A PDF, or pictures of each page'),
      way('#/add/hand', 'Type it in', 'The date, what was done and what it cost')),
    ready.length + waiting.length ? [
      h('h2', { class: 'label' }, 'Invoices'),
      h('section', { class: 'list' }, ready.map(readyRow), waiting.map((w) => waitingRow(ctx, w))),
    ] : null);
}

/** A line for Home when an invoice is waiting for the owner, or on its way. */
export function invoiceNote(ctx) {
  const ready = ctx.state.toCheck;
  const waiting = invoicesNow();
  if (ready.length) {
    return h('a', { class: 'more', href: ready.length === 1 ? '#/check/' + ready[0].id : '#/add' },
      ready.length === 1 ? 'An invoice is ready to check' : `${ready.length} invoices are ready to check`, icon('next'));
  }
  if (waiting.some((w) => w.state === 'failed')) return h('a', { class: 'more', href: '#/add' }, 'An invoice could not be read', icon('next'));
  if (waiting.length && waiting.every((w) => w.state === 'queued')) return h('a', { class: 'more', href: '#/add' }, waiting.length === 1 ? 'An invoice is waiting to be sent' : `${waiting.length} invoices are waiting to be sent`, icon('next'));
  if (waiting.length) return h('a', { class: 'more', href: '#/add' }, waiting.length === 1 ? 'An invoice is being read…' : `${waiting.length} invoices are being read…`, icon('next'));
  return null;
}

// ---------- choose, cut, look over, send ----------

let work = null;     // what is being prepared: { way, pages: [{ canvas, top, bottom, gaps, bars, none }], at, step, shop, kind }

/** Lets go of pages that were being cut. Called when the app turns to another car. */
export function forgetInvoice() {
  work = null;
}

// What differs between the things that can be sent to the reader. An invoice is the usual one; the
// Fuel tab hands in its own for a gas receipt (js/ui/fuel.js).
//   before()          extra fields for the last step, above the Send button
//   check()           null, { stop: text } when it cannot be sent, or { ask: text, key } to ask once
//   send(pictures, work)   sends it; `sent` is what the app says afterwards
const INVOICE = {
  key: 'invoice', home: '#/add', title: 'Read an invoice', another: 'Add another page', where: true,
  intro: 'Choose the shop’s PDF, or take a picture of each page. Next you cut out whatever is personal, and only what is left is sent.',
  choose: 'Choose a PDF or pictures', from: 'From your files, your photos or the camera',
  connect: 'The pictures of an invoice are kept only in your private repository, and that is also where they are read. Connect this device under Sync, then come back.',
  setup: 'Reading an invoice needs three small things added to your private repository, once. It takes a few minutes.',
  personal: 'Nothing of the customer’s name, address, phone, email, member number, card, plate or VIN should show.',
  send: (pictures, w) => sendInvoice({ id: newId('v'), shop: w.shop.trim(), pictures }),
  sent: 'Sent. It usually takes about a minute to be read.',
};
const uncut = () => ({ top: 0, bottom: 1, gaps: [], bars: [], none: false, fromLast: false });
const newPage = (canvas) => ({ canvas, ...uncut() });

// The cut for a shop is remembered on this device, as shares of the page, so the next invoice from
// the same shop starts with it in place. Only an invoice has a shop to remember it by: a gas
// receipt starts with nothing cut, because a cover left over from another station's receipt
// could hide the very numbers that are wanted.
const keepsCuts = () => work.way === 'invoice';
const cutKey = () => (work.shop.trim().toLowerCase() || '?') + '|' + work.kind;
function remembered() {
  try { return JSON.parse(store.pref('cuts') || '{}') || {}; } catch { return {}; }
}
function remember() {
  if (!keepsCuts()) return;
  const all = remembered();
  all[cutKey()] = work.pages.map((p) => ({ top: p.top, bottom: p.bottom, gaps: p.gaps, bars: p.bars, none: p.none }));
  store.setPref('cuts', JSON.stringify(all));
}
function useRemembered() {
  const last = keepsCuts() ? remembered()[cutKey()] : null;
  let used = false;
  if (Array.isArray(last)) {
    work.pages.forEach((p, i) => {
      const was = last[i];
      if (!was || anyCut(p) || p.none) return;
      Object.assign(p, {
        top: was.top || 0, bottom: was.bottom || 1, none: !!was.none, fromLast: true,
        gaps: (was.gaps || []).map((g) => ({ ...g })), bars: (was.bars || []).map((b) => ({ ...b })),
      });
      used = true;
    });
  }
  return used;
}

export function invoice(ctx, way = INVOICE) {
  const root = h('div');
  const config = store.syncConfig();
  if (!config) {
    root.append(back('Back', way.home), h('h1', null, way.title),
      h('div', { class: 'panel' },
        h('div', { class: 'kicker' }, 'Connect this device first'),
        h('p', { class: 'note' }, way.connect),
        h('div', { class: 'actions' }, h('a', { class: 'btn main', href: '#/settings' }, 'Open Settings'))));
    return root;
  }
  if (!readerReady()) {
    root.append(back('Back', way.home), h('h1', null, way.title),
      h('div', { class: 'panel' },
        h('div', { class: 'kicker' }, 'Set up the reader first'),
        h('p', { class: 'note' }, way.setup),
        h('div', { class: 'actions' }, h('a', { class: 'btn main', href: '#/reader' }, 'Show me the steps'))));
    return root;
  }
  if (!readerCovers()) {
    // A picture sent now would wait on GitHub with nothing to read it, so it is not taken.
    const starts = readerStarts();
    const mine = ctx.state.car.name;
    const steps = h('a', { class: 'btn main', href: '#/reader' }, starts === 'crooked' ? 'Show me how' : 'Show me the change');
    const look = h('button', { class: 'btn main', type: 'button', onclick: async () => { look.disabled = true; look.textContent = 'Checking…'; await syncNow(); ctx.redraw(); } }, 'Check now');
    const [title, words, action] = starts === 'crooked'
      ? ['The reader’s file needs fixing', 'The reader’s file in your private repository was changed in a way GitHub cannot read, so no picture is being read, for any car. Settings, Reading invoices shows how to put it right. Until then, type it in.', steps]
      : starts === 'first'
        ? ['One change on GitHub first', `The reader was set up when the app held one car, so it only starts for pictures of ${store.stateOf(store.FIRST).car.name}. One change to its file, done once, lets it read for ${mine} and every other car. Until then, type it in.`, steps]
        : ['Not checked yet', `The app has not yet looked at whether the reader starts for pictures of ${mine}. It finds out when it next syncs.`, look];
    root.append(back('Back', way.home), h('h1', null, way.title),
      h('div', { class: starts === 'crooked' ? 'panel due' : 'panel' },
        h('div', { class: 'kicker' }, title),
        h('p', { class: 'note' }, words),
        h('div', { class: 'actions' }, action)));
    return root;
  }
  if (!work || work.way !== way.key) work = { way: way.key, pages: [], at: 0, step: 'pick', shop: '', kind: 'photo' };
  if (!work.pages.length) work.step = 'pick';
  work.at = Math.min(work.at, Math.max(0, work.pages.length - 1));

  const go = (step, at = work.at) => { work.step = step; work.at = at; paint(); window.scrollTo(0, 0); };
  const paint = () => root.replaceChildren(...[work.step === 'cut' ? cut() : work.step === 'look' ? look() : pick()].flat(Infinity).filter(Boolean));
  const startOver = () => { work = null; ctx.go(way.home); };

  // --- 1. choose the file
  function pick() {
    const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
    const busy = h('p', { class: 'note', role: 'status', hidden: true }, 'Opening…');
    const input = h('input', { type: 'file', accept: 'application/pdf,image/*', multiple: true, onchange: async () => {
      const files = [...input.files];
      if (!files.length) return;
      busy.hidden = false;
      problem.hidden = true;
      try {
        const first = work.pages.length;
        const { pages, skipped } = await pagesFrom(files, first);
        if (!pages.length) throw new Error('No pages');
        if (!first) work.kind = files.some(isPdf) ? 'pdf' : 'photo';
        for (const canvas of pages) work.pages.push(newPage(canvas));
        useRemembered();
        if (skipped) ctx.toast(`Only ${MAX_PAGES} pages can be sent at once.`);
        go('cut', first);
      } catch (err) {
        console.warn('The file could not be opened:', err);
        busy.hidden = true;
        problem.textContent = err instanceof NoReader
          ? 'The part of the app that opens PDFs could not be fetched. Check your connection and try again, or use pictures of the pages instead.'
          : 'That file could not be opened. Choose a PDF, or a picture such as a photo or a screenshot.';
        problem.hidden = false;
      }
    } });
    const some = work.pages.length;
    return [
      some ? h('button', { class: 'back', type: 'button', onclick: () => go('cut', some - 1) }, icon('back'), 'Back') : back('Back', way.home),
      h('h1', null, some ? way.another : way.title),
      h('p', { class: 'sub' }, some
        ? `${pagesText(some)} so far. Choose the next one.`
        : way.intro),
      h('label', { class: 'pick' }, input, h('b', null, way.choose), h('span', null, way.from)),
      busy, problem,
    ];
  }

  // --- 2. cut one page
  function cut() {
    const p = work.pages[work.at];
    const n = work.pages.length;
    const last = work.at === n - 1;
    const SMALLEST = 0.008;       // the least a cut-out part can be, as a share of the page
    let mode = 'cut';

    const slider = (label, cls, text) => h('div', { class: 'cutline ' + cls, role: 'slider', tabindex: '0', 'aria-label': label, 'aria-valuemin': '0', 'aria-valuemax': '100' }, text ? h('span', null, text) : null);
    const shadeTop = h('div', { class: 'off top' });
    const shadeBottom = h('div', { class: 'off' });
    const lineTop = slider('Where the top is cut off', '', 'Cut above here');
    const lineBottom = slider('Where the bottom is cut off', 'low', 'Cut below here');
    const between = h('div');       // the parts cut out in between: a shade, two lines and a button each
    const covers = h('div');
    const box = h('div', { class: 'page' }, p.canvas, shadeTop, shadeBottom, between, covers, lineTop, lineBottom);
    const edges = h('div');
    const none = h('input', { type: 'checkbox', checked: p.none, onchange: () => {
      if (none.checked) Object.assign(p, uncut(), { none: true });
      else p.none = false;
      build();
    } });
    const next = button(last ? 'Look it over' : 'Next page', () => (last ? go('look') : go('cut', work.at + 1)), 'btn main');
    const hint = h('p', { class: 'note' });
    let parts = [];                 // what `between` holds, one per cut-out part

    const share = (e, axis) => {
      const r = box.getBoundingClientRect();
      return clamp(axis === 'x' ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height);
    };
    const touched = () => { p.none = false; p.fromLast = false; };
    const snap = (y) => (y < 0.004 ? 0 : y > 0.996 ? 1 : y);
    const setTop = (y) => { p.top = snap(Math.min(clamp(y), p.bottom - 0.05)); touched(); };
    const setBottom = (y) => { p.bottom = snap(Math.max(clamp(y), p.top + 0.05)); touched(); };

    // One strip of the kept picture, enlarged, as two pictures: its left half and its right half, so
    // the whole width can be checked on a phone without scrolling sideways. `rows` are [from, to] in
    // dots of the page; where there are two, a part was cut out between them.
    function strip(rows) {
      const src = p.canvas;
      const half = Math.ceil(src.width / 2);
      const tall = rows.reduce((a, [s, e]) => a + (e - s), 0) + JOIN * (rows.length - 1);
      return [0, src.width - half].map((x) => {
        const out = document.createElement('canvas');
        out.width = half;
        out.height = Math.max(1, tall);
        const c = out.getContext('2d');
        c.fillStyle = '#ffffff';
        c.fillRect(0, 0, out.width, out.height);
        let y = 0;
        rows.forEach(([s, e], i) => {
          if (i) { drawJoin(c, 0, y, half); y += JOIN; }
          drawPart(c, src, p.bars, { x, y: s, w: half, h: e - s }, 0, y);
          y += e - s;
        });
        return out;
      });
    }

    // The kept picture around each cut, so the edge of every cut can be checked up close.
    function drawEdges() {
      const H = p.canvas.height;
      const kept = keptParts(p).map(([s, e]) => [Math.round(s * H), Math.round(e * H)]).filter(([s, e]) => e > s);
      const reach = Math.round(H * 0.035);
      const views = [];
      if (!kept.length) {
        edges.replaceChildren(h('p', { class: 'problem' }, 'Nothing is left of this page. Move a line, or remove a cut.'));
        return;
      }
      const first = kept[0];
      const end = kept[kept.length - 1];
      if (first[0] > 0) views.push(['The top of what is kept', [[first[0], Math.min(first[1], first[0] + 2 * reach)]]]);
      for (let i = 1; i < kept.length; i += 1) {
        views.push([kept.length > 2 ? `Join ${i}: where a part was cut out` : 'Where a part was cut out',
          [[Math.max(kept[i - 1][0], kept[i - 1][1] - reach), kept[i - 1][1]], [kept[i][0], Math.min(kept[i][1], kept[i][0] + reach)]]]);
      }
      if (end[1] < H) views.push(['The bottom of what is kept', [[Math.max(end[0], end[1] - 2 * reach), end[1]]]]);
      edges.replaceChildren(...(views.length
        ? views.flatMap(([label, rows]) => {
          const [left, right] = strip(rows);
          return [h('p', { class: 'foot' }, label), h('div', { class: 'edge' }, left), h('div', { class: 'edge half' }, right)];
        })
        : [h('p', { class: 'foot' }, 'Nothing is cut yet.')]));
    }

    const coverBox = (b, cls = 'cover') => {
      const el = h('button', { class: cls, type: 'button', 'aria-label': 'A covered spot. Press to remove it.' });
      Object.assign(el.style, { left: pct(b.x), top: pct(b.y), width: pct(b.w), height: pct(b.h) });
      return el;
    };

    // Moves what is already on the page. Safe to call while a line is being dragged.
    function place() {
      shadeTop.style.height = pct(p.top);
      shadeBottom.style.top = pct(p.bottom);
      shadeBottom.style.height = pct(1 - p.bottom);
      lineTop.style.top = pct(p.top);
      lineBottom.style.top = pct(p.bottom);
      lineTop.setAttribute('aria-valuenow', String(Math.round(p.top * 100)));
      lineBottom.setAttribute('aria-valuenow', String(Math.round(p.bottom * 100)));
      // Each label sits on the side that is cut away, unless the line is at the very edge of the page.
      lineTop.classList.toggle('in', p.top < 0.06);
      lineBottom.classList.toggle('in', p.bottom > 0.94);
      parts.forEach(({ gap, shade, from, to, remove }) => {
        shade.style.top = pct(gap.from);
        shade.style.height = pct(gap.to - gap.from);
        from.style.top = pct(gap.from);
        to.style.top = pct(gap.to);
        remove.style.top = pct((gap.from + gap.to) / 2);
        from.setAttribute('aria-valuenow', String(Math.round(gap.from * 100)));
        to.setAttribute('aria-valuenow', String(Math.round(gap.to * 100)));
      });
      const ready = anyCut(p) || p.none;
      none.checked = p.none;
      next.disabled = !ready || !keptParts(p).length;
      hint.textContent = ready ? '' : 'Cut or cover something, or say there is nothing to cut on this page, to go on.';
      hint.hidden = !hint.textContent;
    }

    // Everything on the page, made again. Not while a line is being dragged: it would let go of it.
    function build() {
      parts = p.gaps.map((gap, i) => {
        const part = {
          gap,
          shade: h('div', { class: 'off' }),
          from: slider(`Where cut-out part ${i + 1} starts`, 'knob edge-a'),
          to: slider(`Where cut-out part ${i + 1} ends`, 'knob edge-b'),
          remove: h('button', { class: 'gap-x', type: 'button', onclick: () => { p.gaps.splice(p.gaps.indexOf(gap), 1); build(); } }, 'Remove this cut'),
        };
        dragLine(part.from, (y) => { gap.from = Math.min(clamp(y), gap.to - SMALLEST); touched(); }, () => gap.from);
        dragLine(part.to, (y) => { gap.to = Math.max(clamp(y), gap.from + SMALLEST); touched(); }, () => gap.to);
        return part;
      });
      between.replaceChildren(...parts.flatMap((x) => [x.shade, x.from, x.to, x.remove]));
      covers.replaceChildren(...p.bars.map((b) => {
        const el = coverBox(b);
        el.addEventListener('click', () => { p.bars.splice(p.bars.indexOf(b), 1); build(); });
        return el;
      }));
      place();
      drawEdges();
    }

    function dragLine(el, set, get) {
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        el.setPointerCapture(e.pointerId);
        const move = (ev) => { set(share(ev, 'y')); place(); };
        const stop = () => { el.removeEventListener('pointermove', move); place(); drawEdges(); };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', stop, { once: true });
        el.addEventListener('pointercancel', stop, { once: true });
      });
      el.addEventListener('keydown', (e) => {
        const step = (e.shiftKey ? 0.02 : 0.004) * (e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0);
        if (!step) return;
        e.preventDefault();
        set(get() + step);
        place();
        drawEdges();
      });
    }
    dragLine(lineTop, setTop, () => p.top);
    dragLine(lineBottom, setBottom, () => p.bottom);

    // Covering a spot: drag a box across it.
    box.addEventListener('pointerdown', (e) => {
      if (mode !== 'cover' || e.target.closest('.cover, .cutline, .gap-x')) return;
      e.preventDefault();
      box.setPointerCapture(e.pointerId);
      const x0 = share(e, 'x');
      const y0 = share(e, 'y');
      let rect = null;
      let ghost = null;
      const move = (ev) => {
        const x1 = share(ev, 'x');
        const y1 = share(ev, 'y');
        rect = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
        if (ghost) ghost.remove();
        ghost = coverBox(rect, 'cover ghost');
        covers.append(ghost);
      };
      const stop = () => {
        box.removeEventListener('pointermove', move);
        if (rect && rect.w > 0.01 && rect.h > 0.004) { p.bars.push(rect); touched(); }
        build();
      };
      box.addEventListener('pointermove', move);
      box.addEventListener('pointerup', stop, { once: true });
      box.addEventListener('pointercancel', stop, { once: true });
    });

    const modeHint = h('p', { class: 'note' });
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'What dragging does' });
    const setMode = (m) => {
      mode = m;
      box.classList.toggle('covering', m === 'cover');
      seg.replaceChildren(
        h('button', { type: 'button', 'aria-pressed': String(m === 'cut'), onclick: () => setMode('cut') }, 'Move the cuts'),
        h('button', { type: 'button', 'aria-pressed': String(m === 'cover'), onclick: () => setMode('cover') }, 'Cover a spot'));
      modeHint.textContent = m === 'cut'
        ? 'Everything shaded is removed. Drag the top line down to cut off the top, the bottom line up to cut off the bottom. Press Cut out a part for anything in between, then drag its two lines around it. Do that as many times as you need.'
        : 'Drag across anything personal that is still showing. Tap a cover to take it off.';
    };

    // A new cut-out part goes in the middle of what is on screen, so it is there to be dragged.
    const bar = h('div', { class: 'cutbar' });
    const addPart = () => {
      const r = box.getBoundingClientRect();
      const seenFrom = Math.max(r.top, bar.getBoundingClientRect().bottom);
      const seenTo = Math.max(seenFrom, Math.min(r.bottom, window.innerHeight - 100));
      const half = Math.max(0.02, 24 / r.height);
      const middle = Math.min(1 - half, Math.max(half, ((seenFrom + seenTo) / 2 - r.top) / r.height));
      p.gaps.push({ from: middle - half, to: middle + half });
      touched();
      setMode('cut');
      build();
    };
    bar.append(seg, h('button', { class: 'btn', type: 'button', onclick: addPart }, 'Cut out a part'));
    setMode('cut');

    const shops = [...new Set(ctx.state.visits.map((v) => v.shop).filter(Boolean))].sort();
    const where = way.where && work.at === 0 ? [
      h('label', { class: 'field' }, h('span', null, 'Where ', h('em', null, 'optional')),
        h('input', { type: 'text', autocomplete: 'off', list: 'cut-shops', value: work.shop, onchange: (e) => {
          work.shop = e.target.value;
          if (useRemembered()) { ctx.toast('The cuts from last time are filled in.'); paint(); }
        } })),
      h('datalist', { id: 'cut-shops' }, shops.map((s) => h('option', { value: s }))),
    ] : null;

    build();
    return [
      h('button', { class: 'back', type: 'button', onclick: () => (work.at ? go('cut', work.at - 1) : startOver()) }, icon('back'), work.at ? 'Previous page' : 'Cancel'),
      h('h1', null, n > 1 ? `Page ${work.at + 1} of ${n}` : 'Cut out what is personal'),
      where,
      p.fromLast ? h('p', { class: 'foot' }, 'The cuts from last time are filled in. Check that they still fit this page.') : null,
      bar, modeHint, box,
      h('label', { class: 'check' }, none, 'There is nothing to cut on this page'),
      h('h2', { class: 'label' }, 'Around each cut, enlarged'),
      h('p', { class: 'foot first' }, 'Each one is shown as its left half, then its right half. The grey line is where a part was cut out. ' + way.personal),
      edges,
      h('div', { class: 'actions' },
        button('Turn it', () => { p.canvas = turned(p.canvas); Object.assign(p, uncut()); paint(); }),
        button('Remove this page', () => { work.pages.splice(work.at, 1); if (!work.pages.length) work.step = 'pick'; work.at = Math.max(0, work.at - 1); paint(); }),
        last && n < MAX_PAGES ? button(way.another, () => go('pick')) : null),
      hint,
      h('div', { class: 'actions' }, next),
    ];
  }

  // --- 3. look over what is left, then send it
  function look() {
    const cuts = work.pages.map((p) => cutPicture(p.canvas, p));
    const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
    let agreed = null;
    const sendButton = button('Send to be read', async () => {
      // Something typed on this step that cannot be right, or that is worth a second look.
      const c = way.check ? way.check() : null;
      if (c && (c.stop || agreed !== c.key)) {
        agreed = c.stop ? null : c.key;
        problem.textContent = c.stop || c.ask;
        problem.hidden = false;
        sendButton.textContent = c.stop ? 'Send to be read' : 'Send it anyway';
        return;
      }
      sendButton.disabled = true;
      sendButton.textContent = 'Sending…';
      try {
        const pictures = [];
        for (const c of cuts) pictures.push(await toBase64(c));
        if (pictures.reduce((a, s) => a + s.length, 0) > 16e6) throw new Error('These pictures are too large to send together. Send fewer pages at a time.');
        remember();
        const went = await way.send(pictures, work);
        work = null;
        ctx.toast(went ? way.sent : 'Kept on this device. It is sent as soon as there is a connection.');
        ctx.go(way.home, { replace: true });
      } catch (err) {
        sendButton.disabled = false;
        sendButton.textContent = 'Send to be read';
        problem.textContent = (err && err.message) || 'It could not be sent.';
        problem.hidden = false;
      }
    }, 'btn main');
    return [
      h('button', { class: 'back', type: 'button', onclick: () => go('cut', work.pages.length - 1) }, icon('back'), 'Back to the cut'),
      h('h1', null, 'Look it over'),
      h('p', { class: 'sub' }, cuts.length === 1 ? 'This picture is everything that leaves this device.' : `These ${cuts.length} pictures are everything that leaves this device.`),
      cuts.map((c, i) => [cuts.length > 1 ? h('h2', { class: 'label' }, `Page ${i + 1}`) : null, h('div', { class: 'kept' }, c)]),
      way.before ? way.before() : null,
      h('p', { class: 'foot' }, 'It goes to your private repository on GitHub, and from there to Google’s Gemini service, which reads it. On Google’s free tier, what is sent may be used to improve its products and may be seen by its reviewers.'),
      problem,
      h('div', { class: 'actions' }, button('Start over', startOver), sendButton),
    ];
  }

  paint();
  return root;
}

// ---------- the pictures kept with a visit ----------

function viewer(urls, start, what) {
  let at = start;
  const img = h('img', { alt: '' });
  const count = h('span', { class: 'note' });
  const set = (i) => {
    at = (i + urls.length) % urls.length;
    img.src = urls[at];
    img.alt = `${what}, page ${at + 1}`;
    img.classList.remove('zoomed');
    count.textContent = urls.length > 1 ? `Page ${at + 1} of ${urls.length}` : '';
  };
  img.addEventListener('click', () => img.classList.toggle('zoomed'));
  const dlg = h('dialog', { class: 'sheet viewer', 'aria-label': 'The ' + what.toLowerCase() },
    h('div', { class: 'viewer-pic' }, img),
    h('div', { class: 'actions' },
      urls.length > 1 ? button('Previous', () => set(at - 1)) : null,
      urls.length > 1 ? button('Next', () => set(at + 1)) : null,
      button('Close', () => dlg.close(), 'btn main')),
    h('p', { class: 'foot' }, count, ' Tap the picture to enlarge it.'));
  set(start);
  show(dlg);
}

/**
 * Small pictures of a visit's invoice, or of a fill-up's receipt (`what` is then 'Receipt', and `v`
 * is { id, pictures: how many }). Tapping one opens it large.
 */
export function pictureStrip(ctx, v, what = 'Invoice') {
  const n = v.pictures || 0;
  if (!n) return null;
  const these = what === 'Invoice' ? 'The pictures of this invoice are' : 'The picture of this receipt is';
  const strip = h('div', { class: 'thumbs' });
  const note = h('p', { class: 'note', hidden: true });
  const urls = [];
  for (let i = 1; i <= n; i += 1) {
    const img = h('img', { alt: `${what}, page ${i}` });
    const thumb = h('button', { class: 'thumb', type: 'button', disabled: true, 'aria-label': `${what}, page ${i}`, onclick: () => viewer(urls.filter(Boolean), urls.filter(Boolean).indexOf(urls[i - 1]), what) }, img);
    strip.append(thumb);
    loadPicture(keptPicture(v.id, i)).then((url) => {
      if (url) { img.src = url; urls[i - 1] = url; thumb.disabled = false; return; }
      thumb.hidden = true;
      note.textContent = store.syncConfig()
        ? these + ' in your private repository and could not be fetched just now.'
        : these + ' in your private repository. Connect this device to see them.';
      note.hidden = false;
    });
  }
  return h('div', { class: 'pictures' }, strip, note);
}

// ---------- checking what the reader made of it ----------

const inPlaceOf = new Map();      // reading id → the logged visit it takes the place of, '' for none, '?' for not said yet

export function check(ctx, id) {
  const v = ctx.state.toCheck.find((x) => x.id === id);
  if (!v) return h('div', null, back('Back', '#/add'), h('div', { class: 'empty' }, h('b', null, 'Nothing to check here'), 'It may have been kept or thrown away already.'));
  const said = v.reading || {};

  // A visit may already be in the log without its cost: typed in, or brought over from a sheet,
  // before the receipt was read. Keeping the reading then takes that visit's place.
  const logged = alreadyLogged(v, ctx.state.visits);
  if (!inPlaceOf.has(id)) inPlaceOf.set(id, logged.likely ? logged.likely.id : logged.ask ? '?' : '');
  const chosen = () => logged.near.find((x) => x.id === inPlaceOf.get(id)) || null;
  const first = chosen();
  const undated = said.date === 'sent';
  const start = first ? {
    ...v,
    date: undated ? first.date : v.date,
    miles: v.miles != null ? v.miles : first.miles,
    shop: v.shop || first.shop || '',
    note: v.note || first.note || '',
  } : v;

  const remarks = [];
  if (undated) {
    remarks.push(first
      ? `No date could be read from the page, so the date of the visit already in your log (${D.mdy(first.date)}) is filled in.`
      : 'No date could be read from the page, so the day it was sent is filled in. Change it to the day of the visit.');
  }
  if (v.miles == null) {
    remarks.push(first && first.miles != null
      ? `No mileage could be read, so the mileage of the visit already in your log (${n0(first.miles)}) is filled in.`
      : 'No mileage could be read. Type it in if you know it.');
  }
  remarks.push(...(said.checks || []));
  if ((said.unsure || []).length) remarks.push('The reader was not sure about: ' + said.unsure.join('; ') + '.');

  const discard = async () => {
    const yes = await confirmSheet({ title: 'Throw this reading away?', text: 'The reading and its pictures are removed. This cannot be undone.', yes: 'Throw away', danger: true });
    if (!yes) return;
    await ctx.apply((s) => removeVisit(s, id, ctx.now()));
    ctx.toast('Thrown away.');
    ctx.go('#/add', { replace: true });
  };
  const hold = {};
  const about = (x) => [D.recorded(x.date, x.approx), x.shop, jobNames(x), x.costPending ? 'cost to add' : C.visitTotal(x) ? C.money(C.visitTotal(x)) : 'no cost'].filter(Boolean).join(' · ');
  const effect = h('div', { role: 'status' });
  const tell = () => {
    const c = chosen();
    const said = inPlaceOf.get(id);
    effect.replaceChildren(...(c ? [
      h('p', { class: 'note' }, 'In your log: ', h('b', null, about(c))),
      h('p', { class: 'note' }, 'Keeping this reading puts it in place of that visit, so the work is listed once. The older entry is removed.'
        + (C.visitTotal(c) ? ' The costs and notes typed into it are replaced by the reading’s.' : '') + (c.pictures ? ' Its pictures are removed with it.' : '')),
      !undated && c.date !== v.date ? h('p', { class: 'note' }, `Its date in your log is ${D.mdy(c.date)}, and the reading says ${D.mdy(v.date)}. The date below is the reading’s: check which is right.`) : null,
    ] : said === '?' ? [
      h('p', { class: 'note' }, 'In your log already: ', h('b', null, logged.doubt.map(about).join('; '))),
      h('p', { class: 'note' }, 'If this is the same visit, choose Yes, so the work is not listed twice. If it is something else, choose No.'),
    ] : [h('p', { class: 'note' }, 'Keeping this reading adds it as a new visit. The ones already in your log stay as they are.')]).filter(Boolean));
  };
  const pick = h('select', { onchange: () => {
    inPlaceOf.set(id, pick.value);
    const c = chosen();
    if (c) hold.fill({ date: undated ? c.date : null, miles: c.miles, shop: c.shop, note: c.note });
    tell();
  } },
  logged.ask ? h('option', { value: '?' }, 'Choose one') : null,
  h('option', { value: '' }, 'No, this is a new visit'),
  logged.near.map((x) => h('option', { value: x.id }, ['Yes: ' + D.recorded(x.date, x.approx), jobNames(x)].filter(Boolean).join(' · '))));
  pick.value = inPlaceOf.get(id);
  tell();
  const same = logged.near.length ? h('div', { class: first || logged.ask ? 'panel soon' : 'panel' },
    h('div', { class: 'kicker' }, first ? 'This looks like a visit already in your log' : logged.ask ? 'This may be a visit already in your log' : 'Is this visit already in your log?'),
    h('label', { class: 'field' }, h('span', null, 'Already logged?'), pick),
    effect) : null;

  const top = [
    pictureStrip(ctx, v),
    same,
    remarks.length
      ? h('div', { class: 'panel soon' }, h('div', { class: 'kicker' }, 'Look at these first'), h('ul', { class: 'remarks' }, remarks.map((t) => h('li', null, t))))
      : h('div', { class: 'panel' }, h('div', { class: 'kicker' }, 'The sums agree'), h('p', { class: 'note' }, 'Every line adds up to the total printed on the invoice. Check the date, the mileage and the items against the picture.')),
  ];
  return edit(ctx, id, {
    visit: start, title: 'Check the reading', leave: '#/add', save: 'Keep this visit', top, hold,
    saved: () => (chosen() ? 'Kept, in place of the one that was there.' : 'Kept.'),
    skip: () => (chosen() || {}).id,
    refuse: () => (inPlaceOf.get(id) === '?' ? 'First say, in the box at the top, whether this is a visit already in your log.' : ''),
    apply: (s, input, now) => saveInPlaceOf(s, input, (chosen() || {}).id, now),
    extra: h('div', { class: 'actions' }, h('button', { class: 'btn quiet danger', type: 'button', onclick: discard }, 'Throw this reading away')),
  });
}

// ---------- setting the reader up, once ----------

export function readerSetup(ctx) {
  const config = store.syncConfig();
  const head = [back('Settings', '#/settings'), h('h1', null, 'Reading invoices')];
  const sent = h('div', { class: 'panel' },
    h('div', { class: 'kicker' }, 'What is sent, and where'),
    h('p', { class: 'note' }, 'Only the picture you have cut leaves your device. It goes to your private repository, where a small program run by GitHub sends it to Google’s Gemini service to be read. On Google’s free tier, what is sent may be used to improve its products and may be seen by its reviewers. So cut off or cover anything personal before you send.'));
  if (!config) {
    return h('div', null, head, sent,
      h('div', { class: 'panel' },
        h('div', { class: 'kicker' }, 'Connect this device first'),
        h('p', { class: 'note' }, 'The steps are filled in with your own repository once this device is connected under Sync.'),
        h('div', { class: 'actions' }, h('a', { class: 'btn main', href: '#/settings' }, 'Open Settings'))));
  }
  const app = appName(location.hostname, location.pathname);
  const links = setupLinks(config, app);
  const file = workflowText(app);
  const out = (href, label) => h('a', { class: 'btn', href, target: '_blank', rel: 'noopener noreferrer' }, label);
  const copy = (text, label) => button(label, async () => {
    try { await navigator.clipboard.writeText(text); ctx.toast('Copied.'); } catch { ctx.toast('It could not be copied. Select the text and copy it by hand.'); }
  });
  // The file as it was for one car reads for the first car only. One more line makes it read for
  // every car; added out of line, it stops the reader altogether. Either is put right the same way.
  const starts = readerReady() ? readerStarts() : 'unknown';
  const firstName = store.stateOf(store.FIRST).car.name;
  const several = ctx.cars.length > 1;
  const change = starts !== 'first' && starts !== 'crooked' ? null : h('div', { class: starts === 'crooked' ? 'panel due' : 'panel soon' },
    h('div', { class: 'kicker' }, starts === 'crooked' ? 'The reader’s file needs fixing' : 'One change, for more than one car'),
    h('p', { class: 'note' }, starts === 'crooked'
      ? 'The line for your other cars is in the reader’s file, but it does not start in the same column as the line above it. GitHub cannot read a file like that, so no picture is being read, for any car. Replacing the file’s text puts it right.'
      : `The reader’s file in your private repository was added when the app held one car. It reads for ${firstName} ${several ? 'only' : 'as it always has'}. With its text replaced once, it reads for ${several ? 'every car' : 'any car you add as well'}.`),
    h('p', { class: 'note' }, '1. Press Copy the file’s text.'),
    h('p', { class: 'note' }, '2. Press Open the file to edit. GitHub shows the file’s text in a large box.'),
    h('p', { class: 'note' }, '3. Select everything in that box and paste over it.'),
    h('p', { class: 'note' }, '4. Choose Commit changes, then Commit changes again in the box that appears.'),
    h('p', { class: 'note' }, '5. Come back here and press Check again, at the bottom of this screen.'),
    h('div', { class: 'actions' }, copy(file, 'Copy the file’s text'), out(links.edit, 'Open the file to edit'), copy(links.edit, 'Copy the link')),
    h('p', { class: 'foot' }, 'By hand: open the repository on GitHub, open the folder .github, then workflows, then read-invoice.yml, and press the pencil. The new text differs from the old by one line, ', h('b', null, `- '${FOLDERS_PATH}'`), ', right under ', h('b', null, `- '${FIRST_PATH}'`), ' and starting in the same column.'));

  // The answer is given here, beside the button, because the panel at the top is a long way up.
  const looked = justLooked;
  justLooked = null;
  const now = looked ? 'Looked just now: the' : 'The';
  const answer = looked && !looked.ok
    ? ['Could not check', (looked.message || 'GitHub could not be reached.') + ' Nothing has changed.']
    : !readerReady()
      ? ['Not set up yet', (looked ? 'Looked just now: there' : 'There') + ' is no file named ' + READER_FILE + ' in your private repository. If you have added it, check its name and its folder against step 3.']
      : starts === 'crooked'
        ? ['Needs fixing', `${now} reader’s file is in your private repository, but GitHub cannot read it as it is. The top of this screen shows how to put it right.`]
        : starts === 'first'
          ? [`Ready for ${firstName}`, `${now} reader’s file is in your private repository as it was for one car. The top of this screen shows the one change that makes it read for every car.`]
          : starts === 'every'
            ? ['Ready', `${now} reader’s file is in your private repository, and it starts for every car. Use the + button and choose Read an invoice.`]
            : ['Ready', 'The reader’s file is in your private repository. Use the + button and choose Read an invoice.'];
  const checking = h('div', { role: 'status' }, h('div', { class: 'kicker' }, answer[0]), h('p', { class: 'note' }, answer[1]));
  const again = button('Check again', async () => {
    checking.replaceChildren(h('p', { class: 'note' }, 'Checking…'));
    const ok = await syncNow();
    justLooked = { ok, message: ok ? '' : status.message };
    ctx.redraw();
  }, 'btn main');

  return h('div', null, head,
    change,
    starts === 'crooked' ? null : readerReady()
      ? h('div', { class: 'panel' }, h('div', { class: 'kicker' }, starts === 'first' ? `Ready for ${firstName}` : 'Ready'), h('p', { class: 'note' }, 'The reader is set up in your private repository. Use the + button and choose Read an invoice. The steps below are only needed again if something is changed there.'))
      : h('p', { class: 'sub' }, 'Three things, done once. After that every device that syncs can send invoices.'),
    sent,
    h('div', { class: 'panel soon' },
      h('div', { class: 'kicker' }, 'If GitHub says “Page not found”'),
      h('p', { class: 'note' }, 'The two GitHub pages below open only in a browser that is signed in to GitHub as the owner of your private repository. To anyone else GitHub shows “Page not found”, as if the repository were not there. An app on the Home Screen opens links in a browser of its own, which may not be signed in. If that happens, press Copy the link and paste it into the browser where you use GitHub, or follow the By hand steps.')),
    h('h2', { class: 'label' }, '1. A key from Google'),
    h('div', { class: 'panel' },
      h('p', { class: 'note' }, 'The reader needs a free key for Google’s AI service. If you already made one for another app, you can use the same one. Otherwise open the page below, sign in, and choose Create API key.'),
      h('div', { class: 'actions' }, out(KEY_PAGE, 'Open Google AI Studio'))),
    h('h2', { class: 'label' }, '2. Save the key in your private repository'),
    h('div', { class: 'panel' },
      h('p', { class: 'note' }, 'The repository keeps the key as a secret: once saved, nobody can read it back, not even you. Open the page below. For Name, type exactly ', h('b', null, SECRET_NAME), '. For Secret, paste the key. Then choose Add secret.'),
      h('div', { class: 'actions' }, out(links.secret, 'Open the new secret page'), copy(links.secret, 'Copy the link'), copy(SECRET_NAME, 'Copy the name')),
      h('p', { class: 'foot' }, 'By hand: open the repository on GitHub, then Settings, Secrets and variables, Actions, New repository secret.')),
    h('h2', { class: 'label' }, '3. Add the file that starts the reader'),
    h('div', { class: 'panel' },
      h('p', { class: 'note' }, 'This small file tells GitHub to run the reader whenever an invoice arrives. Open the page below: the name and the text should already be filled in. Choose Commit changes, then Commit changes again in the box that appears.'),
      h('div', { class: 'actions' }, out(links.file, 'Open the new file page'), copy(links.file, 'Copy the link')),
      h('p', { class: 'foot' }, 'By hand: open the repository on GitHub, press Add file, then Create new file. Paste this as the name: ', h('b', null, READER_FILE), '. Paste the file’s text into the large box. Then Commit changes, twice.'),
      h('div', { class: 'actions' }, copy(READER_FILE, 'Copy the name'), copy(file, 'Copy the file’s text'))),
    h('h2', { class: 'label' }, 'Then'),
    h('div', { class: 'panel' }, checking, h('div', { class: 'actions' }, again)));
}
