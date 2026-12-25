// Everything that can be logged for a car, and the rule for the few that raise an alert.
//
// A rule is one of:
//   { every: { miles, months } }                 counted from the last time it was done; whichever comes first
//   { first: { miles, months }, every: {...} }   the first one counts from when the car was new
//   { yearly: 'MM-DD' }                          once a year on that day
//   { after: 'item id' }                         due once that other item has been done more recently
// countFrom lists the items whose last visit restarts the count (a rotation counts from new tires too).
//
// where says who does it: a shop, the owner, or Costco. It only decides which errand an item is grouped into.
//
// These are starting values. A car can switch a rule off or replace it in its own record (car.rules).

export const ITEMS = [
  { id: 'oil', name: 'Oil and filter', where: 'shop', rule: { every: { miles: 5000, months: 12 } } },
  { id: 'rotation', name: 'Rotation and balance', where: 'costco', rule: { every: { miles: 7000 }, countFrom: ['rotation', 'tires'] } },
  { id: 'air-filter', name: 'Engine air filter', where: 'self', rule: { every: { miles: 37500, months: 36 } } },
  { id: 'cabin-filter', name: 'Cabin air filter', where: 'self', rule: { yearly: '01-01' } },
  { id: 'wipers', name: 'Wipers', where: 'self', rule: { yearly: '01-01' } },
  { id: 'brake-fluid', name: 'Brake fluid', where: 'shop', rule: { every: { months: 36 } } },
  { id: 'coolant', name: 'Coolant', where: 'shop', rule: { first: { miles: 120000, months: 120 }, every: { miles: 60000, months: 60 } } },
  { id: 'transmission', name: 'Transmission', where: 'shop', rule: { every: { miles: 50000 } } },
  { id: 'spark-plugs', name: 'Spark plugs', where: 'shop', rule: { every: { miles: 75000 } } },
  { id: 'alignment', name: 'Alignment', where: 'shop', rule: { after: 'tires' } },
  { id: 'tires', name: 'Tires', where: 'costco', rule: { every: { months: 120 } } },

  { id: 'ac-service', name: 'A/C service', where: 'shop' },
  { id: 'battery', name: 'Battery', where: 'shop' },
  { id: 'body-work', name: 'Body work', where: 'shop' },
  { id: 'brakes', name: 'Brakes', where: 'shop' },
  { id: 'bulbs', name: 'Bulbs', where: 'self' },
  { id: 'bumper', name: 'Bumper', where: 'shop' },
  { id: 'control-arms', name: 'Control arms', where: 'shop' },
  { id: 'door-locks', name: 'Door locks', where: 'shop' },
  { id: 'door-panel', name: 'Door panel', where: 'shop' },
  { id: 'engine-mount', name: 'Engine mount and torque arm', where: 'shop' },
  { id: 'fuel-filter', name: 'Fuel filter', where: 'shop' },
  { id: 'fuel-injection', name: 'Fuel injection cleaning', where: 'shop' },
  { id: 'gear-shift', name: 'Gear shift lever', where: 'shop' },
  { id: 'glass', name: 'Glass', where: 'shop' },
  { id: 'hoses', name: 'Hoses', where: 'shop' },
  { id: 'ignition', name: 'Ignition and electronics', where: 'shop' },
  { id: 'oxygen-sensors', name: 'Oxygen sensors', where: 'shop' },
  { id: 'power-steering', name: 'Power steering fluid', where: 'shop' },
  { id: 'seat-belts', name: 'Seat belts', where: 'shop' },
  { id: 'shocks', name: 'Shock absorbers', where: 'shop' },
  { id: 'spark-plug-wires', name: 'Spark plug wires', where: 'shop' },
  { id: 'tailgate', name: 'Tailgate', where: 'shop' },
  { id: 'throttle-body', name: 'Throttle body', where: 'shop' },
  { id: 'timing-belt', name: 'Timing belt', where: 'shop' },
  { id: 'turbo', name: 'Turbo', where: 'shop' },
  { id: 'window-lifts', name: 'Window lifts', where: 'shop' },
  { id: 'washer-pumps', name: 'Windshield washer pumps', where: 'shop' },

  { id: 'other', name: 'Other', where: 'shop' },
];

const BY_ID = new Map(ITEMS.map((i) => [i.id, i]));
export const itemById = (id) => BY_ID.get(id) || null;
export const itemName = (id) => (BY_ID.get(id) || { name: 'Other' }).name;

export const WHERE = { shop: 'Shop visit', self: 'Do it yourself', costco: 'Costco' };
