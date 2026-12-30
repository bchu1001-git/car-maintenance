// Settings › To-dos and the email: how the daily check is going, and the steps that set it up once.

import { h } from './h.js';
import * as D from '../dates.js';
import * as M from '../model.js';
import * as store from '../store.js';
import { back, n0 } from './parts.js';
import { status, syncNow, checkReady, checkNotes } from '../sync/auto.js';
import { appName } from '../reader-setup.js';
import { CHECK_FILE, TODO_SECRET, RUNS, todoRepo, cleanZone, checkHour, checkWorkflowText, checkLinks } from '../check-setup.js';
import { REMIND_AT } from '../alerts.js';

const button = (label, onclick, cls = 'btn') => h('button', { class: cls, type: 'button', onclick }, label);

// What pressing Check again found, kept for the one redraw that follows it: { ok, message }.
let justLooked = null;
const day = (iso, today) => (iso === today ? 'today' : iso === D.addDays(today, -1) ? 'yesterday' : 'on ' + D.near(iso, today));

/** How the check is going, in a panel. */
function going(ctx) {
  const notes = checkNotes();
  const { today } = ctx;
  if (!checkReady()) return null;
  if (!notes || !notes.checked) {
    return h('div', { class: 'panel' }, h('div', { class: 'kicker' }, 'Set up'),
      h('p', { class: 'note' }, 'The check is in your private repository and has not run yet. It runs each morning. Step 4 shows how to run it now.'));
  }
  const written = notes.todos || [];
  const newest = written.slice(-5).reverse();
  const stale = D.daysBetween(notes.checked, today) > 2;
  const asked = Object.keys(notes.asked || {}).sort().pop();
  return [
    notes.failing
      ? h('div', { class: 'panel due' }, h('div', { class: 'kicker' }, 'To-dos are not getting through'),
        h('p', { class: 'note' }, notes.failing.what),
        h('p', { class: 'note' }, `Since ${D.near(notes.failing.since, today)}. Nothing is lost: what is due still shows on Home, and the to-dos are written as soon as this is put right.`))
      : null,
    h('div', { class: stale ? 'panel soon' : 'panel' },
      h('div', { class: 'kicker' }, stale ? 'The check has stopped running' : 'Running'),
      h('p', { class: 'note' }, `Last check: ${day(notes.checked, today)}. `,
        stale ? 'It should run every morning. Open the check’s page on GitHub (step 4): it says why it stopped, and Run workflow starts it again.' : 'It runs each morning.'),
      h('p', { class: 'note' }, written.length ? `To-dos written so far: ${n0(written.length)}.` : 'No to-do has been written yet.',
        asked ? ` The odometer was last asked for by email ${day(notes.asked[asked].on, today)}.` : '')),
    newest.length ? h('h2', { class: 'label' }, 'Written lately') : null,
    newest.length ? h('section', { class: 'list' }, newest.map((t) => h('div', { class: 'row' },
      h('div', { class: 'row-name' }, t.title),
      h('div', { class: 'row-sub' }, `Written ${day(t.written, today)}`)))) : null,
  ];
}

