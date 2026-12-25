// The file that starts the reader, and the pages the owner is sent to.

import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { workflowText, setupLinks, appName, READER_FILE, SECRET_NAME } from '../js/reader-setup.js';

test('the app works out its own repository name from where it is served', () => {
  assert.equal(appName('someone.github.io', '/car-maintenance/'), 'car-maintenance');
  assert.equal(appName('someone.github.io', '/my-car/index.html'), 'my-car');
  assert.equal(appName('localhost', '/'), 'car-maintenance');
  assert.equal(appName('example.com', '/elsewhere/'), 'car-maintenance');
  assert.equal(appName('someone.github.io', '/'), 'car-maintenance');
});

test('the file runs the robot from the app, on the branch that was pushed, with the key from a secret', () => {
  const text = workflowText('my-car');
  assert.match(text, /^ {6}- 'inbox\/\*\.json'$/m);
  assert.match(text, /^ {2}workflow_dispatch:$/m);
  assert.match(text, /^ {2}contents: write$/m);
  assert.match(text, /^ {2}cancel-in-progress: false$/m);
  assert.match(text, /^ {10}ref: \$\{\{ github\.ref_name \}\}$/m);
  assert.match(text, /^ {10}repository: \$\{\{ github\.repository_owner \}\}\/my-car$/m);
  assert.match(text, new RegExp('^ {10}' + SECRET_NAME + ': \\$\\{\\{ secrets\\.' + SECRET_NAME + ' \\}\\}$', 'm'));
  assert.match(text, /^ {8}run: node app\/robots\/read-invoice\.mjs records$/m);
  assert.ok(text.endsWith('\n'));
  assert.ok(!/\t/.test(text), 'no tabs: the file is YAML');
});

test('the file names no account and holds no key', () => {
  const text = workflowText();
  assert.ok(!/github\.com\/|@[a-z]/i.test(text.replace(/actions\/checkout@v\d+/g, '')));
  assert.ok(!/AIza|ghp_|github_pat_/.test(text));
});

test('the links open the right pages of the private repository, with the file filled in', () => {
  const links = setupLinks({ owner: 'someone', repo: 'car-records', branch: 'main' }, 'car-maintenance');
  assert.equal(links.secret, 'https://github.com/someone/car-records/settings/secrets/actions/new');
  const url = new URL(links.file);
  assert.equal(url.origin + url.pathname, 'https://github.com/someone/car-records/new/main');
  assert.equal(url.searchParams.get('filename'), READER_FILE);
  assert.equal(url.searchParams.get('value'), workflowText('car-maintenance'));
  assert.match(setupLinks({ owner: 'someone', repo: 'car-records' }).file, /\/new\/main\?/);
});

test('the setup guide gives the same file, word for word', () => {
  const guide = readFileSync(new URL('../docs/setup.md', import.meta.url), 'utf8');
  const block = /```yaml\n([\s\S]*?)```/.exec(guide);
  assert.ok(block, 'the guide has the file in it');
  assert.equal(block[1], workflowText());
});
