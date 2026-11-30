import { describe, expect, it } from 'vitest';
import {
    buildDosLaunchConf,
    dosContentBaseName,
    dosCoreOptions,
    dosCoreSource,
    dosRetroArchConfig,
    dosRomFileName,
    dosSaveDataStamp,
    dosSoundFontFile,
    isDosSystem,
    isKeyboardSystem,
    readDosSaveData,
    resolveDosBuild,
    writeDosLaunchConf,
    writeDosSaveData,
    type EmscriptenFSLike,
} from '../src/lib/dos';
import { detectSystem, getSystem, getSystemFromExtension } from '../src/lib/systems';

/** In-memory stand-in for Emscripten's FS */
function memoryFS(): EmscriptenFSLike & { files: Map<string, Uint8Array | string>; clock: number } {
    const files = new Map<string, Uint8Array | string>();
    const mtimes = new Map<string, number>();
    const fs = {
        files,
        clock: 1000,
        analyzePath: (path: string) => ({ exists: files.has(path) }),
        stat: (path: string) => {
            const data = files.get(path);
            if (data === undefined) throw new Error(`ENOENT ${path}`);
            return { mtime: new Date(mtimes.get(path)!), size: data.length };
        },
        readFile: (path: string) => files.get(path) as Uint8Array,
        writeFile: (path: string, data: Uint8Array | string) => {
            files.set(path, data);
            mtimes.set(path, fs.clock++);
        },
        mkdirTree: () => {},
    };
    return fs;
}

describe('DOS system', () => {
    it('is a keyboard system found by key and aliases', () => {
        expect(getSystem('MS-DOS')?.key).toBe('DOS');
        expect(getSystem('dosbox')?.key).toBe('DOS');
        expect(isDosSystem('dos')).toBe(true);
        expect(isKeyboardSystem('DOS')).toBe(true);
        expect(isKeyboardSystem('SNES')).toBe(false);
    });

    it('owns .dosz/.exe/.com/.bat but leaves .zip to the user', () => {
        expect(getSystemFromExtension('game.dosz')?.key).toBe('DOS');
        expect(getSystemFromExtension('GAME.EXE')?.key).toBe('DOS');
        expect(detectSystem('game.zip')).toBeUndefined();
        expect(getSystemFromExtension('game.zip')?.key).toBe('ARCADE');
    });
});

describe('resolveDosBuild', () => {
    it('picks threaded only on a cross-origin isolated page', () => {
        expect(resolveDosBuild('auto', true)).toBe('threaded');
        expect(resolveDosBuild('auto', false)).toBe('single');
        expect(resolveDosBuild(undefined, false)).toBe('single');
    });

    it('honours an explicit build', () => {
        expect(resolveDosBuild('single', true)).toBe('single');
        expect(resolveDosBuild('threaded', false)).toBe('threaded');
    });
});

describe('dosCoreSource', () => {
    it('points at the build folder under the base URL', () => {
        const { core, emscriptenModule } = dosCoreSource('https://cdn.example/dos/', 'single');
        expect(core).toEqual({
            name: 'dosbox_pure',
            js: 'https://cdn.example/dos/single/dosbox_pure_libretro.js',
            wasm: 'https://cdn.example/dos/single/dosbox_pure_libretro.wasm',
        });
        expect(emscriptenModule).toBeUndefined();
    });

    it('tells Emscripten where the threaded build keeps its worker and script', () => {
        const { emscriptenModule } = dosCoreSource('https://cdn.example/dos', 'threaded');
        expect(emscriptenModule!.locateFile('dosbox_pure_libretro.worker.js', 'blob:x/'))
            .toBe('https://cdn.example/dos/threaded/dosbox_pure_libretro.worker.js');
        expect(emscriptenModule!.locateFile('other.data', 'https://x/')).toBe('https://x/other.data');
        expect(emscriptenModule!.mainScriptUrlOrBlob).toBe('https://cdn.example/dos/threaded/dosbox_pure_libretro.js');
    });
});

describe('dosRetroArchConfig', () => {
    it('clears every keyboard -> gamepad bind and keyboard hotkey', () => {
        const config = dosRetroArchConfig();
        // gun_start/gun_select default to Enter and Right Shift: left bound, Enter never reaches DOS
        for (const bind of ['a', 'b', 'x', 'y', 'start', 'select', 'up', 'l2', 'r3', 'l_x_plus', 'gun_start', 'gun_select', 'turbo']) {
            expect(config[`input_player1_${bind}`]).toBe('nul');
        }
        for (const hotkey of ['menu_toggle', 'exit_emulator', 'toggle_fast_forward', 'volume_up', 'audio_mute', 'cheat_toggle', 'osk_toggle']) {
            expect(config[`input_${hotkey}`]).toBe('nul');
        }
    });

    it('keeps one key for DOSBox Pure\'s menu (gamepad L3)', () => {
        expect(dosRetroArchConfig().input_player1_l3).toBe('scroll_lock');
    });
});

