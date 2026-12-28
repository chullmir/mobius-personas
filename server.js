// Servidor para desarrollo local. En producción lo reemplaza Netlify.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { handleApi } from './lib/api.js';
import { fileStore } from './lib/store.js';

const root = import.meta.dirname;
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));

const PORT = Number(process.env.PORT || 4000);
const HOST = `localhost:${PORT}`; // Google acepta localhost como origen, no 127.0.0.1
const store = fileStore(process.env.DATA_DIR || join(root, 'data'));
const files = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/largo.js': ['largo.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};
const CSP = "default-src 'self'; img-src 'self' data:; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; connect-src 'self' https://accounts.google.com/gsi/; frame-src https://accounts.google.com/gsi/; frame-ancestors 'none'";

createServer(async (req, res) => {
  try {
    if (req.headers.host !== HOST) { res.writeHead(421); return res.end(); }
    const url = new URL(req.url, `http://${HOST}`);
    if (url.pathname.startsWith('/api/')) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const out = await handleApi(new Request(url, {
        method: req.method,
        headers: req.headers,
        body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
      }), store);
      res.writeHead(out.status, Object.fromEntries(out.headers));
      return res.end(await out.text());
    }
    const file = files[url.pathname];
    if (!file) { res.writeHead(404); return res.end(); }
    res.writeHead(200, {
      'content-type': `${file[1]}; charset=utf-8`,
      'cache-control': 'no-store',
      'content-security-policy': CSP,
      'cross-origin-opener-policy': 'same-origin-allow-popups',
      'referrer-policy': 'strict-origin-when-cross-origin',
    });
    res.end(await readFile(join(root, 'public', file[0])));
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}).listen(PORT, 'localhost', () => console.log(`Mobius Personas en http://${HOST}`));
