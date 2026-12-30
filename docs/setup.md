# Putting the app online

These steps publish the app, turn on syncing and put it on a phone. They are done once.
Wherever you see `YOUR-USERNAME`, type your GitHub username.

Two repositories are used, and they are kept apart on purpose:

| Repository | Public or private | What is in it |
| --- | --- | --- |
| `car-maintenance` | Public | The app's code. No records, no pictures, no keys. |
| `car-records` | Private | Your records. Only your devices can read it. |

GitHub's free plan only publishes a site from a public repository, which is why the code is public.
The publish script refuses to send anything that is not code.

You will make two keys. Each one opens a single repository and nothing else:

- a **publishing key** for `car-maintenance`, pasted into Terminal each time you publish and never saved;
- a **device key** for `car-records`, pasted into the app once on each device.

Step 9, which is optional, adds a third: a key for the repository the ToDo app syncs with, saved as
a secret in `car-records`.

---

## 1. Make the public repository

1. Open https://github.com/new
2. **Repository name:** `car-maintenance`
3. Choose **Public**.
4. Leave **Add a README file** off.
5. Click **Create repository**.

## 2. Make the publishing key

1. Open https://github.com/settings/personal-access-tokens/new?name=Car+maintenance+publishing&expires_in=none&contents=write
2. Under **Repository access**, choose **Only select repositories**, then pick `car-maintenance`.
3. Under **Permissions**, check that **Contents** says **Read and write**. Nothing else is needed.
4. Click **Generate token**, then copy the key. It starts with `github_pat_`.
   GitHub shows it only once. Keep it in your password manager.

## 3. Publish

In Terminal:

```bash
cd ~/Documents/Car/app
```

```bash
scripts/publish.sh --setup YOUR-USERNAME
```

```bash
scripts/publish.sh "First version"
```

When Terminal asks for a password, paste the publishing key and press Return. Nothing shows as you
paste; that is normal. It should end with `Published version …`.

If it says `STOP`, nothing was sent. It names the file that does not belong in the folder.

## 4. Turn on the site

1. Open `https://github.com/YOUR-USERNAME/car-maintenance/settings/pages`
2. Under **Source**, choose **Deploy from a branch**.
3. Under **Branch**, choose **main** and **/ (root)**, then click **Save**.
4. Wait about a minute, then open `https://YOUR-USERNAME.github.io/car-maintenance/`

This is the app's address from now on.

## 5. Make the device key

1. Open https://github.com/settings/personal-access-tokens/new?name=Car+records&expires_in=none&contents=write
2. Under **Repository access**, choose **Only select repositories**, then pick `car-records`.
3. Check that **Contents** says **Read and write**.
4. Click **Generate token** and copy the key. Keep it in your password manager.

The app refuses to connect to a public repository, so `car-records` must be private.

## 6. Put your history into `car-records`

Skip this step if you are starting with no history.

Records that were brought in on the computer are in two places there: the folder
`~/Documents/Car/records`, and the copy of the app at http://localhost:5180. Either one can send them
up. Pick one way.

### Way 1: upload the files (no key on the Mac)

1. Open `https://github.com/YOUR-USERNAME/car-records`
2. Click **Add file**, then **Upload files**.
3. In Finder, open `~/Documents/Car/records`. Select what is inside it (`car.json`, `deleted.json`,
   `readings.json` and the `visits` folder) and drag those four onto the page.
   Drag what is inside the folder, not the `records` folder itself.
4. Click **Commit changes**.
5. Check the repository's first page: `car.json` and a folder called `visits` should be listed there.

### Way 2: connect the copy on the Mac

1. Start the app on the computer (`node scripts/dev-server.mjs` in `~/Documents/Car/app`) and open
   http://localhost:5180. Click the car's name at the top right and scroll to **Sync**.
2. **Private repository:** `YOUR-USERNAME/car-records`
3. **Device key:** paste the device key.
4. **This device:** `Mac`
5. Click **Connect**. It should say **Synced just now.**
6. To take the key off the Mac again, click **Disconnect**. The records stay where they are.

