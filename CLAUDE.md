# Car

A small web app that tracks a car's maintenance: what was done, what it cost, and what is coming due.
It holds any number of cars, each with its own records, shown one at a time.
It also keeps the fill-ups and works out miles per gallon and what the fuel costs.
No build step and no dependencies: plain HTML, CSS and JavaScript modules.

This folder holds the code only. It must never hold anyone's records, names, keys or invoices.
The owner's real records live outside it (`../records/` on his Mac) and are private.

## Run and test

- Tests: `node --test tests/*.test.js` (all of them run in Node, on made-up data in `tests/fixtures.js`).
- Try it: `node scripts/dev-server.mjs`, then open http://localhost:5180. The server listens on this
  computer only. If `../records/` exists it hands those records to an empty app; it never writes to them.
- Check a change in a browser before calling it done: at phone width and wide, in light and dark.
- Try sync without GitHub: the dev server has a pretend GitHub in memory at `/fake-github`. In the
  browser console run `localStorage.setItem('car.api', '/fake-github')`, then connect in Settings as
  `someone/car-records` with the key `test-key`. The same server also answers at `127.0.0.1` and
  `[::1]`, which the browser treats as separate devices; add `?empty` to start one with no records.
  Restarting the server empties the pretend repository. The override only works on a local address.
- Try reading an invoice without GitHub or the AI service: the same pretend GitHub also plays the
  reader. A few seconds after an invoice arrives it runs the real robot (`robots/read-invoice.mjs`)
  with the made-up answer in `tests/reading.js`, so nothing leaves this computer. `curl -X POST
  http://localhost:5180/local/reader/fail` makes the next reading fail; `/off` and `/on` remove and
  restore the reader's file; `/old` puts it back as it was for one car and `/crooked` adds the
  line for other cars out of place; `/run` runs the robot now. Like GitHub, the pretend reader is
  started for a car in a folder only when the file has the line for it. Use a made-up invoice, never a real one, for
  anything that is screenshotted or kept. A gas receipt sent from the Fuel tab is played the same
  way, with the made-up fuel answer in the same file.
- Try the daily check without GitHub: the dev server plays that too, with a made-up ToDo file and
  made-up issues. `curl -X POST http://localhost:5180/local/check/on` puts the check's file in the
  pretend repository, `/local/check/run?day=YYYY-MM-DD` runs the real robot (`robots/daily-check.mjs`)
  as if it were that morning, `/nokey` and `/key` take ToDo's key away and give it back,
  `/reply?issue=1&text=45100` plays a reply to the odometer email, and `curl
  http://localhost:5180/local/check` shows the to-dos and the issues. Nothing leaves this computer.
- Try the layout safeguard: `curl -X POST 'http://localhost:5180/local/layout?n=2'` makes the pretend
  repository say its records are in layout 2, which this version refuses to touch; the same address
  without `?n=2` takes that away again.
- Try more than one car: connect two pretend devices (`127.0.0.1` and `[::1]`), add a car on one
  (Settings, Add a car) and sync the other. The pretend repository then has `cars/<id>/`. The
  pretend reader and the pretend daily check go through every car, like the real ones. A sheet
  only closes in the tab that is in front: bring a pretend device's tab forward before pressing
  anything that confirms in a sheet, or the press seems to do nothing until the tab is shown.
- Try two versions of a visit: connect two pretend devices (`127.0.0.1` and `[::1]`), change the same
  visit on both while one of them cannot reach `/fake-github`, then let it sync.
- Try the real reader on pictures that are already cut: `GEMINI_API_KEY=... node
  robots/read-invoice.mjs --try page1.jpg page2.jpg` prints the reading and the visit it makes;
  `--try-fuel receipt.jpg` does the same for a gas receipt. This sends the pictures to Google. The
  owner is told each time it is done.
- Try offline use: add `?sw` to the address (the offline worker is otherwise only switched on over
  https). Run `scripts/publish.sh --local` first so `sw.js` lists the current files. Afterwards,
  unregister the worker and delete the `car-app-dev` cache, or it keeps serving old files.
- Publish: `scripts/publish.sh "What changed"`. The owner runs it; see `docs/setup.md`.
  `scripts/publish.sh --check` runs the guard and the tests and sends nothing.

## Where things are

- `js/items.js`: the 38 items and Other, and the rule for the 11 that raise an alert.
- `js/model.js`: the rules. Pace, today's odometer guess, when each item is due, the two views of Home.
- `js/costs.js`: money (whole cents), totals by year and item, the spreadsheet file.
- `js/fuel.js`: fuel. Miles per gallon one tank at a time, the sums the Fuel tab shows, price by
  station, the points and the scale of the chart, the questions asked before a fill-up is saved,
  the fuel spreadsheet file, and the car's usual tank size and rating (`USUAL`). Pure.
