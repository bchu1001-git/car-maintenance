# Looking after the app

What there is to look after once the app is running, and what to do when something changes.
Setting it up the first time is in [setup.md](setup.md). Wherever you see `YOUR-USERNAME`, type
your GitHub username.

## What runs where

| Piece | Where it runs | What it needs |
| --- | --- | --- |
| The app | In the browser on each device. GitHub Pages serves it from the public repository `car-maintenance`. | Nothing but its address. |
| The records | The private repository `car-records`, with a full copy on every connected device. | A device key on each device. |
| The reader | GitHub runs it inside `car-records` when the app sends an invoice or a gas receipt. It is started by `.github/workflows/read-invoice.yml` there. | The secret `GEMINI_API_KEY` in `car-records`. |
| The daily check | GitHub runs it inside `car-records` each morning. It is started by `.github/workflows/car-check.yml` there. | The secret `TODO_KEY` in `car-records`. |

The reader and the daily check fetch their code from `car-maintenance` every time they run. So
publishing a new version updates the app and both of them. The two start-up files in `car-records`
only change when you edit them there.

Nothing runs on your Mac. It is only needed to change the code and publish it.

## The code on another Mac

You need git (macOS offers to install it the first time you type `git` in Terminal) and a current
version of Node for the tests (https://nodejs.org).

```bash
git clone https://github.com/YOUR-USERNAME/car-maintenance.git
```

```bash
cd car-maintenance
```

```bash
scripts/publish.sh --setup YOUR-USERNAME
```

The last line is done once per computer. It makes this copy publish under a GitHub "noreply"
address, so no real email address reaches the public repository.

Then, from that folder:

- `node --test tests/*.test.js` runs every test, on made-up data.
- `node scripts/dev-server.mjs` serves the app at http://localhost:5180 with a pretend GitHub, so
  sync, reading an invoice and the daily check can all be tried with nothing leaving the computer.
  `CLAUDE.md` lists the switches.
- `scripts/publish.sh --check` runs the guard and the tests and sends nothing.
- `scripts/publish.sh "What changed"` publishes. It asks for the publishing key each time and stores
  nothing. If another computer has published since, it brings those changes in first.

`CLAUDE.md` holds the rules the code keeps, written for whoever (or whichever AI assistant) changes
it next. Read "Rules to keep" before changing how records are written or synced.

What is not in the repository, and so does not come with a clone: your records, the pictures of
invoices, the design notes and proofs from when the app was planned, and the scripts that brought
the old spreadsheet in. None of them is needed to run, test or publish the app.

## The keys

Four kinds of key exist. None of them is in the code, and none is in a saved copy of the records.

| Key | Where it is kept | Used | If it stops working |
| --- | --- | --- | --- |
| Publishing key (`Car maintenance publishing`) | Your password manager. Pasted into Terminal at each publish. | Only when you publish. | Make a new one: [setup.md](setup.md) step 2. |
| Device key (`Car records`) | In the app on each device, and your password manager. | At every sync. | The app says **GitHub did not accept the key.** Make a new one (step 5), press **Disconnect** in Settings, connect again. |
| ToDo key (`Car to-dos`) | The secret `TODO_KEY` in `car-records`. | Each morning. | You get an email titled **Car: to-dos are not getting through**. Do steps 9b and 9c again with the same secret name. |
| Reader key | The secret `GEMINI_API_KEY` in `car-records`. | When an invoice or a gas receipt is read. | The app says **The reader has no key.** or gives a reason from the AI service. Make a new key (step 8b) and save it again (step 8c). |

The three GitHub keys were made with no end date. GitHub still removes a key that has not been used
for a year, which can happen to the publishing key. Making a new one takes a minute.

See them all at https://github.com/settings/personal-access-tokens. Each should reach one
repository only, with **Contents** set to **Read and write** and nothing else.

If a device is lost, delete the device key there and make a new one for the devices you still have.

A phone that belongs to someone else has a device key of its own, named
`Car records, another phone` unless you changed the name. It is kept in the app on that phone and
nowhere else. See **Someone else's phone** below.

## A new phone or computer

1. Open the app's address, `https://YOUR-USERNAME.github.io/car-maintenance/`, in Safari.
2. On an iPhone: **Share**, then **Add to Home Screen**.
3. Open it, go to **Settings**, then **Sync**, and connect with `YOUR-USERNAME/car-records` and the
   device key. Everything arrives in a few seconds.

A device you stop using: press **Disconnect** in Settings first, or just delete the app. The
records stay in `car-records`.

## Someone else's phone

For someone who shares the cars with you. Their phone connects to the same `car-records`, so they
see every car and can add, change and remove anything, as you can. They need no GitHub account:
the phone uses a key that you make, and that you can take away again. GitHub only lets the owner
of a private repository make a key of this kind for it, so the key is always made by you.

The same steps are in the app, with buttons: Settings, **Connect another phone**.

1. **Make a key for that phone.** In a browser that is signed in to GitHub as you, open
   https://github.com/settings/personal-access-tokens/new?name=Car+records%2C+another+phone&expires_in=none&contents=write
   Under **Repository access**, choose **Only select repositories**, then pick `car-records`.
   Check that **Contents** says **Read and write**. Click **Generate token** and copy the key.
   The page names the key `Car records, another phone`; change the name there if you want to tell
   the keys apart later. By hand: on GitHub press your picture, then **Settings**,
   **Developer settings**, **Personal access tokens**, **Fine-grained tokens**,
   **Generate new token**, and under **Expiration** choose **No expiration**.
2. **Get the key to that phone.** It is too long to type. Send it so that only that person gets
   it: AirDrop when you are together, or a message to them alone. Not a group chat, and not email.
3. **Put the app on that phone.** In Safari on that phone, open
   `https://YOUR-USERNAME.github.io/car-maintenance/`. Tap **Share**, then **Add to Home Screen**
   (tap **View More** at the bottom of the list if it is not shown), then **Add**. Open **Car**
   from the Home Screen from then on.
4. **Connect it.** In the app on that phone, tap the car's name at the top of Home and scroll to
   **Sync**. **Private repository:** `YOUR-USERNAME/car-records`. **Device key:** paste the key.
   **This device:** a name that tells it apart from yours, such as `iPhone 2`; it labels the
   changes made on that phone. Tap **Connect**. Every car arrives in a few seconds.
5. **Delete the message** the key was sent in. The key stays inside the app on that phone.

What that phone gets: every car, with its log, costs, fuel and rules, and it can send invoices and
gas receipts to be read. A car added on either phone shows on both.

What it does not get: the to-dos and the odometer email. For every car, the to-dos go to your
ToDo and the email goes to you, because both belong to the owner of `car-records`. On that phone,
what is due shows on Home.

On GitHub, everything that phone does shows as done by you, because the key is yours. The name
typed under **This device** is what tells the phones apart: open `car-records`, press
**Commits**, and each line starts with the device that made it.

**To take a phone away:** open https://github.com/settings/personal-access-tokens, find its key
by name, and delete it. That phone can no longer send or receive anything, and the app on it says
**GitHub did not accept the key.** What it already holds stays on it until the app is deleted
from that phone.

## More than one car

- **Add one:** Settings, **Add a car**. It needs a name; the rest can wait. It goes to
  `car-records` and to every connected device at the next sync.
- **Change car:** press the car's name at the top of Home and choose. Home, Log, Costs and Fuel
  then show that car. With more than one car, Settings is opened from that same sheet.
- **Where it is kept:** the first car's files stay where they were in `car-records`. Every other
  car has a folder of its own inside `cars/`, with the same kinds of files in it.
- **Remove one:** change to it, then Settings, **Remove** and its name. It goes from every device
  at its next sync, with everything logged for it. The only way back is a copy saved beforehand
  (see **A copy of your records**), so save one first. The first car cannot be removed.
- **Reading a picture:** an invoice or a gas receipt is read for whichever car is showing when
  you send it. Change car first, then send.
- **To-dos:** the daily check looks at every car. With one car a to-do is named as it always was.
  With more than one, the car's name is added: `Car: CX-5 · Oil and filter, due now`. A to-do
  that is already in ToDo keeps the name it was written with.
- **The odometer email:** each car is asked about in an email of its own, with its name in the
  subject. A reply is saved to the car that email was about. If that car has been removed since,
  the reply is answered and nothing is saved.
- **Settings, To-dos and the email** shows what the check did for the car that is showing.
- **After removing a car:** the Car to-dos already written for it stay in ToDo. Delete them there.

### The reader's file, for more than one car

A reader that was set up before the app could hold more than one car reads for the first car
only. Settings, **Reading invoices** says so at the top ("One change, for more than one car")
and has buttons for each step. By hand, on a computer where the browser is signed in to GitHub
as the owner of `car-records`:

1. In the app, open Settings, **Reading invoices**, and press **Copy the file's text**. (Or copy
   the text from step 8d of `setup.md`.)
