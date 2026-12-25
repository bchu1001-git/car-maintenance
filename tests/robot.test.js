// The reader robot: asking the AI service, working through the inbox, and saving the result.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { read, request, answerOf, ReadError, SCHEMA, INSTRUCTION, MODEL } from '../robots/reader.mjs';
import { processRequests, save } from '../robots/read-invoice.mjs';
import { serializeRequest, readRequest, readVisit, serializeVisit, serializeDeleted } from '../js/sync/files.js';
import { visitFromReading, READER_ITEMS } from '../js/invoice.js';
import { reading, READING } from './reading.js';

const KEY = 'made-up-key';
const picture = { data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), type: 'image/jpeg' };
const answer = (value) => ({ ok: true, status: 200, json: async () => ({ status: 'completed', output_text: JSON.stringify(value) }) });
const refuse = (status) => ({ ok: false, status, json: async () => ({ error: { message: 'no' } }) });

// ---------- asking the service ----------

test('one request carries the instruction, the pictures and nothing else', () => {
  const body = request([picture, picture]);
  assert.equal(body.model, MODEL);
  assert.equal(body.store, false);
  assert.equal(body.system_instruction, INSTRUCTION);
  assert.deepEqual(body.input.map((p) => p.type), ['text', 'image', 'image']);
  assert.equal(body.input[1].data, picture.data.toString('base64'));
  assert.equal(body.input[1].mime_type, 'image/jpeg');
  assert.match(body.input[0].text, /2 pictures of the one invoice/);
  assert.deepEqual(body.response_format.schema.properties.jobs.items.properties.item.enum, READER_ITEMS);
  assert.deepEqual(Object.keys(body).sort(), ['input', 'model', 'response_format', 'store', 'system_instruction']);
  assert.equal(SCHEMA.required.length, Object.keys(SCHEMA.properties).length);
});

test('the key goes in a header and nowhere else', async () => {
  const seen = [];
  const out = await read({ pictures: [picture], key: KEY, send: async (url, options) => { seen.push({ url, options }); return answer(READING); } });
  assert.deepEqual(out, READING);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].options.headers['x-goog-api-key'], KEY);
  assert.ok(!seen[0].url.includes(KEY));
  assert.ok(!seen[0].options.body.includes(KEY));
});

test('a busy service is asked once more, and only once', async () => {
  let n = 0;
  const out = await read({ pictures: [picture], key: KEY, wait: 0, send: async () => (++n === 1 ? refuse(429) : answer(READING)) });
  assert.deepEqual(out, READING);
  assert.equal(n, 2);
  n = 0;
  await assert.rejects(read({ pictures: [picture], key: KEY, wait: 0, send: async () => { n += 1; return refuse(503); } }), /problem of its own \(503\)/);
  assert.equal(n, 2);
});

test('each refusal is put in words someone can act on', async () => {
  const fails = async (send) => { try { await read({ pictures: [picture], key: KEY, wait: 0, send }); } catch (err) { assert.ok(err instanceof ReadError); return err.message; } return ''; };
  assert.match(await fails(async () => refuse(403)), /did not accept the key/);
  assert.match(await fails(async () => refuse(404)), /needs an update/);
  assert.match(await fails(async () => { throw new Error('offline'); }), /could not be reached/);
  await assert.rejects(read({ pictures: [picture], key: '' }), /has no key/);
});

test('the answer is found however the service wraps it', () => {
  assert.deepEqual(answerOf({ status: 'completed', output_text: '```json\n{"a":1}\n```' }), { a: 1 });
  assert.deepEqual(answerOf({ steps: [{ type: 'model_output', content: [{ type: 'text', text: '{"a":' }, { type: 'text', text: '2}' }] }] }), { a: 2 });
  assert.deepEqual(answerOf({ outputs: [{ type: 'text', text: '{"a":3}' }] }), { a: 3 });
  for (const bad of [null, {}, { output_text: 'sorry' }, { output_text: '{not json}' }, { status: 'failed', output_text: '{"a":1}' }]) assert.throws(() => answerOf(bad), ReadError);
});

// ---------- working through the inbox ----------