## 7. On the iPhone

1. In Safari, open `https://YOUR-USERNAME.github.io/car-maintenance/`
2. Tap the **…** button, then **Share**. On the sheet that opens, tap **Add to Home Screen**
   (tap **View More** at the bottom of the list if it is not shown). Leave **Open as Web App** on,
   then tap **Add**.
3. Open **Car** from the Home Screen. Always use the icon from here on: it keeps its own copy of
   the records, separate from Safari's.
4. Tap the car's name at the top right and scroll to **Sync**.
5. **Private repository:** `YOUR-USERNAME/car-records`
6. **Device key:** paste the device key, the one made for `car-records`. The publishing key does
   not work here. **This device:** `iPhone`, or any name you like; it only labels this phone's changes.
7. Tap **Connect**. Your visits appear, and it says **Synced just now.**

On a Mac: open the address in Safari, then **File**, **Add to Dock**, and connect the same way.

---

## 8. Reading invoices (once)

The app can read an invoice from the shop's PDF, or from pictures of each page, into a visit for you
to check. The reading is done by a small program that GitHub runs inside `car-records`. It needs
three things added there, once. After that every device that syncs can send invoices.

**What is sent.** You cut out the parts of each page that are personal, on your device. Only the
cut picture leaves it. The picture goes to `car-records`, and from there to Google's Gemini
service, which reads it. On Google's free tier, what is sent may be used to improve its products and
may be seen by its reviewers, so cover anything personal that the cut leaves showing.

### 8a. Publish this version

In Terminal on the Mac:

```bash
cd ~/Documents/Car/app
```

```bash
scripts/publish.sh "Read invoices from a PDF or pictures"
```

Paste the publishing key when it asks. A minute later the app on the phone shows **A new version is
ready**; press **Reload**. (If it does not, close the app and open it again. The last line of
**Settings** shows the version that is running.)

### 8b. Get a key for the reader

1. Open https://aistudio.google.com/apikey and sign in with your own Google account.
2. If a key is already listed there (for example the one another app of yours uses), you can use the
   same one: press the copy button beside it. Otherwise press **Create API key** and copy the new key.

The key is free. Do not paste it anywhere except the page in the next step.

### 8c. Save the key in `car-records`

Do this and step 8d in a browser that is signed in to github.com as you. To anyone else GitHub shows
**Page not found** for a private repository, as if it were not there.

1. Open https://github.com/YOUR-USERNAME/car-records/settings/secrets/actions/new (put your own name
   in place of YOUR-USERNAME). By hand: open `car-records`, then **Settings**, then **Secrets and
   variables**, then **Actions**, then **New repository secret**.
2. **Name:** type exactly `GEMINI_API_KEY`
3. **Secret:** paste the key.
4. Press **Add secret**.

GitHub never shows a secret again once it is saved, not even to you. The app never sees it either.

### 8d. Add the file that starts the reader

In the same browser as step 8c, by hand:

1. Open `car-records` on GitHub. Press **Add file**, then **Create new file**.
2. In the name box, paste: `.github/workflows/read-invoice.yml`
3. In the large box, paste all of this:

```yaml
# Reads the invoices the Car app sends to this repository.
# It was added by following Settings, Reading invoices, in the app. Deleting this file is safe:
# pictures then simply wait in inbox/ without being read.
name: Read invoices

on:
  push:
    paths:
      - 'inbox/*.json'
      - 'cars/*/inbox/*.json'
  workflow_dispatch:

permissions:
  contents: write

concurrency:
  group: read-invoices
  cancel-in-progress: false

jobs:
  read:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - name: Get the records
        uses: actions/checkout@v7
        with:
          ref: ${{ github.ref_name }}
          path: records
      - name: Get the reader from the app
        uses: actions/checkout@v7
        with:
          repository: ${{ github.repository_owner }}/car-maintenance
          path: app
      - name: Read the pictures
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
        run: node app/robots/read-invoice.mjs records
```

4. Press **Commit changes**, then **Commit changes** again.