- `js/receipt.js`: the reader's answer about a gas receipt into the numbers of a fill-up to check
  (`fillupFromReading`), and a printed station name into the owner's own spelling (`tidyStation`). Pure.
- `js/ops.js`: every change to the records, as a pure function (records in, new records out).
- `js/dates.js`: dates as `YYYY-MM-DD` text. Only `today()` reads the clock.
- `js/store.js`: the records on this device (IndexedDB), one set for each car, and which car is
  shown; the sync settings, the invoices waiting to be sent, and small look-and-feel choices
  (localStorage).
- `js/invoice.js`: the reader's answer into a visit to check, with the sums compared against the
  totals printed on the page. Pure. `js/reader-setup.js`: the text of the file that starts the reader,
  the pages the owner is sent to, and what a reader's file is started by (`readerPaths`). Pure. `js/pages.js`: a chosen file into page pictures, and a
  page into its cut picture (device code: it draws on a canvas; `keptParts` and `anyCut` in it are
  pure and tested).
- `js/copy.js`: a saved copy of the records, of one car or of every car: its text, reading one
  back, what loading it would change, loading it, and the records of a car that is added back
  from one. Pure.
- `js/phone-setup.js`: connecting someone else's phone: the page that makes a key for it, the
  page that lists the keys, and the app's own address. Pure.
- `js/alerts.js`: what the daily check writes and when: the to-dos that are owed, their wording, the
  check's own file (`alerts.json`), the odometer email and reading a reply to it. Pure.
  `js/todo-feed.js`: adding to-dos to the ToDo app's shared file (`state.json`). Pure.
  `js/check-setup.js`: the text of the file that starts the check, and the pages the owner is sent
  to. Pure.
- `robots/`: what GitHub runs inside the private repository. `reader.mjs` asks the AI service
  (one instruction and answer sheet for an invoice, another for a gas receipt);
  `read-invoice.mjs` works through `inbox/`, invoices and receipts alike. `daily-check.mjs` writes the Car to-dos, opens the
  odometer email and reads a reply. They import the rules from `js/` as they are. Both go through
  every car: `carFolders` in `read-invoice.mjs` is the one list of them. `tests/robots-cars.test.js`
  holds the tests of both with more than one car.
- `vendor/pdfjs/`: Mozilla's pdf.js 6.5.438 (the legacy build, two files and its license), which opens
  PDFs. It is fetched only when a PDF is first chosen and is not kept for offline use.
- `js/sync/`: syncing with a private GitHub repository. `files.js` (one record, one file, always
  written the same way), `merge.js` (two sets of records into one), `sync.js` (one round trip),
  `github.js` (the few GitHub calls used), `hash.js`. These five are pure, like the rules.
  `cars.js` is more than one car: where each car's files are, the client that sees one car's
  folder (`inFolder`), and one round for every car (`syncAll`). Pure too.
  `auto.js` decides when to sync, holds the status the screens show, sends invoices, fetches
  kept pictures, and adds and removes a car.
- `sw.template.js`: the offline worker. `sw.js` and `js/version.js` are generated by the publish script.
- `scripts/publish.sh`: the only way the code is published. `tests/fake-github.js`: the pretend GitHub
  used by the tests and the dev server. `tests/robot-run.js`: stands in for GitHub starting the robot.
- `js/theme.js`: light or dark, set before anything is drawn.
- `js/main.js`: start-up, the routes, the tabs, when to ask for the odometer.
- `js/ui/`: one file per screen, plus `sheets.js` (the pop-up sheets), `rule.js` (the sheet that changes
  when an item is due), `sync.js` (the Sync panel in Settings) and `parts.js` (shared pieces).
  `invoice.js` holds everything for reading an invoice: the two ways to add a visit, choose, cut,
  look over, send, the kept pictures, checking a reading, and the reader's setup steps. Its
  choose, cut, look over and send steps take a `way` (the texts, what is asked before sending and
  what sending does), so the Fuel tab uses the same steps for a gas receipt.
  `alerts.js` is the screen "To-dos and the email": the check's setup steps and what it last did.
  `copy.js` is "Load a saved copy". `versions.js` is "Two versions of a visit", and the line on
  Home that leads to it. `phones.js` is "Connect another phone": the steps for the phone of
  someone who shares the cars.
  `cars.js` is everything for more than one car: the car's name on Home, the sheet "Which car?",
  Settings' list of cars, "Add a car", removing one, and Home's line for another car with
  something due.
  `fuel.js` is the Fuel tab (the form, the numbers, the chart, the list), the screen that changes
  one fill-up, the miles per gallon chip on Home and the fuel block on Costs. It also holds the
  gas receipt: its `way`, the rows "Your receipt" on the tab, Home's line, and "Check the reading".