const AT = '2026-11-05T08:30:00.000Z';
const NOW = '2026-11-05T08:31:00.000Z';
async function library(requests = [{ id: 'vabc2345678', pages: 2 }]) {
  const dir = await mkdtemp(path.join(tmpdir(), 'car-robot-'));
  await mkdir(path.join(dir, 'visits'), { recursive: true });
  await writeFile(path.join(dir, 'car.json'), '{}\n');
  for (const r of requests) {
    await mkdir(path.join(dir, 'inbox', r.id), { recursive: true });
    await writeFile(path.join(dir, 'inbox', r.id + '.json'), serializeRequest({ v: 1, id: r.id, at: AT, by: 'iPhone', pages: r.pages, shop: 'Corner Garage', ...r.extra }));
    for (let n = 1; n <= r.pages; n += 1) await writeFile(path.join(dir, 'inbox', r.id, n + '.jpg'), Buffer.concat([picture.data, Buffer.from([n])]));
  }
  return dir;
}
const there = (file) => stat(file).then(() => true, () => false);
const run = (dir, read) => processRequests(dir, { read, now: () => NOW });

test('a request is read into a visit to check, and its pictures are kept beside it', async (t) => {
  const dir = await library();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const seen = [];
  const out = await run(dir, async ({ pictures }) => { seen.push(pictures.length); return reading(); });
  assert.deepEqual(out, { read: ['vabc2345678'], failed: [], cleared: [] });
  assert.deepEqual(seen, [2]);
  const v = readVisit(await readFile(path.join(dir, 'visits/vabc2345678.json'), 'utf8'), 'vabc2345678');
  assert.equal(v.review, true);
  assert.equal(v.shop, 'Corner Garage');
  assert.equal(v.pictures, 2);
  assert.equal(v.updated, NOW);
  assert.deepEqual(await readdir(path.join(dir, 'pictures/vabc2345678')), ['1.jpg', '2.jpg']);
  assert.deepEqual(await readdir(path.join(dir, 'inbox')), []);
  assert.equal(await readFile(path.join(dir, 'car.json'), 'utf8'), '{}\n');
});

test('a page with no date gets the day it was on the device, not the day it was in London', async (t) => {
  // Sent at 8:30 in the evening on the 4th in Seattle, which is already the 5th by the request's clock.
  const dir = await library([{ id: 'vabc2345678', pages: 1, extra: { at: '2026-11-05T04:30:00.000Z', day: '2026-11-04' } }, { id: 'vold2345678', pages: 1, extra: { at: '2026-11-05T04:30:00.000Z' } }]);
  t.after(() => rm(dir, { recursive: true, force: true }));
  await run(dir, async () => reading((r) => { r.date = ''; }));
  const made = async (id) => readVisit(await readFile(path.join(dir, 'visits', id + '.json'), 'utf8'), id);
  assert.equal((await made('vabc2345678')).date, '2026-11-04');
  assert.equal((await made('vabc2345678')).reading.date, 'sent');
  assert.equal((await made('vold2345678')).date, '2026-11-05');     // an older request, with no day of its own
});

test('a request that cannot be read says why, and waits for the owner', async (t) => {
  const dir = await library();
  t.after(() => rm(dir, { recursive: true, force: true }));
  let out = await run(dir, async () => { throw new ReadError('The AI service is at its limit for now. Try again in a while.'); });
  assert.deepEqual(out.failed, [{ id: 'vabc2345678', reason: 'The AI service is at its limit for now. Try again in a while.' }]);
  const r = readRequest(await readFile(path.join(dir, 'inbox/vabc2345678.json'), 'utf8'), 'vabc2345678');
  assert.equal(r.error, 'The AI service is at its limit for now. Try again in a while.');
  assert.equal(r.failed, NOW);
  assert.equal(r.tries, 1);
  assert.ok(await there(path.join(dir, 'inbox/vabc2345678/1.jpg')));
  assert.ok(!(await there(path.join(dir, 'visits/vabc2345678.json'))));

  // It is not read again by itself: the reader is not even asked.
  out = await run(dir, async () => { throw new Error('should not be asked'); });
  assert.deepEqual(out, { read: [], failed: [], cleared: [] });

  // "Try again" in the app takes the reason off, and the next run reads it.
  const { error, failed, ...again } = r;
  await writeFile(path.join(dir, 'inbox/vabc2345678.json'), serializeRequest({ ...again, asked: NOW }));
  out = await run(dir, async () => reading());
  assert.deepEqual(out.read, ['vabc2345678']);
});

test('pictures with no charged work, a missing picture and a fault each leave a reason', async (t) => {
  const dir = await library([{ id: 'vaaaaaaaaaa', pages: 1 }, { id: 'vbbbbbbbbbb', pages: 2 }, { id: 'vcccccccccc', pages: 1 }]);
  t.after(() => rm(dir, { recursive: true, force: true }));
  await rm(path.join(dir, 'inbox/vbbbbbbbbbb/2.jpg'));
  let n = 0;
  const out = await run(dir, async () => { n += 1; if (n === 1) return reading((r) => { r.jobs = []; }); throw new TypeError('x is not a function'); });
  assert.deepEqual(out.failed, [
    { id: 'vaaaaaaaaaa', reason: 'No charged work could be found in this picture.' },
    { id: 'vbbbbbbbbbb', reason: 'A picture is missing from what was sent. Send the invoice again.' },
    { id: 'vcccccccccc', reason: 'The reader stopped with a fault: x is not a function' },
  ]);
});

