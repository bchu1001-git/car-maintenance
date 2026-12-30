// Starts the app: opens the records, draws the screen the address asks for, and keeps it current.

import * as store from './store.js';
import * as D from './dates.js';
import * as M from './model.js';
import { emptyState, newId } from './ops.js';
import { h, icon } from './ui/h.js';
import { home, items } from './ui/home.js';
import { item } from './ui/item.js';
import { log, visit } from './ui/log.js';
import { costs, costYear } from './ui/costs.js';
import { edit } from './ui/edit.js';
import { settings, readings } from './ui/settings.js';
import { odometerSheet, doneSheet, anyOpen } from './ui/sheets.js';
import { ruleSheet } from './ui/rule.js';
import { add, invoice, check, readerSetup, forgetInvoice } from './ui/invoice.js';
import { checkSetup } from './ui/alerts.js';
import { loadACopy, forgetCopy } from './ui/copy.js';
import { anotherPhone } from './ui/phones.js';
import { versions } from './ui/versions.js';
import { fuel, fillupEdit, fuelDirty, startFillup, receipt, receiptCheck, forgetFuel } from './ui/fuel.js';
import { addACar } from './ui/cars.js';
import { startAutoSync, onStatus, status, settled, invoicesNow, receiptsNow, readerReady, readerStarts, checkReady, checkNotes, clashesNow, addCar, removeCar, tidyCars } from './sync/auto.js';

// On this Mac the app is served by scripts/dev-server.mjs, which can hand it the records kept in a folder.
const LOCAL = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
/** How long the app must be out of sight before it asks for the odometer again. */
const ASK_AFTER_MS = 30 * 60 * 1000;

const ROUTES = [
  [/^\/$/, home, 'home'],
  [/^\/items$/, items, 'home'],
  [/^\/item\/([a-z0-9-]+)$/, item, 'home'],
  [/^\/log$/, log, 'log'],
  [/^\/visit\/([a-z0-9]+)$/, visit, 'log'],
  [/^\/costs$/, costs, 'costs'],
  [/^\/costs\/(\d{4})$/, costYear, 'costs'],
  [/^\/fuel$/, fuel, 'fuel'],
  [/^\/fuel\/receipt$/, receipt, 'fuel', true],
  [/^\/fuel\/check\/(f[a-z0-9]+)$/, receiptCheck, 'fuel', true],
  [/^\/fuel\/(f[a-z0-9]+)$/, fillupEdit, 'fuel', true],
  [/^\/add$/, add, 'add'],
  [/^\/add\/hand$/, edit, 'add', true],
  [/^\/invoice$/, invoice, 'add', true],
  [/^\/check\/([a-z0-9]+)$/, check, 'add', true],
  [/^\/reader$/, readerSetup, 'home'],
  [/^\/alerts$/, checkSetup, 'home'],
  [/^\/edit\/([a-z0-9]+)$/, edit, 'log', true],
  [/^\/settings$/, settings, 'home'],
  [/^\/cars\/new$/, addACar, 'home', true],
  [/^\/readings$/, readings, 'home'],
  [/^\/copy$/, loadACopy, 'home', true],
  [/^\/phones$/, anotherPhone, 'home', false],
  [/^\/versions$/, versions, 'home'],
];