- `docs/setup.md`: putting the app online, click by click. `docs/upkeep.md`: looking after it
  afterwards (the keys, another Mac, a new phone, what to do when something outside changes).

## Rules to keep

- `model.js`, `costs.js`, `fuel.js`, `receipt.js`, `ops.js`, `items.js`, `dates.js`, `copy.js`, `alerts.js`,
  `todo-feed.js`, `check-setup.js` and everything in `js/sync/` except `auto.js`
  must not touch the page, the clock or the device. The tests and the robots that come later use them
  as they are.
- More than one car, in one repository. The first car's files are the repository's top level,
  exactly as when the app knew one car; nothing was moved and the layout number did not change.
  Every other car has a folder `cars/<id>/` (the id starts with `c`) with the very same files
  inside. A car is synced by `syncRecords` as it always was, through `inFolder`, which puts the
  folder in front of every path; `syncAll` does the first car and then each folder. Every path
  rule in `files.js` starts at the top, so a version from before this, and any sync of the first
  car, leaves `cars/` alone. Keep it that way: never move the first car into a folder without a
  new layout number and the wait described under the layout rule.
- `layout.json` and the two robots' files belong to the whole repository. `inFolder` shows them to
  a car in a folder where they are, so the layout safeguard stops every car, and nothing in a
  folder is ever taken for them.
- A car is removed by one line in the FIRST car's `deleted.json`: `{ kind: 'car', id, at }`
  (`removeCar` in `ops.js`). Every version keeps and passes on a line of any kind. `syncAll` reads
  the first car first, removes the whole folder of each car named so, and never sends such a car
  up again; the device lets go of its own copy (`dropCar` in the store). Only a line whose id is a
  car's id removes anything, and only ever a folder under `cars/`. The first car cannot be removed.
- On the device, the first car keeps the plain keys in IndexedDB (`state`, `base`, `outbox`,
  `asks`) and another car's carry its id (`state/<id>`); `cars` lists the ids. The store has one
  car that is shown (`car.shown` in localStorage, this device only), and `get`, `apply`, `queued`
  and the rest act on it, so a screen needs to know nothing about cars. A screen's `ctx.apply` is
  tied to the car it was drawn for. When the car changes, `forgetScreens` in `main.js` clears what
  was typed or half done; add any new screen's memory there. When a sync removes the car on
  screen, the app closes what is open and goes Home.
- The robots serve every car. `carFolders` in `robots/read-invoice.mjs` lists them: the first car
  at the top, then each folder under `cars/` whose name is a car's id and that no line in the
  first car's `deleted.json` has removed. The layout is checked once, at the top, before anything
  is read. The reader does for each folder exactly what it does for the top, so the first car's
  files come out byte for byte as before. Nothing is ever written into a removed car's folder.
- The reader's file is started by two paths, `inbox/*.json` and `cars/*/inbox/*.json`. A file
  from before more than one car has only the first, and GitHub then never starts the reader for
  a folder. Each sync reads the file once per version of it (`readerPaths`, kept as
  `base.readerFolders` on the first car) and `readerStarts` in `auto.js` says which it is:
  `every`, `first`, `crooked` (the second line is there but out of line, so GitHub cannot read
  the file and no car is read for) or `unknown`. A picture is never taken for a car the reader
  would not start for (`readerCovers`): it would wait on GitHub unread, and the app would have
  to say "being read" about something nothing is reading. The app cannot change the file; it
  shows the owner the change and checks it afterwards.
- A Car to-do's key comes from `alertKey` in `js/alerts.js` and nowhere else. The first car's
  keys are as they were with one car, so nothing of its is written twice. Another car's end in
  its id, which no key ending `-soon` or `-due` can equal. The car's name goes into a title
  (`Car: <name> · <item>, due …`), and into the odometer email, only when there is more than one
  car; with one car every word is as it was. A to-do already in ToDo is never renamed.
- Each car has its own `alerts.json`, beside its other files, and the app shows the shown car's.
  The to-dos of every car go into ToDo's file in one change. When they cannot be written, the
  owner is told in one issue for the whole repository: a second car's trouble is a comment on
  the open one, and it is closed when no car is held up any more.
- Each car is asked for its odometer in an email of its own. The title must go on starting
  `Car: odometer`, because the check's file lets a reply through on those words; with more than
  one car it reads `Car: odometer check for <name>, <month>`. A reply is matched to its car by
  the issue's number in that car's `alerts.json`, never by the name. One that matches no car goes
  to the first car only when its title names no car (as every email did with one car); a named
  one that matches nothing is answered and saved nowhere, because its car was removed. A name is
  written without any `@`, so it can never mention anyone.
