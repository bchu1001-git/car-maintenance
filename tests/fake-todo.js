// Stand-ins for the two things the daily check talks to: the repository the ToDo app syncs with,
// and the issues of the private repository. Used by the tests and the dev server. Made-up data only.

/** A small file in ToDo's own format, with a Home project and nothing in it. */
export function todoFile() {
  const T0 = '2026-06-01T12:00:00.000Z';
  return JSON.stringify({
    format: 1, app: 'Todo', savedAt: T0, device: 'Mac', priorities: [{ id: 'p5', name: 'P5', color: '#999' }], prioritiesUpdatedAt: T0,
    projects: [{ id: 'home', name: 'Home', order: 0, createdAt: T0, updatedAt: T0, sections: [{ id: 's', name: 'To do', order: 0, updatedAt: T0 }] }],
    tasks: [], archive: [], deleted: [],
  }, null, 2) + '\n';
}
/** Stands in for ToDo's repository. `fail` makes the next read throw; `busy` makes that many writes clash. */
export function fakeTodo(text = todoFile()) {
  const self = {
    text, version: 1, reads: 0, writes: [], fail: null, busy: 0,
    async read() { self.reads += 1; if (self.fail) throw self.fail; return self.text == null ? null : { text: self.text, sha: 'sha' + self.version }; },
    async write(next, sha, message) {
      if (self.busy > 0) { self.busy -= 1; self.version += 1; return 'conflict'; }
      if (sha !== 'sha' + self.version) return 'conflict';
      self.text = next; self.version += 1; self.writes.push(message);
      return true;
    },
    tasks: () => JSON.parse(self.text).tasks,
    /** What the owner does in ToDo: complete a to-do, which moves it to the archive. */
    complete(id) {
      const s = JSON.parse(self.text);
      const t = s.tasks.find((x) => x.id === id);
      s.tasks = s.tasks.filter((x) => x !== t);
      s.archive.push({ ...t, completed: true, subtasks: [] });
      self.text = JSON.stringify(s, null, 2) + '\n';
      self.version += 1;
    },
  };
  return self;
}
export function fakeIssues() {
  const self = {
    list: [], removed: [],
    async open({ title, body }) { self.list.push({ number: self.list.length + 1, title, body, open: true, comments: [] }); return self.list.length; },
    async find(title, state = 'open') { const hit = self.list.slice().reverse().find((i) => i.title === title && (state === 'all' || i.open)); return hit ? hit.number : null; },
    async comment(number, body) { self.list[number - 1].comments.push(body); },
    async close(number) { self.list[number - 1].open = false; },
    async removeComment(id) { self.removed.push(id); },
  };
  return self;
}