2. Open `car-records` on GitHub. Open the folder `.github`, then `workflows`, then the file
   `read-invoice.yml`.
3. Press the pencil at the top right of the file.
4. Click in the large box, select everything in it, and paste over it.
5. Press **Commit changes**, then **Commit changes** again in the box that appears.
6. Back in the app, on the same screen, press **Check again** at the bottom. It should say
   "Ready", and that the reader starts for every car.

The new text differs from the old by one line: `- 'cars/*/inbox/*.json'`, right under
`- 'inbox/*.json'` and starting in the same column. If that line is added out of line with the
one above it, GitHub cannot read the file and the reader stops for every car. The app notices
and says "The reader's file needs fixing"; replacing the whole text, as above, puts it right.

Nothing needs changing for the daily check: its file is the same for one car or many.

## A copy of your records

The records are already in three places: `car-records` on GitHub, and each connected device.
A saved copy is a fourth that does not depend on GitHub. One file holds every car.

- **Save one:** Settings, **Your records**, **Save a copy of everything**. It is one file named
  `car-records-` and the date. For every car it holds the visits, the fill-ups, the odometer
  readings, the car's details, your rules and your notes. It does not hold the device key, the
  pictures of invoices and gas receipts, or a receipt that was read and not yet checked.
  On an iPhone a sheet opens to ask where the copy goes: choose **Save to Files**, pick a folder
  you will find again (**On My iPhone** is a good one), and press **Save**. On a computer it goes
  to the browser's downloads.
