// What the owner needs once, to let a small program on GitHub write Car to-dos into the ToDo app
// and send the odometer email: the text of the file that starts it, and the pages on GitHub where
// the key and the file are added. Pure.

import { APP_NAME } from './reader-setup.js';
import { CHECK_FILE } from './sync/sync.js';

export { CHECK_FILE };
/** The name the key for ToDo's repository is saved under, as a secret of the private repository. */
export const TODO_SECRET = 'TODO_KEY';
/** What the owner picks on GitHub to run the check by hand. The robot reads these same words. */
export const RUNS = { daily: 'The daily check', todo: 'A test to-do', email: 'A test email' };
/** Shown in the guide, where the app cannot know the repository ToDo syncs with. */
export const TODO_PLACEHOLDER = 'YOUR-TODO-REPOSITORY';

const NAME = /^[A-Za-z0-9_.-]{1,100}$/;

/**
 * The repository ToDo syncs with, as typed: "name", "owner/name" or its address on GitHub.
 * Returns { owner, name } with owner '' when only the name was given, or null.
 */
export function todoRepo(text) {
  const m = /^\s*(?:https?:\/\/github\.com\/)?(?:([A-Za-z0-9_.-]+)\/)?([A-Za-z0-9_.-]+?)(?:\.git)?\/?\s*$/.exec(String(text || ''));
  if (!m || !NAME.test(m[2]) || (m[1] && !NAME.test(m[1]))) return null;
  return { owner: m[1] || '', name: m[2] };
}

/** A time zone's name as GitHub's file can carry it, or 'UTC' for anything that does not look like one. */
export function cleanZone(zone) {
  return /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(String(zone || '')) ? String(zone) : 'UTC';
}

/**
 * The hour, on GitHub's clock (UTC), at which it is about five in the morning where the device is.
 * `minutesAhead` is how far the device's clock is ahead of UTC: -300 in New York in winter.
 */
export function checkHour(minutesAhead) {
  const m = Number.isFinite(minutesAhead) ? minutesAhead : 0;
  return ((Math.round((5 * 60 - m) / 60) % 24) + 24) % 24;
}

/**
 * The file that starts the daily check.
 *   app    the app's public repository        zone   the owner's time zone, so "today" is their day
 *   hour   when to run, on GitHub's clock     todo   the repository ToDo syncs with, from todoRepo()
 * The to-dos are written with a key that can reach only ToDo's repository, held as a secret.
 */
export function checkWorkflowText({ app = APP_NAME, zone = 'UTC', hour = 10, todo = null } = {}) {
  const h = Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 10;
  const repo = (todo && todo.owner ? todo.owner : '${{ github.repository_owner }}') + '/' + (todo ? todo.name : TODO_PLACEHOLDER);
  return [
    '# Checks each morning what is coming due on the car and adds Car to-dos to the ToDo app.',
    '# Early each month it asks for the odometer by email when no reading was typed the month before.',
    '# It was added by following Settings, To-dos and the email, in the Car app. Deleting this file is',
    '# safe: the to-dos and the email simply stop.',
    'name: Car check',
    '',
    'on:',
    '  schedule:',
    "    - cron: '17 " + h + " * * *'",
    '  workflow_dispatch:',
    '    inputs:',
    '      what:',
    '        description: What to run',
    '        type: choice',
    '        default: ' + RUNS.daily,
    '        options:',
    '          - ' + RUNS.daily,
    '          - ' + RUNS.todo,
    '          - ' + RUNS.email,
    '  issue_comment:',
    '    types: [created]',
    '',
    'permissions:',
    '  contents: write',
    '  issues: write',
    '',
    'concurrency:',
    '  group: car-check',
    '  cancel-in-progress: false',
    '',
    'jobs:',
    '  check:',
    // In quotes, because the words after "Car" would otherwise be read as a key of their own.
    `    if: "github.event_name != 'issue_comment' || (github.event.comment.user.login == github.repository_owner && startsWith(github.event.issue.title, 'Car: odometer'))"`,
    '    runs-on: ubuntu-latest',
    '    timeout-minutes: 10',
    '    steps:',
    '      - name: Get the records',
    '        uses: actions/checkout@v7',
    '        with:',
    '          path: records',
    '      - name: Get the check from the app',
    '        uses: actions/checkout@v7',
    '        with:',
    '          repository: ${{ github.repository_owner }}/' + app,
    '          path: app',
    '      - name: Run the check',
    '        env:',
    '          CAR_ZONE: ' + cleanZone(zone),
    '          CAR_APP: ' + app,
    '          TODO_REPO: ' + repo,
    '          ' + TODO_SECRET + ': ${{ secrets.' + TODO_SECRET + ' }}',
    '          GITHUB_TOKEN: ${{ github.token }}',
    "          CAR_RUN: ${{ github.event_name == 'issue_comment' && 'reply' || inputs.what }}",
    '          REPLY_TEXT: ${{ github.event.comment.body }}',
    '          REPLY_ID: ${{ github.event.comment.id }}',
    '          REPLY_ISSUE: ${{ github.event.issue.number }}',
    '          REPLY_TITLE: ${{ github.event.issue.title }}',
    '        run: node app/robots/daily-check.mjs records',
    '',
  ].join('\n');
}

/** The pages on GitHub the owner is sent to, for the repository this device syncs with. */
export function checkLinks({ owner, repo, branch }, options = {}) {
  const onGitHub = 'https://github.com/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo);
  return {
    key: 'https://github.com/settings/personal-access-tokens/new?name=Car+to-dos&expires_in=none&contents=write',
    secret: onGitHub + '/settings/secrets/actions/new',
    file: onGitHub + '/new/' + encodeURIComponent(branch || 'main') + '?filename=' + encodeURIComponent(CHECK_FILE) + '&value=' + encodeURIComponent(checkWorkflowText(options)),
    run: onGitHub + '/actions/workflows/' + CHECK_FILE.split('/').pop(),
  };
}
