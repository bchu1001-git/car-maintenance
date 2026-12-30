// Connecting someone else's phone: the pages the owner is sent to, and what the guide says.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { phoneLinks, appAddress, PHONE_KEY_NAME } from '../js/phone-setup.js';

test('the page that makes a phone’s key asks for the one thing the app needs, and names no account', () => {
  const { key, keys } = phoneLinks();
  const url = new URL(key);
  assert.equal(url.origin + url.pathname, 'https://github.com/settings/personal-access-tokens/new');
  assert.equal(url.searchParams.get('name'), PHONE_KEY_NAME);
  assert.equal(url.searchParams.get('expires_in'), 'none');
  assert.equal(url.searchParams.get('contents'), 'write');
  assert.deepEqual([...url.searchParams.keys()].sort(), ['contents', 'expires_in', 'name']);
  assert.equal(PHONE_KEY_NAME.length <= 40, true);                  // GitHub's limit for a key's name
  assert.equal(/\s/.test(key), false);
  assert.equal(keys, 'https://github.com/settings/personal-access-tokens');
});

test('the app’s own address is what it was opened at, with nothing after it', () => {
  assert.equal(appAddress('https://someone.github.io/car-maintenance/#/phones'), 'https://someone.github.io/car-maintenance/');
  assert.equal(appAddress('https://someone.github.io/car-maintenance/index.html?sw#/settings'), 'https://someone.github.io/car-maintenance/');
  assert.equal(appAddress('http://127.0.0.1:5180/?empty#/'), 'http://127.0.0.1:5180/');
  assert.equal(appAddress('file:///somewhere/index.html'), '');
  assert.equal(appAddress('not an address'), '');
});

test('the upkeep guide gives the same page for a phone’s key', () => {
  const guide = readFileSync(new URL('../docs/upkeep.md', import.meta.url), 'utf8');
  assert.equal(guide.includes(phoneLinks().key), true);
  assert.equal(guide.includes(PHONE_KEY_NAME), true);
});
