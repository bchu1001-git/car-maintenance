// A made-up answer from the reader, for a made-up invoice: two charged jobs, one the shop looked at
// and did not charge for, a note, and a box of totals that all add up.

export const READING = {
  jobs: [
    {
      item: 'Oil and filter', title: 'OIL CHANGE', report: 'Changed the oil and filter. No leaks.', printed_total: 99.75,
      lines: [
        { kind: 'part', part_number: '0W20', description: 'SYNTHETIC OIL', quantity: 5, unit_price: 9.5, amount: 47.5 },
        { kind: 'part', part_number: 'F-1234', description: 'OIL FILTER', quantity: 1, unit_price: 12.25, amount: 12.25 },
        { kind: 'labor', part_number: '', description: 'OIL AND FILTER CHANGE', quantity: null, unit_price: null, amount: 40 },
      ],
    },
    {
      item: 'Brake fluid', title: 'BRAKE FLUID', report: 'Flushed the brake fluid.', printed_total: 108,
      lines: [
        { kind: 'part', part_number: 'DOT4', description: 'BRAKE FLUID', quantity: 1, unit_price: 18, amount: 18 },
        { kind: 'labor', part_number: '', description: 'BRAKE FLUID FLUSH', quantity: null, unit_price: null, amount: 90 },
      ],
    },
    {
      item: 'Tires', title: 'CHECK TIRE WEAR', report: 'Front tires are worn to 3/32. Replace soon.', printed_total: 0,
      lines: [{ kind: 'labor', part_number: '', description: 'NO CHARGE', quantity: null, unit_price: null, amount: 0 }],
    },
  ],
  notes: ['Wiper blades are streaking.'],
  totals: { labor: 130, parts: 77.75, sublet: null, fees: 6.5, subtotal: 214.25, tax: 5.83, total: 220.08 },
  date: '2026-11-03',
  odometer: 41250,
  unsure: [],
};

/** A deep copy with `change(copy)` applied, so one test cannot disturb another. */
export function reading(change) {
  const copy = JSON.parse(JSON.stringify(READING));
  if (change) change(copy);
  return copy;
}

// A made-up answer for a made-up gas receipt: three printed numbers that fit each other.
export const FUEL_READING = {
  gallons: 11.842, price_per_gallon: 3.479, fuel_total: 41.2, total: 41.2, other_items: false,
  station: 'CORNER GAS #204', date: '2026-11-04', unsure: [],
};

export function fuelReading(change) {
  const copy = JSON.parse(JSON.stringify(FUEL_READING));
  if (change) change(copy);
  return copy;
}
