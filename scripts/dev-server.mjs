// Serves the app on this Mac for trying it out:  node scripts/dev-server.mjs [port]
// It listens on this computer only. It also hands the app the records kept in ../records, if that
// folder exists, so the app has real history to show before it can sync. Reading only: nothing the
// app does is written back to those files.
//
// To try sync without GitHub, it also serves a stand-in that lives in memory and is gone when the
// server stops. In the browser's console, on this computer only:
//   localStorage.setItem('car.api', '/fake-github')
// then connect in Settings to any owner/name with the key  test-key.  The same server answers at
// http://localhost, http://127.0.0.1 and http://[::1]; a browser treats those as three separate
// devices, each with its own records. Add ?empty to an address to start one with nothing on it.
//
// The stand-in also plays the reader robot: a few seconds after an invoice arrives it runs the real
// robot (robots/read-invoice.mjs) with a made-up answer in place of the AI service, so the whole trip
// can be tried here with nothing leaving this computer. To change how it behaves while it runs:
//   curl -X POST http://localhost:5180/local/reader/off     the repository has no reader set up
//   curl -X POST http://localhost:5180/local/reader/on      it has one again
//   curl -X POST http://localhost:5180/local/reader/old     it has the file as it was for one car
//   curl -X POST http://localhost:5180/local/reader/crooked it has the new line, added out of place
//   curl -X POST http://localhost:5180/local/reader/fail    the next reading fails
//   curl -X POST http://localhost:5180/local/reader/run     run the robot now
// Started with CAR_READER=real and GEMINI_API_KEY set, the robot asks the real AI service instead,
// and only when told to with /local/reader/run. CAR_DUMP=folder writes every picture that arrives
// into that folder, so it can be looked at before anything is sent on.
//
// And it plays the daily check (robots/daily-check.mjs), with a made-up ToDo file and made-up issues
// held in memory in place of GitHub's:
//   curl -X POST http://localhost:5180/local/check/on             the repository has the check's file
//   curl -X POST http://localhost:5180/local/check/off            it has not
//   curl -X POST 'http://localhost:5180/local/check/run?day=2027-01-12'   run it as if on that day
//   curl -X POST http://localhost:5180/local/check/nokey          the next runs have no key for ToDo
//   curl -X POST http://localhost:5180/local/check/key            they have one again
//   curl -X POST 'http://localhost:5180/local/check/reply?issue=2&text=44700'   answer the odometer email
//   curl http://localhost:5180/local/check                        the made-up ToDo's tasks, and the issues
//
// And it can pretend the records were saved by a later version of the app, to try the safeguard:
//   curl -X POST 'http://localhost:5180/local/layout?n=2'         the pretend repository says layout 2
//   curl -X POST 'http://localhost:5180/local/layout'             it says nothing again (layout 1)

import { createServer } from 'node:http';
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { fakeGitHub } from '../tests/fake-github.js';
import { LAYOUT_FILE } from '../js/sync/files.js';
import { robotRuns } from '../tests/robot-run.js';
import { reading, fuelReading } from '../tests/reading.js';
import { READER_FILE, workflowText, coversFolders, FOLDERS_PATH } from '../js/reader-setup.js';
import { read as readWithAI, ReadError } from '../robots/reader.mjs';
import { inFolder } from '../tests/robot-run.js';
import { fakeTodo, fakeIssues } from '../tests/fake-todo.js';
import { dailyCheck, readReply } from '../robots/daily-check.mjs';
import { CHECK_FILE, checkWorkflowText } from '../js/check-setup.js';
import { today as todayHere } from '../js/dates.js';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RECORDS = path.resolve(APP, '..', 'records');
const PORT = Number(process.argv[2] || process.env.PORT || 5180);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const SERVED = ['index.html', 'manifest.webmanifest', 'sw.js', 'css', 'js', 'icons', 'vendor'];   // tests, scripts, robots and notes are not part of the app
const hub = fakeGitHub({ token: 'test-key', empty: false });