There is also a shortcut in the app: **Settings**, then **Reading invoices**, then **Open the new
file page** opens the same page with the name and the text already filled in. It only works where
the browser is signed in to GitHub. An app on the Home Screen opens links in a browser of its own,
which usually is not, and GitHub then shows **Page not found**. In that case press **Copy the link**
and paste it into the browser where you use GitHub, or use the steps above.

The file holds no name and no key. If the app's own repository is not called `car-maintenance`,
change that one word in the file.

### 8e. Check it, and read the first one

1. In the app, open **Settings**, then **Reading invoices**, and press **Check again**. It should say
   **Ready**.
2. Press **+**, then **Read an invoice**, and choose the PDF, or take a picture of each page.
3. Cut out what is personal. Everything shaded is removed:
   - Drag the top line down to cut off the top of the page, and the bottom line up to cut off the
     bottom.
   - For anything in between, press **Cut out a part**. A shaded band appears in the middle of the
     screen. Drag its first line by the dot on the left and its second line by the dot on the right,
     until the band covers the part. Press **Cut out a part** again for each further part; there is
     no limit. **Remove this cut** takes one away.
   - Use **Cover a spot** to black out something small, such as a member number, a VIN or a plate.
   - Under the page, **Around each cut, enlarged** shows what is left at the edge of every cut. Look
     there for half a line of text that a cut did not quite remove.
4. Press **Look it over**. What you see there is everything that leaves the device: the parts that
   are kept, joined together, with a grey line where a part was cut out. Press **Send to be read**.
5. About a minute later the app shows **Ready to check**. Open it, compare it with the picture, fix
   anything that was misread, and press **Keep this visit**. Until you do, the reading counts for
   nothing: not in the log, the costs or what is due.

The cuts are remembered for each shop on that device, so the next invoice from the same shop starts
with them already in place.

**When the visit is already in your log.** A visit may be there without its cost: one you typed in,
or one brought over from a spreadsheet, before the receipt was read. The check screen then says
**This looks like a visit already in your log** and names it. Leave **Already logged?** on **Yes**
and **Keep this visit** puts the reading in that visit's place, so the work is listed once; a
mileage or place the receipt does not show is taken from the older entry. Choose **No, this is a new
visit** to keep both. The app only suggests **Yes** by itself for a visit that is marked **cost to
add**, or one on the same day with no cost, and only when the reading is for the same item or the
same place. Any other visit within 45 days is in the list for you to choose. When a visit is marked
**cost to add** and the app cannot tell whether this is its receipt, it asks, and **Keep this visit**
waits until you have chosen **Yes** or **No**. It asks in the same way when a visit you have already
filled in by hand is within a day of the reading and is for the same item or the same total. It
never replaces a filled-in visit without being told to, because what you typed into it would be
lost.

**A gas receipt is read the same way, into a fill-up.** Nothing more needs setting up: it uses
the reader from this step.

1. Open **Fuel** and press **Or read it from a picture of the receipt**, under **Save fill-up**.
2. Press **Take or choose a picture** and take a picture of the receipt, or choose one.
3. Cut out what is personal, as for an invoice: the card line, a member number, a name. A receipt
   always starts with nothing cut.
4. Press **Look it over**. A receipt does not show the odometer, so type it in the **Odometer** box
   if you are at the car. It can be left empty and typed later. Press **Send to be read**.
5. About a minute later **Fuel** and **Home** show **Ready to check**. Open it, compare the date,
   the gallons, the total and the station with the picture, type the odometer if it is not there,
   and press **Save fill-up**. Until you do, it counts for nothing. **Throw away** removes the
   picture and the reading.

The picture is kept with the fill-up (open the fill-up from the list to see it) and is removed
when the fill-up is removed. With no connection the picture waits on the device, under
**Waiting to be sent**, and goes by itself when the connection is back.

**What the app tidies in a reading.** The rows for one item become one job, a discount goes into the
job it was taken off, and a fee or tax that was read twice (as a row and again as a total) is counted
once. Each time it does that last one, it says so under **Look at these first**, because the total is
then worth a second look.

