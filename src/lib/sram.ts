/**
 * Cartridge battery saves (SRAM): what a game keeps when the player saves from its own menu
 * (Zelda, Super Mario World, Kirby's Dream Land 2...), and memory card 1 on the PlayStation.
 *
 * RetroArch holds SRAM in the core and only writes it out (`saves/<core>/<rom>.srm`) when told to,
 * so koin flushes it, reads it back and hands it to `onSaveData`. At boot, `initialSaveData` goes
 * to Nostalgist's `sram` option, which puts it where RetroArch loads it from.
 */

/** Where RetroArch writes save files in Nostalgist's filesystem (one folder per core) */
export const SRAM_SAVES_DIR = '/home/web_user/retroarch/userdata/saves';

/** The slice of Emscripten's FS this needs */
export interface SramFSLike {
    readdir(path: string): string[];
    readFile(path: string): Uint8Array;
}

/** The slice of the Emscripten module this needs */
export interface SramModuleLike {
    _cmd_savefiles?: () => void;
}

/** Asks RetroArch to write the core's SRAM to the filesystem now (synchronous) */
export function flushSram(module: SramModuleLike | null | undefined): void {
    module?._cmd_savefiles?.();
}

function list(fs: SramFSLike, dir: string): string[] {
    try {
        return fs.readdir(dir).filter((name) => name !== '.' && name !== '..');
    } catch {
        return [];
    }
}

/**
 * The SRAM RetroArch last wrote, or null if there is none: the game has no battery save, or
 * hasn't written one yet (Genesis Plus GX reports SRAM only once the game has used it). One game
 * runs per emulator, so any `.srm` in the saves folders is this game's.
 */
export function readSram(fs: SramFSLike): Uint8Array | null {
    for (const core of list(fs, SRAM_SAVES_DIR)) {
        const dir = `${SRAM_SAVES_DIR}/${core}`;
        const file = list(fs, dir).find((name) => name.toLowerCase().endsWith('.srm'));
        if (file) {
            try {
                return fs.readFile(`${dir}/${file}`);
            } catch {
                return null;
            }
        }
    }
    return null;
}

export function sameBytes(a: Uint8Array | null, b: Uint8Array | null): boolean {
    if (a === b) return true;
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}
