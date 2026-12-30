// A saved copy of the records: what goes into one, reading one back, and what loading it changes.

import test from 'node:test';
import assert from 'node:assert/strict';
import { copyText, readCopy, compareCopy, loadCopy, differences, COPY } from '../js/copy.js';
import * as O from '../js/ops.js';
import { mergeRecords } from '../js/sync/merge.js';
import { syncRecords } from '../js/sync/sync.js';
import { createClient } from '../js/sync/github.js';
import { fakeGitHub } from './fake-github.js';
import { visit, records } from './fixtures.js';

const T1 = '2026-06-01T10:00:00.000Z';
const T2 = '2026-07-01T10:00:00.000Z';
const NOW = '2026-08-01T10:00:00.000Z';
const v = (id, over = {}) => visit('2026-04-11', 41000, 'oil', { id, updated: T1, ...over });
const base = () => O.addReading(records([v('a'), v('b', { date: '2026-05-02', miles: 41900 }), v('c', { date: '2026-05-20', miles: 42300 })]), { date: '2026-05-25', miles: 42400 }, T1);
const copyOf = (state, at = T1) => readCopy(copyText(state, at)).copy;
const byId = (state, id) => state.visits.find((x) => x.id === id);
const ids = (list) => list.map((x) => x.id).sort();

test('a copy holds the records and reads back the same', () => {
  const state = base();
  const got = readCopy(copyText(state, T1));
  assert.equal(got.ok, true);
  assert.equal(got.skipped, 0);
  assert.equal(got.copy.saved, T1);
  assert.deepEqual(ids(got.copy.visits), ['a', 'b', 'c']);
  assert.deepEqual(got.copy.visits.find((x) => x.id === 'b'), byId(state, 'b'));
  assert.deepEqual(got.copy.readings, state.readings);
  assert.equal(got.copy.car.name, state.car.name);
  const text = JSON.parse(copyText(state, T1));
  assert.deepEqual([text.app, text.copy], ['Car', 1]);      // one car is still written as shape 1
  assert.equal(COPY, 2);
});

test('a reading of an invoice that nobody has checked is not in a copy, and is not loaded from one', () => {
  const state = records([v('a'), v('r', { review: true })]);
  assert.deepEqual(ids(JSON.parse(copyText(state, T1)).visits), ['a']);
  const old = readCopy(JSON.stringify(state));
  assert.deepEqual(ids(old.copy.visits), ['a']);
  assert.equal(old.skipped, 0);
});

test('a copy saved before copies had a number is read too', () => {
  const got = readCopy(JSON.stringify(base(), null, 2));
  assert.equal(got.ok, true);
  assert.equal(got.copy.saved, null);
  assert.equal(got.copy.visits.length, 3);
  assert.equal(got.copy.readings.length, 1);
});

test('a file that is not a copy is refused, and so is a copy from a newer version', () => {
  for (const text of ['', 'hello', '[]', '{}', '{"visits":[]}', '{"car":{},"visits":"x"}', JSON.stringify({ app: 'Todo', car: {}, visits: [] }), JSON.stringify({ app: 'Car', copy: 'x', car: {}, visits: [] })]) {
    const got = readCopy(text);
    assert.equal(got.ok, false, text);
    assert.match(got.why, /not a copy saved by this app/);
  }
  const newer = JSON.parse(copyText(base(), T1));
  assert.match(readCopy(JSON.stringify({ ...newer, copy: COPY + 1 })).why, /newer version/);
  assert.match(readCopy(JSON.stringify({ ...newer, v: 2 })).why, /newer version/);
});

test('what cannot be read in a copy is left out and counted', () => {
  const data = JSON.parse(copyText(base(), T1));
  data.visits.push({ id: 'zz', date: 'June' }, { ...data.visits[0] }, 'nonsense', { ...data.visits[1], id: 'Bad Id' });
  data.readings.push({ id: 'r9', date: '2026-06-01', miles: -5 }, { ...data.readings[0] });
  const got = readCopy(JSON.stringify(data));
  assert.equal(got.ok, true);
  assert.equal(got.copy.visits.length, 3);
  assert.equal(got.copy.readings.length, 1);
  assert.equal(got.skipped, 6);
  // A car that cannot be read is not taken, and the visits still are.
  data.car.rules = { nonsense: {} };
  assert.equal(readCopy(JSON.stringify(data)).copy.car, null);
});

