// Serves the app on this Mac for trying it out:  node scripts/dev-server.mjs [port]
// It listens on this computer only. It also hands the app the records kept in ../records, if that
// folder exists, so the app has real history to show before it can sync. Reading only: nothing the
// app does is written back to those files.
//
// To try sync without GitHub, it also serves a stand-in that lives in memory and is gone when the
// server stops. In the browser's console, on this computer only:
//   localStorage.setItem('car.api', '/fake-github')
// then connect in Settings to any owner/name with the key  test-key.  The same server answers at
// http://localhost, http://127.0.0.1 and http://[::1]; a browser treats those as three separate
// devices, each with its own records. Add ?empty to an address to start one with nothing on it.

import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { fakeGitHub } from '../tests/fake-github.js';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RECORDS = path.resolve(APP, '..', 'records');
const PORT = Number(process.argv[2] || process.env.PORT || 5180);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const SERVED = ['index.html', 'manifest.webmanifest', 'sw.js', 'css', 'js', 'icons'];   // tests, scripts and notes are not part of the app
const hub = fakeGitHub({ token: 'test-key', empty: false });

function body(req) {
  return new Promise((resolve, reject) => {
    let text = '';
    req.on('data', (chunk) => { text += chunk; if (text.length > 5e6) reject(new Error('Too large')); });
    req.on('end', () => resolve(text));
    req.on('error', reject);
  });
}

async function records() {
  const read = async (name) => JSON.parse(await readFile(path.join(RECORDS, name), 'utf8'));
  const head = await read('car.json');
  const files = (await readdir(path.join(RECORDS, 'visits'))).filter((f) => f.endsWith('.json')).sort();
  return {
    v: 1, car: head.car, itemNotes: head.itemNotes || {},
    visits: await Promise.all(files.map((f) => read('visits/' + f))),
    readings: await read('readings.json').catch(() => []),
    deleted: await read('deleted.json').catch(() => []),
  };
}

const server = createServer(async (req, res) => {
  const send = (code, type, body) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(body); };
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/fake-github/')) {
      const text = await body(req);
      const rest = (url.pathname.slice('/fake-github'.length) + url.search).replace(/^\/repos\/[^/]+\/[^/?]+/, '');
      const [code, data] = hub.handle(req.method, rest, text ? JSON.parse(text) : null, req.headers.authorization);
      return send(code, 'application/json', JSON.stringify(data));
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'text/plain', 'Not allowed');
    if (url.pathname === '/local/records') {
      try { return send(200, 'application/json', JSON.stringify(await records())); } catch { return send(404, 'text/plain', 'No records folder'); }
    }
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.resolve(APP, rel);
    const top = rel.split('/')[0];
    if (!file.startsWith(APP + path.sep) || !SERVED.includes(top) || !TYPES[path.extname(file)]) return send(404, 'text/plain', 'Not found');
    return send(200, TYPES[path.extname(file)], await readFile(file));
  } catch {
    return send(404, 'text/plain', 'Not found');
  }
});

server.listen(PORT, '127.0.0.1', () => console.log(`Car is at http://localhost:${PORT}`));
// The same app at this computer's other own address, for trying a second device. It is fine if this one cannot start.
createServer((req, res) => server.emit('request', req, res)).on('error', () => {}).listen(PORT, '::1');
