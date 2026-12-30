# Car

A small web app that tracks a car's maintenance: what was done, what it cost, and what is coming due.

- **Home** shows what is due and what is coming up, by miles or by date, whichever comes first.
- **Log** holds every visit, with each job and its line items.
- **Costs** adds it up by year and by item, and saves a spreadsheet file.
- **Fuel** takes each fill-up (odometer, gallons, total paid, station) and shows miles per gallon
  tank by tank, a chart over the last months or years, what the fuel costs a mile, what was spent,
  and the price by station. A fill-up's odometer also counts as a reading for what is due.
  A picture of the gas receipt can be read into a fill-up instead of typing it: cut out what is
  personal, type the odometer, and check what was read before it is kept.
- **Rules** for when each item is due can be changed per car.
- **More than one car:** add a car in Settings and change car with its name at the top of Home.
  Each car has its own log, costs, fuel and rules, and every car syncs to every connected device.
  Pictures are read for the car that is showing, and the daily to-dos and the odometer email
  cover every car, with the car's name in the title once there is more than one.
- **More than one person:** someone who shares the cars connects their phone to the same private
  repository, with a key of its own that the repository's owner makes and can take away again.
  They need no GitHub account. Settings, **Connect another phone** has the steps.
- **Invoices:** hand it the shop's PDF or pictures of each page, cut out the parts that are
  personal (as many as there are), and it is read into a visit for you to check. Only the cut
  picture leaves the device. A reading of a visit that is already in the log takes its place.
- **Sync** keeps the records the same on every device, through a private GitHub repository of your own.
- **To-dos:** a daily check that GitHub runs in that private repository adds a to-do to the ToDo app
  when something comes due, and asks for the odometer by email in a month when none was typed in.
- **Offline:** it opens and takes changes with no connection.
- **A saved copy** of everything, every car included, can be kept as one file and loaded back in.
  Loading shows what it would change first, car by car, and never removes a visit. A car that was
  removed can be added back from a copy.

It is plain HTML, CSS and JavaScript, with no build step. The one piece of outside code is Mozilla's
pdf.js, kept in `vendor/pdfjs` under its own license, which opens PDFs on the device. The app is served by
GitHub Pages and added to a phone's Home Screen.

This repository holds the code only. Records are kept on your own devices and in a private repository
that only your devices can read. See [docs/setup.md](docs/setup.md) to set it up, and
[docs/upkeep.md](docs/upkeep.md) for looking after it: the keys, a new phone, a copy of your
records, and what to do when something outside the app changes.

## Run it

```bash
node scripts/dev-server.mjs
```

Then open http://localhost:5180.

## Test it

```bash
node --test tests/*.test.js
```

It was built by one person with an AI coding assistant, Anthropic's Claude.
