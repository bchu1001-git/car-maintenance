// Sending an invoice to the reader through sync, and what comes back.

import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeGitHub } from './fake-github.js';
import { robotRuns } from './robot-run.js';
import { createClient } from '../js/sync/github.js';
import { syncRecords, READER_FILE } from '../js/sync/sync.js';
import { readRequest, readVisit } from '../js/sync/files.js';
import { emptyState, saveVisit, removeVisit } from '../js/ops.js';
import * as M from '../js/model.js';
import { ReadError } from '../robots/reader.mjs';
import { records, visit, car } from './fixtures.js';
import { reading } from './reading.js';

const T = (n) => `2026-11-05T0${n}:00:00.000Z`;
const ID = 'vabc2345678';
const page = (n) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, n, n, n]);
const queued = (id = ID, pages = 2) => ({ id, at: T(1), day: '2026-11-04', shop: 'Corner Garage', pictures: Array.from({ length: pages }, (_, i) => page(i + 1).toString('base64')) });
const start = () => records([visit('2026-04-11', 40000, 'oil', { id: 'vold', updated: T(0) })], { car: { ...car, updated: T(0) } });

function device(hub, name, state = emptyState()) {
  const client = createClient({ owner: 'someone', repo: 'car-records', token: 'good-key', fetch: hub.fetch });
  const d = {
    state, base: {}, outbox: [], asks: [],
    async sync(now = T(5)) {
      const out = await syncRecords({ client, local: d.state, base: d.base, device: name, now, outbox: d.outbox, asks: d.asks });
      d.state = out.state;
      d.base = out.base;
      d.outbox = d.outbox.filter((q) => !out.sentRequests.includes(q.id));
      d.asks = d.asks.filter((a) => !out.doneAsks.includes(a.id));
      return out;
    },
    waiting: () => Object.values(d.base.inbox || {}).map((x) => x.request),
  };
  return d;
}
const paths = (hub, prefix) => [...hub.files().keys()].filter((p) => p.startsWith(prefix)).sort();

test('an invoice goes up as one change: the request and its cut pictures', async () => {
  const hub = fakeGitHub();
  const phone = device(hub, 'iPhone', start());
  await phone.sync();
  phone.outbox.push(queued());
  const before = hub.history().length;
  const out = await phone.sync();
  assert.equal(hub.history().length, before + 1);
  assert.equal(hub.history()[0], 'iPhone: invoice sent to be read');
  assert.deepEqual(paths(hub, 'inbox/'), [`inbox/${ID}.json`, `inbox/${ID}/1.jpg`, `inbox/${ID}/2.jpg`]);
  assert.ok(hub.bytes(`inbox/${ID}/2.jpg`).equals(page(2)));
  assert.deepEqual(readRequest(hub.files().get(`inbox/${ID}.json`), ID), { v: 1, id: ID, at: T(1), day: '2026-11-04', by: 'iPhone', pages: 2, shop: 'Corner Garage' });
  assert.deepEqual(out.sentRequests, [ID]);
  assert.deepEqual(phone.outbox, []);
  assert.deepEqual(phone.waiting().map((r) => r.id), [ID]);
  assert.equal(out.base.reader, false);

  // Nothing more to send, and the request is not downloaded again.
  hub.forgetCalls();
  const again = await phone.sync();
  assert.equal(again.sent, 0);
  assert.deepEqual(hub.calls().filter((c) => c.includes('/git/blobs')), []);
  assert.deepEqual(phone.waiting().map((r) => r.id), [ID]);
});

test('the reader turns it into a visit to check, on every device, with the pictures kept', async () => {
  const hub = fakeGitHub();
  const phone = device(hub, 'iPhone', start());
  const mac = device(hub, 'Mac');
  await phone.sync();
  phone.outbox.push(queued());
  await phone.sync();
  assert.deepEqual(await robotRuns(hub, async () => reading(), T(2)), { read: [ID], failed: [], cleared: [] });

  for (const d of [phone, mac]) {
    await d.sync();
    assert.deepEqual(M.toCheck(d.state).map((v) => v.id), [ID]);
    assert.deepEqual(M.kept(d.state).map((v) => v.id), ['vold']);
    assert.deepEqual(d.waiting(), []);
    assert.deepEqual(Object.keys(d.base.pictures).sort(), [`pictures/${ID}/1.jpg`, `pictures/${ID}/2.jpg`]);
  }
  assert.deepEqual(paths(hub, 'inbox/'), []);

  // Checked and kept on the Mac: an ordinary visit from then on, on the phone too.
  const { review, reading: remarks, ...checked } = M.toCheck(mac.state)[0];
  mac.state = saveVisit(mac.state, { ...checked, miles: 41260 }, T(6));
  await mac.sync(T(6));
  const onGitHub = readVisit(hub.files().get(`visits/${ID}.json`), ID);
  assert.equal(onGitHub.review, undefined);
  assert.equal(onGitHub.pictures, 2);
  assert.equal(onGitHub.miles, 41260);
  await phone.sync(T(7));
  assert.deepEqual(M.toCheck(phone.state), []);
  assert.deepEqual(M.kept(phone.state).map((v) => v.id).sort(), [ID, 'vold']);
  assert.deepEqual(paths(hub, 'pictures/'), [`pictures/${ID}/1.jpg`, `pictures/${ID}/2.jpg`]);
});