## 9. Car to-dos in ToDo, and the odometer email (once)

A second small program that GitHub runs inside `car-records`, the daily check, does two things.

**Car to-dos.** Each morning it works out what is coming due, by the same rules as the app, and adds
a to-do to the **Home** project in the ToDo app. The title starts `Car:`, the date is the day the
service is due, and it reminds you at 9:00 the next morning.

- One to-do is written when an item comes within 500 miles or 30 days.
- If that one is no longer open in ToDo when the day comes, and the service is still not in the
  log, a second one says it is due now. Nothing more is written for that item until it is done again.
- It only adds. It never changes or removes anything in ToDo, and it never makes a project. Ticking
  a to-do off in ToDo does not log the service: log it in the Car app.
- A to-do shows up when ToDo next syncs. Its date is the one worked out on the day it was written
  and is not moved afterwards; the Car app always shows the current one.

**The odometer email.** Early each month, if no mileage was typed into the app the month before (as
a reading, or on a visit), GitHub emails you to ask for it. Type it in the app, or reply to the
email with only the number. A reply is saved as a reading, and the rest of the reply (a signature,
the quoted message) is removed from `car-records` straight away. A reading that came by reply does
not count as typed in the app, so a month answered only by email is asked again the next month.

This needs the ToDo app to be syncing with a repository of its own. It also sends a little to
GitHub's email: the to-dos themselves never go by email, only the monthly question, its answer, and
one message if the to-dos stop getting through.

### 9a. Publish this version

```bash
cd ~/Documents/Car/app
```

```bash
scripts/publish.sh "Car to-dos and the odometer email"
```

### 9b. Make a key for ToDo's repository

Do steps 9b to 9e in a browser that is signed in to github.com as you.

1. Open https://github.com/settings/personal-access-tokens/new?name=Car+to-dos&expires_in=none&contents=write
   By hand: press your picture at the top right, then **Settings**, **Developer settings**,
   **Personal access tokens**, **Fine-grained tokens**, **Generate new token**, name it
   `Car to-dos`, and under **Expiration** choose **No expiration**.
2. Under **Repository access**, choose **Only select repositories**, then pick the repository ToDo
   syncs with. (In ToDo, **Settings**, **Sync** shows its name as `owner/name`.) Pick only that one.
3. Check that **Contents** says **Read and write**. By hand it is under **Permissions**, then
   **Repository permissions**.
4. Click **Generate token** and copy the key.

This key can read and change ToDo's repository and nothing else. The check uses it only to add
to-dos.

### 9c. Save the key in `car-records`

1. Open https://github.com/YOUR-USERNAME/car-records/settings/secrets/actions/new
   By hand: open `car-records`, then **Settings**, **Secrets and variables**, **Actions**, **New
   repository secret**.
2. **Name:** type exactly `TODO_KEY`
3. **Secret:** paste the key.
4. Press **Add secret**.

### 9d. Add the file that starts the check

The easiest way is from the app, because the file is written for you there, with the name of ToDo's
repository and your own time zone filled in:

1. In the app, open **Settings**, then **To-dos and the email**.
2. Under step 3 there, type the repository ToDo syncs with, the way ToDo shows it.
3. Press **Copy the file's text**.
4. On GitHub, open `car-records`. Press **Add file**, then **Create new file**.
5. In the name box, paste: `.github/workflows/car-check.yml`
6. In the large box, paste the text you copied.
7. Press **Commit changes**, then **Commit changes** again in the box that appears.

If you would sooner paste from this page, this is the same file with two things for you to change:
put the name of ToDo's repository in place of `YOUR-TODO-REPOSITORY`, and your time zone (for example
`America/Chicago`) in place of `UTC` on the `CAR_ZONE` line. The `17 10` on the `cron` line is when
it runs each day, as minutes and hour on GitHub's clock, which is UTC.

