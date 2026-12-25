// Reading an invoice: choose a PDF or pictures, cut off the part that names the customer, look over
// what is left, send it to the reader, and check what comes back.
//
// The whole page is only ever held in this screen's memory. What is stored, sent and kept is the
// cut picture.

import { h, icon } from './h.js';
import * as C from '../costs.js';
import * as store from '../store.js';
import { newId, removeVisit } from '../ops.js';
import { itemName } from '../items.js';
import { keptPicture, MAX_PAGES } from '../sync/files.js';
import { pagesFrom, turned, cutPicture, toBase64, isPdf, NoReader } from '../pages.js';
import { status, syncNow, invoicesNow, readerReady, sendInvoice, askAbout, loadPicture, ago } from '../sync/auto.js';
import { KEY_PAGE, SECRET_NAME, READER_FILE, appName, workflowText, setupLinks } from '../reader-setup.js';
import { back } from './parts.js';
import { show, confirmSheet } from './sheets.js';
import { edit } from './edit.js';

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
  const discard = async () => {
    const yes = await confirmSheet({ title: 'Throw this invoice away?', text: 'Its pictures are removed from your private repository. This cannot be undone.', yes: 'Throw away', danger: true });
    if (yes) ask('discard', 'Thrown away.')();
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
  if (waiting.length) return h('a', { class: 'more', href: '#/add' }, waiting.length === 1 ? 'An invoice is being read…' : `${waiting.length} invoices are being read…`, icon('next'));
  return null;
}

// ---------- choose, cut, look over, send ----------

let work = null;     // the invoice being prepared: { pages: [{ canvas, top, bottom, bars, set, none }], at, step, shop, kind }
const newPage = (canvas) => ({ canvas, top: 0, bottom: 1, bars: [], set: false, none: false, fromLast: false });

// The cut for a shop is remembered on this device, as shares of the page, so the next invoice from
// the same shop starts with it in place.
const cutKey = () => (work.shop.trim().toLowerCase() || '?') + '|' + work.kind;
function remembered() {
  try { return JSON.parse(store.pref('cuts') || '{}') || {}; } catch { return {}; }
}
function remember() {
  const all = remembered();
  all[cutKey()] = work.pages.map((p) => ({ top: p.top, bottom: p.bottom, bars: p.bars, none: p.none }));
  store.setPref('cuts', JSON.stringify(all));
}
function useRemembered() {
  const last = remembered()[cutKey()];
  let used = false;
  if (Array.isArray(last)) {
    work.pages.forEach((p, i) => {
      const was = last[i];
      if (!was || p.set || p.none || p.bars.length) return;
      Object.assign(p, { top: was.top || 0, bottom: was.bottom || 1, bars: (was.bars || []).map((b) => ({ ...b })), none: !!was.none, set: !was.none, fromLast: true });
      used = true;
    });
  }
  return used;
}