- A new car has no tank size and no rating (`car.fuel` holds nulls) until someone gives them:
  the usual ones in `fuel.js` are the first car's. The Fuel tab leaves out what needs them.
- A saved copy is one file for every car (`copyAllText`). With one car it is written exactly as
  it always was, shape 1. With more it is shape 2: the first car at the top, written as shape 1
  writes it, and each other car under `others` with its `carId`. The first car stays at the top
  on purpose: a version from before this then reads the number and says to update, instead of
  calling the file something else. `readCopy` gives every car as `cars`; one under `others` that
  cannot be read is counted in `lost` and left out. A shape 1 file of one car still loads.
- A car's part of a copy only ever goes into the car with that id; nothing lets a part be loaded
  into another car, which would mix two cars for good. The load screen works on the car that is
  showing and lists the rest. The first car has the same id in every set of records, so the
  screen says so when the copy calls it by another name.
- A car that is in a copy and not on the device can be added from it (`carFromCopy`). It keeps
  its own id (`idForAdded`), so two devices loading one copy end up with one car, unless the
  first car's records say that id was removed: a removed id never comes back, so the car returns
  under a new one. The screen refuses when a car of the same name is on the device already,
  which is what stops the same removed car being added twice.
- Another person's phone is one more device on the same repository: there are no accounts and no
  roles in the app, and everyone connected can change everything. Each such phone gets a device
  key of its own, made by the repository's owner (GitHub lets nobody else make one for a private
  repository), so that one phone can be taken away by deleting its key. The app never sends,
  shows or stores a key for another device; the owner carries it across himself.
- Screens are built with `h()` from `js/ui/h.js`. Never put outside text into `innerHTML`.
- Colors come only from the tokens at the top of `css/app.css`. The page's security policy blocks
  inline styles and scripts; set a width or a variable from JavaScript with `el.style`.
- Storage names are the app's own: IndexedDB `car-app`, localStorage `car.*`, offline cache
  `car-app-<version>`. Sites published from one account share a browser origin, so these must never
  match another app's names, and the offline worker only answers for, and only clears, its own.
- The device key is kept in IndexedDB under `sync` and nowhere else: never in the records, a saved
  copy, a commit message, the page address or the code. It is sent only to `api.github.com`.
- Sync never loses records on a guess. A visit missing from GitHub only counts as removed there when
  the repository's history still contains the last change this device saw (`descends` in `github.js`).
  A file the app cannot read is reported and left alone. Other files in the repository are never
  touched. A copy of the car that knows nothing about it (a new device that was only given a name)
  never replaces one that does: only what was typed there is taken (`mergeCar` in `merge.js`). Every change that can travel carries `updated`, and every removal leaves a line in `deleted`.
- The records in GitHub are five kinds of file: `car.json`, `visits/<id>.json`, `readings.json`,
  `deleted.json`, and `fillups.json` once there is a fill-up. Change how one is written and every
  device re-sends it, so keep `files.js` stable. The fuel file was added without a new layout
  number: a version from before it leaves the file alone and loses nothing. For the same reason
  `car.fuel` is not in `CAR_KEYS`, so old and new versions write `car.json` the same way.
- A fill-up is `{ id, date, miles, gallons, paid, station?, partial?, missed?, updated }`: gallons
  to a thousandth, `paid` in whole cents. It travels like a visit (the newer `updated` wins, a
  removal leaves `{ kind: 'fillup', id, at }` in `deleted`). Its mileage counts as a reading typed
  in the app (`readings` in `model.js`, marked `from: 'fuel'`), so it moves the odometer, the pace
  and the due dates, and the odometer email is not owed after one. It has no line of its own in
  `readings.json`, and it goes when the fill-up goes.
- Miles per gallon is worked out one tank at a time, from one full fill-up to the next: the miles
  between them over every gallon bought since the first. A fill-up marked `partial` only adds its
  gallons. One marked `missed` (a fill-up before it was not logged) ends the count before it and
  starts a new one there. The first fill-up only starts the count. `tanks` in `fuel.js` is the one
  place that decides; add gallons in thousandths, never as fractions.
- The car's tank size and rating start from `USUAL` in `fuel.js`. A car's own values live in
  `car.fuel`, only where they differ, and change only through `setFuelFacts` in `ops.js`.
- Fuel money is kept apart from maintenance money. The total on Costs is the visits only; the
  fuel block there says so, and "Cost to run, a mile" is the one line that adds the two.
- What is typed into the form on the Fuel tab is held in memory (`draft` in `js/ui/fuel.js`) and
  the tab is not redrawn while a field on it has the cursor, so a sync that lands mid-typing
  does not move the cursor or lose a number. Keep both if the tab is changed.
