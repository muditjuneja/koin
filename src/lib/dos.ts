/**
 * MS-DOS support
 *
 * DOS runs on DOSBox Pure, built for the web by `cores/dosbox-pure` in this repo
 * (no public CDN carries a web build of it). That build comes in two variants:
 *   single/    no pthreads, runs on any page
 *   threaded/  pthreads, faster, needs a cross-origin isolated page (COOP/COEP)
 * Both are loaded from `DosOptions.coreBaseUrl`, a folder holding those two subfolders.
 *
 * A DOS machine is a computer, not a console: the keyboard goes straight to DOS
 * (no key -> gamepad mapping, no keyboard hotkeys), a gamepad is mapped to keys by
 * DOSBox Pure itself, and games save by writing their own files, which DOSBox Pure
 * keeps in one zip (`<game>.pure.zip`) that koin hands to `onSaveData`.
 */

import type { CustomCoreSource } from '../hooks/emulator/types';
import type { ButtonId, KeyboardMapping } from './controls/types';
import { getSystem } from './systems';

export interface DosOptions {
    /**
     * Base URL of the DOSBox Pure web core build: a folder with `single/` and `threaded/`
     * subfolders as produced by `cores/dosbox-pure/build.sh`. Required for DOS.
     */
    coreBaseUrl?: string;
    /**
     * Which build to load. 'auto' (default) picks 'threaded' when the page is cross-origin
     * isolated (so SharedArrayBuffer works) and 'single' otherwise.
     */
    build?: 'auto' | DosBuild;
    /**
     * DOS commands to run at boot instead of DOSBox Pure's start menu, e.g. 'GAME.EXE' or
     * ['CD GAME', 'GAME -nosound']. The game's zip is drive C:, the working directory at boot.
     */
    launch?: string | string[];
    /**
     * A General MIDI SoundFont (.sf2) for games with MIDI music. Without one MIDI is off and
     * games fall back to Sound Blaster/AdLib music (a DOSBOX.SF2 inside the game zip also works).
     */
    soundFont?: string | { url: string; name: string };
    /** DOSBox Pure core options (`dosbox_pure_*`), applied over koin's defaults. */
    coreOptions?: Record<string, string>;
    /**
     * Lock the mouse pointer to the game on click (desktop), for games that need unlimited
     * mouse movement such as mouse-look. Off by default: the mouse already works without it,
     * and while locked the browser takes Esc to release the pointer.
     */
    pointerLock?: boolean;
    /**
     * Mouse sensitivity to start with (1 = 100%, 0.2 to 3). Players can change it in the player's
     * settings; their choice is remembered in this browser.
     */
    mouseSpeed?: number;
}

export type DosBuild = 'single' | 'threaded';

/**
 * Core exports Nostalgist calls straight from JS (for save/load state and reset) when it finds them.
 * On DOS those run DOSBox Pure's thread handshake; called from outside RetroArch's main loop, the
 * single build's emulation fiber (see cores/dosbox-pure) can't be resumed afterwards and the core
 * crashes. Without the exports Nostalgist queues the same commands (EmscriptenSendCommand), and
 * RetroArch runs them inside its main loop, like every frame.
 */
const DOS_DIRECT_COMMANDS = ['_cmd_save_state', '_cmd_load_state', '_cmd_reset'] as const;

/** Makes save/load state and reset go through RetroArch's main loop (see DOS_DIRECT_COMMANDS) */
export function routeDosCommandsThroughMainLoop(module: Record<string, unknown>): void {
    if (typeof module.EmscriptenSendCommand !== 'function') return; // no queue to fall back to
    for (const name of DOS_DIRECT_COMMANDS) delete module[name];
}

const CORE_NAME = 'dosbox_pure';

/** True when the keyboard should go straight to the emulated machine (see SystemConfig.keyboardInput) */
export function isKeyboardSystem(system: string): boolean {
    return !!getSystem(system)?.keyboardInput;
}

export function isDosSystem(system: string): boolean {
    return getSystem(system)?.key === 'DOS';
}

