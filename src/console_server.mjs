// Local HTTP server for the ATHENA Web Replay Console.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONSOLE_HTML = path.resolve(__dirname, '../console/index.html');
const LOGO_SVG = path.resolve(__dirname, '../docs/logo.svg');

export function startConsoleServer({ runsDir = 'runs', port = 4321 } = {}) {
  const absRuns = path.resolve(runsDir);

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      const p = decodeURIComponent(u.pathname);

      if (p === '/' || p === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(CONSOLE_HTML));
        return;
      }

      if (p === '/logo.svg') {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
        res.end(fs.readFileSync(LOGO_SVG));
        return;
      }

      if (p === '/api/runs') {
        const runs = [];
        if (fs.existsSync(absRuns)) {
          for (const dir of fs.readdirSync(absRuns).sort().reverse()) {
            const rf = path.join(absRuns, dir, 'run.json');
            if (!fs.existsSync(rf)) continue;
            try {
              const r = JSON.parse(fs.readFileSync(rf, 'utf8'));
              runs.push(r);
            } catch {}
          }
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ runs }));
        return;
      }

      if (p.startsWith('/runs/')) {
        const rel = p.slice('/runs/'.length);
        const target = path.resolve(absRuns, rel);
        if (!target.startsWith(absRuns) || !fs.existsSync(target)) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const ext = path.extname(target).toLowerCase();
        const ct = ext === '.png' ? 'image/png' : ext === '.json' ? 'application/json' : 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': ct, 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(target));
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ url: `http://127.0.0.1:${addr.port}`, port: addr.port, close: () => new Promise((done) => server.close(done)) });
    });
  });
}