export function invoice(ctx) {
  const root = h('div');
  const config = store.syncConfig();
  if (!config) {
    root.append(back('Back', '#/add'), h('h1', null, 'Read an invoice'),
      h('div', { class: 'panel' },
        h('div', { class: 'kicker' }, 'Connect this device first'),
        h('p', { class: 'note' }, 'The pictures of an invoice are kept only in your private repository, and that is also where they are read. Connect this device under Sync, then come back.'),
        h('div', { class: 'actions' }, h('a', { class: 'btn main', href: '#/settings' }, 'Open Settings'))));
    return root;
  }
  if (!readerReady()) {
    root.append(back('Back', '#/add'), h('h1', null, 'Read an invoice'),
      h('div', { class: 'panel' },
        h('div', { class: 'kicker' }, 'Set up the reader first'),
        h('p', { class: 'note' }, 'Reading an invoice needs three small things added to your private repository, once. It takes a few minutes.'),
        h('div', { class: 'actions' }, h('a', { class: 'btn main', href: '#/reader' }, 'Show me the steps'))));
    return root;
  }
  if (!work) work = { pages: [], at: 0, step: 'pick', shop: '', kind: 'photo' };
  if (!work.pages.length) work.step = 'pick';
  work.at = Math.min(work.at, Math.max(0, work.pages.length - 1));

  const go = (step, at = work.at) => { work.step = step; work.at = at; paint(); window.scrollTo(0, 0); };
  const paint = () => root.replaceChildren(...[work.step === 'cut' ? cut() : work.step === 'look' ? look() : pick()].flat(Infinity).filter(Boolean));
  const startOver = () => { work = null; ctx.go('#/add'); };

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
      some ? h('button', { class: 'back', type: 'button', onclick: () => go('cut', some - 1) }, icon('back'), 'Back') : back('Back', '#/add'),
      h('h1', null, some ? 'Add another page' : 'Read an invoice'),
      h('p', { class: 'sub' }, some
        ? `${pagesText(some)} so far. Choose the next page.`
        : 'Choose the shop’s PDF, or take a picture of each page. Next you cut off the part that names the customer, and only what is left is sent.'),
      h('label', { class: 'pick' }, input, h('b', null, 'Choose a PDF or pictures'), h('span', null, 'From your files, your photos or the camera')),
      busy, problem,
    ];
  }

  // --- 2. cut one page
  function cut() {
    const p = work.pages[work.at];
    const n = work.pages.length;
    const last = work.at === n - 1;
    let mode = 'cut';

    const shadeTop = h('div', { class: 'off top' });
    const shadeBottom = h('div', { class: 'off' });
    const lineTop = h('div', { class: 'cutline', role: 'slider', tabindex: '0', 'aria-label': 'Where the top is cut off', 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('span', null, 'Cut above here'));
    const lineBottom = h('div', { class: 'cutline low', role: 'slider', tabindex: '0', 'aria-label': 'Where the bottom is cut off', 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('span', null, 'Cut below here'));
    const covers = h('div');
    const box = h('div', { class: 'page' }, p.canvas, shadeTop, shadeBottom, covers, lineTop, lineBottom);
    const edge = h('canvas');
    const none = h('input', { type: 'checkbox', checked: p.none, onchange: () => { p.none = none.checked; if (p.none) { p.top = 0; p.set = false; } place(); } });
    const next = button(last ? 'Look it over' : 'Next page', () => (last ? go('look') : go('cut', work.at + 1)), 'btn main');
    const hint = h('p', { class: 'note' });

    // The strip just under the cut, at twice the size: its left half, and under that its right half,
    // so the whole width can be checked on a phone without scrolling sideways.
    function drawEdge() {
      const src = p.canvas;
      const y = Math.round(src.height * p.top);
      const tall = Math.max(1, Math.min(Math.round(src.height * 0.07), Math.round(src.height * (p.bottom - p.top))));
      const strip = document.createElement('canvas');
      strip.width = src.width;
      strip.height = tall;
      const s = strip.getContext('2d');
      s.drawImage(src, 0, y, src.width, tall, 0, 0, src.width, tall);
      s.fillStyle = '#000000';
      for (const b of p.bars) s.fillRect(Math.floor(b.x * src.width), Math.floor(b.y * src.height) - y, Math.ceil(b.w * src.width), Math.ceil(b.h * src.height));
      const half = Math.ceil(src.width / 2);
      const gap = 6;
      edge.width = half;
      edge.height = tall * 2 + gap;
      const c = edge.getContext('2d');
      c.fillStyle = '#808080';
      c.fillRect(0, tall, half, gap);
      c.drawImage(strip, 0, 0, half, tall, 0, 0, half, tall);
      c.drawImage(strip, src.width - half, 0, half, tall, 0, tall + gap, half, tall);
    }
    const coverBox = (b, cls = 'cover') => {
      const el = h('button', { class: cls, type: 'button', 'aria-label': 'A covered spot. Press to remove it.' });
      Object.assign(el.style, { left: pct(b.x), top: pct(b.y), width: pct(b.w), height: pct(b.h) });
      return el;
    };
    function place() {
      shadeTop.style.height = pct(p.top);
      shadeBottom.style.top = pct(p.bottom);
      shadeBottom.style.height = pct(1 - p.bottom);
      lineTop.style.top = pct(p.top);
      lineBottom.style.top = pct(p.bottom);
      // Each label sits on the side that is cut away, unless the line is at the very edge of the page.
      lineTop.classList.toggle('in', p.top < 0.06);
      lineBottom.classList.toggle('in', p.bottom > 0.94);
      lineTop.setAttribute('aria-valuenow', String(Math.round(p.top * 100)));
      lineBottom.setAttribute('aria-valuenow', String(Math.round(p.bottom * 100)));
      covers.replaceChildren(...p.bars.map((b, i) => {
        const el = coverBox(b);
        el.addEventListener('click', () => { p.bars.splice(i, 1); place(); });
        return el;
      }));
      none.checked = p.none;
      next.disabled = !(p.set || p.none);
      hint.textContent = p.set || p.none ? '' : 'Move the top line, or say there is nothing to cut on this page, to go on.';
      hint.hidden = !hint.textContent;
      drawEdge();
    }

    const share = (e, axis) => {
      const r = box.getBoundingClientRect();
      return clamp(axis === 'x' ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height);
    };
    const setTop = (y) => { p.top = Math.min(clamp(y), p.bottom - 0.05); p.set = true; p.none = false; p.fromLast = false; };
    const setBottom = (y) => { p.bottom = Math.max(clamp(y), p.top + 0.05); };
    const dragLine = (el, set) => {
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        el.setPointerCapture(e.pointerId);
        const move = (ev) => { set(share(ev, 'y')); place(); };
        const stop = () => el.removeEventListener('pointermove', move);
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', stop, { once: true });
        el.addEventListener('pointercancel', stop, { once: true });
      });
      el.addEventListener('keydown', (e) => {
        const step = (e.shiftKey ? 0.02 : 0.004) * (e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0);
        if (!step) return;
        e.preventDefault();
        set((el === lineTop ? p.top : p.bottom) + step);
        place();
      });
    };
    dragLine(lineTop, setTop);
    dragLine(lineBottom, setBottom);

    // Covering a spot: drag a box across it.
    box.addEventListener('pointerdown', (e) => {
      if (mode !== 'cover' || e.target.closest('.cover, .cutline')) return;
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
        if (rect && rect.w > 0.01 && rect.h > 0.004) p.bars.push(rect);
        place();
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
        h('button', { type: 'button', 'aria-pressed': String(m === 'cut'), onclick: () => setMode('cut') }, 'Move the cut'),
        h('button', { type: 'button', 'aria-pressed': String(m === 'cover'), onclick: () => setMode('cover') }, 'Cover a spot'));
      modeHint.textContent = m === 'cut'
        ? 'Drag the top line to just below the part that names the customer and the car. Everything above it is removed.'
        : 'Drag across anything personal that is still showing. Tap a cover to take it off.';
    };
    setMode('cut');

    const shops = [...new Set(ctx.state.visits.map((v) => v.shop).filter(Boolean))].sort();
    const where = work.at === 0 ? [
      h('label', { class: 'field' }, h('span', null, 'Where ', h('em', null, 'optional')),
        h('input', { type: 'text', autocomplete: 'off', list: 'cut-shops', value: work.shop, onchange: (e) => {
          work.shop = e.target.value;
          if (useRemembered()) { ctx.toast('The cut from last time is filled in.'); paint(); }
        } })),
      h('datalist', { id: 'cut-shops' }, shops.map((s) => h('option', { value: s }))),
    ] : null;

    place();
    return [
      h('button', { class: 'back', type: 'button', onclick: () => (work.at ? go('cut', work.at - 1) : startOver()) }, icon('back'), work.at ? 'Previous page' : 'Cancel'),
      h('h1', null, n > 1 ? `Page ${work.at + 1} of ${n}` : 'Cut off the customer'),
      where,
      p.fromLast ? h('p', { class: 'foot' }, 'The cut from last time is filled in. Check that it still fits this page.') : null,
      seg, modeHint, box,
      h('label', { class: 'check' }, none, 'There is nothing to cut on this page'),
      h('h2', { class: 'label' }, 'Just under the cut, enlarged: left half, then right half'),
      h('div', { class: 'edge' }, edge),
      h('p', { class: 'foot' }, 'Nothing of the customer’s name, address, phone, email, plate or VIN should show here.'),
      h('div', { class: 'actions' },
        button('Turn it', () => { p.canvas = turned(p.canvas); Object.assign(p, { top: 0, bottom: 1, bars: [], set: false, none: false, fromLast: false }); paint(); }),
        button('Remove this page', () => { work.pages.splice(work.at, 1); if (!work.pages.length) work.step = 'pick'; work.at = Math.max(0, work.at - 1); paint(); }),
        last && n < MAX_PAGES ? button('Add another page', () => go('pick')) : null),
      hint,
      h('div', { class: 'actions' }, next),
    ];
  }

  // --- 3. look over what is left, then send it
  function look() {
    const cuts = work.pages.map((p) => cutPicture(p.canvas, p));
    const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
    const sendButton = button('Send to be read', async () => {
      sendButton.disabled = true;
      sendButton.textContent = 'Sending…';
      try {
        const pictures = [];
        for (const c of cuts) pictures.push(await toBase64(c));
        if (pictures.reduce((a, s) => a + s.length, 0) > 16e6) throw new Error('These pictures are too large to send together. Send fewer pages at a time.');
        remember();
        await sendInvoice({ id: newId('v'), shop: work.shop.trim(), pictures });
        work = null;
        ctx.toast('Sent. It usually takes about a minute to be read.');
        ctx.go('#/add', { replace: true });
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
      h('p', { class: 'foot' }, 'It goes to your private repository on GitHub, and from there to Google’s Gemini service, which reads it. On Google’s free tier, what is sent may be used to improve its products and may be seen by its reviewers.'),
      problem,
      h('div', { class: 'actions' }, button('Start over', startOver), sendButton),
    ];
  }

  paint();
  return root;
}

// ---------- the pictures kept with a visit ----------

function viewer(urls, start) {
  let at = start;
  const img = h('img', { alt: '' });
  const count = h('span', { class: 'note' });
  const set = (i) => {
    at = (i + urls.length) % urls.length;
    img.src = urls[at];
    img.alt = `Invoice, page ${at + 1}`;
    img.classList.remove('zoomed');
    count.textContent = urls.length > 1 ? `Page ${at + 1} of ${urls.length}` : '';
  };
  img.addEventListener('click', () => img.classList.toggle('zoomed'));
  const dlg = h('dialog', { class: 'sheet viewer', 'aria-label': 'The invoice' },
    h('div', { class: 'viewer-pic' }, img),
    h('div', { class: 'actions' },
      urls.length > 1 ? button('Previous', () => set(at - 1)) : null,
      urls.length > 1 ? button('Next', () => set(at + 1)) : null,
      button('Close', () => dlg.close(), 'btn main')),
    h('p', { class: 'foot' }, count, ' Tap the picture to enlarge it.'));
  set(start);
  show(dlg);
}

/** Small pictures of a visit's invoice. Tapping one opens it large. */
export function pictureStrip(ctx, v) {
  const n = v.pictures || 0;
  if (!n) return null;
  const strip = h('div', { class: 'thumbs' });
  const note = h('p', { class: 'note', hidden: true });
  const urls = [];
  for (let i = 1; i <= n; i += 1) {
    const img = h('img', { alt: `Invoice, page ${i}` });
    const thumb = h('button', { class: 'thumb', type: 'button', disabled: true, 'aria-label': `Invoice, page ${i}`, onclick: () => viewer(urls.filter(Boolean), urls.filter(Boolean).indexOf(urls[i - 1])) }, img);
    strip.append(thumb);
    loadPicture(keptPicture(v.id, i)).then((url) => {
      if (url) { img.src = url; urls[i - 1] = url; thumb.disabled = false; return; }
      thumb.hidden = true;
      note.textContent = store.syncConfig()
        ? 'The pictures of this invoice are in your private repository and could not be fetched just now.'
        : 'The pictures of this invoice are in your private repository. Connect this device to see them.';
      note.hidden = false;
    });
  }
  return h('div', { class: 'pictures' }, strip, note);
}

// ---------- checking what the reader made of it ----------

export function check(ctx, id) {
  const v = ctx.state.toCheck.find((x) => x.id === id);
  if (!v) return h('div', null, back('Back', '#/add'), h('div', { class: 'empty' }, h('b', null, 'Nothing to check here'), 'It may have been kept or thrown away already.'));
  const said = v.reading || {};
  const remarks = [];
  if (said.date === 'sent') remarks.push('No date could be read from the page, so the day it was sent is filled in. Change it to the day of the visit.');
  if (v.miles == null) remarks.push('No mileage could be read. Type it in if you know it.');
  remarks.push(...(said.checks || []));
  if ((said.unsure || []).length) remarks.push('The reader was not sure about: ' + said.unsure.join('; ') + '.');

  const discard = async () => {
    const yes = await confirmSheet({ title: 'Throw this reading away?', text: 'The reading and its pictures are removed. This cannot be undone.', yes: 'Throw away', danger: true });
    if (!yes) return;
    await ctx.apply((s) => removeVisit(s, id, ctx.now()));
    ctx.toast('Thrown away.');
    ctx.go('#/add', { replace: true });
  };
  const top = [
    pictureStrip(ctx, v),
    remarks.length
      ? h('div', { class: 'panel soon' }, h('div', { class: 'kicker' }, 'Look at these first'), h('ul', { class: 'remarks' }, remarks.map((t) => h('li', null, t))))
      : h('div', { class: 'panel' }, h('div', { class: 'kicker' }, 'The sums agree'), h('p', { class: 'note' }, 'Every line adds up to the total printed on the invoice. Check the date, the mileage and the items against the picture.')),
  ];
  return edit(ctx, id, {
    visit: v, title: 'Check the reading', leave: '#/add', save: 'Keep this visit', saved: 'Kept.', top,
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
  const checking = h('p', { class: 'note', role: 'status' }, readerReady() ? 'The reader is set up.' : 'Not set up yet: the file from step 3 is not in your private repository.');
  const again = button('Check again', async () => {
    checking.textContent = 'Checking…';
    await syncNow();
    ctx.redraw();
  }, 'btn main');

  return h('div', null, head,
    readerReady()
      ? h('div', { class: 'panel' }, h('div', { class: 'kicker' }, 'Ready'), h('p', { class: 'note' }, 'The reader is set up in your private repository. Use the + button and choose Read an invoice. The steps below are only needed again if something is changed there.'))
      : h('p', { class: 'sub' }, 'Three things, done once. After that every device that syncs can send invoices.'),
    sent,
    h('h2', { class: 'label' }, '1. A key from Google'),
    h('div', { class: 'panel' },
      h('p', { class: 'note' }, 'The reader needs a free key for Google’s AI service. If you already made one for another app, you can use the same one. Otherwise open the page below, sign in, and choose Create API key.'),
      h('div', { class: 'actions' }, out(KEY_PAGE, 'Open Google AI Studio'))),
    h('h2', { class: 'label' }, '2. Save the key in your private repository'),
    h('div', { class: 'panel' },
      h('p', { class: 'note' }, 'The repository keeps the key as a secret: once saved, nobody can read it back, not even you. Open the page below. For Name, type exactly ', h('b', null, SECRET_NAME), '. For Secret, paste the key. Then choose Add secret.'),
      h('div', { class: 'actions' }, out(links.secret, 'Open the new secret page'), copy(SECRET_NAME, 'Copy the name'))),
    h('h2', { class: 'label' }, '3. Add the file that starts the reader'),
    h('div', { class: 'panel' },
      h('p', { class: 'note' }, 'This small file tells GitHub to run the reader whenever an invoice arrives. Open the page below: the name and the text should already be filled in. Choose Commit changes, then Commit changes again in the box that appears.'),
      h('div', { class: 'actions' }, out(links.file, 'Open the new file page')),
      h('p', { class: 'foot' }, 'If the name is empty, paste this: ', h('b', null, READER_FILE)),
      h('div', { class: 'actions' }, copy(READER_FILE, 'Copy the name'), copy(file, 'Copy the file’s text'))),
    h('h2', { class: 'label' }, 'Then'),
    h('div', { class: 'panel' }, checking, h('div', { class: 'actions' }, again)));
}