test('comparing a copy with the records: missing, different, the same, and only here', () => {
  const then = base();
  const copy = copyOf(then);
  let now = O.removeVisit(then, 'a', T2);
  now = O.saveVisit(now, { ...byId(now, 'b'), shop: 'Another Shop' }, T2);
  now = O.saveVisit(now, visit('2026-07-04', 43000, 'wipers', { id: 'd' }), T2);
  const found = compareCopy(now, copy);
  assert.deepEqual(ids(found.visits.missing), ['a']);
  assert.deepEqual(found.visits.different.map((d) => [d.now.id, d.now.shop, d.then.shop]), [['b', 'Another Shop', byId(then, 'b').shop]]);
  assert.equal(found.visits.same, 1);
  assert.deepEqual(ids(found.visits.extra), ['d']);
  assert.equal(found.car, false);
  assert.deepEqual([found.readings.missing.length, found.readings.different.length], [0, 0]);
});

test('a visit that differs only in when it was last saved is the same', () => {
  const then = base();
  const now = { ...then, visits: then.visits.map((x) => ({ ...x, updated: T2 })) };
  const found = compareCopy(now, copyOf(then));
  assert.equal(found.visits.same, 3);
  assert.equal(found.visits.different.length, 0);
  assert.equal(loadCopy(now, copyOf(then), { all: true, now: NOW }), now, 'nothing to do, so nothing changes');
});

test('bringing back what is missing: a removed visit returns, and nothing that is here is touched', () => {
  const then = base();
  let now = O.removeVisit(then, 'a', T2);
  now = O.saveVisit(now, { ...byId(now, 'b'), shop: 'Another Shop' }, T2);
  now = O.saveVisit(now, visit('2026-07-04', 43000, 'wipers', { id: 'd' }), T2);
  now = O.renameCar(now, 'Renamed', T2);
  const out = loadCopy(now, copyOf(then), { now: NOW });
  assert.deepEqual(ids(out.visits), ['a', 'b', 'c', 'd']);
  assert.equal(byId(out, 'a').updated, NOW, 'stamped now, so that it wins over its removal everywhere');
  assert.ok(!out.deleted.some((d) => d.kind === 'visit' && d.id === 'a'));
  assert.equal(byId(out, 'b').shop, 'Another Shop');
  assert.equal(byId(out, 'b').updated, T2);
  assert.equal(out.car.name, 'Renamed');
});

test('going back to the copy: what differs is put back too, the car included, and nothing is removed', () => {
  const then = O.setItemNote(O.setRule(base(), 'oil', { off: true }, T1), 'oil', '0W-20', T1);
  let now = O.removeVisit(then, 'a', T2);
  now = O.saveVisit(now, { ...byId(now, 'b'), shop: 'Another Shop' }, T2);
  now = O.saveVisit(now, visit('2026-07-04', 43000, 'wipers', { id: 'd' }), T2);
  now = O.setItemNote(O.resetRule(O.renameCar(now, 'Renamed', T2), 'oil', T2), 'oil', 'changed', T2);
  assert.equal(compareCopy(now, copyOf(then)).car, true);
  const out = loadCopy(now, copyOf(then), { all: true, now: NOW });
  assert.deepEqual(ids(out.visits), ['a', 'b', 'c', 'd'], 'the visit added since stays');
  assert.equal(byId(out, 'b').shop, byId(then, 'b').shop);
  assert.equal(byId(out, 'b').updated, NOW);
  assert.equal(byId(out, 'c').updated, T1, 'one that was the same is left alone');
  assert.equal(out.car.name, then.car.name);
  assert.deepEqual(out.car.rules, then.car.rules);
  assert.equal(out.car.updated, NOW);
  assert.deepEqual(out.itemNotes, then.itemNotes);
  const again = compareCopy(out, copyOf(then));
  assert.deepEqual([again.visits.missing.length, again.visits.different.length, again.car], [0, 0, false]);
});

test('a device with nothing on it takes the copy as it is, so that newer records elsewhere still win', () => {
  const then = base();
  const fresh = loadCopy(O.emptyState(), copyOf(then), { now: NOW });
  assert.deepEqual(ids(fresh.visits), ['a', 'b', 'c']);
  assert.ok(fresh.visits.every((x) => x.updated === T1), 'the visits keep their own stamps');
  assert.equal(fresh.car.name, then.car.name);
  assert.equal(fresh.readings.length, 1);
  assert.equal(fresh.readings[0].id, then.readings[0].id);
  // It then connects to records where b was changed and c was removed after the copy was saved.
  let live = O.saveVisit(then, { ...byId(then, 'b'), shop: 'Newer Shop' }, T2);
  live = O.removeVisit(live, 'c', T2);
  const merged = mergeRecords(fresh, { ...live, visits: live.visits }).state;
  assert.equal(merged.visits.find((x) => x.id === 'b').shop, 'Newer Shop');
  assert.deepEqual(ids(merged.visits), ['a', 'b']);
  assert.equal(merged.readings.length, 1);
});

