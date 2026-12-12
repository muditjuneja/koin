import { describe, it, expect, vi } from 'vitest';
import { flushSram, readSram, sameBytes, SRAM_SAVES_DIR, type SramFSLike } from '../src/lib/sram';

function fakeFS(files: Record<string, Uint8Array>): SramFSLike {
    return {
        readdir(dir: string) {
            const prefix = `${dir}/`;
            const names = new Set<string>();
            for (const file of Object.keys(files)) {
                if (file.startsWith(prefix)) names.add(file.slice(prefix.length).split('/')[0]);
            }
            if (!names.size) throw new Error(`ENOENT ${dir}`);
            return ['.', '..', ...names];
        },
        readFile(file: string) {
            if (!(file in files)) throw new Error(`ENOENT ${file}`);
            return files[file];
        },
    };
}

describe('SRAM helpers', () => {
    it('reads the .srm RetroArch wrote under its core folder', () => {
        const srm = new Uint8Array([1, 2, 3]);
        const fs = fakeFS({ [`${SRAM_SAVES_DIR}/FCEUmm/zelda.srm`]: srm, [`${SRAM_SAVES_DIR}/FCEUmm/zelda.rtc`]: new Uint8Array([9]) });
        expect(readSram(fs)).toBe(srm);
    });

    it('is null when the game has no battery save yet', () => {
        expect(readSram(fakeFS({}))).toBeNull();
        expect(readSram(fakeFS({ [`${SRAM_SAVES_DIR}/Snes9x/notes.txt`]: new Uint8Array([1]) }))).toBeNull();
    });

    it('flushes through the module command when there is one', () => {
        const module = { _cmd_savefiles: vi.fn() };
        flushSram(module);
        expect(module._cmd_savefiles).toHaveBeenCalledTimes(1);
        expect(() => flushSram({})).not.toThrow();
        expect(() => flushSram(null)).not.toThrow();
    });

    it('compares bytes', () => {
        expect(sameBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
        expect(sameBytes(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
        expect(sameBytes(new Uint8Array([1]), new Uint8Array([1, 0]))).toBe(false);
        expect(sameBytes(null, null)).toBe(true);
        expect(sameBytes(new Uint8Array([1]), null)).toBe(false);
    });
});