export function checkSetup(ctx) {
  const config = store.syncConfig();
  const head = [back('Settings', '#/settings'), h('h1', null, 'To-dos and the email')];
  // The check looks at every car and keeps notes for each. This screen shows the notes of the car on screen.
  const several = ctx.cars.length > 1;
  const mine = ctx.state.car.name;
  if (several && checkReady()) head.push(h('p', { class: 'sub' }, `What the check did for ${mine}. Each car has its own to-dos; change car on Home to see another’s. The steps below are done once, for every car.`));
  const what = h('div', { class: 'panel' },
    h('div', { class: 'kicker' }, 'What it does'),
    h('p', { class: 'note' }, `Each morning a small program that GitHub runs in your private repository works out what is coming due, by the same rules as this app, and adds a to-do to the Home project in ToDo. Its title starts “Car:”, its date is the day the service is due, and it reminds you at ${REMIND_AT.replace(/^0/, '')} the next morning.`),
    h('p', { class: 'note' }, `One to-do is written when an item comes within ${n0(M.LEAD_MILES)} miles or ${M.LEAD_DAYS} days. If that one is no longer open in ToDo when the day comes, and the service is still not in the log, a second one says it is due now. Nothing more is written for that item until it has been done again.`),
    h('p', { class: 'note' }, 'It only adds. Ticking a to-do off in ToDo does not log the service: log it here.'),
    h('p', { class: 'note' }, 'Early each month, if no mileage was typed into this app the month before, GitHub emails you to ask for the odometer. You can reply with just the number.'),
    several ? h('p', { class: 'note' }, `With more than one car, it does all of this for each car. A to-do’s title then carries the car’s name, as in “Car: ${mine} · Oil and filter, due now”, and each car is asked for its odometer in an email of its own, with its name in the subject. A reply is saved to the car the email was about.`) : null);
  if (!config) {
    return h('div', null, head, what,
      h('div', { class: 'panel' },
        h('div', { class: 'kicker' }, 'Connect this device first'),
        h('p', { class: 'note' }, 'The steps are filled in with your own repository once this device is connected under Sync.'),
        h('div', { class: 'actions' }, h('a', { class: 'btn main', href: '#/settings' }, 'Open Settings'))));
  }

  const app = appName(location.hostname, location.pathname);
  const zone = cleanZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const hour = checkHour(-new Date().getTimezoneOffset());
  const options = () => ({ app, zone, hour, todo: todoRepo(name.value) });
  const links = () => checkLinks(config, options());
  const ready = () => !!todoRepo(name.value);
  const needName = () => { ctx.toast('First type the name of the repository ToDo syncs with, in step 3.'); name.focus(); };

  const out = (href, label) => h('a', { class: 'btn', href, target: '_blank', rel: 'noopener noreferrer' }, label);
  const copy = (text, label) => button(label, async () => {
    const value = typeof text === 'function' ? text() : text;
    if (value == null) return needName();
    try { await navigator.clipboard.writeText(value); ctx.toast('Copied.'); } catch { ctx.toast('It could not be copied. Select the text and copy it by hand.'); }
  });

  // The file is made for this owner: it carries the name of ToDo's repository and the device's time zone.
  const name = h('input', { type: 'text', value: store.pref('todoRepo', ''), maxlength: '140', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' });
  const filePage = out(links().file, 'Open the new file page');
  filePage.addEventListener('click', (e) => { if (!ready()) { e.preventDefault(); needName(); } });
  name.addEventListener('input', () => {
    store.setPref('todoRepo', name.value.trim() || null);
    filePage.href = links().file;
  });

  const fixed = links();
  // The answer is given here, beside the button, because the panel at the top is a long way up.
  const looked = justLooked;
  justLooked = null;
  const notes = checkNotes();
  const ran = notes && notes.checked;
  const answer = looked && !looked.ok
    ? ['Could not check', (looked.message || 'GitHub could not be reached.') + ' Nothing has changed.']
    : checkReady()
      ? ['Set up', ran
        ? `The check’s file is in your private repository, and the check last ran ${day(notes.checked, ctx.today)}. The top of this screen shows what it did.`
        : 'The check’s file is in your private repository. The check has not run yet, and that is as it should be: nothing starts it until the morning, or until you run it yourself in step 4.']
      : ['Not set up yet', (looked ? 'Looked just now: there' : 'There') + ' is no file named ' + CHECK_FILE + ' in your private repository. If you have added it, check its name and its folder against step 3.'];
  const checking = h('div', { role: 'status' }, h('div', { class: 'kicker' }, answer[0]), h('p', { class: 'note' }, answer[1]));
  const again = button('Check again', async () => {
    checking.replaceChildren(h('p', { class: 'note' }, 'Checking…'));
    const ok = await syncNow();
    justLooked = { ok, message: ok ? '' : status.message };
    ctx.redraw();
  }, 'btn main');

  return h('div', null, head,
    going(ctx),
    checkReady() ? null : h('p', { class: 'sub' }, 'Four things, done once on GitHub. They need the ToDo app to be syncing with a repository of its own.'),
    what,
    h('div', { class: 'panel soon' },
      h('div', { class: 'kicker' }, 'If GitHub says “Page not found”'),
      h('p', { class: 'note' }, 'The GitHub pages below open only in a browser that is signed in to GitHub as you. An app on the Home Screen opens links in a browser of its own, which may not be signed in. If that happens, press Copy the link and paste it into the browser where you use GitHub, or follow the By hand steps.')),

    h('h2', { class: 'label' }, '1. A key for ToDo’s repository'),
    h('div', { class: 'panel' },
      h('p', { class: 'note' }, 'The check needs a key that can reach the repository ToDo syncs with, and nothing else. Open the page below. Under Repository access choose Only select repositories and pick that repository. Check that Contents says Read and write. Press Generate token and copy the key.'),
      h('div', { class: 'actions' }, out(fixed.key, 'Open the new key page'), copy(fixed.key, 'Copy the link')),
      h('p', { class: 'foot' }, 'By hand: on GitHub press your picture, then Settings, Developer settings, Personal access tokens, Fine-grained tokens, Generate new token. Name it Car to-dos and, under Expiration, choose No expiration. Then as above, with Contents under Permissions, Repository permissions.')),

    h('h2', { class: 'label' }, '2. Save the key in your private repository'),
    h('div', { class: 'panel' },
      h('p', { class: 'note' }, 'Open the page below. For Name, type exactly ', h('b', null, TODO_SECRET), '. For Secret, paste the key. Then choose Add secret. Once saved, nobody can read it back, and this app never sees it.'),
      h('div', { class: 'actions' }, out(fixed.secret, 'Open the new secret page'), copy(fixed.secret, 'Copy the link'), copy(TODO_SECRET, 'Copy the name')),
      h('p', { class: 'foot' }, 'By hand: open the repository on GitHub, then Settings, Secrets and variables, Actions, New repository secret.')),

    h('h2', { class: 'label' }, '3. Add the file that starts the check'),
    h('div', { class: 'panel' },
      h('label', { class: 'field first' }, h('span', null, 'The repository ToDo syncs with'), name),
      h('p', { class: 'foot' }, 'In ToDo, Settings, Sync shows it as owner/name. Type it the same way here.'),
      h('p', { class: 'note' }, `The file is written for you: it carries that name and your time zone, ${zone}, so that “today” means your day. The check runs at about five in the morning there.`),
      h('p', { class: 'note' }, 'Open the page below: the name and the text should already be filled in. Choose Commit changes, then Commit changes again in the box that appears.'),
      h('div', { class: 'actions' }, filePage, copy(() => (ready() ? links().file : null), 'Copy the link')),
      h('p', { class: 'foot' }, 'By hand: open the repository on GitHub, press Add file, then Create new file. Paste this as the name: ', h('b', null, CHECK_FILE), '. Paste the file’s text into the large box. Then Commit changes, twice.'),
      h('div', { class: 'actions' }, copy(CHECK_FILE, 'Copy the name'), copy(() => (ready() ? checkWorkflowText(options()) : null), 'Copy the file’s text'))),

    h('h2', { class: 'label' }, '4. Try it'),
    h('div', { class: 'panel' },
      h('p', { class: 'note' }, 'Open the check’s page on GitHub and press Run workflow. In the box that opens, under What to run, choose ', h('b', null, RUNS.todo), ', then press the green Run workflow. A minute later, sync ToDo: “Car: test to-do, delete me” is in Home. Delete it.'),
      h('p', { class: 'note' }, 'Do the same with ', h('b', null, RUNS.email), '. An email arrives from GitHub. Reply to it with a number, and an answer comes back. Nothing is saved from a test.'),
      h('p', { class: 'note' }, 'Then run ', h('b', null, RUNS.daily), ' to have today’s to-dos written now, or leave it for the morning.'),
      h('div', { class: 'actions' }, out(fixed.run, 'Open the check’s page'), copy(fixed.run, 'Copy the link')),
      h('p', { class: 'foot' }, 'By hand: open the repository on GitHub, then Actions, then Car check in the list on the left.')),

    h('h2', { class: 'label' }, 'Then'),
    h('div', { class: looked && !looked.ok ? 'panel soon' : 'panel' }, checking, h('div', { class: 'actions' }, again)));
}