describe('dosCoreOptions', () => {
    it('turns MIDI off without a SoundFont', () => {
        expect(dosCoreOptions().dosbox_pure_midi).toBe('disabled');
        expect(dosCoreOptions({ soundFontName: 'gm.sf2' }).dosbox_pure_midi).toBe('gm.sf2');
    });

    it('reads the launch conf only when there is one', () => {
        expect(dosCoreOptions().dosbox_pure_conf).toBeUndefined();
        expect(dosCoreOptions({ launch: true }).dosbox_pure_conf).toBe('outside');
    });

    it('lets coreOptions override the defaults', () => {
        expect(dosCoreOptions({ overrides: { dosbox_pure_midi: 'frontend', dosbox_pure_cycles: 'max' } }))
            .toMatchObject({ dosbox_pure_midi: 'frontend', dosbox_pure_cycles: 'max' });
    });
});

describe('launch conf', () => {
    it('puts the commands in [autoexec] with DOS line endings', () => {
        expect(buildDosLaunchConf(['CD GAME', ' GAME.EXE ', ''])).toBe('[autoexec]\r\nCD GAME\r\nGAME.EXE\r\n');
        expect(buildDosLaunchConf('A\nB')).toBe('[autoexec]\r\nA\r\nB\r\n');
    });

    it('is written next to the game as <name>.conf', () => {
        const fs = memoryFS();
        writeDosLaunchConf(fs, 'doom', 'DOOM.EXE');
        expect(fs.files.get('/home/web_user/retroarch/userdata/content/doom.conf')).toBe('[autoexec]\r\nDOOM.EXE\r\n');
    });
});

describe('file names', () => {
    it('prefers romFileName, then the URL, then game.zip', () => {
        expect(dosRomFileName('Doom.zip', 'https://x/abc')).toBe('Doom.zip');
        expect(dosRomFileName(undefined, 'https://r2.example/roms/keen4.zip?X-Amz-Signature=1')).toBe('keen4.zip');
        expect(dosRomFileName(undefined, 'https://x/download')).toBe('game.zip');
        expect(dosRomFileName(undefined, 'blob:https://x/1234-5678')).toBe('game.zip');
    });

    it('takes the base name the way DOSBox Pure names its save zip', () => {
        expect(dosContentBaseName('Commander Keen.zip')).toBe('Commander Keen');
        expect(dosContentBaseName('a/b/GAME.EXE')).toBe('GAME');
        expect(dosContentBaseName('noext')).toBe('noext');
    });

    it('names a SoundFont from its URL', () => {
        expect(dosSoundFontFile('https://x/sf/GeneralUser.sf2')).toEqual({ fileName: 'GeneralUser.sf2', fileContent: 'https://x/sf/GeneralUser.sf2' });
        expect(dosSoundFontFile('https://x/download?id=1')).toEqual({ fileName: 'soundfont.sf2', fileContent: 'https://x/download?id=1' });
        expect(dosSoundFontFile({ url: 'https://x/a', name: 'gm.sf2' })).toEqual({ fileName: 'gm.sf2', fileContent: 'https://x/a' });
    });
});

describe('save data', () => {
    it('round-trips through the save folder and changes stamp when rewritten', () => {
        const fs = memoryFS();
        expect(dosSaveDataStamp(fs, 'game')).toBeNull();
        expect(readDosSaveData(fs, 'game')).toBeNull();

        writeDosSaveData(fs, 'game', new Uint8Array([1, 2, 3]));
        expect(Array.from(readDosSaveData(fs, 'game')!)).toEqual([1, 2, 3]);
        const first = dosSaveDataStamp(fs, 'game');
        expect(first).not.toBeNull();

        // DOSBox Pure rewriting the zip (as when the game saves again)
        fs.writeFile('/home/web_user/retroarch/userdata/saves/DOSBox-pure/game.pure.zip', new Uint8Array([4, 5, 6, 7]));
        expect(dosSaveDataStamp(fs, 'game')).not.toBe(first);
        expect(Array.from(readDosSaveData(fs, 'game')!)).toEqual([4, 5, 6, 7]);
    });
});
