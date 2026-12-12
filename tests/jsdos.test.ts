import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { isJsDosBundle, jsdosLoadName, jsdosSaveFileName, jsdosToDosboxConf, readJsDosConf, readZipFile } from '../src/lib/jsdos';

/** A zip with each file stored (method 0) or deflated (method 8) */
function zip(files: Array<{ name: string; data: string; deflate?: boolean }>): Blob {
    const parts: Buffer[] = [];
    const central: Buffer[] = [];
    let offset = 0;
    for (const file of files) {
        const raw = Buffer.from(file.data, 'latin1');
        const body = file.deflate ? deflateRawSync(raw) : raw;
        const name = Buffer.from(file.name);
        const header = (sig: number, size: number) => {
            const b = Buffer.alloc(size);
            b.writeUInt32LE(sig, 0);
            return b;
        };
        const local = header(0x04034b50, 30);
        local.writeUInt16LE(file.deflate ? 8 : 0, 8);
        local.writeUInt32LE(crc32(raw), 14);
        local.writeUInt32LE(body.length, 18);
        local.writeUInt32LE(raw.length, 22);
        local.writeUInt16LE(name.length, 26);
        const entry = header(0x02014b50, 46);
        entry.writeUInt16LE(file.deflate ? 8 : 0, 10);
        entry.writeUInt32LE(crc32(raw), 16);
        entry.writeUInt32LE(body.length, 20);
        entry.writeUInt32LE(raw.length, 24);
        entry.writeUInt16LE(name.length, 28);
        entry.writeUInt32LE(offset, 42);
        parts.push(local, name, body);
        central.push(entry, name);
        offset += 30 + name.length + body.length;
    }
    const cd = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(cd.length, 12);
    end.writeUInt32LE(offset, 16);
    return new Blob([Buffer.concat([...parts, cd, end])]);
}

const text = (bytes: Uint8Array | null) => (bytes ? Buffer.from(bytes).toString('latin1') : null);

// A real bundle's config (js-dos generated; from a dosvalley.com bundle)
const BUNDLE_CONF = readFileSync(path.join(__dirname, 'fixtures/jsdos-dosbox.conf'), 'latin1');

describe('bundle names', () => {
    it('recognises .jsdos and loads it as .zip', () => {
        expect(isJsDosBundle('5667ded1.jsdos')).toBe(true);
        expect(isJsDosBundle('GAME.JSDOS')).toBe(true);
        expect(isJsDosBundle('game.zip')).toBe(false);
        expect(jsdosLoadName('5667ded1.jsdos')).toBe('5667ded1.zip');
    });
});

describe('readZipFile', () => {
    const bundle = zip([
        { name: '.jsdos/', data: '' },
        { name: 'PRINCE.EXE', data: 'MZ'.padEnd(5000, '\0'), deflate: true },
        { name: '.jsdos/dosbox.conf', data: '[autoexec]\r\nautorun.bat\r\n', deflate: true },
        { name: 'autorun.bat', data: '@echo off\r\nPRINCE.EXE\r\n' },
    ]);

    it('reads deflated and stored entries, matching names case-insensitively', async () => {
        expect(text(await readZipFile(bundle, '.jsdos/dosbox.conf'))).toBe('[autoexec]\r\nautorun.bat\r\n');
        expect(text(await readZipFile(bundle, 'AUTORUN.BAT'))).toBe('@echo off\r\nPRINCE.EXE\r\n');
        expect((await readZipFile(bundle, 'prince.exe'))!.length).toBe(5000);
    });

    it('returns null for a missing file and rejects non-zips', async () => {
        expect(await readZipFile(bundle, 'NOPE.TXT')).toBeNull();
        await expect(readZipFile(new Blob(['not a zip at all']), 'x')).rejects.toThrow(/not a zip/);
    });

    it('finds the bundle config', async () => {
        expect(await readJsDosConf(bundle)).toBe('[autoexec]\r\nautorun.bat\r\n');
        expect(await readJsDosConf(zip([{ name: 'GAME.EXE', data: 'MZ' }]))).toBeNull();
    });
});

describe('jsdosToDosboxConf', () => {
    const lines = (conf: string) => conf.split('\r\n');

    it('keeps DOSBox settings and the command that starts the game', () => {
        const conf = jsdosToDosboxConf(BUNDLE_CONF);
        expect(lines(conf)).toEqual(expect.arrayContaining(['[cpu]', 'cycles=auto', '[dosbox]', 'machine=svga_s3', 'memsize=16']));
        const autoexec = lines(conf).slice(lines(conf).indexOf('[autoexec]') + 1).filter(Boolean);
        expect(autoexec).toEqual(['echo off', 'c:', 'echo on', 'autorun.bat']);
    });

    it('drops the js-dos-only parts: [sdl], mounting C:, js-dos readme', () => {
        const conf = jsdosToDosboxConf(BUNDLE_CONF).toLowerCase();
        expect(conf).not.toContain('[sdl]');
        expect(conf).not.toContain('autolock');
        expect(conf).not.toContain('mount c .');
        expect(conf).not.toContain('readme.txt');
    });

    it('replaces the autoexec with launch commands when given', () => {
        const conf = jsdosToDosboxConf(BUNDLE_CONF, ['CD GAME', 'GAME.EXE']);
        expect(lines(conf).filter((l) => l === '[autoexec]')).toHaveLength(1);
        expect(conf.trimEnd().endsWith('[autoexec]\r\nCD GAME\r\nGAME.EXE')).toBe(true);
        expect(conf).not.toContain('autorun.bat');
        expect(conf).toContain('cycles=auto');
    });
});

describe('js-dos v8 saves', () => {
    it('are named after the bundle URL the way js-dos names them', () => {
        // Names js-dos 8 wrote in a browser's origin private file system for these bundles
        expect(jsdosSaveFileName('https://store.theretrosaga.com/d2e6f7d6-0bcb-40b3-9e82-1b6bf75c6bc0.jsdos'))
            .toBe('store.theretrosaga.com_d2e6f7d6-0bcb-40b3-9e82-1b6bf75c6bc0.jsdos.changes');
        expect(jsdosSaveFileName('http://localhost:8000/test.jsdos')).toBe('localhost_8000_test.jsdos.changes');
    });

    it('are a zip of the changed files at their C: paths (tests/fixtures/jsdos-v8.changes, saved by js-dos 8)', async () => {
        const save = new Blob([readFileSync(path.join(__dirname, 'fixtures/jsdos-v8.changes'))]);
        expect(new TextDecoder().decode((await readZipFile(save, 'HELLO.TXT'))!)).toBe('hello\r\n');
        expect(new TextDecoder().decode((await readZipFile(save, 'SAVES/GAME1.SAV'))!)).toBe('slot1\r\n');
    });
});
