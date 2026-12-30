// The daily check. It runs in the private repository that holds the records, started by GitHub
// each morning, by hand, or when the owner replies to the odometer email:
//
//   node app/robots/daily-check.mjs <folder of the private repository>
//
// Each morning it works out what is coming due, with the same rules the app uses, and adds a Car
// to-do to the ToDo app's file for each alert that has not been written before. Early each month
// it asks for the odometer by email (an issue that mentions the owner) when no reading was typed
// the month before. A reply to that email is read as a reading. What it has written and asked is
// kept in alerts.json, which the app reads to show how the check is going.
//
// It does this for every car. The first car's files are the top of the repository; every other
// car has a folder, cars/<id>/, with the same files inside, its own alerts.json among them.
//
// Needs Node 20 or later and nothing else. From the environment:
//   CAR_ZONE      the owner's time zone, so that "today" is their day
//   CAR_APP       the name of the app's public repository, for the link in the email
//   TODO_REPO     the repository ToDo syncs with, as owner/name
//   TODO_KEY      a key that can read and write that one repository
//   GITHUB_TOKEN  GitHub's own key for this run, for issues in the private repository
//   CAR_RUN       '' or 'The daily check', 'A test to-do', 'A test email', or 'reply'
//   REPLY_TEXT, REPLY_ID, REPLY_ISSUE, REPLY_TITLE   the reply, when CAR_RUN is 'reply'

import { readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CAR, READINGS, DELETED, FILLUPS, visitIdOf, readCar, readVisit, readReadings, readDeleted, readFillups, serializeReadings, serializeDeleted } from '../js/sync/files.js';
import { emptyState } from '../js/ops.js';
import { kept, readings } from '../js/model.js';
import { todayIn, mdy } from '../js/dates.js';
import * as A from '../js/alerts.js';
import { addCarTasks, readTodoFile, FeedProblem, TODO_FILE } from '../js/todo-feed.js';
import { RUNS } from '../js/check-setup.js';
import { folderOf } from '../js/sync/cars.js';
import { save, stopIfNewer, carFolders } from './read-invoice.mjs';

const n0 = (n) => Math.round(n).toLocaleString('en-US');

// ---------- the records, read from the folder ----------

/** The records in `dir`, and the files in it that could not be read. */
export async function loadRecords(dir) {
  await stopIfNewer(dir);
  const text = (file) => readFile(path.join(dir, file), 'utf8').catch(() => null);
  const state = emptyState();
  const unreadable = [];
  const car = await text(CAR);
  if (car != null) {
    const got = readCar(car);
    if (got) { state.car = got.car; state.itemNotes = got.itemNotes; } else unreadable.push(CAR);
  }
  let names = [];
  try { names = (await readdir(path.join(dir, 'visits'))).sort(); } catch { /* no visits yet */ }
  for (const name of names) {
    const id = visitIdOf('visits/' + name);
    if (!id) continue;
    const visit = readVisit(await text('visits/' + name), id);
    if (visit) state.visits.push(visit); else unreadable.push('visits/' + name);
  }
  // The odometer typed with a fill-up counts as mileage typed in the app, so the fill-ups are read too.
  for (const [file, read, key] of [[READINGS, readReadings, 'readings'], [DELETED, readDeleted, 'deleted'], [FILLUPS, readFillups, 'fillups']]) {
    const source = await text(file);
    if (source == null) continue;
    const got = read(source);
    if (got) state[key] = got; else unreadable.push(file);
  }
  return { state, unreadable };
}

async function loadLedger(dir) {
  try { return A.readLedger(await readFile(path.join(dir, A.LEDGER), 'utf8')) || A.emptyLedger(); } catch { return A.emptyLedger(); }
}
const writeLedger = (dir, ledger) => writeFile(path.join(dir, A.LEDGER), A.serializeLedger(ledger));

// ---------- GitHub ----------

class Answer extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;     // 0 means the request never reached GitHub
  }
}