// ---------- the pretend reader ----------
const REAL = process.env.CAR_READER === 'real';
const DUMP = process.env.CAR_DUMP || '';
let failNext = false;
let robotTimer = null;
let robotBusy = false;
if (process.env.CAR_READER !== 'off') hub.write(READER_FILE, workflowText(), 'Add the reader');

async function standIn({ kind } = {}) {
  if (failNext) { failNext = false; throw new ReadError('The AI service is at its limit for now. Try again in a while.'); }
  return kind === 'fuel' ? fuelReading() : reading();
}
const realReader = ({ pictures, kind }) => readWithAI({ pictures, kind, key: process.env.GEMINI_API_KEY });

// The reader's file as it was when the app knew one car: it starts for the first car's pictures only.
const oldWorkflowText = () => workflowText().split('\n').filter((line) => !line.includes(FOLDERS_PATH)).join('\n');

async function runRobot() {
  if (robotBusy || !hub.files().has(READER_FILE)) return null;
  robotBusy = true;
  try { return await robotRuns(hub, REAL ? realReader : standIn); } finally { robotBusy = false; }
}

async function afterAChange() {
  const files = hub.files();
  if (DUMP) {
    await mkdir(DUMP, { recursive: true });
    for (const name of files.keys()) {
      const m = /^(?:cars\/c[a-z0-9]+\/)?inbox\/([vf][a-z0-9]+)\/(\d+)\.jpg$/.exec(name);
      if (m) await writeFile(path.join(DUMP, `${m[1]}-${m[2]}.jpg`), hub.bytes(name));
    }
  }
  if (REAL) return;
  // Like GitHub, the reader is started by what its own file names: the first car's requests, and
  // those of a car in a folder only when the file has the line for them.
  const folders = coversFolders(String(files.get(READER_FILE) || ''));
  const asks = folders ? /^(?:cars\/c[a-z0-9]+\/)?inbox\/[vf][a-z0-9]+\.json$/ : /^inbox\/[vf][a-z0-9]+\.json$/;
  const waiting = [...files].some(([name, text]) => asks.test(name) && !/"error"|"reading"/.test(String(text)));
  if (!waiting) return;
  clearTimeout(robotTimer);
  robotTimer = setTimeout(() => runRobot().catch((err) => console.log('The pretend reader stopped:', err.message)), 3000);
}

// ---------- the pretend daily check ----------
const todo = fakeTodo();
const issues = fakeIssues();
let hasKey = true;
const runCheck = (day) => inFolder(hub, 'Car check', (dir) => dailyCheck({
  dir, today: day, now: new Date().toISOString(), todo: hasKey ? todo : null, issues, owner: 'someone', site: 'http://localhost:' + PORT + '/',
}));
const checkState = () => ({ tasks: todo.tasks().map((t) => ({ id: t.id, title: t.title, date: t.date, reminder: t.reminder, description: t.description })), issues: issues.list });

function body(req) {
  return new Promise((resolve, reject) => {
    let text = '';
    req.on('data', (chunk) => { text += chunk; if (text.length > 2e7) reject(new Error('Too large')); });
    req.on('end', () => resolve(text));
    req.on('error', reject);
  });
}

async function records() {
  const read = async (name) => JSON.parse(await readFile(path.join(RECORDS, name), 'utf8'));
  const head = await read('car.json');
  const files = (await readdir(path.join(RECORDS, 'visits'))).filter((f) => f.endsWith('.json')).sort();
  return {
    v: 1, car: head.car, itemNotes: head.itemNotes || {},
    visits: await Promise.all(files.map((f) => read('visits/' + f))),
    readings: await read('readings.json').catch(() => []),
    deleted: await read('deleted.json').catch(() => []),
  };
}