test('odometer readings: a missing day comes back, and a day that differs only when going back', () => {
  const then = O.addReading(base(), { date: '2026-06-10', miles: 42800 }, T1);
  const removedId = then.readings.find((r) => r.date === '2026-06-10').id;
  let now = O.removeReading(then, removedId, T2);
  now = O.addReading(now, { date: '2026-05-25', miles: 42450 }, T2);           // the same day, retyped since
  const found = compareCopy(now, copyOf(then));
  assert.deepEqual([found.readings.missing.length, found.readings.different.length], [1, 1]);

  const some = loadCopy(now, copyOf(then), { now: NOW });
  const back = some.readings.find((r) => r.date === '2026-06-10');
  assert.equal(back.miles, 42800);
  assert.notEqual(back.id, removedId, 'a removal is for good, so it returns under a new id');
  assert.equal(some.readings.find((r) => r.date === '2026-05-25').miles, 42450, 'the retyped day is left alone');
  // It survives a merge with a copy of the records that still remembers the removal.
  assert.ok(mergeRecords(some, now).state.readings.some((r) => r.date === '2026-06-10' && r.miles === 42800));

  const all = loadCopy(now, copyOf(then), { all: true, now: NOW });
  assert.equal(all.readings.find((r) => r.date === '2026-05-25').miles, 42400);
  assert.equal(all.readings.filter((r) => r.date === '2026-05-25').length, 1);
});

test('a reading that came by email keeps saying so when it is brought back', () => {
  const then = O.addReading(base(), { date: '2026-06-10', miles: 42800, from: 'email' }, T1);
  const out = loadCopy(base(), copyOf(then), { now: NOW });
  assert.equal(out.readings.find((r) => r.date === '2026-06-10').from, 'email');
});

test('putting a visit back does nothing to one that is here, unless told to replace it', () => {
  const state = base();
  const other = { ...byId(state, 'a'), shop: 'Elsewhere', updated: T2 };
  assert.equal(O.restoreVisit(state, other, NOW), state);
  const forced = O.restoreVisit(state, other, NOW, { force: true });
  assert.equal(byId(forced, 'a').shop, 'Elsewhere');
  assert.equal(byId(forced, 'a').updated, NOW);
  assert.equal(forced.visits.length, 3);
});

test('what differs between two versions of a visit, in a few words', () => {
  const a = v('a', { shop: 'Corner Garage', jobs: [{ item: 'oil', amount: 8950 }] });
  assert.deepEqual(differences(a, { ...a, date: '2026-04-12' }), ['the date']);
  assert.deepEqual(differences(a, { ...a, miles: 41010, shop: 'Other' }), ['the mileage', 'the shop']);
  assert.deepEqual(differences(a, { ...a, jobs: [{ item: 'oil', amount: 9000 }] }), ['the cost']);
  assert.deepEqual(differences(a, { ...a, jobs: [{ item: 'oil', amount: 8950 }, { item: 'wipers', amount: 0 }] }), ['the jobs']);
  assert.deepEqual(differences(a, { ...a, note: 'Synthetic' }), ['a note']);
  assert.deepEqual(differences(a, { ...a, jobs: [{ item: 'oil', lines: [{ kind: 'part', text: 'Oil', amount: 8950 }] }] }), ['the details']);
});

test('a visit brought back on one device returns on GitHub and on the other device', async () => {
  const hub = fakeGitHub();
  const client = () => createClient({ owner: 'someone', repo: 'car-records', token: 'good-key', fetch: hub.fetch });
  const sync = async (d, now) => { const out = await syncRecords({ client: client(), local: d.state, base: d.base, device: d.name, now }); d.state = out.state; d.base = out.base; };
  const phone = { name: 'Phone', state: base(), base: {} };
  const mac = { name: 'Mac', state: O.emptyState(), base: {} };
  await sync(phone, T1);
  await sync(mac, T1);
  const copy = copyOf(phone.state);
  mac.state = O.removeVisit(mac.state, 'a', T2);
  await sync(mac, T2);
  await sync(phone, T2);
  assert.deepEqual(ids(phone.state.visits), ['b', 'c']);
  assert.ok(!hub.files().has('visits/a.json'));

  phone.state = loadCopy(phone.state, copy, { now: NOW });
  await sync(phone, NOW);
  assert.ok(hub.files().has('visits/a.json'));
  await sync(mac, NOW);
  assert.deepEqual(ids(mac.state.visits), ['a', 'b', 'c']);
  assert.ok(!mac.state.deleted.some((d) => d.kind === 'visit' && d.id === 'a'));
});