- **Load one:** Settings, **Load a saved copy**, then **Choose the file**. On an iPhone, press
  **Browse** and open the folder you saved it in. The app shows what the copy holds that your
  records do not, before anything changes. **Bring back what is missing** adds those and touches
  nothing else. **Go back to the copy** also puts back the visits and fill-ups that differ. Neither removes
  anything.
- **With more than one car** the screen first lists the cars in the file, and under them shows
  what the copy would change for the car that is showing. Press another car in the list to turn
  to it. Each car is loaded by itself, and a car's part of a copy only ever goes into that car.
- **A car that was removed** shows in that list as **not on this device**, with **add** beside it.
  Press it, then **Add this car**: it comes back as a car with everything the copy holds for it.
  Its kept pictures do not come back, and neither do the to-dos already written for it.
- **A file saved before this** holds one car and still loads. An older version of the app cannot
  open a file with several cars in it and says to update.
- **A load can be gone back on.** How a car's records were just before the last load is kept on
  that device, under **Before the last load** on the same screen, when that car is showing. Open
  it to see what it would change, or save it as a file. It holds the last load only.
- **On a new or emptied device,** connect it first (Settings, **Sync**) and load a copy
  afterwards. A car that `car-records` says was removed is let go of when a device connects.

The pictures of invoices and gas receipts are only in `car-records`, under `pictures`. To keep those as well, open
`car-records` on GitHub, press **Code**, then **Download ZIP**.