test('throwing a reading away takes its pictures with it', async () => {
  const hub = fakeGitHub();
  const phone = device(hub, 'iPhone', start());
  phone.outbox.push(queued());
  await phone.sync();
  await robotRuns(hub, async () => reading(), T(2));
  await phone.sync();
  phone.state = removeVisit(phone.state, ID, T(6));
  await phone.sync(T(6));
  assert.deepEqual(paths(hub, 'pictures/'), []);
  assert.deepEqual(paths(hub, 'visits/'), ['visits/vold.json']);
  assert.deepEqual(phone.base.pictures, {});
});

test('a request the reader could not read says why; it can be sent again or thrown away', async () => {
  const hub = fakeGitHub();
  const phone = device(hub, 'iPhone', start());
  phone.outbox.push(queued());
  await phone.sync();
  await robotRuns(hub, async () => { throw new ReadError('The AI service is at its limit for now. Try again in a while.'); }, T(2));
  await phone.sync();
  assert.equal(phone.waiting()[0].error, 'The AI service is at its limit for now. Try again in a while.');
  assert.equal(phone.waiting()[0].tries, 1);

  phone.asks.push({ id: ID, what: 'again' });
  await phone.sync(T(6));
  assert.equal(hub.history()[0], 'iPhone: invoice sent to be read again');
  const again = readRequest(hub.files().get(`inbox/${ID}.json`), ID);
  assert.equal(again.error, undefined);
  assert.equal(again.asked, T(6));
  assert.equal(again.tries, 1);
  assert.deepEqual(phone.asks, []);
  assert.equal(phone.waiting()[0].error, undefined);

  await robotRuns(hub, async () => { throw new ReadError('Still busy.'); }, T(7));
  await phone.sync();
  assert.equal(phone.waiting()[0].tries, 2);
  phone.asks.push({ id: ID, what: 'discard' });
  await phone.sync();
  assert.equal(hub.history()[0], 'iPhone: invoice discarded');
  assert.deepEqual(paths(hub, 'inbox/'), []);
  assert.deepEqual(phone.waiting(), []);

  // Asking about one that is no longer there is simply done with.
  phone.asks.push({ id: ID, what: 'again' });
  const out = await phone.sync();
  assert.equal(out.sent, 0);
  assert.deepEqual(phone.asks, []);
});

test('when another device syncs first, the pictures are not stored twice', async () => {
  const hub = fakeGitHub();
  const phone = device(hub, 'iPhone', start());
  await phone.sync();
  phone.outbox.push(queued());
  hub.onNextMove(() => hub.write('notes.txt', 'someone else'));
  hub.forgetCalls();
  await phone.sync();
  assert.equal(hub.calls().filter((c) => c === 'POST /git/blobs').length, 2);
  assert.deepEqual(paths(hub, 'inbox/').length, 3);
  assert.equal(hub.files().get('notes.txt'), 'someone else');
});

test('an invoice already read or thrown away is not sent again', async () => {
  const hub = fakeGitHub();
  const phone = device(hub, 'iPhone', start());
  phone.outbox.push(queued());
  await phone.sync();
  await robotRuns(hub, async () => reading(), T(2));
  phone.outbox.push(queued());                  // the same one, still on the device for some reason
  let out = await phone.sync();
  assert.deepEqual(paths(hub, 'inbox/'), []);
  assert.deepEqual(out.sentRequests, [ID]);
  phone.state = removeVisit(phone.state, ID, T(6));
  phone.outbox.push(queued());
  out = await phone.sync(T(6));
  assert.deepEqual(paths(hub, 'inbox/'), []);
  assert.deepEqual(phone.outbox, []);
});

test('the app can tell whether the reader has been set up', async () => {
  const hub = fakeGitHub();
  const phone = device(hub, 'iPhone', start());
  assert.equal((await phone.sync()).base.reader, false);
  hub.write(READER_FILE, 'name: Read invoices\n');
  assert.equal((await phone.sync()).base.reader, true);
  assert.equal(hub.files().get(READER_FILE), 'name: Read invoices\n');
});

test('files of other kinds in inbox and pictures are never touched', async () => {
  const hub = fakeGitHub();
  const phone = device(hub, 'iPhone', start());
  hub.write('inbox/notes.txt', 'mine');
  hub.write('pictures/holiday.jpg', 'mine too');
  hub.write('inbox/job-abc.json', '{}');
  phone.outbox.push(queued());
  await phone.sync();
  phone.asks.push({ id: ID, what: 'discard' });
  await phone.sync();
  assert.deepEqual(paths(hub, 'inbox/'), ['inbox/job-abc.json', 'inbox/notes.txt']);
  assert.deepEqual(paths(hub, 'pictures/'), ['pictures/holiday.jpg']);
});
