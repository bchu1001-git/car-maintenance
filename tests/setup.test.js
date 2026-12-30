// The files that start the reader and the daily check, and the pages the owner is sent to.

import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { workflowText, setupLinks, appName, READER_FILE, SECRET_NAME } from '../js/reader-setup.js';
import { checkWorkflowText, checkLinks, todoRepo, cleanZone, checkHour, CHECK_FILE, TODO_SECRET, RUNS, TODO_PLACEHOLDER } from '../js/check-setup.js';
import { ODOMETER_TITLE } from '../js/alerts.js';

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

// ---------- the daily check ----------

test('the repository ToDo syncs with is taken as a name, as owner/name, or as its address', () => {
  assert.deepEqual(todoRepo('todo-data'), { owner: '', name: 'todo-data' });
  assert.deepEqual(todoRepo(' someone/todo-data '), { owner: 'someone', name: 'todo-data' });
  assert.deepEqual(todoRepo('https://github.com/someone/todo-data.git'), { owner: 'someone', name: 'todo-data' });
  for (const bad of ['', '   ', 'a b', 'someone/todo data', 'x/y/z', 'name: evil', 'a\nb', '${{ secrets.X }}']) assert.equal(todoRepo(bad), null, bad);
});

test('only something shaped like a time zone goes into the file', () => {
  assert.equal(cleanZone('America/Chicago'), 'America/Chicago');
  assert.equal(cleanZone('America/Argentina/Buenos_Aires'), 'America/Argentina/Buenos_Aires');
  assert.equal(cleanZone('Etc/GMT+5'), 'Etc/GMT+5');
  for (const bad of ['', undefined, 'UTC\n  X: 1', 'a: b', 'America/Chicago # x', '${{ x }}']) assert.equal(cleanZone(bad), 'UTC');
});

test('the check is timed for about five in the morning where the device is', () => {
  assert.equal(checkHour(0), 5);
  assert.equal(checkHour(-300), 10);       // New York in winter
  assert.equal(checkHour(-480), 13);       // Los Angeles in winter
  assert.equal(checkHour(420), 22);        // Ho Chi Minh City: the evening before, on GitHub's clock
  assert.equal(checkHour(330), 0);         // half-hour zones round
  assert.equal(checkHour(NaN), 5);
});

test('the check’s file runs each morning, by hand, and on a reply to the odometer email', () => {
  const text = checkWorkflowText({ app: 'my-car', zone: 'America/Chicago', hour: 11, todo: todoRepo('todo-data') });
  assert.match(text, /^ {4}- cron: '17 11 \* \* \*'$/m);
  assert.match(text, /^ {2}workflow_dispatch:$/m);
  for (const run of Object.values(RUNS)) assert.match(text, new RegExp('^ {10}- ' + run + '$', 'm'));
  assert.match(text, new RegExp('^ {8}default: ' + RUNS.daily + '$', 'm'));
  assert.match(text, /^ {2}issue_comment:\n {4}types: \[created\]$/m);
  assert.match(text, /^ {2}contents: write\n {2}issues: write$/m);
  assert.match(text, /^ {10}repository: \$\{\{ github\.repository_owner \}\}\/my-car$/m);
  assert.match(text, /^ {10}CAR_ZONE: America\/Chicago$/m);
  assert.match(text, /^ {10}CAR_APP: my-car$/m);
  assert.match(text, /^ {10}TODO_REPO: \$\{\{ github\.repository_owner \}\}\/todo-data$/m);
  assert.match(text, new RegExp('^ {10}' + TODO_SECRET + ': \\$\\{\\{ secrets\\.' + TODO_SECRET + ' \\}\\}$', 'm'));
  assert.match(text, /^ {8}run: node app\/robots\/daily-check\.mjs records$/m);
  assert.ok(text.endsWith('\n'));
  assert.ok(!/\t/.test(text), 'no tabs: the file is YAML');
});

test('only the owner’s reply to the odometer email starts the check, and the reply is never run as a command', () => {
  const text = checkWorkflowText();
  assert.ok(text.includes("github.event.comment.user.login == github.repository_owner && startsWith(github.event.issue.title, '" + ODOMETER_TITLE + "')"));
  const run = text.slice(text.indexOf('        run:'));
  assert.ok(!run.includes('${{'), 'what was typed reaches the program as data, through the environment');
  assert.match(text, /^ {10}REPLY_TEXT: \$\{\{ github\.event\.comment\.body \}\}$/m);
});

test('a ToDo repository under another account is named in full; a bad hour falls back', () => {
  const text = checkWorkflowText({ todo: todoRepo('other/todo-data'), hour: 99 });
  assert.match(text, /^ {10}TODO_REPO: other\/todo-data$/m);
  assert.match(text, /^ {4}- cron: '17 10 \* \* \*'$/m);
});

test('as it stands in the guide, the check’s file names no account and holds no key', () => {
  const text = checkWorkflowText();
  assert.ok(text.includes('/' + TODO_PLACEHOLDER));
  assert.ok(!/github\.com\/|@[a-z]/i.test(text.replace(/actions\/checkout@v\d+/g, '')));
  assert.ok(!/AIza|ghp_|github_pat_/.test(text));
});

test('the check’s links open the right pages, with the file filled in', () => {
  const options = { app: 'car-maintenance', zone: 'Europe/Paris', hour: 4, todo: todoRepo('todo-data') };
  const links = checkLinks({ owner: 'someone', repo: 'car-records', branch: 'main' }, options);
  assert.equal(links.secret, 'https://github.com/someone/car-records/settings/secrets/actions/new');
  assert.equal(links.run, 'https://github.com/someone/car-records/actions/workflows/car-check.yml');
  assert.match(links.key, /^https:\/\/github\.com\/settings\/personal-access-tokens\/new\?/);
  const url = new URL(links.file);
  assert.equal(url.origin + url.pathname, 'https://github.com/someone/car-records/new/main');
  assert.equal(url.searchParams.get('filename'), CHECK_FILE);
  assert.equal(url.searchParams.get('value'), checkWorkflowText(options));
});

test('neither file has a value that YAML would read as something else', () => {
  // With no YAML reader to hand, check the two mistakes that are easy to make in a value that is
  // not in quotes: a colon followed by a space, and a space followed by a hash.
  for (const text of [workflowText(), checkWorkflowText(), checkWorkflowText({ zone: 'America/Chicago', hour: 3, todo: todoRepo('someone/todo-data') })]) {
    for (const line of text.split('\n')) {
      if (!line.trim() || line.trim().startsWith('#')) continue;
      const m = /^\s*(?:- )?(?:[A-Za-z_-]+): (.*)$/.exec(line);
      const value = m ? m[1] : line.replace(/^\s*- /, '');
      if (/^(".*"|'.*')$/.test(value)) continue;
      assert.ok(!/: | #/.test(value), 'needs quotes: ' + line);
    }
  }
});

test('the setup guide gives the check’s file too, word for word', () => {
  const guide = readFileSync(new URL('../docs/setup.md', import.meta.url), 'utf8');
  const blocks = [...guide.matchAll(/```yaml\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.equal(blocks.length, 2, 'the guide has both files in it');
  assert.equal(blocks[1], checkWorkflowText());
});