GitHub also keeps every earlier state of `car-records`. Open the repository, press **Commits**,
and each line is one sync, with the device that made it.

## When the same visit was changed on two devices

If two devices change one visit before either has synced, the newer change is the one in the log
and the other is set aside. Home then shows **A visit was changed on two devices**. Open it, look at
both, and choose. The one you do not choose is removed from `car-records`.

## When something outside changes

**The AI service retires the model the reader asks for.** The app says the service no longer knows
the model. Change the one line `MODEL` in `robots/reader.mjs` to a current small model, try it on a
made-up invoice (`CLAUDE.md` says how), and publish. Nothing in `car-records` needs to change.

**GitHub retires a version of its own steps.** The two start-up files in `car-records` use
`actions/checkout@v7`. When GitHub is about to retire it, the runs under **Actions** carry a
warning for months first. Change the number in both files in `car-records` (edit them on GitHub),
and in `js/reader-setup.js`, `js/check-setup.js` and `docs/setup.md` so a new setup gets the same.
A test keeps the three the same.

**The ToDo app changes how it writes its file.** The daily check reads the file's format number
and writes nothing when it is not the one it knows. You get the email **Car: to-dos are not getting
through**, saying so. `js/todo-feed.js` is the one place that knows the format; `tests/fake-todo.js`
is the made-up file the tests use. Until it is fixed the app is unaffected; only the to-dos stop.

**PDFs stop opening.** The part that opens them is Mozilla's pdf.js in `vendor/pdfjs`, held to its
exact contents by the publish script. To update it, download the same two files of a newer version
on purpose, read what changed, and change both checksums in `scripts/publish.sh`. Pictures of the
pages always work in the meantime.

**The app says the records were saved by a newer version.** A device is running an older version
than the one that last wrote to `car-records`. Close the app and open it again; it fetches the
update. Nothing was changed by the older version, which is the point of the message. The same
check makes the reader and the daily check stop rather than write, and their run under **Actions**
turns red until the newest version is published.

**You move to another time zone.** The daily check works out "today" from the line `CAR_ZONE` in
`.github/workflows/car-check.yml` in `car-records`. Change it there.

**GitHub stops running the morning check.** GitHub stops a schedule in a repository that has had no
activity for 60 days. The check saves its own file each morning, which counts, so this should only
happen after it has been failing for two months. Open `car-records`, **Actions**, **Car check**,
and press **Enable workflow**.

## What it costs

Nothing, on the free plans as they stand:

- GitHub Pages is free for a public repository.
- GitHub gives a private repository 2,000 minutes of Actions a month. The daily check uses about
  one a day, and reading an invoice or a gas receipt about one each.
- The reader uses the AI service's free tier. A few invoices and receipts a month is far below its limits. On
  the free tier the service's terms let it use what is sent to improve its products, which is one
  reason only the picture you cut is ever sent. Check the current terms if that matters to you.

## Once a year

1. Save a copy of everything and put it with your other backups.
2. On GitHub, open `car-records`, **Actions**. The newest **Car check** run should be from this
   morning and green.
3. Open https://github.com/settings/personal-access-tokens and check the keys are the ones in the
   table above, each reaching one repository.
4. In the app, open **Settings**, **To-dos and the email**: it says when the check last ran.
5. If you have the code on a Mac, run `scripts/publish.sh --check`. It should end with
   `Tests passed.`

## Stopping

- **The to-dos and the email:** delete `.github/workflows/car-check.yml` from `car-records`, and
  delete the `Car to-dos` key.
- **Reading invoices:** delete `.github/workflows/read-invoice.yml` from `car-records`, and delete
  the reader's key where you made it.
- **Everything:** save a copy first. Then delete the keys, and delete both repositories from their
  **Settings** pages on GitHub. A saved copy opens in any text editor, and **Costs** saves the same
  visits as a spreadsheet file.