- The chart follows the house rules for a chart: one line in the accent color, a scale that does
  not start at zero, the rating and the average as dashed lines named at their ends, a readout
  under it for the point that is pressed or reached with the arrow keys, and the fill-ups list as
  its table. Over 60 tanks in a range are shown by month, and over 60 months by year.
- The way the records are filed has a number, `LAYOUT` in `files.js` (1 today). A repository says
  which it is in with `layout.json` (`{ "layout": n }`); no such file means 1, and nothing writes
  one yet. `checkLayout` refuses any number this code does not know, and it runs before anything
  else is read or written: in `syncRecords`, and in both robots through `stopIfNewer`. A newer
  layout is the one thing the daily check fails for, on purpose: it must not write, and a red run
  is how the owner hears. To change the layout later, publish first a version that can read the new
  one, wait until every device runs it (the Version line in Settings), and only then publish the
  version that writes the new layout and its number.
- Two devices changing one visit before either syncs: the newer `updated` wins and the other is
  written to `clashes/<id>-<stamp>.json` by the device that lost. Every device learns of those
  files through sync (`base.clashes`) and shows them on "Two versions of a visit". The owner's
  choice is an ask, `{ id: <the file's path>, what: 'settled' }`, and the next sync removes that one
  file. `clashIdOf` in `files.js` is the only thing that says what such a file is; nothing else in
  the repository can be removed this way, whatever the ask's id says.
- Loading a saved copy never removes anything. What is missing comes back; what differs is only
  replaced when the owner chooses "Go back to the copy". A visit that was removed here comes back
  stamped now, so that it wins over its own removal on every device; one that was simply never here
  keeps its stamp, so a newer version elsewhere still wins (`restoreVisit` in `ops.js`). A reading
  that was removed cannot return under its old id, because a reading's removal is for good in
  `merge.js`; it returns under a new one (`restoreReading`). A copy never holds the device key, a
  picture, or a reading nobody has checked. It carries `app: 'Car'` and `copy` (1 or 2, see above); a number
  above `COPY` is refused, and a copy saved before copies had a number is still read. Just before a load, the
  records as they are go into IndexedDB under `before` (one slot, this device only, never synced),
  and the same screen offers them back.
- A file the app makes is saved through `saveFile` in `js/ui/parts.js` and nowhere else. On an
  iPhone or iPad, and in any Home Screen app, it goes to the share sheet (`navigator.share` with the
  file and nothing else), because a download from a Home Screen app either does nothing or lands
  where the owner cannot find it. Call it straight from a press, with nothing awaited first, or the
  sheet will not open. The app cannot tell what was chosen in the sheet, so it never says "Saved"
  after one; it only says so after a download, and says "Nothing was saved" when the sheet was closed.
- An invoice uses one id all the way: the request `inbox/<id>.json` with its cut pictures
  `inbox/<id>/<n>.jpg` (sent in one commit), then the visit `visits/<id>.json` and its kept pictures
  `pictures/<id>/<n>.jpg`. The request file doubles as the record of a failure (`error`, `tries`).
  Pictures are removed with their visit. Nothing else under `inbox/` or `pictures/` is touched.
- A gas receipt is asked for under the id its fill-up will get: `inbox/f<id>.json` with its cut
  picture `inbox/f<id>/<n>.jpg`. What a request is comes from that first letter alone (`isReceipt`
  in `files.js`); there is no `kind` in the file. A version from before receipts only knows ids
  that start with `v`, so it leaves these files alone. The request may carry `miles`, the odometer
  typed when the picture was sent, because a receipt does not print one.
- The robot never makes a fill-up. It writes what it read into the request itself (`read`, and
  `reading` with `date`, `dated`, `gallons`, `paid`, `station`, `agree`, `checks`, `unsure`) and
  moves the picture to `pictures/f<id>/`. Every device sees that through sync (`base.inbox`) and
  offers it to check; saving it is an ordinary `saveFillup` under the request's id. Until then it
  counts for nothing, and it is in no saved copy. Nothing is added to the shape of a fill-up:
  whether one has a picture is read from the pictures that exist (`picturesKept` in `auto.js`).
- Sync tidies a receipt by what is true, not by a message: a request whose id is now a fill-up is
  removed and its picture kept; one that was thrown away loses its request and its picture; a
  fill-up that was removed takes its picture with it. The robot does the same if it runs first.
- `fillupFromReading` in `js/receipt.js` never corrects a number. It takes the fuel sale over the
  receipt's total, works a missing one out from the other two, and says each such thing in
  `checks`. `agree` is true only when gallons, price and amount were all printed and fit to the
  cent or two. A date after the day the picture was sent, or more than a year before it, is not
  believed. The station goes through `redact`, loses its store number, and is shown in the
  owner's own spelling when he has used that station before (`tidyStation`).
- Cuts are remembered for an invoice's shop only. A gas receipt always starts with nothing cut: a
  cover left from another station's receipt could hide the numbers that are wanted.
