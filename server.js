// The same little server, for a machine that has Node but no Python.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

const ROOT = path.join(__dirname, 'app');
const PORTS = [8080, 8081, 8082, 8083, 8084, 8090];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.gz': 'application/gzip', '.onnx': 'application/octet-stream', '.stl': 'model/stl'
};

function handler(req, res) {
  let rel = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '');
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  const file = path.join(ROOT, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found: ' + rel);
      return;
    }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Cache-Control': 'no-store'
    });
    res.end(data);
  });
}

function listen(i) {
  if (i >= PORTS.length) {
    console.log('\n  Draft could not find a free port to run on.\n');
    return;
  }
  const port = PORTS[i];
  const srv = http.createServer(handler);
  srv.on('error', () => listen(i + 1));
  srv.listen(port, '127.0.0.1', () => {
    const url = 'http://localhost:' + port + '/';
    console.log('\n  Draft is running at  ' + url);
    console.log('  Leave this window open while you use the app.\n');
    if (process.argv.indexOf('--no-open') === -1) {
      const cmd = process.platform === 'win32' ? 'start "" "' + url + '"'
        : process.platform === 'darwin' ? 'open "' + url + '"' : 'xdg-open "' + url + '"';
      exec(cmd, () => {});
    }
  });
}
listen(0);