function caller({ repo, token, fetch: doFetch = globalThis.fetch, api = 'https://api.github.com' }) {
  const base = api + '/repos/' + repo;
  return async (method, rest, body) => {
    let response;
    try {
      response = await doFetch(base + rest, {
        method,
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'car-check', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch { throw new Answer(0, 'No connection'); }
    let data = null;
    try { data = await response.json(); } catch { /* some answers have no body */ }
    if (!response.ok) throw new Answer(response.status, (data && data.message) || 'error ' + response.status);
    return data;
  };
}

/** ToDo's file in its own repository: read it, and write it back only if nobody changed it meanwhile. */
export function todoClient(options) {
  const call = caller(options);
  const trouble = (err) => {
    if (!(err instanceof Answer)) return err;
    if (err.status === 401) return new A.Trouble('GitHub did not accept the key for ToDo’s repository. It may have expired or been deleted. Make a new one and save it again as the secret TODO_KEY.', true);
    if (err.status === 403 || err.status === 404) return new A.Trouble('The key cannot reach ToDo’s repository. Check the repository’s name in the file car-check.yml, and that the key includes that repository with Contents set to Read and write.', true);
    return new A.Trouble(err.status === 0 ? 'ToDo’s repository could not be reached.' : 'GitHub answered: ' + err.message);
  };
  return {
    /** { text, sha }, or null when the repository has no state.json yet. */
    async read() {
      try {
        await call('GET', '');
        let file;
        try { file = await call('GET', '/contents/' + TODO_FILE); } catch (err) { if (err.status === 404) return null; throw err; }
        // GitHub leaves the contents out of this answer for a file over one megabyte.
        const content = file.content ? file.content : (await call('GET', '/git/blobs/' + file.sha)).content;
        return { text: Buffer.from(String(content), 'base64').toString('utf8'), sha: file.sha };
      } catch (err) { throw trouble(err); }
    },
    /** True when written; 'conflict' when the file changed since it was read. */
    async write(text, sha, message) {
      try {
        await call('PUT', '/contents/' + TODO_FILE, { message, content: Buffer.from(text, 'utf8').toString('base64'), sha });
        return true;
      } catch (err) {
        if (err.status === 409 || err.status === 422) return 'conflict';
        throw trouble(err);
      }
    },
  };
}

/** Issues in the private repository. GitHub emails the owner about one that mentions them. */
export function issuesClient(options) {
  const call = caller(options);
  return {
    async open({ title, body }) { return (await call('POST', '/issues', { title, body })).number; },
    /** The number of the newest issue with exactly this title, or null. */
    async find(title, state = 'open') {
      const list = await call('GET', '/issues?state=' + state + '&per_page=50');
      const hit = (list || []).find((i) => i && !i.pull_request && i.title === title);
      return hit ? hit.number : null;
    },
    async comment(number, body) { await call('POST', '/issues/' + number + '/comments', { body }); },
    async close(number) { await call('PATCH', '/issues/' + number, { state: 'closed' }); },
    async removeComment(id) { await call('DELETE', '/issues/comments/' + id); },
  };
}

// ---------- the daily check ----------

const asTrouble = (err) => {
  if (err instanceof A.Trouble) return err;
  if (err instanceof FeedProblem) return new A.Trouble(err.message, true);
  return new A.Trouble('The check stopped with a fault: ' + String((err && err.message) || err).slice(0, 200));
};

/**
 * Adds the to-dos that are owed to ToDo's file: every car's, in one change to that file. `ledger`
 * holds what has been written before, for every car. Returns the alerts now on record as written.
 */
async function writeTodos({ alerts, ledger, todo, today, now }) {
  if (!alerts.some((a) => !ledger.todos.some((t) => t.key === a.key))) return [];
  if (!todo) throw new A.Trouble('The key for ToDo’s repository is missing. Save it in this repository as the secret TODO_KEY.', true);
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const file = await todo.read();
    if (!file) throw new A.Trouble('ToDo’s repository has no state.json yet. Open ToDo and sync it once, and check the repository’s name in the file car-check.yml.', true);
    const owe = A.owed(alerts, ledger, readTodoFile(file.text));
    if (!owe.length) return [];
    const made = addCarTasks(file.text, owe.map((a) => A.todoFor(a, today)), { now });
    if (made.text) {
      const n = made.added.length;
      if ((await todo.write(made.text, file.sha, 'Car: ' + (n === 1 ? '1 to-do added' : n + ' to-dos added'))) === 'conflict') continue;   // ToDo synced meanwhile: look again
    }
    return owe.map((a) => ({ key: a.key, car: a.car || '', item: a.item, kind: a.kind, title: a.title, date: a.date, written: today, fresh: made.added.includes(a.key) }));
  }
  throw new A.Trouble('ToDo’s file kept changing while the to-dos were being added.');
}

/**
 * Every car in the records at `root`, the first one first, each with its records, the files of
 * its own that could not be read, its own copy of the check's file and its name.
 */
async function loadCars(root) {
  const cars = [];
  for (const { id, dir } of await carFolders(root)) {
    const { state, unreadable } = await loadRecords(dir);
    cars.push({ id, dir, state, unreadable: unreadable.map((file) => folderOf(id) + file), ledger: await loadLedger(dir), name: nameOf(state) });
  }
  return cars;
}

/** A car's name as it is written into a title. An @ is left out, so that a name never mentions anyone. */
const nameOf = (state) => String((state.car && state.car.name) || '').replace(/@/g, '').trim() || 'A car with no name';

/**
 * One morning's check, of every car. `todo` and `issues` are the two clients above (or stand-ins);
 * `owner` is the account to mention and `site` the app's address. Each car has its own
 * alerts.json, beside its other files; the check changes those and nothing else in `dir`.
 * With one car, everything is named as it always was. With more than one, a to-do and the
 * odometer email carry the car's name, and each car is asked about in an email of its own.
 * Returns { written: [titles], asked: month or null, trouble: text or null, skipped: reason or null,
 * cars: [{ id, name, written, asked, trouble }] }.
 */
export async function dailyCheck({ dir, today, now, todo, issues, owner, site = '', log = () => {} }) {
  await stopIfNewer(dir);
  const cars = await loadCars(dir);
  const many = cars.length > 1;
  const out = { written: [], asked: null, trouble: null, skipped: null, cars: cars.map((c) => ({ id: c.id, name: c.name, written: [], asked: null, trouble: null })) };
  const about = (car) => out.cars.find((c) => c.id === car.id);
  const quietly = async (what, run) => { try { return await run(); } catch (err) { log(what + ': ' + String((err && err.message) || err)); return undefined; } };

  // A car nothing is known about yet is left alone.
  const live = cars.filter((c) => kept(c.state).length || c.state.readings.length || c.unreadable.length);
  if (!live.length) out.skipped = 'There are no records yet.';

  // What each car owes. All of it is added to ToDo's file in one go.
  const problems = new Map();
  const alerts = [];
  for (const car of live) {
    if (car.unreadable.length) {
      problems.set(car, new A.Trouble((many ? car.name + ': ' : '') + 'A file in the records could not be read (' + car.unreadable.slice(0, 3).join(', ') + '), so what is due cannot be worked out safely. Open the Car app and look at Settings, Sync.', true));
    } else alerts.push(...A.alertsNow(car.state, today, { car: car.id, name: many ? car.name : '' }));
  }
  const isNew = (a) => !cars.find((c) => c.id === a.car).ledger.todos.some((t) => t.key === a.key);
  try {
    const done = await writeTodos({ alerts, ledger: { todos: cars.flatMap((c) => c.ledger.todos) }, todo, today, now });
    for (const { fresh, car: id, ...entry } of done) {
      const car = cars.find((c) => c.id === id);
      car.ledger.todos.push(entry);
      if (fresh) { out.written.push(entry.title); about(car).written.push(entry.title); }
    }
  } catch (err) {
    // Whatever stopped the writing stands in the way of every car that had a to-do to write.
    const problem = asTrouble(err);
    for (const car of live) if (!problems.has(car) && alerts.some((a) => a.car === car.id && isNew(a))) problems.set(car, problem);
  }

  // Each car's own file says how its to-dos are going, for the app to show.
  const over = new Set();
  for (const car of live) {
    const problem = problems.get(car);
    const was = car.ledger.failing;
    if (problem) {
      const same = !!was && was.what === problem.message;
      car.ledger.failing = { what: problem.message, since: was ? was.since : today, checks: same ? was.checks + 1 : 1, issue: was ? was.issue : null };
      about(car).trouble = problem.message;
    } else if (was) {
      if (was.issue != null) over.add(was.issue);
      car.ledger.failing = null;
    }
  }
  const failing = live.filter((c) => c.ledger.failing);
  if (failing.length) out.trouble = [...new Set(failing.map((c) => c.ledger.failing.what))].join('\n\n');

  // Tell the owner once when the to-dos are not getting through, in one place for every car, and
  // once more when they are again.
  const untold = failing.filter((c) => c.ledger.failing.issue == null && (problems.get(c).sure || c.ledger.failing.checks >= 2));
  if (untold.length) {
    const what = [...new Set(untold.map((c) => c.ledger.failing.what))].join('\n\n');
    const open = failing.map((c) => c.ledger.failing.issue).find((n) => n != null);
    const mail = A.troubleEmail({ owner, what });
    const number = await quietly('The owner could not be told', async () => {
      if (open == null) return (await issues.find(mail.title)) || issues.open(mail);
      await issues.comment(open, what);
      return open;
    });
    if (number) for (const car of untold) car.ledger.failing.issue = number;
  }
  for (const number of over) {
    if (failing.some((c) => c.ledger.failing.issue === number)) continue;      // another car's to-dos are still held up
    await quietly('The note about the trouble could not be closed', async () => { await issues.comment(number, 'Car to-dos are being written again.'); await issues.close(number); });
  }

  // The odometer email, once a month for each car, and never on records that could not all be read.
  const taken = new Set(cars.flatMap((c) => Object.values(c.ledger.asked).map((a) => a && a.issue).filter((n) => n != null)));
  for (const car of live) {
    const owedNow = car.unreadable.length ? null : A.odometerOwed(car.state, today, car.ledger);
    if (!owedNow) continue;
    const mail = A.odometerEmail({ owner, site, owed: owedNow, name: many ? car.name : '' });
    const number = await quietly('The odometer email could not be sent', async () => {
      const found = await issues.find(mail.title, 'all');
      return found && !taken.has(found) ? found : issues.open(mail);      // an email that is another car's is never shared
    });
    if (!number) continue;
    car.ledger.asked[owedNow.month] = { on: today, issue: number };
    taken.add(number);
    out.asked = owedNow.month;
    about(car).asked = owedNow.month;
  }

  for (const car of cars) {
    car.ledger.checked = today;
    car.ledger.at = now;
    await writeLedger(car.dir, car.ledger);
  }
  return out;
}

// ---------- trying it ----------

/** Adds one to-do that says it is a test, so the owner can see the route works and delete it. */
export async function testTodo({ todo, today, now }) {
  if (!todo) throw new A.Trouble('The key for ToDo’s repository is missing. Save it in this repository as the secret TODO_KEY.', true);
  const stamp = now.replace(/\D/g, '').slice(0, 14);
  const one = { key: 'test-' + stamp, title: 'Car: test to-do, delete me', note: 'Written by the Car check to show that to-dos get through. Delete it.', date: today, remindAt: null };
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const file = await todo.read();
    if (!file) throw new A.Trouble('ToDo’s repository has no state.json yet. Open ToDo and sync it once, and check the repository’s name in the file car-check.yml.', true);
    const made = addCarTasks(file.text, [one], { now });
    if (!made.text || (await todo.write(made.text, file.sha, 'Car: a test to-do')) !== 'conflict') return one.title;
  }
  throw new A.Trouble('ToDo’s file kept changing while the to-do was being added.');
}

/** Sends the odometer email as a test. A reply to it is read and answered, and nothing is saved. */
export async function testEmail({ dir, today, issues, owner, site = '' }) {
  const { state } = await loadRecords(dir);
  const all = readings(state);
  const mail = A.odometerEmail({ owner, site, owed: { month: today.slice(0, 7), before: today, last: all[all.length - 1] || null }, test: true });
  return issues.open(mail);
}

// ---------- a reply to the odometer email ----------

/**
 * Which car an odometer email was about: { id, dir, many }, or null when that cannot be told.
 * Each car's own alerts.json lists the emails that asked about it, by the number of the issue. An
 * email that is in none of them is the first car's when its title names no car, as every email
 * did while there was one car. One that names a car and is in no file is nobody's: its car was
 * removed, and a reading must never land in another car on a guess.
 */
async function carAskedAbout(root, { issue, title, test }) {
  await stopIfNewer(root);
  const cars = (await carFolders(root)).map((car, i, all) => ({ ...car, many: all.length > 1 }));
  if (test) return cars[0];
  const number = Number(issue);
  for (const car of cars) {
    if (Object.values((await loadLedger(car.dir)).asked).some((a) => a && a.issue === number)) return car;
  }
  return A.isNamedTitle(title) ? null : cars[0];
}

/**
 * Reads the owner's reply. `commit` records what changed in `dir` and sends it; it throws when it
 * cannot. The reply itself is removed afterwards, so that nothing but the number is kept: an email
 * reply can carry a signature or the quoted message. The reading goes to the car the email asked
 * about, and to no car when that cannot be told.
 * Returns { miles, saved, answer }.
 */
export async function readReply({ dir, text, commentId, issue, title, today, now, issues, commit, log = () => {} }) {
  const test = A.isTestTitle(title);
  const miles = A.milesFromReply(text);
  const typeIt = ' Reply again with only the number, or type it in the app.';
  let answer;
  let saved = false;
  let close = false;
  const car = miles == null ? null : await carAskedAbout(dir, { issue, title, test });
  if (miles == null) {
    answer = 'The first line of your reply was not one number on its own, so nothing was saved.' + typeIt;
  } else if (!car) {
    answer = 'This email could not be matched to a car in your records, so nothing was saved. The car may have been removed since. If it is still there, type the reading in the app.';
  } else {
    const { state, unreadable } = await loadRecords(car.dir);
    const got = A.replyReading(state, miles, today, now);
    const name = car.many ? nameOf(state) : '';
    if (unreadable.includes(READINGS) || unreadable.includes(DELETED)) {
      answer = 'The readings in your records could not be read just now, so nothing was saved. Type it in the app.';
    } else if (!got.ok) {
      answer = got.why + ' Nothing was saved. If it is right, type it in the app, which lets you confirm it.';
    } else if (test) {
      answer = `Read as ${n0(miles)} mi. This was a test, so nothing was saved.`;
      close = true;
    } else {
      try {
        await writeFile(path.join(car.dir, READINGS), serializeReadings(got.state.readings));
        await writeFile(path.join(car.dir, DELETED), serializeDeleted(got.state.deleted));
        await commit('Car check: an odometer reading from a reply' + (name ? ` (${name})` : ''));
        saved = true;
        close = true;
        answer = `Saved${name ? ' for ' + name : ''}: ${n0(miles)} mi on ${mdy(today)}. The app shows it the next time it syncs.`;
      } catch (err) {
        log('The reading could not be saved: ' + String((err && err.message) || err));
        answer = 'The reading could not be saved just now.' + typeIt;
      }
    }
  }
  const quietly = async (what, run) => { try { await run(); } catch (err) { log(what + ': ' + String((err && err.message) || err)); } };
  await quietly('The answer could not be posted', () => issues.comment(issue, answer));
  if (close) await quietly('The email’s issue could not be closed', () => issues.close(issue));
  if (commentId) await quietly('The reply could not be removed', () => issues.removeComment(commentId));
  return { miles, saved, answer };
}

// ---------- run by GitHub ----------

async function main() {
  const env = process.env;
  const dir = path.resolve(process.argv[2] || '.');
  const clock = new Date();
  const now = clock.toISOString();
  const today = todayIn(env.CAR_ZONE || 'UTC', clock) || todayIn('UTC', clock);
  const owner = env.GITHUB_REPOSITORY_OWNER || '';
  const site = owner && env.CAR_APP ? `https://${owner.toLowerCase()}.github.io/${env.CAR_APP}/` : '';
  const issues = issuesClient({ repo: env.GITHUB_REPOSITORY, token: env.GITHUB_TOKEN });
  const todo = env.TODO_KEY && env.TODO_REPO ? todoClient({ repo: env.TODO_REPO, token: env.TODO_KEY }) : null;
  const log = (line) => console.log(line);
  const what = env.CAR_RUN || RUNS.daily;

  // Records filed by a newer version of the app: do nothing at all, and fail, so that GitHub says so.
  await stopIfNewer(dir);

  if (what === 'reply') {
    if (!String(env.REPLY_TITLE || '').startsWith(A.ODOMETER_TITLE)) { log('Not a reply to the odometer email.'); return; }
    const out = await readReply({
      dir, text: env.REPLY_TEXT || '', commentId: env.REPLY_ID || '', issue: env.REPLY_ISSUE, title: env.REPLY_TITLE || '', today, now, issues, log,
      commit: (message) => { if (!env.CAR_NO_PUSH) save(dir, message); },
    });
    log(out.saved ? 'A reading was saved from a reply.' : 'A reply was answered; nothing was saved.');
    return;
  }
  if (what === RUNS.todo) {
    log('Added to ToDo: ' + (await testTodo({ todo, today, now })));
    return;
  }
  if (what === RUNS.email) {
    await testEmail({ dir, today, issues, owner, site });
    log('The test email was sent.');
    return;
  }
  const out = await dailyCheck({ dir, today, now, todo, issues, owner, site, log });
  const parts = [];
  if (out.written.length) parts.push(out.written.length === 1 ? '1 to-do written' : out.written.length + ' to-dos written');
  if (out.asked) parts.push('odometer asked for');
  if (out.trouble) parts.push('to-dos could not be written');
  const summary = 'Car check: ' + (parts.join(', ') || 'nothing new');
  log(summary + (out.skipped ? ' (' + out.skipped + ')' : ''));
  for (const title of out.written) log('  ' + title);
  if (out.trouble) log('  ' + out.trouble);
  // A trouble with the to-dos is not a failed run: the owner has been told once, and the app shows
  // it. A failed run would have GitHub send its own email every morning.
  if (!env.CAR_NO_PUSH) save(dir, summary);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((err) => { console.error(String((err && err.message) || err)); process.exit(1); });
}