- A picture is "Sent" only once it has left the device (`send` in `auto.js` waits a few seconds to
  find out). Otherwise the screen says it is kept here and will go when there is a connection.
- A cut is `{ top, bottom, gaps: [{ from, to }], bars }`, all as shares of the page. Everything above
  `top`, below `bottom` and inside each gap is removed, the kept parts are joined with a grey line
  between them, and each bar is painted black. `keptParts` in `js/pages.js` is the one place that
  decides what is kept; the cut screen, the enlarged strips and the sent picture all use it.
- A reading may be of a visit that is already in the log without its cost. `alreadyLogged` in
  `js/invoice.js` finds it and `saveInPlaceOf` in `ops.js` swaps the two in one step. Only a visit
  that is plainly waiting for its receipt (cost to add, or no cost on the same day) is offered
  unasked; anything else is only listed, because replacing a full visit by mistake would lose it.
  When there is doubt and nothing is offered, the check screen makes the owner say Yes or No before
  the reading can be kept (`ask`, `doubt`): a visit waiting for its cost that nothing ties to the
  reading, or a full visit within a day of it for the same item or the same total.
- `visitFromReading` tidies what the reader returns, because the reader is not consistent: one job per
  item (Other excepted), a discount-only job folded into the one job that was charged, and a fee or
  tax given twice (as a line and as a total) counted once, settled by the printed total. Each such
  fix is a line in `reading.checks`. The instruction in `robots/reader.mjs` asks for the same thing,
  but the code must not rely on it.
- A running page never looks for a newer version by itself, and a phone keeps a Home Screen app alive
  for days. `keepOffline` in `main.js` therefore asks for an update each time the app comes into
  view, reloads at once if it has just been opened and no form or sheet is open, reloads when the app
  is put away, and otherwise keeps a Reload bar on screen. Settings shows the version that is running.
- Only the cut picture leaves the device. The whole page lives in the cut screen's memory and nowhere
  else: never in IndexedDB, never in a file, never sent. Nothing personal from a real invoice goes into
  this folder, a test, a screenshot or a note. The reader is told not to copy personal details, and
  `redact` in `js/invoice.js` strips emails, phone numbers and VINs from what it returns anyway.
- A visit marked `review` is a reading nobody has checked. It counts for nothing: not in the log, the
  costs, the odometer or what is due. `kept()` in `model.js` is the list everything else uses, and the
  screens are only handed kept visits (`ctx.state.visits`), with the rest as `ctx.state.toCheck`. Any
  robot written later must skip `review` visits too. Saving through `cleanVisit` is what removes the mark.
- The reader's key is a secret in the private repository. The app never sees it, asks for it or stores it.
  The same goes for the key to ToDo's repository (the secret `TODO_KEY`), which only the daily check uses.
- The reader's start-up file is written in `js/reader-setup.js` and repeated in `docs/setup.md`; a
  test keeps the two the same. It names no account. The daily check's file is written in
  `js/check-setup.js` and kept the same way. A value in either file that holds a colon and a space,
  or a space and a hash, must be in quotes, or GitHub refuses the whole file; a test looks for that.
- The daily check only ever adds to ToDo's file. It never changes or removes a to-do, never makes a
  project or a section, and never adds an id that is anywhere in the file already (open, completed,
  archived or deleted). A Car to-do's id is `car-<item>-<cycle>-<soon|due>`, where the cycle is the
  day the item was last done (or the date a yearly rule falls on, or the day of the visit that made
  it due). That makes at most two to-dos for one count of an item: one when it comes within the
  lead time, and one when it is due if the first is no longer open in ToDo. `owed` in
  `js/alerts.js` decides, from two guards: the check's own file and what is in ToDo's file.
- `alerts.json` in the private repository belongs to the daily check. The app reads it through sync
  to show what the check did, and never writes it. It holds titles of to-dos and dates, nothing else.
- The odometer email is an issue in the private repository, opened once a month at most, when the
  month before and this month so far have no mileage typed in the app (a reading, or a visit with
  its mileage). A reply is read only when the repository's owner wrote it and the issue's title
  starts `Car: odometer`. The first line must be one number; it goes through `checkReading` and is
  refused if that would have asked a question, because nobody is there to answer. It is saved as a
  reading with `from: 'email'`, which does not count as typed in the app. The reply itself is
  deleted from the repository once read, so that a signature or quoted text is not kept.
- The daily check must not fail for trouble it knows about (a missing key, no Home project, a file
  it cannot read): GitHub emails the owner about every failed run. It says so once, in the issue
  `Car: to-dos are not getting through`, and closes that when to-dos are written again.
