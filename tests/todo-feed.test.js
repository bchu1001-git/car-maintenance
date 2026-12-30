// Adding Car to-dos to the ToDo app's shared file, on a made-up file in ToDo's format.

import test from 'node:test';
import assert from 'node:assert/strict';
import { addCarTasks, readTodoFile, FeedProblem } from '../js/todo-feed.js';

const T0 = '2027-06-01T12:00:00.000Z';
const NOW = '2027-06-20T09:00:00.000Z';
const task = (id, over = {}) => ({
  id, projectId: 'home', sectionId: 'home-s', parentId: null, title: id, description: '', priority: 'p2',
  date: null, dueDate: null, recurrence: null, reminder: null, reminderFired: false, order: 0, dayOrder: 1, completed: false,
  completedAt: null, completedSession: null, generatedNextId: null, comments: [], createdAt: T0, updatedAt: T0, ...over,
});
const shared = () => ({
  format: 1, app: 'Todo', savedAt: T0, device: 'Mac',
  priorities: [{ id: 'p1', name: 'High', color: '#c00' }, { id: 'p2', name: 'Normal', color: '#888' }],
  prioritiesUpdatedAt: T0,
  projects: [
    { id: 'home', name: 'Home', color: '#369', emoji: '', description: '', order: 1, createdAt: T0, updatedAt: T0, sections: [{ id: 'home-s', name: 'To do', order: 0, updatedAt: T0 }] },
    { id: 'work', name: 'Work', color: '#693', emoji: '', description: '', order: 0, createdAt: T0, updatedAt: T0, sections: [{ id: 'work-s', name: 'To do', order: 0, updatedAt: T0 }] },
  ],
  tasks: [task('buy-milk'), task('zz-report', { projectId: 'work', sectionId: 'work-s' })],
  archive: [], deleted: [],
});
const text = (o) => JSON.stringify(o, null, 2) + '\n';
const oil = { key: 'oil-20260110-soon', title: 'Car: Oil and filter, due Jul 1', note: 'Due by Jul 1, 2027.', date: '2027-07-01', remindAt: '2027-06-21T09:00' };
const wipers = { key: 'wipers-20270101-due', title: 'Wipers, due now', note: '', date: '2027-01-01', remindAt: null };

test('a to-do goes into the Home project, with every field ToDo gives a task of its own', () => {
  const out = addCarTasks(text(shared()), [oil], { now: NOW });
  assert.deepEqual([out.added, out.already], [['oil-20260110-soon'], []]);
  const after = JSON.parse(out.text);
  const t = after.tasks.find((x) => x.id === 'car-oil-20260110-soon');
  assert.deepEqual(Object.keys(t).sort(), Object.keys(task('x')).sort());
  assert.deepEqual([t.projectId, t.sectionId, t.parentId], ['home', 'home-s', null]);
  assert.deepEqual([t.title, t.description, t.date, t.reminder, t.reminderFired], ['Car: Oil and filter, due Jul 1', 'Due by Jul 1, 2027.', '2027-07-01', '2027-06-21T09:00', false]);
  assert.equal(t.priority, 'p2', 'the priority ToDo gives a new task: its last one');
  assert.equal(t.order, 1, 'after the tasks already in that section');
  assert.deepEqual([t.completed, t.createdAt, t.updatedAt], [false, NOW, NOW]);
  assert.ok(out.text.endsWith('}\n'));
});

test('nothing else in the file is touched, and no project or section is made', () => {
  const before = shared();
  const after = JSON.parse(addCarTasks(text(before), [oil, wipers], { now: NOW }).text);
  assert.equal(after.tasks.length, 4);
  after.tasks = after.tasks.filter((t) => !t.id.startsWith('car-'));
  assert.deepEqual({ ...after, savedAt: T0, device: 'Mac' }, before);
});

test('the tasks stay in the order ToDo keeps them in', () => {
  const after = JSON.parse(addCarTasks(text(shared()), [wipers, oil], { now: NOW }).text);
  assert.deepEqual(after.tasks.map((t) => t.id), ['buy-milk', 'car-oil-20260110-soon', 'car-wipers-20270101-due', 'zz-report']);
  assert.deepEqual(after.tasks.filter((t) => t.id.startsWith('car-')).map((t) => t.order).sort(), [1, 2]);
});

test('the title always starts with "Car: "', () => {
  const after = JSON.parse(addCarTasks(text(shared()), [wipers], { now: NOW }).text);
  assert.equal(after.tasks.find((t) => t.id === 'car-wipers-20270101-due').title, 'Car: Wipers, due now');
});

test('the Home project is found whatever its place or spelling, and its first section is used', () => {
  const s = shared();
  s.projects[0].name = ' #home ';
  s.projects[0].sections = [{ id: 'b', name: 'Later', order: 1, updatedAt: T0 }, { id: 'a', name: 'Now', order: 0, updatedAt: T0 }];
  s.tasks[0].sectionId = 'a';
  s.tasks[0].order = 4;
  const t = JSON.parse(addCarTasks(text(s), [oil], { now: NOW }).text).tasks.find((x) => x.id === 'car-oil-20260110-soon');
  assert.deepEqual([t.projectId, t.sectionId, t.order], ['home', 'a', 5]);
});

test('with no Home project it refuses instead of making one', () => {
  const s = shared();
  s.projects[0].name = 'Errands';
  assert.throws(() => addCarTasks(text(s), [oil], { now: NOW }), (err) => err instanceof FeedProblem && /Home/.test(err.message));
});

test('a to-do is never added twice: not while open, not once completed, not once deleted', () => {
  const once = addCarTasks(text(shared()), [oil], { now: NOW }).text;
  assert.deepEqual(addCarTasks(once, [oil], { now: NOW }), { text: null, added: [], already: ['oil-20260110-soon'] });

  const done = JSON.parse(once);
  const t = done.tasks.find((x) => x.id === 'car-oil-20260110-soon');
  done.tasks = done.tasks.filter((x) => x !== t);
  done.archive.push({ ...t, completed: true, completedAt: NOW, archivedAt: NOW, subtasks: [] });
  assert.equal(addCarTasks(text(done), [oil], { now: NOW }).text, null);

  const gone = shared();
  gone.deleted.push({ kind: 'task', id: 'car-oil-20260110-soon', at: NOW });
  assert.equal(addCarTasks(text(gone), [oil], { now: NOW }).text, null);

  const mixed = addCarTasks(once, [oil, wipers], { now: NOW });
  assert.deepEqual([mixed.added, mixed.already], [['wipers-20270101-due'], ['oil-20260110-soon']]);
});

test('a file that is not ToDo’s, or is in a format this does not know, is refused and not rewritten', () => {
  for (const bad of ['not json', text({ tasks: [], projects: [] }), text({ ...shared(), app: 'Other' }), text({ ...shared(), format: 2 }), text({ ...shared(), tasks: null })]) {
    assert.throws(() => addCarTasks(bad, [oil], { now: NOW }), FeedProblem);
    assert.throws(() => readTodoFile(bad), FeedProblem);
  }
  assert.match((() => { try { readTodoFile(text({ ...shared(), format: 2 })); } catch (err) { return err.message; } return ''; })(), /newer format/);
});
