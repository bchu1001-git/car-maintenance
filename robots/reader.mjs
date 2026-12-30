// Asks Google's Gemini service to read the cut pictures of one invoice, or of one gas receipt.
//
// What is sent: the cut pictures and the instruction below. Nothing else: no name, no account, no
// records. The key travels in a header and is never logged or written anywhere.

import { READER_ITEMS } from '../js/invoice.js';

// The small, quick model is on purpose: it read every amount of the test invoices in a few seconds.
export const MODEL = 'gemini-flash-lite-latest';
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const REVISION = '2026-05-20';

/** Something the owner can be told and act on. Anything else is a fault in the robot. */
export class ReadError extends Error {}

export const INSTRUCTION = [
  'You are reading pictures of a car repair invoice, or of a receipt for parts or tires, to make a record of what was done and what it cost. The parts of the page where the customer and the vehicle are named were cut out before the pictures reached you: a plain grey line across a picture marks where a part was cut out and the rest was joined together, and some spots are covered with black bars. Do not guess at what was cut out or covered. When there is more than one picture, they are the pages of one invoice, in order.',
  '',
  'Copy what is printed. Do not invent a line, an amount or a part number. Amounts are in dollars, as numbers. Read every digit from the picture itself, and take each amount from its own row. A discount is a negative amount.',
  '',
  '- jobs: one entry for each job the pages list. A receipt with no separate jobs is one job, and so are the rows for one thing: tires, fitting them, their disposal fee and a discount on them are one job, not four. A discount, coupon or instant saving is a line with a negative amount inside the job it was taken off, never a job of its own. For each: item is the one name from the allowed list that best fits what was done or bought (use "Other" only if none fits); title is a few plain words for the job; report is what the shop wrote about the job, in one or two sentences, or empty; printed_total is the total the page prints for that job, or null if it prints none; lines are its parts, labor, fees and discounts in the order printed, each with kind ("part", "labor" or "other"), part_number (empty if none), description, quantity, unit_price and amount (null where the row prints none).',
  '- A part belongs to the job it is listed under, even when it is a small extra such as washer fluid.',
  '- notes: things the shop found or recommended that were not charged for, such as worn tires, each as one short sentence. Empty list if none.',
  '- totals: the box of totals as printed, each figure taken from the row that carries that label: labor, parts, sublet, fees (a row such as "Total Fees", "Shop Supplies" or "Disposal" in the totals box), subtotal, tax, total. Use null for a row the box does not have. Do not work any of them out. Give each amount once: a fee printed as a row among the items is a line of its job and is not also given as fees; fees is only for a row that stands in the totals box itself.',
  '- date: the date of the invoice or of the work, as YYYY-MM-DD, only if a picture shows one that is labelled as such. A date beside a signature does not count. Otherwise empty.',
  '- odometer: the mileage of the car as printed (the mileage out, when both in and out are shown), only if a picture shows it. Otherwise null.',
  '- unsure: the descriptions of the lines in which a digit or a word was hard to read, or could be read in two ways. Empty list if everything was clear.',
  '- Never copy a person\'s name, a phone number, an email address, a street address, a licence plate, a membership number or a vehicle identification number into your answer, even if one is visible.',
].join('\n');

const num = { type: ['number', 'null'] };
const text = { type: 'string' };
export const SCHEMA = {
  type: 'object',
  properties: {
    jobs: { type: 'array', items: { type: 'object', properties: {
      item: { type: 'string', enum: READER_ITEMS }, title: text, report: text, printed_total: num,
      lines: { type: 'array', items: { type: 'object', properties: { kind: { type: 'string', enum: ['part', 'labor', 'other'] }, part_number: text, description: text, quantity: num, unit_price: num, amount: num }, required: ['kind', 'part_number', 'description', 'quantity', 'unit_price', 'amount'] } },
    }, required: ['item', 'title', 'report', 'printed_total', 'lines'] } },
    notes: { type: 'array', items: text },
    totals: { type: 'object', properties: { labor: num, parts: num, sublet: num, fees: num, subtotal: num, tax: num, total: num }, required: ['labor', 'parts', 'sublet', 'fees', 'subtotal', 'tax', 'total'] },
    date: text, odometer: num,
    unsure: { type: 'array', items: text },
  },
  required: ['jobs', 'notes', 'totals', 'date', 'odometer', 'unsure'],
};

// ---------- a receipt from a gas station ----------

