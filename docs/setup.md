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

## After that

- **Syncing is automatic.** The app syncs when it opens, a few seconds after a change, when you leave
  it, and when the connection comes back. **Sync now** in Settings does it at once.
- **It works offline.** Changes made with no connection are sent the next time there is one.
- **A new version** arrives by itself after you publish. The app shows **A new version is ready.**
  with a **Reload** button.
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

If a phone is lost, delete its key at https://github.com/settings/personal-access-tokens and make a
new one for the devices you still have.

## What syncing never does

- It never touches a file in `car-records` that it did not write. Other files and folders are left alone.
- It never removes a visit because the repository was emptied or made again. The visits on the
  device are sent up again.
- If two devices change the same visit differently before syncing, the newer change is kept and the
  other is saved in a `clashes` folder in `car-records`, so nothing is lost.
