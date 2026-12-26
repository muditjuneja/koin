/**
 * Global setup for the in-game save data end-to-end suite (vitest.saves.config.mts).
 *
 * - Fetches the real RetroArch fceumm core (cached under tests/e2e-saves/.cache).
 * - Bundles the harness page straight from src/ with esbuild, plus the Tailwind CSS.
 * - Writes the test cartridge (sram-rom.ts) and serves everything from a local static server.
 */

import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, writeFileSync, createReadStream, copyFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';
import { build } from 'esbuild';
import { sramTestRom } from './sram-rom';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const cache = path.join(here, '.cache');
const www = path.join(cache, 'www');
const coresDir = path.join(cache, 'cores');
const fixtures = path.join(cache, 'fixtures');
const CORE_VERSION = 'v1.22.2';

declare module 'vitest' {
    export interface ProvidedContext {
        savesBaseUrl: string;
    }
}

/** Minimal ZIP reader (stored + deflate), enough for libretro core archives */
function unzip(buffer: Buffer): Map<string, Buffer> {
    const files = new Map<string, Buffer>();
    const eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    const count = buffer.readUInt16LE(eocd + 10);
    let offset = buffer.readUInt32LE(eocd + 16);
    for (let i = 0; i < count; i++) {
        const method = buffer.readUInt16LE(offset + 10);
        const compressedSize = buffer.readUInt32LE(offset + 20);
        const nameLength = buffer.readUInt16LE(offset + 28);
        const extraLength = buffer.readUInt16LE(offset + 30);
        const commentLength = buffer.readUInt16LE(offset + 32);
        const localOffset = buffer.readUInt32LE(offset + 42);
        const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
        const localNameLength = buffer.readUInt16LE(localOffset + 26);
        const localExtraLength = buffer.readUInt16LE(localOffset + 28);
        const dataStart = localOffset + 30 + localNameLength + localExtraLength;
        const data = buffer.subarray(dataStart, dataStart + compressedSize);
        files.set(name, method === 0 ? Buffer.from(data) : inflateRawSync(data));
        offset += 46 + nameLength + extraLength + commentLength;
    }
    return files;
}

async function fetchCore() {
    mkdirSync(coresDir, { recursive: true });
    if (existsSync(path.join(coresDir, 'fceumm_libretro.wasm'))) return;
    const url = `https://raw.githubusercontent.com/arianrhodsandlot/retroarch-emscripten-build/${CORE_VERSION}/retroarch/fceumm_libretro.zip`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`fetching ${url}: HTTP ${response.status}`);
    for (const [name, data] of unzip(Buffer.from(await response.arrayBuffer()))) {
        writeFileSync(path.join(coresDir, path.basename(name)), data);
    }
}

async function buildPage() {
    mkdirSync(www, { recursive: true });
    await build({
        entryPoints: { saves: path.join(here, 'harness/saves.tsx') },
        bundle: true,
        format: 'esm',
        outdir: www,
        jsx: 'automatic',
        define: { 'process.env.NODE_ENV': '"development"' },
        sourcemap: 'inline',
        logLevel: 'warning',
        absWorkingDir: root,
    });
    copyFileSync(path.join(here, 'harness/saves.html'), path.join(www, 'saves.html'));
    execFileSync(path.join(root, 'node_modules/.bin/tailwindcss'), ['-i', 'src/styles.css', '-o', path.join(www, 'styles.css')], { cwd: root, stdio: 'ignore' });
}

function writeFixtures() {
    mkdirSync(fixtures, { recursive: true });
    writeFileSync(path.join(fixtures, 'sram.nes'), sramTestRom());
}

const CONTENT_TYPES: Record<string, string> = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm',
};

function serveStatic(): Promise<Server> {
    const mounts: [string, string][] = [['/cores/', coresDir], ['/fixtures/', fixtures], ['/', www]];
    const server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        for (const [prefix, dir] of mounts) {
            if (!url.pathname.startsWith(prefix)) continue;
            const file = path.join(dir, path.normalize(decodeURIComponent(url.pathname.slice(prefix.length))));
            if (!file.startsWith(dir) || !existsSync(file)) continue;
            res.writeHead(200, { 'Content-Type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream' });
            createReadStream(file).pipe(res);
            return;
        }
        res.writeHead(404).end();
    });
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

export default async function setup(project: TestProject) {
    writeFixtures();
    await Promise.all([fetchCore(), buildPage()]);
    const server = await serveStatic();
    const address = server.address();
    project.provide('savesBaseUrl', `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`);
    return async () => {
        await new Promise((resolve) => server.close(resolve));
    };
}
