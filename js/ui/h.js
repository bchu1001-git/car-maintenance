// Builds the page. Everything on screen is made here from elements and text nodes, so words that
// came from outside (a shop's name, a note, a part number) can never be read as markup.

const FLAGS = new Set(['checked', 'disabled', 'selected', 'hidden', 'required', 'open']);

/** h('a', { class: 'row', href: '#/log', onclick }, 'Log', child, [more]) */
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  let value;
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'value') value = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (FLAGS.has(k)) el[k] = true;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  add(el, kids);
  if (value !== undefined) el.value = value;       // after the children, so a <select> has its options
  return el;
}

function add(el, kids) {
  for (const k of kids) {
    if (k == null || k === false) continue;
    if (Array.isArray(k)) add(el, k);
    else el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}

const SVG = 'http://www.w3.org/2000/svg';
const ICONS = {
  home: ['M4 11.5 12 4l8 7.5', 'M6 10v9.5h12V10'],
  log: ['M9 6h11', 'M9 12h11', 'M9 18h11', 'M4.5 6h.01', 'M4.5 12h.01', 'M4.5 18h.01'],
  costs: ['M5 20v-9', 'M12 20V4', 'M19 20v-6'],
  plus: ['M12 5v14', 'M5 12h14'],
  sliders: ['M4 7h9', 'M19 7h1', 'M4 17h1', 'M11 17h9', 'M13 7a3 3 0 1 0 6 0a3 3 0 1 0-6 0', 'M5 17a3 3 0 1 0 6 0a3 3 0 1 0-6 0'],
  back: ['M15 5l-7 7 7 7'],
  next: ['M9 5l7 7-7 7'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  swap: ['M8 9.5l4-4 4 4', 'M8 14.5l4 4 4-4'],
  fuel: ['M4.5 20V6a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v14', 'M3 20h12', 'M7.5 8h3v3h-3z', 'M13.5 11h1.5a1.5 1.5 0 0 1 1.5 1.5V16a1.75 1.75 0 0 0 3.5 0V9.5L17.5 7'],
};

/** A small line drawing that takes the color of the text around it. */
export function icon(name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of ICONS[name] || []) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}