test('a request already read, or thrown away meanwhile, is only tidied up', async (t) => {
  const dir = await library([{ id: 'vaaaaaaaaaa', pages: 1 }, { id: 'vbbbbbbbbbb', pages: 1 }]);
  t.after(() => rm(dir, { recursive: true, force: true }));
  const made = visitFromReading(reading(), { id: 'vaaaaaaaaaa', pages: 1, sentOn: '2026-11-05', now: AT }).visit;
  await writeFile(path.join(dir, 'visits/vaaaaaaaaaa.json'), serializeVisit(made));
  await writeFile(path.join(dir, 'deleted.json'), serializeDeleted([{ kind: 'visit', id: 'vbbbbbbbbbb', at: NOW }]));
  const out = await run(dir, async () => { throw new Error('should not be asked'); });
  assert.deepEqual(out, { read: [], failed: [], cleared: ['vaaaaaaaaaa', 'vbbbbbbbbbb'] });
  assert.deepEqual(await readdir(path.join(dir, 'inbox')), []);
  assert.deepEqual(await readdir(path.join(dir, 'pictures')), ['vaaaaaaaaaa']);
  assert.equal(await readFile(path.join(dir, 'visits/vaaaaaaaaaa.json'), 'utf8'), serializeVisit(made));
});

test('other files in the inbox, and requests it does not understand, are left alone', async (t) => {
  const dir = await library([]);
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(path.join(dir, 'inbox'), { recursive: true });
  await writeFile(path.join(dir, 'inbox/notes.txt'), 'mine');
  await writeFile(path.join(dir, 'inbox/vzzzzzzzzzz.json'), '{"id":"vzzzzzzzzzz","pages":99}');
  const out = await run(dir, async () => reading());
  assert.deepEqual(out, { read: [], failed: [], cleared: [] });
  assert.deepEqual((await readdir(path.join(dir, 'inbox'))).sort(), ['notes.txt', 'vzzzzzzzzzz.json']);
});

// ---------- saving the result ----------

test('the result is saved even when a device synced in the meantime', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'car-git-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
  const old = { ...process.env };
  Object.assign(process.env, env);
  t.after(() => { for (const k of Object.keys(env)) if (!(k in old)) delete process.env[k]; else process.env[k] = old[k]; });
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@users.noreply.github.com', ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const bare = path.join(root, 'remote.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare], { env });
  const seed = path.join(root, 'seed');
  execFileSync('git', ['clone', '-q', bare, seed], { env, stdio: 'ignore' });
  await writeFile(path.join(seed, 'car.json'), '{}\n');
  await mkdir(path.join(seed, 'inbox/vabc2345678'), { recursive: true });
  await writeFile(path.join(seed, 'inbox/vabc2345678.json'), serializeRequest({ v: 1, id: 'vabc2345678', at: AT, by: 'iPhone', pages: 1, shop: '' }));
  await writeFile(path.join(seed, 'inbox/vabc2345678/1.jpg'), picture.data);
  git(seed, 'add', '-A'); git(seed, 'commit', '-q', '-m', 'iPhone: invoice sent'); git(seed, 'push', '-q', 'origin', 'HEAD:main');

  const robot = path.join(root, 'robot');
  execFileSync('git', ['clone', '-q', '--depth', '1', pathToUrl(bare), robot], { env, stdio: 'ignore' });
  await processRequests(robot, { read: async () => reading(), now: () => NOW });

  // A device syncs something else before the robot is done.
  await writeFile(path.join(seed, 'readings.json'), '[]\n');
  git(seed, 'add', '-A'); git(seed, 'commit', '-q', '-m', 'iPhone: odometer updated'); git(seed, 'push', '-q', 'origin', 'HEAD:main');

  assert.equal(save(robot, 'Reader: 1 invoice read', { pause: 10 }), true);
  const files = git(bare, 'ls-tree', '-r', '--name-only', 'main').trim().split('\n').sort();
  assert.deepEqual(files, ['car.json', 'pictures/vabc2345678/1.jpg', 'readings.json', 'visits/vabc2345678.json']);
  assert.equal(save(robot, 'Reader: nothing to do'), false);
});

function pathToUrl(p) { return 'file://' + p; }
