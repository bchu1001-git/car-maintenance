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

**What the app tidies in a reading.** The rows for one item become one job, a discount goes into the
job it was taken off, and a fee or tax that was read twice (as a row and again as a total) is counted
once. Each time it does that last one, it says so under **Look at these first**, because the total is
then worth a second look.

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

## If something goes wrong

| The app says | What to do |
| --- | --- |
| **GitHub did not accept the key.** | The key was cancelled or has expired. Make a new device key (step 5), press **Disconnect**, and connect again. |
| **This key can't reach that repository.** | Check the name, and that the key includes `car-records` with **Contents** set to **Read and write**. |
| **That repository is public.** | Records only go to a private repository. Check the name. |
| **No connection.** | Nothing to do. It tries again by itself. |
| **Not synced.** on Home | The last sync did not work. Open Settings to see why. Your changes are safe on the device. |
| GitHub shows **Page not found** for a link from the app | That browser is not signed in to GitHub as you. Do step 8d by hand in the browser where you use GitHub. |
| **Set up the reader first** | The file from step 8d is not in `car-records`. Do step 8d, then press **Check again**. |
| **Being read…** for more than five minutes | Open `car-records` on GitHub and press **Actions**. A red mark on the newest **Read invoices** run says what went wrong. Then press **Send it again** in the app. |
| **The reader has no key.** | Step 8c was skipped, or the name was not exactly `GEMINI_API_KEY`. |
| **Could not be read**, with a reason about the AI service | The free service was busy or over its limit. Wait a few minutes and press **Send it again**. |
| **That file could not be opened.** | Take a picture of each page instead of using the PDF. |

If a phone is lost, delete its key at https://github.com/settings/personal-access-tokens and make a
new one for the devices you still have.

## What syncing never does

- It never touches a file in `car-records` that it did not write. Other files and folders are left alone.
- It never sends the whole page of an invoice anywhere: only the picture you cut. The pictures of a
  visit you keep stay in `car-records` under `pictures`, and are removed when you delete that visit.
- It never removes a visit because the repository was emptied or made again. The visits on the
  device are sent up again.
- If two devices change the same visit differently before syncing, the newer change is kept and the
  other is saved in a `clashes` folder in `car-records`, so nothing is lost.
