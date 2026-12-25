// A made-up car and a made-up log for the tests. None of it is anybody's real record.

export const car = { name: 'Test wagon', inService: '2019-05-10', inServiceMiles: 12, bought: { date: '2022-03-01', miles: 20000 }, rules: {} };

let n = 0;
/** A visit with one job per item given. `over` sets or replaces any field. */
export function visit(date, miles, items, over = {}) {
  n += 1;
  return { id: 'v' + n, date, miles, shop: 'Corner Garage', jobs: [].concat(items).map((i) => (typeof i === 'string' ? { item: i } : i)), source: 'hand', ...over };
}

/** Records with these visits, on the made-up car. */
export function records(visits, extra = {}) {
  return { v: 1, car: { ...car, rules: {} }, visits, readings: [], itemNotes: {}, deleted: [], ...extra };
}
