/**
 * Global setup for the MS-DOS end-to-end suite (vitest.dos.config.mts).
 *
 * - Bundles the harness page straight from src/ with esbuild, plus the Tailwind CSS.
 * - Writes the DOS test "games" (tiny zips with batch files).
 * - Serves pages, fixtures and the DOSBox Pure web core from two local servers: one
 *   cross-origin isolated (where koin picks the threaded build) and one not (single build).
 *
 * The core is the output of cores/dosbox-pure/build.sh, read from KOIN_DOS_CORE_DIR
 * (default cores/dosbox-pure/dist). Without it the suite is skipped.
 */

import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, writeFileSync, createReadStream, copyFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';
import { build } from 'esbuild';
import { zipStore } from './zip';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const cache = path.join(here, '.cache');
const www = path.join(cache, 'www');
const fixtures = path.join(cache, 'fixtures');
const coreDir = path.resolve(process.env.KOIN_DOS_CORE_DIR ?? path.join(root, 'cores/dosbox-pure/dist'));

declare module 'vitest' {
    export interface ProvidedContext {
        /** Not cross-origin isolated: koin loads the single-threaded core */
        dosBaseUrl: string;
        /** Cross-origin isolated: koin loads the threaded core */
        dosIsolatedUrl: string;
        /** Both core builds were found */
        dosCoreAvailable: boolean;
    }
}

async function buildPage() {
    mkdirSync(www, { recursive: true });
    await build({
        entryPoints: { dos: path.join(here, 'harness/dos.tsx') },
        bundle: true,
        format: 'esm',
        outdir: www,
        jsx: 'automatic',
        define: { 'process.env.NODE_ENV': '"development"' },
        sourcemap: 'inline',
        logLevel: 'warning',
        absWorkingDir: root,
    });
    copyFileSync(path.join(here, 'harness/dos.html'), path.join(www, 'dos.html'));
    execFileSync(path.join(root, 'node_modules/.bin/tailwindcss'), ['-i', 'src/styles.css', '-o', path.join(www, 'styles.css')], { cwd: root, stdio: 'ignore' });
}

/** DOS line endings: batch files are run by DOS */
const bat = (...lines: string[]) => lines.map((l) => `${l}\r\n`).join('');

function writeFixtures() {
    mkdirSync(fixtures, { recursive: true });
    // Boots to the C:\> prompt. When a restored save holds T.TXT (typed in an earlier session),
    // it's copied to R.TXT, which shows the restored files were there at boot.
    writeFileSync(path.join(fixtures, 'prompt.zip'), zipStore({
        'DOSBOX.BAT': bat('@ECHO OFF', 'IF EXIST T.TXT COPY T.TXT R.TXT'),
        'README.TXT': 'koin DOS e2e fixture\r\n',
    }));
    // No DOSBOX.BAT: without a launch command DOSBox Pure shows its start menu
    // LOOP.COM is a running program (JMP $, forever): DOSBox Pure only saves states while one runs
    writeFileSync(path.join(fixtures, 'launch.zip'), zipStore({
        'DATA.TXT': 'launched\r\n',
        'LOOP.COM': Buffer.from([0xeb, 0xfe]),
    }));
    // A js-dos bundle laid out like the ones js-dos (and dosvalley.com) use: the config in
    // .jsdos/dosbox.conf, whose autoexec mounts the bundle and runs autorun.bat
    writeFileSync(path.join(fixtures, 'bundle.jsdos'), zipStore({
        '.jsdos/dosbox.conf': [
            '[sdl]', 'autolock=true', '[cpu]', 'cycles=max', '[autoexec]',
            'echo off', 'mount c .', 'c:', 'type jsdos~1/readme.txt', 'echo on', 'autorun.bat',
            '# Generated using https://js-dos.com', '',
        ].join('\n'),
        '.jsdos/readme.txt': 'js-dos bundle\r\n',
        'autorun.bat': bat('@ECHO OFF', 'ECHO bundle>B.TXT'),
    }));
}

const CONTENT_TYPES: Record<string, string> = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.zip': 'application/zip',
};

function serveStatic(isolated: boolean): Promise<Server> {
    const mounts: [string, string][] = [['/cores/', coreDir], ['/fixtures/', fixtures], ['/', www]];
    const server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        for (const [prefix, dir] of mounts) {
            if (!url.pathname.startsWith(prefix)) continue;
            const file = path.join(dir, path.normalize(decodeURIComponent(url.pathname.slice(prefix.length))));
            if (!file.startsWith(dir) || !existsSync(file)) continue;
            res.writeHead(200, {
                'Content-Type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream',
                ...(isolated ? {
                    'Cross-Origin-Opener-Policy': 'same-origin',
                    'Cross-Origin-Embedder-Policy': 'require-corp',
                    'Cross-Origin-Resource-Policy': 'same-origin',
                } : {}),
            });
            createReadStream(file).pipe(res);
            return;
        }
        res.writeHead(404).end();
    });
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const urlOf = (server: Server) => {
    const address = server.address();
    return `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
};

export default async function setup(project: TestProject) {
    const coreAvailable = ['single', 'threaded'].every((build) => existsSync(path.join(coreDir, build, 'dosbox_pure_libretro.wasm')));
    if (!coreAvailable) console.warn(`[dos e2e] no DOSBox Pure core in ${coreDir} (run cores/dosbox-pure/build.sh); skipping`);
    await buildPage();
    writeFixtures();
    const [plain, isolated] = await Promise.all([serveStatic(false), serveStatic(true)]);
    project.provide('dosBaseUrl', urlOf(plain));
    project.provide('dosIsolatedUrl', urlOf(isolated));
    project.provide('dosCoreAvailable', coreAvailable);
    return async () => {
        await Promise.all([plain, isolated].map((s) => new Promise((resolve) => s.close(resolve))));
    };
}
