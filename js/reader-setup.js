// What the owner needs once, to let a small program on GitHub read invoices: the text of the file
// that starts it, and the addresses of the pages where the key and the file are added. Pure.

import { READER_FILE } from './sync/sync.js';

export { READER_FILE };
export const KEY_PAGE = 'https://aistudio.google.com/apikey';
export const SECRET_NAME = 'GEMINI_API_KEY';

export const APP_NAME = 'car-maintenance';

/** What starts the reader for the first car's pictures, and for the pictures of a car in a folder. */
export const FIRST_PATH = 'inbox/*.json';
export const FOLDERS_PATH = 'cars/*/inbox/*.json';

/**
 * What the reader's file, as it is in the repository, is started by. Returns { covers, crooked }:
 *   covers    it also starts for a car in a folder. A file added before the app knew more than
 *             one car does not: it lacks the line with FOLDERS_PATH.
 *   crooked   that line is there, but does not start in the same column as the line for the
 *             first car. GitHub cannot read such a file, so the reader starts for no car at all.
 */
export function readerPaths(text) {
  const lines = String(text || '').split(/\r?\n/);
  const indentOf = (wanted) => {
    for (const line of lines) {
      const m = /^([ \t]*)-[ \t]*(['"]?)(.+?)\2[ \t]*(#.*)?$/.exec(line);
      if (m && m[3] === wanted) return m[1];
    }
    return null;
  };
  const first = indentOf(FIRST_PATH);
  const folders = indentOf(FOLDERS_PATH);
  const crooked = folders != null && (folders.includes('\t') || (first != null && first !== folders));
  return { covers: folders != null && !crooked, crooked };
}
export const coversFolders = (text) => readerPaths(text).covers;

/** The name of the app's own public repository, worked out from where the app is served. */
export function appName(hostname, pathname) {
  const first = String(pathname || '').split('/').filter(Boolean)[0];
  return /^[a-z0-9-]+\.github\.io$/i.test(hostname || '') && /^[\w.-]+$/.test(first || '') ? first : APP_NAME;
}

/**
 * The file that starts the reader. `app` is the name of the app's public repository. The file names
 * no account: GitHub fills in the owner of the repository it runs in, which also owns the app.
 */
export function workflowText(app = APP_NAME) {
  return [
    '# Reads the invoices the Car app sends to this repository.',
    '# It was added by following Settings, Reading invoices, in the app. Deleting this file is safe:',
    '# pictures then simply wait in inbox/ without being read.',
    'name: Read invoices',
    '',
    'on:',
    '  push:',
    '    paths:',
    "      - '" + FIRST_PATH + "'",
    "      - '" + FOLDERS_PATH + "'",
    '  workflow_dispatch:',
    '',
    'permissions:',
    '  contents: write',
    '',
    'concurrency:',
    '  group: read-invoices',
    '  cancel-in-progress: false',
    '',
    'jobs:',
    '  read:',
    '    runs-on: ubuntu-latest',
    '    timeout-minutes: 15',
    '    steps:',
    '      - name: Get the records',
    '        uses: actions/checkout@v7',
    '        with:',
    '          ref: ${{ github.ref_name }}',
    '          path: records',
    '      - name: Get the reader from the app',
    '        uses: actions/checkout@v7',
    '        with:',
    '          repository: ${{ github.repository_owner }}/' + app,
    '          path: app',
    '      - name: Read the pictures',
    '        env:',
    '          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}',
    '        run: node app/robots/read-invoice.mjs records',
    '',
  ].join('\n');
}

/** The two pages on GitHub the owner is sent to, for the repository this device syncs with. */
export function setupLinks({ owner, repo, branch }, app = APP_NAME) {
  const onGitHub = 'https://github.com/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo);
  return {
    secret: onGitHub + '/settings/secrets/actions/new',
    file: onGitHub + '/new/' + encodeURIComponent(branch || 'main') + '?filename=' + encodeURIComponent(READER_FILE) + '&value=' + encodeURIComponent(workflowText(app)),
    // The page that changes the file once it is there. GitHub cannot be handed the new text for it.
    edit: onGitHub + '/edit/' + encodeURIComponent(branch || 'main') + '/' + READER_FILE,
  };
}