- Never open the owner's own ToDo file, here or in a test. `tests/fake-todo.js` makes one up. The
  check that runs the feed against ToDo's own merge code lives outside this folder
  (`../design/history/check-todo.mjs`), because it names a path on this Mac.
- `vendor/pdfjs/` is someone else's code. The publish script holds its two files to their exact
  contents (a checksum each). To update it, download the new version on purpose, read what changed,
  and change both checksums.
- The publish script only sends file types on its list and stops on anything that looks like a key or
  an email address. Add a new kind of file to the list in `only_code` on purpose, never to get past it.
- Nothing is fetched or cached at run time beyond the app's own files and `api.github.com`; the page's
  security policy lists both. A new outside address needs a line there and a reason. The app itself
  never talks to the AI service: only the robot does, from GitHub.
- Money is whole cents. Fees and tax are lines of their own and are never spread across jobs. A line
  may be negative (a discount). The edit form shows it as the kind Discount with a plain amount,
  because a phone's number pad has no minus key, and stores it as kind `other`.
- A job marked `only` (bought, checked, part) is in the log and in the costs but does not restart its
  item's count.
- No example values as greyed text in a field: they get read as real values.
- A car's own rules live in `car.rules` in its records, one per item, and only where they differ from
  the usual rule in `items.js` (`{ off: true }` switches an alert off). Change them only through
  `setRule` and `resetRule` in `ops.js`, which keep every rule in one fixed shape.

## Not built yet

Everything in the first plan is built, and so are the Fuel tab and reading a photo of a gas
receipt into a fill-up. Dropped by the owner: a to-do when miles per gallon falls (he reads
the chart instead). Talked about and left for later: warranties, tread depth.

More cars and more people, in three steps, all built. Step 1: cars in the app and in sync.
Step 2: the reader and the daily check for every car. It needs one change by the owner on
GitHub, to a reader's file added before it: the new line (see `docs/upkeep.md`). Step 3: the
steps for someone else's phone (Settings, Connect another phone), one saved copy for every car,
a removed car added back from a copy, and the guides. The owner chose one shared repository:
everyone connected sees and can change every car.

Not built, and only talked about: to-dos or the odometer email for anyone but the owner, a place
of service (Costco, a shop) that differs from car to car, and one screen with every car's to-dos.

## Known limits

- A spreadsheet program may drop the leading zeros of a part number when it opens the saved file.
- Sync, publishing and offline use were tested against the pretend GitHub and in Chromium only. They
  have not been run against real GitHub, in Safari or on an iPhone until the owner sets it up.
- Reading invoices was tested in Chromium against the pretend GitHub, with a made-up invoice as a PDF
  and as pictures. The owner then ran it for real once (2026-12-24): two photos of a receipt from his
  iPhone, read by the GitHub Action. A PDF on an iPhone (pdf.js in Safari) has not been tried, and
  neither have cutting out parts in between or replacing a logged visit, outside Chromium. If a PDF
  will not open, pictures of the pages are the way round it.
- A PDF needs a connection the first time one is opened (the library is not kept offline). A PDF
  whose fonts are not inside the file is drawn with the device's own fonts.
- At most 8 pages go in one request. Each page is held as a picture 1,700 dots wide while it is cut,
  which is a lot of memory for an old phone at 8 pages.
- The cuts for a shop are remembered on the device they were made on, not synced, and separately for
  a PDF and for pictures. A photo is never framed the same way twice, so remembered cuts on a photo
  are only a starting point.
- A date printed in the part that is cut off cannot be read; the visit then gets the day it was sent
  and says so. A reading is only as good as the picture: every one must be checked before it is kept.
- Once a device is connected, the private repository is the truth and `../records/` on the Mac is an
  old snapshot. "Start over from the files on this Mac" only shows on a local copy that is not connected.
- Loading a saved copy, the two-versions screen and the layout safeguard were tested against the
  pretend GitHub and in Chromium only.