/** The build `build` resolves to on this page */
export function resolveDosBuild(
    build: DosOptions['build'] = 'auto',
    crossOriginIsolated: boolean = typeof self !== 'undefined' && !!self.crossOriginIsolated,
): DosBuild {
    if (build === 'single' || build === 'threaded') return build;
    return crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined' ? 'threaded' : 'single';
}

export interface DosCoreSource {
    core: CustomCoreSource;
    /** Emscripten Module overrides the threaded build needs (passed as Nostalgist's `emscriptenModule`) */
    emscriptenModule?: {
        locateFile: (url: string, scriptDirectory: string) => string;
        mainScriptUrlOrBlob: string;
    };
}

export function dosCoreSource(coreBaseUrl: string, build: DosBuild): DosCoreSource {
    const base = `${coreBaseUrl.replace(/\/+$/, '')}/${build}/`;
    const core = { name: CORE_NAME, js: `${base}${CORE_NAME}_libretro.js`, wasm: `${base}${CORE_NAME}_libretro.wasm` };
    if (build === 'single') return { core };
    const absolute = (url: string) => (typeof location === 'undefined' ? url : new URL(url, location.href).href);
    return {
        core,
        emscriptenModule: {
            // pthread builds from emsdk 3.1.x start their workers from a separate file next to the core
            locateFile: (url, scriptDirectory) => (url.endsWith('.worker.js') ? absolute(base + url) : scriptDirectory + url),
            // ...and those workers import() the core script. Nostalgist hands Emscripten a Blob for it,
            // which import() can't load, so point the workers at the real URL.
            mainScriptUrlOrBlob: absolute(core.js),
        },
    };
}

// Every keyboard bind RetroArch (1.22) has, from input_config_bind_map in its configuration.c.
// A key bound to any of them is held back from the core, so for DOS all of them are cleared.
// Player binds: the RetroPad, the light gun (its defaults are Enter and Right Shift) and turbo.
const PLAYER_BINDS = [
    'b', 'y', 'select', 'start', 'up', 'down', 'left', 'right', 'a', 'x', 'l', 'r', 'l2', 'r2', 'l3', 'r3',
    'l_x_plus', 'l_x_minus', 'l_y_plus', 'l_y_minus', 'r_x_plus', 'r_x_minus', 'r_y_plus', 'r_y_minus',
    'gun_trigger', 'gun_offscreen_shot', 'gun_aux_a', 'gun_aux_b', 'gun_aux_c', 'gun_start', 'gun_select',
    'gun_dpad_up', 'gun_dpad_down', 'gun_dpad_left', 'gun_dpad_right', 'turbo',
];
// Hotkeys. Nostalgist clears many; koin binds some for consoles (volume, mute, cheats).
const HOTKEYS = [
    'enable_hotkey', 'menu_toggle', 'exit_emulator', 'close_content', 'reset', 'toggle_fast_forward', 'hold_fast_forward',
    'toggle_slowmotion', 'hold_slowmotion', 'rewind', 'pause_toggle', 'frame_advance', 'audio_mute', 'volume_up',
    'volume_down', 'load_state', 'save_state', 'state_slot_increase', 'state_slot_decrease', 'play_replay',
    'record_replay', 'halt_replay', 'save_replay_checkpoint', 'prev_replay_checkpoint', 'next_replay_checkpoint',
    'replay_slot_increase', 'replay_slot_decrease', 'disk_eject_toggle', 'disk_next', 'disk_prev', 'shader_toggle',
    'shader_hold', 'shader_next', 'shader_prev', 'cheat_toggle', 'cheat_index_plus', 'cheat_index_minus', 'screenshot',
    'recording_toggle', 'streaming_toggle', 'turbo_fire_toggle', 'grab_mouse_toggle', 'game_focus_toggle',
    'toggle_fullscreen', 'desktop_menu_toggle', 'toggle_vrr_runloop', 'runahead_toggle', 'preempt_toggle', 'fps_toggle',
    'toggle_statistics', 'ai_service', 'netplay_ping_toggle', 'netplay_host_toggle', 'netplay_game_watch',
    'netplay_player_chat', 'netplay_fade_chat_toggle', 'overlay_next', 'osk_toggle',
];