const server = createServer(async (req, res) => {
  const send = (code, type, body) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(body); };
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/fake-github/')) {
      const text = await body(req);
      const rest = (url.pathname.slice('/fake-github'.length) + url.search).replace(/^\/repos\/[^/]+\/[^/?]+/, '');
      const [code, data] = hub.handle(req.method, rest, text ? JSON.parse(text) : null, req.headers.authorization);
      if (req.method === 'PATCH' && code === 200) afterAChange().catch(() => {});
      return send(code, 'application/json', JSON.stringify(data));
    }
    if (req.method === 'POST' && url.pathname.startsWith('/local/reader/')) {
      const what = url.pathname.slice('/local/reader/'.length);
      if (what === 'off') hub.write(READER_FILE, null, 'Remove the reader');
      else if (what === 'on') hub.write(READER_FILE, workflowText(), 'Add the reader');
      else if (what === 'old') hub.write(READER_FILE, oldWorkflowText(), 'Add the reader as it was for one car');
      else if (what === 'crooked') hub.write(READER_FILE, workflowText().replace("      - '" + FOLDERS_PATH + "'", "  - '" + FOLDERS_PATH + "'"), 'Add the line for other cars out of place');
      else if (what === 'fail') failNext = true;
      else if (what === 'run') return send(200, 'application/json', JSON.stringify(await runRobot()));
      else return send(404, 'text/plain', 'Not found');
      return send(200, 'text/plain', 'ok');
    }
    if (req.method === 'POST' && url.pathname.startsWith('/local/check/')) {
      const what = url.pathname.slice('/local/check/'.length);
      if (what === 'on') hub.write(CHECK_FILE, checkWorkflowText(), 'Add the check');
      else if (what === 'off') hub.write(CHECK_FILE, null, 'Remove the check');
      else if (what === 'nokey') hasKey = false;
      else if (what === 'key') hasKey = true;
      else if (what === 'run') return send(200, 'application/json', JSON.stringify(await runCheck(url.searchParams.get('day') || todayHere())));
      else if (what === 'reply') {
        const issue = Number(url.searchParams.get('issue') || 1);
        return send(200, 'application/json', JSON.stringify(await inFolder(hub, 'Car check', (dir) => readReply({
          dir, text: url.searchParams.get('text') || '', commentId: '1', issue, title: (issues.list[issue - 1] || {}).title || '', today: url.searchParams.get('day') || todayHere(),
          now: new Date().toISOString(), issues, commit: async () => {},
        }))));
      }
      else return send(404, 'text/plain', 'Not found');
      return send(200, 'text/plain', 'ok');
    }
    if (req.method === 'POST' && url.pathname === '/local/layout') {
      const n = url.searchParams.get('n');
      hub.write(LAYOUT_FILE, n ? JSON.stringify({ layout: Number(n) }) + '\n' : null, 'Set the layout');
      return send(200, 'text/plain', 'ok');
    }
    if (req.method === 'GET' && url.pathname === '/local/check') return send(200, 'application/json', JSON.stringify(checkState(), null, 1));
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'text/plain', 'Not allowed');
    if (url.pathname === '/local/records') {
      try { return send(200, 'application/json', JSON.stringify(await records())); } catch { return send(404, 'text/plain', 'No records folder'); }
    }
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.resolve(APP, rel);
    const top = rel.split('/')[0];
    if (!file.startsWith(APP + path.sep) || !SERVED.includes(top) || !TYPES[path.extname(file)]) return send(404, 'text/plain', 'Not found');
    return send(200, TYPES[path.extname(file)], await readFile(file));
  } catch {
    return send(404, 'text/plain', 'Not found');
  }
});

server.listen(PORT, '127.0.0.1', () => console.log(`Car is at http://localhost:${PORT}`));
// The same app at this computer's other own address, for trying a second device. It is fine if this one cannot start.
createServer((req, res) => server.emit('request', req, res)).on('error', () => {}).listen(PORT, '::1');