- Saving a file on the owner's iPhone (2026-12-30, the Home Screen app): by download, the app said
  it was saved and he could not find the file. Through the share sheet it worked the same day: the
  sheet opened, he saved the copy to Files, and "Load a saved copy" read it back ("Nothing to bring
  back"). Not yet tried there: bringing a removed visit back from a copy, and the spreadsheet file
  from Costs.
- A saved copy holds the records, not the kept pictures of invoices. A visit brought back from a
  copy after it was removed comes back without its pictures, which were removed with it.
- The two-versions screen shows the date, mileage, shop, jobs and total of each version and says in
  words what differs. It does not show the two line by line.
- The lead time for an alert (500 miles or 30 days) is the same for every item and is not editable.
- The daily check, the odometer email and reading a reply were tested against the pretend GitHub and
  a made-up ToDo file, and the feed against ToDo's own merge code. The owner then ran the three
  trial runs for real (2026-12-30): a test to-do, a test email, and the daily check, started by
  hand. Not yet seen for real: a run started by the morning schedule, the monthly email sent by
  itself, and a reply to it saved as a reading.
- A Car to-do's date is the one worked out on the day it was written. It is not moved afterwards,
  even when a new odometer reading moves the date in the app.
- A to-do that is completed in ToDo and then drops out of ToDo's archive (ToDo keeps 400) is known
  only from the check's own file. If that file were deleted as well, the to-do would be written again.
- The check works out "today" from the time zone written in its file. Moving to another time zone
  means changing that line by hand.
- GitHub runs a scheduled check late when it is busy, and stops running a schedule in a repository
  nobody has touched for 60 days. The check itself commits `alerts.json` each morning, which counts.
- The app asks for the odometer when it opens, and again when it comes back after 30 minutes out of
  sight, unless there is already a reading for today.
- The Fuel tab was tested in Chromium against the pretend GitHub with made-up fill-ups only. It has
  not been seen on an iPhone or against real GitHub.
- Miles per gallon needs two full fill-ups. Fuel bought before the first fill-up in the app is not
  known, so the fuel numbers start there and are not part of the car's all-time cost.
- The rating (24 city, 31 highway, 27 combined) and the 14.8 gallon tank are the figures most
  often listed for this car. They were not checked against the official source; the owner can
  change them on the Fuel tab.
- A fill-up cannot be saved with an odometer at or below the fill-up before it, or at or above the
  one after it. A wrong one is fixed by opening it from the list.
- "An average month" is shown once there are six weeks of fill-ups.
- Reading a gas receipt was tested in Chromium against the pretend GitHub, with a made-up receipt
  drawn for the purpose, and that same picture was read once by the real AI service
  (2026-12-30: every number, the date and the station came back right, and none of the made-up
  name or card numbers on it). A real receipt, a photo from an iPhone, and a run by the GitHub
  Action have not been tried.
- A receipt does not print the odometer, so that number is always typed: before sending, or on
  the check screen. A receipt with other things on it (a car wash, the shop) is filled in with
  the fuel only, and says so.
- If one device throws a reading away while another has its check screen open, that screen stays
  as it is; saving there still makes the fill-up, without its picture.
- More than one car was tested with pretend devices in Node and in Chromium against the pretend
  GitHub, with made-up cars. It has not been seen on an iPhone or against real GitHub.
- Removing a car removes its folder from the repository's files. GitHub's history still holds
  what was there. A removed car cannot be brought back in the app.
- With more than one car, Settings is reached from the sheet the car's name opens: a phone has
  no room for a second button beside the odometer. A long car name pushes the odometer's
  "mi · date" under the number.
- The app asks for the odometer of the car that is shown, and only that one.
- A device running a version from before more than one car shows the first car only. It loses
  nothing and harms nothing, and it shows the rest once it updates.
- The robots for more than one car were tested in Node and in Chromium against the pretend
  GitHub, a made-up ToDo file and made-up issues, with made-up cars. Nothing of it has run on
  real GitHub: not the reader started by a picture in a car's folder, not a to-do or an email
  for a second car, not a reply to one.
- Where an item is done (a shop, yourself, Costco) is the same for every car: it comes from
  `items.js`. A second car's rotation and tires are grouped under Costco on Home, and its to-do
  says "At Costco.", whoever owns it.
- A to-do keeps the title it was written with. One written while there was one car has no name
  in it after a second car is added, and a renamed car's older to-dos carry the old name.
- Removing a car leaves the to-dos already written for it in ToDo, and its odometer email open
  on GitHub. A reply to that email is answered and nothing is saved.
- The test email and the test to-do are about the first car only.
- The to-dos screen shows the car that is showing. There is no one screen for every car's.
- The copy of every car, adding a car back from a copy and the screen "Connect another phone"
  were tested in Node and in Chromium against the pretend GitHub, with made-up cars. None of it
  has been seen on an iPhone or against real GitHub, and no second person's phone has been
  connected yet. The link that opens GitHub's new-key page with the name filled in is of the
  same kind as the three the owner has used; this one has not been opened.
- Everything another person's phone does shows on GitHub as done by the owner, because the key
  is the owner's. Only the name typed under "This device" tells the phones apart.
- The to-dos and the odometer email go to the owner only, for every car. Another person sees
  what is due on Home and nowhere else.
- "Before the last load" holds one car's records before the last load, and shows only while that
  car is the one showing. Loading two cars from one file keeps the way back for the second only.
- A car added back from a copy returns without its kept pictures, and under a new id when it had
  been removed, so the to-dos written for it before are not connected to it.
- A device that loads a copy before it is connected, and then connects, lets go of any car the
  repository says was removed. Loading the copy again afterwards offers to add it.
