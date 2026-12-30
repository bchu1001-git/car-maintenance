// Adds Car to-dos to the ToDo app's shared file (state.json in the repository ToDo syncs with) the
// way one more device would. Pure: text in, text out.
//
// It only ever adds. It never edits, completes or removes anything that is there, and it never
// makes a project or a section. A to-do goes into the Home project, in its first section, with a
// title that starts "Car: ". Its id is fixed by the alert it stands for, so it is not added again
// while it is open, after it was completed (ToDo keeps completed tasks in `archive`) or after it
// was deleted (ToDo keeps a note of that in `deleted`).
//
// This file knows ToDo's format 1 and refuses anything else, so a change to ToDo shows up as a
// clear refusal here and never as a damaged file there.

import { TASK_PREFIX } from './alerts.js';

export const TODO_FILE = 'state.json';
export const PROJECT_NAME = 'Home';

/** Something about ToDo's file that the owner has to put right. */
export class FeedProblem extends Error {}

const plain = (name) => String(name || '').trim().replace(/^#/, '').trim().toLowerCase();
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** ToDo's file as data, or a FeedProblem that says what is wrong with it. */
export function readTodoFile(text) {
  let state;
  try { state = JSON.parse(text); } catch { throw new FeedProblem('ToDo’s file (state.json) could not be read.'); }
  if (!state || typeof state !== 'object' || state.app !== 'Todo' || !Array.isArray(state.tasks) || !Array.isArray(state.projects)) {
    throw new FeedProblem('The file in that repository is not ToDo’s file. Check the repository’s name.');
  }
  if (state.format !== 1) throw new FeedProblem('ToDo’s file is in a newer format than this version of the Car app knows. The Car app needs an update before it can write to-dos again.');
  return state;
}

/** Whether a Car to-do's id is anywhere in ToDo's file: open, completed or deleted. */
function seen(state, id) {
  return state.tasks.some((t) => t && t.id === id)
    || (state.archive || []).some((a) => a && (a.id === id || (a.subtasks || []).some((s) => s && s.id === id)))
    || (state.deleted || []).some((d) => d && d.kind === 'task' && d.id === id);
}

/**
 * todos: [{ key, title, note, date ('YYYY-MM-DD' or null), remindAt ('YYYY-MM-DDTHH:MM' or null) }]
 * Returns { text, added, already }: the new text of the file (null when nothing had to be added),
 * and the keys that were added and those that were in the file already.
 */
export function addCarTasks(text, todos, { now = new Date().toISOString() } = {}) {
  const state = readTodoFile(text);
  const project = state.projects.find((p) => p && plain(p.name) === plain(PROJECT_NAME));
  if (!project || !Array.isArray(project.sections) || !project.sections.length) {
    throw new FeedProblem(`ToDo has no project named ${PROJECT_NAME} to put Car to-dos in.`);
  }
  const section = project.sections.slice().sort((a, b) => (a.order || 0) - (b.order || 0) || byId(a, b))[0];
  const priorities = Array.isArray(state.priorities) ? state.priorities : [];
  // ToDo gives a new task its last priority, and would set it on any task that has none.
  const priority = priorities.length ? String(priorities[priorities.length - 1].id) : undefined;
  let order = Math.max(-1, ...state.tasks.filter((t) => t && !t.parentId && t.projectId === project.id && t.sectionId === section.id).map((t) => (typeof t.order === 'number' ? t.order : 0)));

  const added = [];
  const already = [];
  const sorted = state.tasks.every((t, i) => i === 0 || (state.tasks[i - 1] && t && state.tasks[i - 1].id <= t.id));
  for (const todo of todos) {
    const id = TASK_PREFIX + todo.key;
    if (seen(state, id)) { already.push(todo.key); continue; }
    order += 1;
    const title = String(todo.title || '').trim();
    const task = {
      comments: [], completed: false, completedAt: null, completedSession: null, createdAt: now,
      date: todo.date || null, dayOrder: Date.parse(now), description: todo.note || '', dueDate: null, generatedNextId: null,
      id, order, parentId: null, priority, projectId: project.id, recurrence: null,
      reminder: todo.remindAt || null, reminderFired: false, sectionId: section.id,
      title: /^car:/i.test(title) ? title : `Car: ${title}`, updatedAt: now,
    };
    if (priority === undefined) delete task.priority;
    state.tasks.push(task);
    added.push(todo.key);
  }
  if (!added.length) return { text: null, added, already };
  if (sorted) state.tasks.sort(byId);          // ToDo keeps its tasks in this order; leave any other order alone
  state.savedAt = now;
  state.device = 'Car';
  return { text: JSON.stringify(state, null, 2) + '\n', added, already };
}
