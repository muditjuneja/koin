// Static server for the DOS core test page.
//   node server.mjs [--no-coi] [--dist <dir>]     (PORT env, default 8080)
// Routes: /dist/* -> build output (default ../dist), everything else -> this folder.
// Sends cross-origin isolation headers (needed by the threaded build) unless --no-coi.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const coi = !args.includes('--no-coi');
const distIdx = args.indexOf('--dist');
const dist = path.resolve(distIdx >= 0 ? args[distIdx + 1] : path.join(here, '..', 'dist'));
const port = Number(process.env.PORT || 8080);
const types = {
    '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.wasm': 'application/wasm', '.zip': 'application/zip',
};

// Nostalgist 0.21.1 patches `readyPromiseResolve(Module)` in the core JS with `.replace()`, which
// only hits the first occurrence. pthread builds have two (worker path first, main thread second),
// so the main thread never gets JSEvents and launch fails. `.replaceAll()` fixes it.
const NOSTALGIST_PATCH = ['.replace("readyPromiseResolve(Module)"', '.replaceAll("readyPromiseResolve(Module)"'];

http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    const rel = decodeURIComponent(pathname);
    const [base, sub] = rel.startsWith('/dist/') ? [dist, rel.slice('/dist/'.length)] : [here, rel];
    const file = path.join(base, sub);
    if (!file.startsWith(base) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404).end('not found');
        return;
    }
    const headers = { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' };
    if (coi) {
        headers['Cross-Origin-Opener-Policy'] = 'same-origin';
        headers['Cross-Origin-Embedder-Policy'] = 'require-corp';
        headers['Cross-Origin-Resource-Policy'] = 'same-origin';
    }
    if (file.endsWith(path.join('nostalgist', 'dist', 'nostalgist.js'))) {
        res.writeHead(200, headers).end(fs.readFileSync(file, 'utf8').replace(...NOSTALGIST_PATCH));
        return;
    }
    res.writeHead(200, headers);
    fs.createReadStream(file).pipe(res);
}).listen(port, () => console.log(`serving ${here} (dist: ${dist}) on :${port}, cross-origin isolated: ${coi}`));