function route() {
  const path = location.hash.replace(/^#/, '') || '/';
  for (const [re, screen, tab, form] of ROUTES) {
    const m = re.exec(path);
    if (m) return { path, screen, tab, form: !!form, args: m.slice(1) };
  }
  return { path: '/', screen: home, tab: 'home', form: false, args: [] };
}

const view = h('main', { id: 'view' });
const tab = (name, href, label) => h('a', { class: 'tab', href, 'data-tab': name }, icon(name), label);
const tabs = h('nav', { class: 'tabs', 'aria-label': 'Sections' },
  h('div', { class: 'brand' }, 'Car'),
  tab('home', '#/', 'Home'), tab('log', '#/log', 'Log'), tab('costs', '#/costs', 'Costs'), tab('fuel', '#/fuel', 'Fuel'),
  h('a', { class: 'tab-add', href: '#/add', 'data-tab': 'add', 'aria-label': 'Add a visit' }, icon('plus'), h('span', null, 'Add a visit')));

let toastTimer = 0;
/** A short note at the bottom of the screen. `action` is { label, run } for a note with a button. */
function toast(text, action) {
  document.querySelector('.toast')?.remove();
  clearTimeout(toastTimer);
  const el = h('div', { class: 'toast', role: 'status' }, text,
    action ? h('button', { type: 'button', onclick: () => { el.remove(); action.run(); } }, action.label) : null);
  document.body.append(el);
  toastTimer = setTimeout(() => el.remove(), action ? 20000 : 3600);
}

/**
 * Keeps a copy of the app on the device so it opens with no signal. Only for the published app: on
 * this computer's test server it would serve stale files. To try it here anyway, open the app with
 * ?sw at the end of the address.
 */
function keepOffline() {
  const testing = new URLSearchParams(location.search).has('sw');
  if (!('serviceWorker' in navigator) || (location.protocol !== 'https:' && !testing)) return;
  const hadOne = !!navigator.serviceWorker.controller;
  const busy = () => route().form || anyOpen() || fuelDirty();   // something typed, or a page being cut, would be lost
  let ready = false;                                      // a newer version has arrived; this page is still the old one
  let seen = Date.now();                                  // when the app last came into view

  // A phone keeps an app from the Home Screen running for days, and a running page never looks for a
  // newer version by itself. So look each time the app comes back into view, and every half hour.
  navigator.serviceWorker.register('sw.js').then((reg) => {
    const look = () => { if (document.visibilityState === 'visible' && navigator.onLine !== false) reg.update().catch(() => {}); };
    document.addEventListener('visibilitychange', look);
    setInterval(look, 30 * 60 * 1000);
  }).catch(() => {});

  // The newer version is used from the next load. Reload at once when the app has only just been
  // opened and nothing would be lost; otherwise say so, keep saying so, and reload when it is put away.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadOne) return;
    ready = true;
    if (!busy() && Date.now() - seen < 20000) return location.reload();
    if (!document.querySelector('.newer')) {
      document.body.append(h('div', { class: 'newer', role: 'status' }, 'A new version is ready.',
        h('button', { type: 'button', onclick: () => location.reload() }, 'Reload')));
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { seen = Date.now(); return; }
    if (!ready || busy()) return;
    // Put away: let a sync that is on its way finish, then load the newer version unseen.
    setTimeout(() => settled(8000).then(() => { if (document.visibilityState === 'hidden' && !busy()) location.reload(); }), 300);
  });
}

async function loadLocal() {
  if (!LOCAL) return false;
  try {
    const res = await fetch('/local/records', { cache: 'no-store' });
    if (!res.ok) return false;
    await store.replaceFor(store.FIRST, await res.json());
    return true;
  } catch { return false; }
}

// What is typed or half done on a screen belongs to the car that was showing: it must not follow
// the app to another car.
function forgetScreens() {
  forgetFuel();
  forgetInvoice();
  forgetCopy();
}

function go(hash, { replace = false } = {}) {
  if (location.hash === hash) draw();
  else if (replace) location.replace(hash);
  else location.hash = hash;
}

function ctx() {
  const all = store.get();
  const carId = store.shownCar();
  return {
    // A reading that has not been checked yet is not a visit: the screens see it only as `toCheck`.
    state: { ...all, visits: M.kept(all), toCheck: M.toCheck(all) },
    all,
    // Every car on this device, the first one first. `state` holds kept visits only, like the one above.
    cars: store.carIds().map((id) => { const s = store.stateOf(id); return { id, name: s.car.name, model: s.car.model || '', shown: id === carId, state: { ...s, visits: M.kept(s) } }; }),
    carId,
    firstCar: carId === store.FIRST,
    switchCar(id, then = '#/') { forgetScreens(); store.show(id); go(then); },
    // `id` is given only when a car comes back from a saved copy under the id it had.
    async addCar(state, id = newId('c')) {
      if (store.carIds().includes(id)) throw new Error('That car is on this device already.');
      forgetScreens();
      await addCar(id, state);
      return id;
    },
    async removeCar(id) { forgetScreens(); await removeCar(id); },
    today: D.today(),
    now: () => new Date().toISOString(),
    local: LOCAL,
    // A change goes to the car this screen was drawn for, whatever is showing by the time it is saved.
    apply: (change) => store.applyFor(carId, change),
    redraw: draw,
    toast,
    loadLocal,
    go,
    askOdometer: () => odometerSheet(ctx()),
    // From the odometer question to the fill-up form, with the number that was typed.
    fillUp: (miles) => { const c = ctx(); startFillup(c, miles); c.go('#/fuel'); },
    markDone: (id) => doneSheet(ctx(), id),
    editRule: (id) => ruleSheet(ctx(), id),
  };
}

