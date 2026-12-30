// The part of Settings that connects this device to the private repository, and the small note
// Home shows when a sync has failed.

import { h } from './h.js';
import * as store from '../store.js';
import { status, onStatus, syncNow, connect, disconnect, explain, ago } from '../sync/auto.js';
import { confirmSheet } from './sheets.js';

function guessDevice() {
  const ua = navigator.userAgent || '';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Android/.test(ua)) return 'Phone';
  if (/Windows/.test(ua)) return 'PC';
  return 'This device';
}

/** "owner/name", or a pasted GitHub address, as its two parts. */
export function repoParts(text) {
  const m = /^(?:https?:\/\/github\.com\/)?([\w.-]+)\s*\/\s*([\w.-]+?)(?:\.git)?\/?$/.exec(String(text).trim());
  return m ? { owner: m[1], repo: m[2] } : null;
}

// What has been typed into the connect form so far. The screen is redrawn when the app comes back
// into view, which is exactly when someone returns from copying their key, so the form is refilled
// from here. Held in memory only, and emptied once the device is connected.
const draft = { repo: '', key: '', device: null };

const many = (n, one, more) => (n === 1 ? one : `${n} ${more}`);

function connectForm(ctx) {
  const count = ctx.state.visits.length;
  const text = { autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' };
  const keep = (field) => (e) => { draft[field] = e.target.value; };
  const repo = h('input', { type: 'text', ...text, value: draft.repo, oninput: keep('repo') });
  const key = h('input', { type: 'password', ...text, value: draft.key, oninput: keep('key') });
  const device = h('input', { type: 'text', value: draft.device == null ? guessDevice() : draft.device, maxlength: '40', autocomplete: 'off', oninput: keep('device') });
  const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
  const button = h('button', { class: 'btn main', type: 'submit' }, 'Connect');
  const say = (words) => { problem.textContent = words; problem.hidden = !words; };

  const submit = async (e) => {
    e.preventDefault();
    say('');
    const parts = repoParts(repo.value);
    if (!parts) { say('Write the repository as owner/name.'); repo.focus(); return; }
    if (!key.value.trim()) { say('Paste the device key.'); key.focus(); return; }
    button.disabled = true;
    button.textContent = 'Connecting…';
    try {
      const ok = await connect({ ...parts, token: key.value, device: device.value });
      Object.assign(draft, { repo: '', key: '', device: null });
      if (ok) ctx.toast('Connected.');
    } catch (err) {
      say(explain(err));
      button.disabled = false;
      button.textContent = 'Connect';
    }
  };

  return h('form', { onsubmit: submit, novalidate: true },
    h('p', { class: 'note' }, 'Connect this device to the private repository on GitHub that holds the records, and they stay the same on every connected device. Until then, ',
      count ? `your ${many(count, 'visit is', 'visits are')} on this device only.` : 'anything you add is on this device only.'),
    h('label', { class: 'field' }, h('span', null, 'Private repository ', h('em', null, 'as owner/name')), repo),
    h('label', { class: 'field' }, h('span', null, 'Device key ', h('em', null, 'sent only to GitHub')), key),
    h('label', { class: 'field' }, h('span', null, 'This device ', h('em', null, 'shows next to each change')), device),
    problem,
    h('div', { class: 'actions' }, button));
}

function connected(ctx, config) {
  const leave = async () => {
    const yes = await confirmSheet({ title: 'Disconnect this device?', text: 'Your records stay on this device and in your private repository. The key is forgotten here, so this device stops syncing.', yes: 'Disconnect', danger: true });
    if (!yes) return;
    await disconnect();
    ctx.toast('Disconnected.');
  };
  const busy = status.state === 'syncing';
  const left = status.unreadable || [];
  return [
    h('div', { class: 'repo' }, config.owner + '/' + config.repo),
    status.failed && !busy
      ? h('p', { class: 'problem', role: 'alert' }, status.message)
      : h('p', { class: 'note', role: 'status' }, busy ? 'Syncing…' : status.at ? `Synced ${ago(status.at)}.` : 'Not synced yet.'),
    left.length ? h('p', { class: 'note' }, `${many(left.length, 'One file', 'files')} in the repository could not be read and ${left.length === 1 ? 'was' : 'were'} left alone: ${left.join(', ')}.`) : null,
    h('p', { class: 'foot' }, `This device is “${config.device}”. The key is kept on this device only.`),
    h('div', { class: 'actions' },
      h('button', { class: 'btn', type: 'button', disabled: busy, onclick: () => syncNow() }, 'Sync now'),
      h('button', { class: 'btn danger', type: 'button', onclick: leave }, 'Disconnect')),
  ];
}

/** Redraws itself as syncing goes on, without disturbing the rest of Settings. */
export function syncPanel(ctx) {
  const box = h('section', { class: 'panel sync' });
  let was = null;
  const paint = () => {
    const config = store.syncConfig();
    const now = config ? 'connected' : 'form';
    // The form is drawn once and then left alone, so nothing typed into it is lost.
    if (now === 'form' && was === 'form') return;
    // Connecting or disconnecting changes what the rest of Settings says too.
    if (was && was !== now) { stop(); ctx.redraw(); return; }
    was = now;
    box.replaceChildren(...[].concat(config ? connected(ctx, config) : connectForm(ctx)).filter(Boolean));
  };
  const stop = onStatus(() => { if (box.isConnected) paint(); else stop(); });
  paint();
  return box;
}

/** On Home, only when the last sync failed. */
export function syncNote() {
  if (!status.failed) return null;
  return h('a', { class: 'sync-note', href: '#/settings' }, h('b', null, 'Not synced. '), status.message);
}