/**
 * The key that opens DOSBox Pure's menu (disk swapping, on-screen keyboard). DOSBox Pure opens it
 * with gamepad L3, so this key is bound to player 1's L3; DOS games practically never use it.
 */
export const DOS_MENU_KEY = 'ScrollLock';

/**
 * RetroArch config for DOS: every player 1 keyboard -> RetroPad bind and every keyboard hotkey
 * cleared, so all keys reach DOS untouched. Gamepad (`_btn`/`_axis`) binds are left alone.
 */
export function dosRetroArchConfig(): Record<string, string | number | boolean> {
    const config: Record<string, string | number | boolean> = {};
    for (const bind of PLAYER_BINDS) config[`input_player1_${bind}`] = 'nul';
    for (const hotkey of HOTKEYS) config[`input_${hotkey}`] = 'nul';
    config.input_player1_l3 = 'scroll_lock';
    // Save states are 4+ MB here; rewind would snapshot one every frame
    config.rewind_enable = false;
    config.run_ahead_enabled = false;
    // Untested with this core's pthread build (the WebGL context lives on the main thread)
    config.video_threaded = false;
    return config;
}

/**
 * DOSBox Pure core options koin sets, with `overrides` (DosOptions.coreOptions) applied last.
 * `soundFontName` is the .sf2 file placed in the system folder, if any; `conf` says koin
 * writes a `<game>.conf` (launch commands, or a js-dos bundle's config).
 */
export function dosCoreOptions({ soundFontName, conf, overrides }: {
    soundFontName?: string;
    conf?: boolean;
    overrides?: Record<string, string>;
} = {}): Record<string, string> {
    return {
        // MIDI defaults to the frontend's MIDI driver, which a browser doesn't have
        dosbox_pure_midi: soundFontName ?? 'disabled',
        // L3 (gamepad, Scroll Lock, the Keyboard button) opens DOSBox Pure's on-screen keyboard; its
        // L/R tabs switch to the start menu and the controller mapper
        dosbox_pure_on_screen_keyboard: 'keyboard',
        // Read `<game>.conf` next to the game: that's where koin writes launch commands and bundle configs
        ...(conf ? { dosbox_pure_conf: 'outside' } : {}),
        ...overrides,
    };
}

/** A DOSBox config whose [autoexec] runs `launch` (DosOptions.launch) */
export function buildDosLaunchConf(launch: string | string[]): string {
    const lines = (Array.isArray(launch) ? launch : launch.split(/\r?\n/)).map((l) => l.trim()).filter(Boolean);
    return ['[autoexec]', ...lines, ''].join('\r\n');
}

// Paths inside the emulator's (Emscripten) filesystem, as Nostalgist lays it out
const USERDATA = '/home/web_user/retroarch/userdata';
export const DOS_CONTENT_DIR = `${USERDATA}/content`;
const SAVE_DIRS = [`${USERDATA}/saves/DOSBox-pure`, `${USERDATA}/saves`];

/**
 * The file name the game is loaded under. DOSBox Pure picks how to load it by extension
 * (.zip/.dosz mounted as C:, .exe run directly, .iso/.cue as a CD) and names the save zip after it,
 * so it must be stable: `romFileName`, else the URL's file name, else game.zip.
 */
export function dosRomFileName(romFileName: string | undefined, romUrl: string): string {
    if (romFileName) return romFileName;
    let fromUrl = '';
    try {
        fromUrl = decodeURIComponent(new URL(romUrl, 'http://localhost').pathname.split('/').pop() || '');
    } catch {
        // not a URL (e.g. a blob: or data: string); fall through to the default
    }
    return /\.[a-z0-9]{2,4}$/i.test(fromUrl) ? fromUrl : 'game.zip';
}

