import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve, sep, extname } from 'node:path';
import { once } from 'node:events';

export async function serveBuild(isolate = false) {
  const root = resolve('dist');
  const prefix = '/local-audio-converter/';
  let wasmAvailable = true;
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
    '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml' };
  const server = createServer(async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
      if (isolate) {
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
        res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
      }
      const url = new URL(req.url, 'http://localhost');
      if (!url.pathname.startsWith(prefix)) { res.writeHead(404).end(); return; }
      const relative = decodeURIComponent(url.pathname.slice(prefix.length));
      if (!wasmAvailable && relative.endsWith('.wasm')) { res.writeHead(503).end('Test interruption'); return; }
      if (relative === 'engine-test.html') {
        res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><html lang="en"><title>Audio engine test</title></html>');
        return;
      }
      const file = resolve(root, relative || 'index.html');
      if (!file.startsWith(root + sep)) { res.writeHead(404).end(); return; }
      const info = await stat(file);
      if (!info.isFile()) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Content-Length': info.size, 'Cache-Control': 'no-store' });
      if (req.method === 'HEAD') res.end();
      else createReadStream(file).on('error', () => res.destroy()).pipe(res);
    } catch { res.writeHead(404).end(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: 'http://127.0.0.1:' + server.address().port + prefix,
    setWasmAvailable(value) { wasmAvailable = value; },
    close: () => new Promise(resolveClose => { server.close(resolveClose); server.closeAllConnections(); })
  };
}
