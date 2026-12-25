// Turns a chosen file into pictures of its pages, and a page into the cut picture that is kept.
// Device code: it draws on a canvas. The whole page stays with whoever called this; only the cut
// picture is ever turned into a file.

import { MAX_PAGES } from './sync/files.js';

/** Wide enough for every digit on a letter-size page to be read. */
export const PAGE_WIDTH = 1700;

/** The part of the app that opens PDFs is fetched when first needed, and that needs a connection. */
export class NoReader extends Error {}

export const isPdf = (file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');

function blank(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

async function decoded(file) {
  // "from-image" turns a photo the right way up, as the camera recorded it.
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* an older browser: try the other way */ }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function fromPicture(file) {
  const picture = await decoded(file);
  const width = picture.naturalWidth || picture.width;
  const height = picture.naturalHeight || picture.height;
  const scale = Math.min(1, PAGE_WIDTH / width, (PAGE_WIDTH * 1.6) / height);
  const page = blank(width * scale, height * scale);
  const ctx = page.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, page.width, page.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(picture, 0, 0, page.width, page.height);
  if (picture.close) picture.close();
  return page;
}

let pdfjs = null;
async function fromPdf(file, room) {
  if (!pdfjs) {
    // Fetched only when a PDF is first opened: it is large, and most visits are added without one.
    let lib;
    try { lib = await import('../vendor/pdfjs/pdf.min.mjs'); } catch { throw new NoReader(); }
    pdfjs = lib;
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  }
  const task = pdfjs.getDocument({ data: await file.arrayBuffer(), useWasm: false, useWorkerFetch: false });
  const pages = [];
  try {
    const doc = await task.promise;
    for (let n = 1; n <= Math.min(doc.numPages, room); n += 1) {
      const sheet = await doc.getPage(n);
      const natural = sheet.getViewport({ scale: 1 });
      const viewport = sheet.getViewport({ scale: PAGE_WIDTH / natural.width });
      const page = blank(viewport.width, viewport.height);
      await sheet.render({ canvas: page, canvasContext: page.getContext('2d'), viewport }).promise;
      pages.push(page);
    }
  } finally {
    task.destroy().catch(() => {});
  }
  return pages;
}

/**
 * The pages of the chosen files, in order, as canvases: every page of a PDF, one per picture.
 * Never more than MAX_PAGES in all; `skipped` says how many pages were left out.
 */
export async function pagesFrom(files, already = 0) {
  const pages = [];
  let skipped = 0;
  for (const file of files) {
    const room = MAX_PAGES - already - pages.length;
    if (room <= 0) { skipped += 1; continue; }
    if (isPdf(file)) pages.push(...(await fromPdf(file, room)));
    else pages.push(await fromPicture(file));
  }
  return { pages, skipped };
}

/** The same page turned a quarter turn to the right, for a photo taken sideways. */
export function turned(page) {
  const out = blank(page.height, page.width);
  const ctx = out.getContext('2d');
  ctx.translate(out.width, 0);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(page, 0, 0);
  return out;
}

/**
 * What is kept of a page: the part between `top` and `bottom`, with each of `bars` painted over.
 * All of them are shares of the whole page (0 to 1), which is also how a cut is remembered.
 */
export function cutPicture(page, { top = 0, bottom = 1, bars = [] }) {
  const y0 = Math.round(page.height * top);
  const y1 = Math.max(y0 + 1, Math.round(page.height * bottom));
  const out = blank(page.width, y1 - y0);
  const ctx = out.getContext('2d');
  ctx.drawImage(page, 0, y0, page.width, y1 - y0, 0, 0, page.width, y1 - y0);
  ctx.fillStyle = '#000000';
  for (const b of bars) ctx.fillRect(Math.floor(b.x * page.width), Math.floor(b.y * page.height) - y0, Math.ceil(b.w * page.width), Math.ceil(b.h * page.height));
  return out;
}

/** A canvas as a JPEG, in base64, ready to be stored. */
export function toBase64(canvas, quality = 0.85) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) return reject(new Error('The picture could not be made.'));
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).slice(String(reader.result).indexOf(',') + 1));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    }, 'image/jpeg', quality);
  });
}