```yaml
# Checks each morning what is coming due on the car and adds Car to-dos to the ToDo app.
# Early each month it asks for the odometer by email when no reading was typed the month before.
# It was added by following Settings, To-dos and the email, in the Car app. Deleting this file is
# safe: the to-dos and the email simply stop.
name: Car check

on:
  schedule:
    - cron: '17 10 * * *'
  workflow_dispatch:
    inputs:
      what:
        description: What to run
        type: choice
        default: The daily check
        options:
          - The daily check
          - A test to-do
          - A test email
  issue_comment:
    types: [created]

permissions:
  contents: write
  issues: write

concurrency:
  group: car-check
  cancel-in-progress: false

jobs:
  check:
    if: "github.event_name != 'issue_comment' || (github.event.comment.user.login == github.repository_owner && startsWith(github.event.issue.title, 'Car: odometer'))"
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - name: Get the records
        uses: actions/checkout@v7
        with:
          path: records
      - name: Get the check from the app
        uses: actions/checkout@v7
        with:
          repository: ${{ github.repository_owner }}/car-maintenance
          path: app
      - name: Run the check
        env:
          CAR_ZONE: UTC
          CAR_APP: car-maintenance
          TODO_REPO: ${{ github.repository_owner }}/YOUR-TODO-REPOSITORY
          TODO_KEY: ${{ secrets.TODO_KEY }}
          GITHUB_TOKEN: ${{ github.token }}
          CAR_RUN: ${{ github.event_name == 'issue_comment' && 'reply' || inputs.what }}
          REPLY_TEXT: ${{ github.event.comment.body }}
          REPLY_ID: ${{ github.event.comment.id }}
          REPLY_ISSUE: ${{ github.event.issue.number }}
          REPLY_TITLE: ${{ github.event.issue.title }}
        run: node app/robots/daily-check.mjs records
```

The file holds no key. `${{ github.repository_owner }}` is filled in by GitHub with your own account.

### 9e. Try it

1. In the app, open **Settings**, then **To-dos and the email**, and press **Check again** at the
   bottom. Just above the button it should say **Set up**. The check has not run at this point, and
   on GitHub it shows as never run: nothing starts it until the morning, or until you run it
   yourself in the next step.
2. On GitHub, open `car-records`, press **Actions**, then **Car check** in the list on the left,
   then **Run workflow**. Under **What to run** choose **A test to-do** and press the green **Run
   workflow**.
3. A minute later, open ToDo and sync it. **Car: test to-do, delete me** is in **Home**. Delete it.
4. Run the workflow again, this time choosing **A test email**. An email from GitHub arrives, titled
   **Car: odometer check ... (test)**. Reply to it with a number. Within a minute or two an answer
   comes back saying what was read. Nothing is saved from a test.
5. Run it once more, choosing **The daily check**, to have the to-dos that are owed today written
   now. Or leave it: it runs by itself each morning.

After that, **Settings**, **To-dos and the email** shows when the check last ran and what it has
written.

## After that

- **Syncing is automatic.** The app syncs when it opens, a few seconds after a change, when you leave
  it, and when the connection comes back. **Sync now** in Settings does it at once.
- **It works offline.** Changes made with no connection are sent the next time there is one.
- **A new version** arrives a minute or two after you publish. The app looks for one each time you
  open it or come back to it. If you have only just opened it, it reloads by itself; if you are in
  the middle of something, it shows **A new version is ready.** with a **Reload** button, which stays
  until you press it. To see which version is running, open **Settings** and look at the last line,
  **Version**. It is the date and time of the publish, in UTC (for example `20261225-023612`).
- **To publish a change later**, run `scripts/publish.sh "What changed"` in `~/Documents/Car/app`.
- **The key lives only on the device.** It is never in a saved copy, never in the repository and
  never in the code.
- **A copy of your records:** Settings, **Save a copy of everything** saves one file, with every
  car in it. On an iPhone a sheet opens: choose **Save to Files** and a folder you will find
  again. Settings, **Load a saved copy** shows what that file holds that your records do not, and
  brings it back. It never removes a visit.