/** The SoundFont as a Nostalgist file for the system folder (DosOptions.soundFont) */
export function dosSoundFontFile(soundFont: NonNullable<DosOptions['soundFont']>): { fileName: string; fileContent: string } {
    if (typeof soundFont !== 'string') return { fileName: soundFont.name, fileContent: soundFont.url };
    const name = dosRomFileName(undefined, soundFont);
    return { fileName: /\.sf[23]$/i.test(name) ? name : 'soundfont.sf2', fileContent: soundFont };
}

/** The game's name as DOSBox Pure sees it: the content file name without folder or extension */
export function dosContentBaseName(romFileName: string): string {
    const file = romFileName.split(/[\\/]/).pop() || romFileName;
    const dot = file.lastIndexOf('.');
    return dot > 0 ? file.slice(0, dot) : file;
}

/** The subset of Emscripten's FS API used here */
export interface EmscriptenFSLike {
    analyzePath(path: string): { exists: boolean };
    stat(path: string): { mtime: Date | number; size: number };
    readFile(path: string): Uint8Array;
    writeFile(path: string, data: Uint8Array | string): void;
    mkdirTree(path: string): void;
}

function existingSaveFile(fs: EmscriptenFSLike, base: string): string | null {
    for (const dir of SAVE_DIRS) {
        const file = `${dir}/${base}.pure.zip`;
        if (fs.analyzePath(file).exists) return file;
    }
    return null;
}

/** A value that changes whenever the game's save zip changes; null while there is none */
export function dosSaveDataStamp(fs: EmscriptenFSLike, base: string): string | null {
    const file = existingSaveFile(fs, base);
    if (!file) return null;
    const { mtime, size } = fs.stat(file);
    return `${file}:${size}:${mtime instanceof Date ? mtime.getTime() : mtime}`;
}

/** The game's save zip (every file the game changed), or null if it hasn't changed anything yet */
export function readDosSaveData(fs: EmscriptenFSLike, base: string): Uint8Array | null {
    const file = existingSaveFile(fs, base);
    return file ? fs.readFile(file) : null;
}

/** Puts a save zip back before the game boots (written wherever DOSBox Pure may look for it) */
export function writeDosSaveData(fs: EmscriptenFSLike, base: string, data: Uint8Array): void {
    for (const dir of SAVE_DIRS) {
        fs.mkdirTree(dir);
        fs.writeFile(`${dir}/${base}.pure.zip`, data);
    }
}

/** Writes the DOSBox config DOSBox Pure reads for the game (with dosbox_pure_conf 'outside') */
export function writeDosConf(fs: EmscriptenFSLike, base: string, conf: string): void {
    fs.mkdirTree(DOS_CONTENT_DIR);
    fs.writeFile(`${DOS_CONTENT_DIR}/${base}.conf`, conf);
}

export function writeDosLaunchConf(fs: EmscriptenFSLike, base: string, launch: string | string[]): void {
    writeDosConf(fs, base, buildDosLaunchConf(launch));
}

/**
 * Keys the on-screen touch buttons send for DOS: the same keys DOSBox Pure's "Generic Keyboard"
 * gamepad preset uses, so touch and a real gamepad behave alike. Menu (L3) opens DOSBox Pure's menu.
 */
export const DOS_TOUCH_KEYS: KeyboardMapping = {
    up: 'ArrowUp',
    down: 'ArrowDown',
    left: 'ArrowLeft',
    right: 'ArrowRight',
    start: 'Enter',
    select: 'Escape',
    x: 'Space',
    y: 'ShiftLeft',
    b: 'ControlLeft',
    a: 'AltLeft',
    l: 'Digit1',
    r: 'Digit2',
    l2: 'Digit3',
    r2: 'Digit4',
    l3: DOS_MENU_KEY,
};

/** Sends a key to DOS the way a physical key press would (to the emulator's canvas) */
export function dispatchDosKey(canvas: HTMLCanvasElement | null, button: ButtonId | string, type: 'keydown' | 'keyup'): void {
    const code = DOS_TOUCH_KEYS[button as ButtonId];
    if (!canvas || !code) return;
    canvas.dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true }));
}