let shown = null;
let drawnFor = '';     // the car the screen was last drawn for
function draw() {
  const r = route();
  drawnFor = store.shownCar();
  const keep = r.path === shown ? window.scrollY : 0;
  view.replaceChildren(r.screen(ctx(), ...r.args));
  for (const a of tabs.querySelectorAll('[data-tab]')) {
    const on = a.dataset.tab === r.tab;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  shown = r.path;
  window.scrollTo(0, keep);
}

/** Asks for the odometer, unless there is already a reading for today or the person is in the middle of something. */
function maybeAsk() {
  const s = store.get();
  if (!s.visits.length && !s.readings.length) return;
  if (route().form || anyOpen() || fuelDirty()) return;
  const today = D.today();
  if (M.readings(s).some((r) => r.date === today)) return;
  odometerSheet(ctx(), { asked: true });
}

async function start() {
  const app = document.getElementById('app');
  let s;
  try {
    s = await store.open();
  } catch (err) {
    app.replaceChildren(h('div', { class: 'shell' }, h('div', { class: 'empty' }, h('b', null, 'The app cannot keep its records here'), 'This browser will not let the app store anything. Private browsing does this. ', String(err && err.message ? err.message : ''))));
    return;
  }
  // ?empty starts with nothing, the way a new phone does, for trying sync on this computer.
  const fresh = new URLSearchParams(location.search).has('empty');
  if (!s && !(!fresh && (await loadLocal()))) await store.replaceFor(store.FIRST, emptyState());
  await tidyCars();

  app.replaceChildren(tabs, h('div', { class: 'shell' }, view));
  draw();
  window.addEventListener('hashchange', draw);
  // The Fuel tab has a form at its top: a sync that lands while it is being typed in must not move the cursor.
  const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '');
  store.onChange((state, why) => {
    // The car on screen was removed on another device: nothing typed for it can be kept.
    if (why === 'sync' && store.shownCar() !== drawnFor) {
      forgetScreens();
      for (const dlg of document.querySelectorAll('dialog[open]')) dlg.close();
      toast('That car was removed on another device.');
      if (location.hash === '#/' || location.hash === '') draw(); else location.replace('#/');
      return;
    }
    if (!route().form && !(route().path === '/fuel' && typing())) draw();
  });

  // Home says so when a sync has failed, and stops saying so when one works. The screens that show
  // invoices on their way are redrawn when one of them moves on.
  const invoices = () => JSON.stringify([invoicesNow().map((i) => [i.id, i.state]), receiptsNow().map((i) => [i.id, i.state]), readerReady(), readerStarts(), clashesNow().map((c) => c.path)]);
  // The screen about the daily check is redrawn when a sync learns something new about it, unless
  // something is being typed there.
  const check = () => JSON.stringify([checkReady(), checkNotes()]);
  let failing = false;
  let sent = invoices();
  let checked = check();
  onStatus(() => {
    const now = status.failed;
    const moved = invoices();
    const learned = check();
    if ((now !== failing && route().path === '/') || (moved !== sent && !route().form && !(route().path === '/fuel' && typing())) || (learned !== checked && route().path === '/alerts' && !typing())) { if (!anyOpen()) draw(); }
    failing = now;
    sent = moved;
    checked = learned;
  });
  startAutoSync();
  keepOffline();

  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    const away = hiddenAt ? Date.now() - hiddenAt : 0;
    if (!route().form && !anyOpen() && !(route().path === '/fuel' && typing())) draw();          // the day may have changed
    if (away >= ASK_AFTER_MS) settled(4000).then(maybeAsk);
  });
  // A reading typed on another device today should arrive before the app asks for one here.
  settled(4000).then(maybeAsk);
}

start();
