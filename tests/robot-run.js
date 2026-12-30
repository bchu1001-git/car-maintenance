// Stands in for GitHub starting a robot: copies the pretend repository into a folder, runs the real
// robot there, and puts what it changed back. Used by the tests and the dev server.

import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { processRequests } from '../robots/read-invoice.mjs';

async function walk(dir, under = '') {
  const out = [];
  for (const entry of await readdir(path.join(dir, under), { withFileTypes: true })) {
    const rel = under ? under + '/' + entry.name : entry.name;
    if (entry.isDirectory()) out.push(...(await walk(dir, rel)));
    else out.push(rel);
  }
  return out;
}

/**
 * Copies the pretend repository into a folder, runs `work` there, and puts what it changed back as
 * commits by `who`. Returns what `work` returned.
 */
export async function inFolder(hub, who, work) {
  const dir = await mkdtemp(path.join(tmpdir(), 'car-run-'));
  try {
    const before = [...hub.files().keys()];
    for (const file of before) {
      await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
      await writeFile(path.join(dir, file), hub.bytes(file));
    }
    const out = await work(dir);
    const after = await walk(dir);
    for (const file of after) {
      const bytes = await readFile(path.join(dir, file));
      const had = hub.bytes(file);
      if (!had || !had.equals(bytes)) hub.write(file, bytes, who);
    }
    for (const file of before) if (!after.includes(file)) hub.write(file, null, who);
    return out;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Runs the reader once against `hub`. `read` is the reader to use. Returns what the robot reported. */
export function robotRuns(hub, read, now) {
  return inFolder(hub, 'Reader', (dir) => processRequests(dir, now ? { read, now: () => now } : { read }));
}