- **Someone else's phone:** a person who shares the cars with you connects their phone to the same
  `car-records`, with a key of its own that you make. Settings, **Connect another phone** has the
  steps, and so does [upkeep.md](upkeep.md).
- **Looking after it** over the years (the keys, a new phone, what to do when something outside
  the app changes) is in [upkeep.md](upkeep.md).

## If something goes wrong

| The app says | What to do |
| --- | --- |
| **GitHub did not accept the key.** | The key was cancelled or has expired. Make a new device key (step 5), press **Disconnect**, and connect again. |
| **This key can't reach that repository.** | Check the name, and that the key includes `car-records` with **Contents** set to **Read and write**. |
| **That repository is public.** | Records only go to a private repository. Check the name. |
| **No connection.** | Nothing to do. It tries again by itself. |
| **Not synced.** on Home | The last sync did not work. Open Settings to see why. Your changes are safe on the device. |
| **These records were saved by a newer version of the app.** | This device is running an older version. Close the app and open it again; it fetches the update. Nothing was changed. |
| **A visit was changed on two devices** on Home | Two devices changed one visit before either had synced. Open it, look at both versions and choose one. |
| **That file is not a copy saved by this app.** | Choose the file that **Save a copy of everything** made. Its name starts with `car-records`. |
| A saved copy cannot be found on the iPhone | Save it again: in the sheet that opens choose **Save to Files**, pick **On My iPhone**, press **Save**. Then, when loading, press **Browse** and open that folder. |
| GitHub shows **Page not found** for a link from the app | That browser is not signed in to GitHub as you. Do step 8d by hand in the browser where you use GitHub. |
| **Set up the reader first** | The file from step 8d is not in `car-records`. Do step 8d, then press **Check again**. |
| **Being read…** for more than five minutes | Open `car-records` on GitHub and press **Actions**. A red mark on the newest **Read invoices** run says what went wrong. Then press **Send it again** in the app. |
| **The reader has no key.** | Step 8c was skipped, or the name was not exactly `GEMINI_API_KEY`. |
| **Could not be read**, with a reason about the AI service | The free service was busy or over its limit. Wait a few minutes and press **Send it again**. |
| **That file could not be opened.** | Take a picture of each page instead of using the PDF. |
| An email titled **Car: to-dos are not getting through** | It says why. The usual causes are a key for ToDo's repository that has expired or was deleted (do steps 9b and 9c again, with the same name `TODO_KEY`), or a different name for ToDo's repository (correct the `TODO_REPO` line in `.github/workflows/car-check.yml`). It closes by itself once to-dos are written again. |
| **The check has stopped running** in the app | On GitHub, open `car-records`, **Actions**, **Car check**. The newest run says what went wrong; **Run workflow** starts it again. |
| No to-do in ToDo after a run | ToDo shows it only after it syncs. Then look in the **Home** project. The check needs a project named Home. |
| No odometer email arrived | GitHub sends it to the address on your GitHub account, and only if **Settings**, **Notifications** there has email switched on for **Participating, @mentions and custom**. |

If a phone is lost, delete its key at https://github.com/settings/personal-access-tokens and make a
new one for the devices you still have.

To stop the to-dos and the email, delete `.github/workflows/car-check.yml` from `car-records`, and
delete the `Car to-dos` key at https://github.com/settings/personal-access-tokens

## What syncing never does

- It never touches a file in `car-records` that it did not write. Other files and folders are left alone.
- It never sends the whole page of an invoice anywhere: only the picture you cut. The pictures of a
  visit you keep stay in `car-records` under `pictures`, and are removed when you delete that visit.
- It never removes a visit because the repository was emptied or made again. The visits on the
  device are sent up again.
- If two devices change the same visit differently before syncing, the newer change is kept and the
  other is saved in a `clashes` folder in `car-records`, so nothing is lost. Home then shows
  **A visit was changed on two devices**, where you choose between them. The one you do not choose
  is removed from that folder.
- It never writes to records that a newer version of the app has filed in a way it does not know.
  It says so and waits to be updated.