export const FUEL_INSTRUCTION = [
  'You are reading a picture of a receipt from a gas station, to record one purchase of fuel for a car. Parts of the receipt may have been cut out before it reached you: a plain grey line across the picture marks where a part was cut out and the rest was joined together, and some spots are covered with black bars. Do not guess at what was cut out or covered. When there is more than one picture, they are parts of the one receipt, in order.',
  '',
  'Copy what is printed. Do not invent a number and do not work one out from the others. Amounts are in dollars, as numbers. Read every digit from the picture itself, and take each number from the row that carries its label.',
  '',
  '- gallons: how much fuel was bought, as printed, usually to three decimals, beside a label such as "GALLONS", "GAL" or "VOLUME". Null if the receipt does not print it.',
  '- price_per_gallon: the price of one gallon as printed, usually to three decimals, beside a label such as "PRICE/GAL", "PRICE PER GALLON", "PPG" or "$/GAL". Null if the receipt does not print it.',
  '- fuel_total: what was charged for the fuel alone, beside a label such as "FUEL SALE", "FUEL TOTAL" or on the row of the fuel itself. Null if the receipt prints no amount for the fuel alone.',
  '- total: the total charged on the receipt. Null if the receipt does not print one.',
  '- other_items: true if the receipt also charges for something that is not fuel, such as a car wash or goods from the shop. Otherwise false.',
  '- station: the name of the business as printed, such as "Costco" or "Shell", in a few words. Not its address, its phone number or its store number. Empty if no name shows.',
  '- date: the date of the sale as YYYY-MM-DD, only if the picture shows one. Otherwise empty.',
  '- unsure: the names of the fields above in which a digit or a word was hard to read, or could be read in two ways. Empty list if everything was clear.',
  '- Never copy a person\'s name, a card number or any part of one, a membership or loyalty number, an approval or transaction number, a phone number, an email address or a street address into your answer, even if one is visible.',
].join('\n');

const FUEL_FIELDS = ['gallons', 'price_per_gallon', 'fuel_total', 'total', 'station', 'date'];
export const FUEL_SCHEMA = {
  type: 'object',
  properties: {
    gallons: num, price_per_gallon: num, fuel_total: num, total: num,
    other_items: { type: 'boolean' },
    station: text, date: text,
    unsure: { type: 'array', items: { type: 'string', enum: FUEL_FIELDS } },
  },
  required: ['gallons', 'price_per_gallon', 'fuel_total', 'total', 'other_items', 'station', 'date', 'unsure'],
};

/**
 * The body of the one request. `pictures` are [{ data: bytes, type }]. `kind` is 'fuel' for a gas
 * receipt; anything else is an invoice.
 */
export function request(pictures, model = MODEL, kind = 'invoice') {
  const fuel = kind === 'fuel';
  const what = fuel ? 'receipt' : 'invoice';
  return {
    model,
    system_instruction: fuel ? FUEL_INSTRUCTION : INSTRUCTION,
    input: [
      { type: 'text', text: pictures.length === 1 ? 'Here is the picture.' : 'Here are the ' + pictures.length + ' pictures of the one ' + what + ', in ' + (fuel ? '' : 'page ') + 'order.' },
      ...pictures.map((p) => ({ type: 'image', data: Buffer.from(p.data).toString('base64'), mime_type: p.type || 'image/jpeg' })),
    ],
    response_format: { type: 'text', mime_type: 'application/json', schema: fuel ? FUEL_SCHEMA : SCHEMA },
    store: false,
  };
}

/** The reading inside the service's answer, as an object. */
export function answerOf(data) {
  if (!data || typeof data !== 'object') throw new ReadError('The AI service gave an answer the reader could not use.');
  if (data.status && data.status !== 'completed') throw new ReadError('The AI service did not finish reading. Try again.');
  let written = typeof data.output_text === 'string' ? data.output_text : '';
  if (!written) {
    const parts = [];
    for (const step of data.steps || []) if (step && step.type === 'model_output') for (const p of step.content || []) if (p && p.type === 'text') parts.push(p.text);
    for (const p of data.outputs || []) if (p && p.type === 'text') parts.push(p.text);
    written = parts.join('');
  }
  const from = written.indexOf('{');
  const to = written.lastIndexOf('}');
  if (from < 0 || to <= from) throw new ReadError('The AI service gave an answer the reader could not use.');
  try {
    return JSON.parse(written.slice(from, to + 1));
  } catch {
    throw new ReadError('The AI service gave an answer the reader could not use.');
  }
}

function refusal(status) {
  if (status === 400) return 'The AI service would not take the pictures. They may be too large.';
  if (status === 401 || status === 403) return 'The AI service did not accept the key. Check the secret named GEMINI_API_KEY in the private repository.';
  if (status === 404) return 'The AI service no longer knows the model the reader asks for. The app needs an update.';
  if (status === 429) return 'The AI service is at its limit for now. Try again in a while.';
  return 'The AI service had a problem of its own (' + status + '). Try again in a while.';
}

/**
 * Reads the pictures. `send` and `wait` can be swapped for tests. One second try, after a pause,
 * when the service is busy or stumbles; nothing else is tried twice.
 */
export async function read({ pictures, key, kind = 'invoice', model = MODEL, send = fetch, wait = 15000 }) {
  if (!key) throw new ReadError('The reader has no key. Add the secret named GEMINI_API_KEY to the private repository.');
  const body = JSON.stringify(request(pictures, model, kind));
  for (let attempt = 1; ; attempt += 1) {
    let response;
    try {
      response = await send(ENDPOINT, {
        method: 'POST',
        headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json', 'Api-Revision': REVISION },
        body,
        signal: AbortSignal.timeout(180000),
      });
    } catch {
      throw new ReadError('The AI service could not be reached, or took too long to answer.');
    }
    let data = null;
    try { data = await response.json(); } catch { /* an answer with no body */ }
    if (response.ok) return answerOf(data);
    if (attempt === 1 && [429, 500, 503].includes(response.status)) { await new Promise((done) => setTimeout(done, wait)); continue; }
    throw new ReadError(refusal(response.status));
  }
}
