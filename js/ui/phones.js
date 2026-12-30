// Settings › Connect another phone: the steps that put the app on someone else's phone and
// connect it to the same private repository, with a key of its own.

import { h } from './h.js';
import { back } from './parts.js';
import { syncConfig } from '../store.js';
import { phoneLinks, appAddress, PHONE_KEY_NAME } from '../phone-setup.js';

const button = (label, onclick) => h('button', { class: 'btn', type: 'button', onclick }, label);

export function anotherPhone(ctx) {
  const head = [back('Settings', '#/settings'), h('h1', null, 'Connect another phone')];
  const config = syncConfig();
  if (!config) {
    return h('div', null, head,
      h('div', { class: 'panel' },
        h('div', { class: 'kicker' }, 'Connect this device first'),
        h('p', { class: 'note' }, 'Another phone is connected to the same private repository as this one. Connect this device in Settings, under Sync, then come back here.'),
        h('div', { class: 'actions' }, h('a', { class: 'btn', href: '#/settings' }, 'Settings'))));
  }

  const links = phoneLinks();
  const address = appAddress(location.href);
  const repo = config.owner + '/' + config.repo;
  const out = (href, label) => h('a', { class: 'btn', href, target: '_blank', rel: 'noopener noreferrer' }, label);
  const copy = (text, label) => button(label, async () => {
    try { await navigator.clipboard.writeText(text); ctx.toast('Copied.'); } catch { ctx.toast('It could not be copied. Select the text and copy it by hand.'); }
  });
  // The address only: the sheet lets it go by AirDrop or a message. The key is never sent from here.
  const send = typeof navigator.share === 'function' ? button('Send the address', async () => {
    try { await navigator.share({ url: address }); } catch { /* the sheet was closed */ }
  }) : null;

  return h('div', null, head,
    h('p', { class: 'sub' }, 'For the phone of someone who shares the cars with you. They see every car and can add, change and remove anything, as you can. They need no GitHub account: the phone uses a key that you make, and that you can take away again.'),

    h('h2', { class: 'label' }, '1. Make a key for that phone'),
    h('div', { class: 'panel' },
      h('p', { class: 'note' }, `Each phone gets a key of its own, so that one phone can be taken away without touching the others. Open the page below in a browser that is signed in to GitHub as you. Under Repository access choose Only select repositories and pick ${config.repo}. Check that Contents says Read and write. Press Generate token and copy the key.`),
      h('div', { class: 'actions' }, out(links.key, 'Open the new key page'), copy(links.key, 'Copy the link')),
      h('p', { class: 'foot' }, `The page names the key “${PHONE_KEY_NAME}”. Change the name there if you want to tell the keys apart later. By hand: on GitHub press your picture, then Settings, Developer settings, Personal access tokens, Fine-grained tokens, Generate new token. Under Expiration choose No expiration. Then as above, with Contents under Permissions, Repository permissions.`)),

    h('h2', { class: 'label' }, '2. Get the key to that phone'),
    h('div', { class: 'panel' },
      h('p', { class: 'note' }, 'The key is too long to type. Send it so that only that person gets it: AirDrop when you are together, or a message to them alone. Not a group chat, and not email.'),
      h('p', { class: 'note' }, 'Once the phone is connected, delete the message. The key stays inside the app on that phone, and nowhere else.')),

    h('h2', { class: 'label' }, '3. Put the app on that phone'),
    h('div', { class: 'panel sync' },
      h('p', { class: 'note' }, 'On that phone, open this address in Safari. Then press Share, then Add to Home Screen. From then on, open Car from the Home Screen.'),
      h('div', { class: 'repo' }, address),
      h('div', { class: 'actions' }, copy(address, 'Copy the address'), send)),

    h('h2', { class: 'label' }, '4. Connect it'),
    h('div', { class: 'panel sync' },
      h('p', { class: 'note' }, 'In the app on that phone, press the car’s name at the top of Home and scroll to Sync. Fill in the three boxes, then press Connect.'),
      h('p', { class: 'note' }, h('b', null, 'Private repository: '), 'this name, exactly.'),
      h('div', { class: 'repo' }, repo),
      h('div', { class: 'actions' }, copy(repo, 'Copy the name')),
      h('p', { class: 'note' }, h('b', null, 'Device key: '), 'paste the key from step 2.'),
      h('p', { class: 'note' }, h('b', null, 'This device: '), 'a name that tells it apart from yours, such as iPhone 2. It labels the changes made on that phone.'),
      h('p', { class: 'foot' }, 'Every car arrives a few seconds after Connect.')),

    h('h2', { class: 'label' }, 'What that phone gets'),
    h('div', { class: 'panel' },
      h('p', { class: 'note' }, 'Every car, with its log, costs, fuel and rules, and it can send invoices and gas receipts to be read. A car added on either phone shows on both.'),
      h('p', { class: 'note' }, 'It does not get the to-dos or the odometer email. For every car, the to-dos go to your ToDo and the email goes to you. On that phone, what is due shows on Home.')),

    h('h2', { class: 'label' }, 'To take a phone away'),
    h('div', { class: 'panel' },
      h('p', { class: 'note' }, 'Delete its key on GitHub: open the page below, find the key by its name, and delete it. That phone can no longer send or receive anything. What it already holds stays on it until the app is deleted from that phone.'),
      h('div', { class: 'actions' }, out(links.keys, 'Open your keys'), copy(links.keys, 'Copy the link'))));
}
