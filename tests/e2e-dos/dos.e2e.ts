/**
 * MS-DOS end to end: the real <GamePlayer system="DOS"> running the real DOSBox Pure web
 * core (cores/dosbox-pure). DOS behaviour is checked through the files DOS writes, which
 * come back through onSaveData: typing a command at the C:\> prompt that writes a file
 * shows the keys reached DOS untouched, and the file showing up shows saves are handed over.
 */

import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { pressStart, waitFor } from '../e2e/helpers';
import { unzip } from './zip';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FAILURE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '.cache/failures');

const baseUrl = inject('dosBaseUrl');
const isolatedUrl = inject('dosIsolatedUrl');
const coreAvailable = inject('dosCoreAvailable');

let browser: Browser;

beforeAll(async () => {
    browser = await chromium.launch({
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
        args: ['--autoplay-policy=no-user-gesture-required'],
    });
});

afterAll(async () => {
    await browser?.close();
});

interface DosPage {
    page: Page;
    /** Core files the page requested (paths under /cores/) */
    coreRequests: string[];
    close: () => Promise<void>;
}

/**
 * A fake standard-mapping gamepad: RetroArch polls navigator.getGamepads() every frame.
 * window.__pad(buttonIndex, pressed) presses its buttons. Like a real browser, it's only listed once
 * the player touches it (__connectPad): Nostalgist fires gamepadconnected at boot for pads already
 * listed, with `new GamepadEvent`, which throws for a pad that isn't a real Gamepad.
 */
function fakeGamepad() {
    const pressed = new Set<number>();
    let connected = false;
    const pad = () => ({
        id: 'koin e2e pad (STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard',
        timestamp: performance.now(), axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.has(i), touched: pressed.has(i), value: pressed.has(i) ? 1 : 0 })),
    });
    Object.defineProperty(navigator, 'getGamepads', { value: () => [connected ? pad() : null, null, null, null], configurable: true });
    (window as any).__pad = (button: number, down: boolean) => (down ? pressed.add(button) : pressed.delete(button));
    // What the browser fires when a player first touches a controller (GamepadEvent won't take a fake pad)
    (window as any).__connectPad = () => {
        connected = true;
        const event = new Event('gamepadconnected');
        Object.defineProperty(event, 'gamepad', { value: pad() });
        window.dispatchEvent(event);
    };
}

async function boot(url: string, query: Record<string, string> = {}, initialSaveData?: string, { gamepad = false, pressPlay = true } = {}): Promise<DosPage> {
    const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    const page = await context.newPage();
    if (gamepad) await page.addInitScript(fakeGamepad);
    const coreRequests: string[] = [];
    page.on('request', (req) => {
        const { pathname } = new URL(req.url());
        if (pathname.startsWith('/cores/')) coreRequests.push(pathname);
    });
    page.on('pageerror', (err) => console.error('[dos pageerror]', err.message));
    if (initialSaveData) await page.addInitScript((data) => { (window as any).__initialSaveData = data; }, initialSaveData);
    await page.goto(`${url}/dos.html?${new URLSearchParams(query)}`);
    if (pressPlay) await pressStart(page);
    await waitFor(page, () => (window as any).__ready === true || !!(window as any).__error, 'DOS to boot', 60_000);
    const error = await page.evaluate(() => (window as any).__error as string | undefined);
    if (error) throw new Error(`boot failed: ${error}`);
    // Keyboard focus on the emulator, as a player clicking the game would
    const box = await page.locator('#canvas').boundingBox();
    if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    // DOS needs a moment after the first frame before the prompt takes keys
    await page.waitForTimeout(3000);
    return { page, coreRequests, close: () => context.close() };
}

// US layout: character -> [key code, needs Shift]
function keyFor(ch: string): [string, boolean] {
    if (/[a-z]/.test(ch)) return [`Key${ch.toUpperCase()}`, false];
    if (/[A-Z]/.test(ch)) return [`Key${ch}`, true];
    if (/[0-9]/.test(ch)) return [`Digit${ch}`, false];
    const keys: Record<string, [string, boolean]> = {
        ' ': ['Space', false], '.': ['Period', false], '>': ['Period', true], '\\': ['Backslash', false], ':': ['Semicolon', true],
    };
    if (!keys[ch]) throw new Error(`no key for ${JSON.stringify(ch)}`);
    return keys[ch];
}

// Each key is held for a few frames: the core reads the keyboard once per frame
async function tap(page: Page, code: string) {
    await page.keyboard.down(code);
    await page.waitForTimeout(50);
    await page.keyboard.up(code);
    await page.waitForTimeout(30);
}

/** Types at the DOS prompt with real key presses (Shift held for shifted characters) */
async function typeText(page: Page, text: string) {
    for (const ch of text) {
        const [code, shift] = keyFor(ch);
        if (shift) await page.keyboard.down('ShiftLeft');
        await tap(page, code);
        if (shift) await page.keyboard.up('ShiftLeft');
    }
}

/** typeText, then Enter */
async function typeLine(page: Page, text: string) {
    await typeText(page, text);
    await tap(page, 'Enter');
}

const fileIn = (files: Map<string, Buffer>, name: string) =>
    [...files].find(([n]) => n.toUpperCase() === name.toUpperCase())?.[1];

/** Waits for onSaveData to deliver a save zip containing `file`; returns that zip (base64) and the file */
async function waitForSavedFile(page: Page, file: string, timeoutMs = 30_000): Promise<{ zip: string; content: string }> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const saves = await page.evaluate(() => (window as any).__saves as string[]);
        for (const zip of [...saves].reverse()) {
            const content = fileIn(unzip(Buffer.from(zip, 'base64')), file);
            if (content) return { zip, content: content.toString('latin1') };
        }
        await page.waitForTimeout(500);
    }
    mkdirSync(FAILURE_DIR, { recursive: true });
    const shot = path.join(FAILURE_DIR, `dos-${Date.now()}.png`);
    await page.screenshot({ path: shot }).catch(() => {});
    const focused = await page.evaluate(() => {
        const el = document.activeElement;
        return el ? `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}` : 'none';
    });
    throw new Error(`no save data with ${file} after ${timeoutMs}ms (focused: ${focused}, screenshot: ${shot})`);
}

describe.skipIf(!coreAvailable)('MS-DOS', () => {
    let typedSave: string | undefined;

    it('single-threaded core on a normal page: keys reach DOS untouched and file saves are handed over', async () => {
        const dos = await boot(baseUrl);
        try {
            expect(await dos.page.evaluate(() => self.crossOriginIsolated)).toBe(false);
            expect(dos.coreRequests).toContain('/cores/single/dosbox_pure_libretro.wasm');
            // z x a s q w are RetroArch's default keys for gamepad buttons: none may turn into gamepad presses
            await typeLine(dos.page, 'echo zxasqw>t.txt');
            const { zip, content } = await waitForSavedFile(dos.page, 'T.TXT');
            expect(content.trim()).toBe('zxasqw');
            typedSave = zip;
        } finally {
            await dos.close();
        }
    });

    it('puts save data back before the game boots', async () => {
        expect(typedSave, 'needs the save from the previous test').toBeDefined();
        // The fixture's DOSBOX.BAT copies T.TXT to R.TXT at boot when T.TXT exists
        const dos = await boot(baseUrl, {}, typedSave);
        try {
            const { content } = await waitForSavedFile(dos.page, 'R.TXT');
            expect(content.trim()).toBe('zxasqw');
        } finally {
            await dos.close();
        }
    });

    it('loads a save made with the js-dos 8 player (and finds it where js-dos keeps it)', async () => {
        const jsdosSave = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/jsdos-v8.changes'));
        const dos = await boot(baseUrl, {}, jsdosSave.toString('base64'));
        try {
            await typeLine(dos.page, 'copy saves\\game1.sav s.txt');
            const { content } = await waitForSavedFile(dos.page, 'S.TXT');
            expect(content.trim()).toBe('slot1');

            // readJsDosSave finds it in the origin private file system, under js-dos's name for the bundle
            const bundleUrl = `${baseUrl}/fixtures/game.jsdos`;
            const size = await dos.page.evaluate(async ({ bundleUrl, bytes }) => {
                const root = await navigator.storage.getDirectory();
                const saves = await (await root.getDirectoryHandle('jsdos', { create: true })).getDirectoryHandle('saves', { create: true });
                const name = `${bundleUrl.replace(/^https?:\/\//, '').replace(/[:/]/g, '_')}.changes`;
                const writable = await (await saves.getFileHandle(name, { create: true })).createWritable();
                await writable.write(new Uint8Array(bytes));
                await writable.close();
                return (window as any).__readJsDosSave(bundleUrl);
            }, { bundleUrl, bytes: [...jsdosSave] });
            expect(size).toBe(jsdosSave.length);
            expect(await dos.page.evaluate((u) => (window as any).__readJsDosSave(u), `${baseUrl}/fixtures/other.jsdos`)).toBeNull();
        } finally {
            await dos.close();
        }
    });

    it('runs dos.launch instead of the start menu', async () => {
        const dos = await boot(baseUrl, { game: 'launch', launch: 'COPY DATA.TXT L.TXT' });
        try {
            const { content } = await waitForSavedFile(dos.page, 'L.TXT');
            expect(content.trim()).toBe('launched');
        } finally {
            await dos.close();
        }
    });

    it('plays a js-dos bundle: its autoexec starts the game', async () => {
        const dos = await boot(baseUrl, { file: 'bundle.jsdos' });
        try {
            const { content } = await waitForSavedFile(dos.page, 'B.TXT');
            expect(content.trim()).toBe('bundle');
        } finally {
            await dos.close();
        }
    });

    it('autoStart starts the game without the PLAY screen', async () => {
        const dos = await boot(baseUrl, { game: 'launch', launch: 'COPY DATA.TXT L.TXT', autostart: '1' }, undefined, { pressPlay: false });
        try {
            const { content } = await waitForSavedFile(dos.page, 'L.TXT');
            expect(content.trim()).toBe('launched');
        } finally {
            await dos.close();
        }
    });

    it('touch buttons send DOS keys (Start is Enter)', async () => {
        const dos = await boot(baseUrl);
        try {
            await typeText(dos.page, 'echo touch>t.txt');
            // Run the command with the on-screen Start button instead of the keyboard's Enter
            await dos.page.evaluate(() => (window as any).__touch('start', 'keydown'));
            await dos.page.waitForTimeout(100);
            await dos.page.evaluate(() => (window as any).__touch('start', 'keyup'));
            const { content } = await waitForSavedFile(dos.page, 'T.TXT');
            expect(content.trim()).toBe('touch');
        } finally {
            await dos.close();
        }
    });

    it('a gamepad is mapped to DOS keys by DOSBox Pure (Start is Enter)', async () => {
        const dos = await boot(baseUrl, {}, undefined, { gamepad: true });
        try {
            await dos.page.evaluate(() => (window as any).__connectPad());
            await dos.page.waitForTimeout(500);
            await typeText(dos.page, 'echo gamepad>t.txt');
            // koin's default mapping puts Start on standard button 9; DOSBox Pure's Generic Keyboard preset makes it Enter
            await dos.page.evaluate(() => (window as any).__pad(9, true));
            await dos.page.waitForTimeout(150);
            await dos.page.evaluate(() => (window as any).__pad(9, false));
            const { content } = await waitForSavedFile(dos.page, 'T.TXT');
            expect(content.trim()).toBe('gamepad');
        } finally {
            await dos.close();
        }
    });

    it('F-keys go to DOS, not to the player shortcuts', async () => {
        const dos = await boot(baseUrl);
        try {
            await dos.page.keyboard.press('F1');
            await dos.page.waitForTimeout(500);
            expect(await dos.page.getByText('Keyboard Shortcuts').count()).toBe(0);
        } finally {
            await dos.close();
        }
    });

    it('toolbar fits DOS: a Keyboard button for the on-screen keyboard, no rewind / key remapping / cheats', async () => {
        const dos = await boot(baseUrl);
        try {
            const { page } = dos;
            // The toolbar is rendered twice (desktop bar + mobile drawer): look at the visible one
            const button = (title: string) => page.locator(`button[title="${title}"]:visible`);
            expect(await button('Pause').count()).toBe(1);
            for (const hidden of ['Rewind', 'Keys', 'Cheats']) expect(await button(hidden).count()).toBe(0);
            // Every control is on screen (the bar wraps rather than scrolling buttons out of view at 1024px)
            const [scrollWidth, clientWidth] = await page.evaluate(() => {
                const bar = [...document.querySelectorAll<HTMLElement>('.overflow-x-auto')].find((e) => e.offsetParent);
                return [bar!.scrollWidth, bar!.clientWidth];
            });
            expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
            const canvas = page.locator('#canvas');
            const before = await canvas.screenshot();
            await button('Keyboard').click();
            await page.waitForTimeout(1500);
            const after = await canvas.screenshot();
            // DOSBox Pure draws its on-screen keyboard over the prompt
            expect(after.equals(before)).toBe(false);
        } finally {
            await dos.close();
        }
    });

    it('help explains the DOS controls; Escape closes the player dialogs', async () => {
        const dos = await boot(baseUrl);
        try {
            const { page } = dos;
            const button = (title: string) => page.locator(`button[title="${title}"]:visible`);
            await button('Help').click();
            await expect.poll(() => page.getByRole('heading', { name: 'DOS controls' }).count()).toBe(1);
            expect(await page.getByText('On-screen keyboard', { exact: false }).count()).toBeGreaterThan(0);
            await page.keyboard.press('Escape');
            await expect.poll(() => page.getByRole('heading', { name: 'DOS controls' }).count()).toBe(0);

            await button('Settings').click();
            await expect.poll(() => page.getByRole('heading', { name: 'Settings' }).count()).toBe(1);
            await page.keyboard.press('Escape');
            await expect.poll(() => page.getByRole('heading', { name: 'Settings' }).count()).toBe(0);
        } finally {
            await dos.close();
        }
    });

    it('mouse sensitivity in the player settings scales the movement the emulator reads', async () => {
        const dos = await boot(baseUrl);
        try {
            const { page } = dos;
            // What reaches the canvas's own listeners (where the frontend reads movementX)
            await page.evaluate(() => {
                (window as any).__moves = [] as number[];
                document.querySelector('#canvas')!.addEventListener('mousemove', (e) => (window as any).__moves.push((e as MouseEvent).movementX));
            });
            const box = (await page.locator('#canvas').boundingBox())!;
            const sweep = async () => {
                await page.evaluate(() => { (window as any).__moves = []; });
                await page.mouse.move(box.x + 100, box.y + 100);
                for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + 100 + i * 10, box.y + 100);
                const moves = (await page.evaluate(() => (window as any).__moves)) as number[];
                return moves.slice(1).reduce((a, b) => a + b, 0); // the first move jumps from wherever the mouse was
            };
            expect(await sweep()).toBe(100);

            await page.locator('button[title="Settings"]:visible').click();
            await page.locator('#koin-mouse-speed').fill('2');
            await page.keyboard.press('Escape');
            expect(await sweep()).toBe(200);

            // Remembered for the next game in this browser
            const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('koin-player-settings') ?? '{}').dosMouseSpeed);
            expect(stored).toBe(2);
        } finally {
            await dos.close();
        }
    });

    it('dos.pointerLock: clicking the game captures the mouse; a hint shows how while it is free', async () => {
        const dos = await boot(baseUrl, { pointerlock: '1' });
        try {
            const { page } = dos;
            const hint = page.getByText('Click the game to capture the mouse');
            // boot() clicked the game
            await expect.poll(() => page.evaluate(() => document.pointerLockElement?.id ?? null)).toBe('canvas');
            expect(await hint.count()).toBe(0);
            await page.evaluate(() => document.exitPointerLock());
            await expect.poll(() => hint.count()).toBe(1);
        } finally {
            await dos.close();
        }
    });

    for (const [build, url] of [['single', baseUrl], ['threaded', isolatedUrl]] as const) {
        it(`save and load state while a program runs (${build} core) without crashing the core`, async () => {
            // LOOP.COM keeps a program running: DOSBox Pure only saves states then
            const dos = await boot(url, { game: 'launch', launch: 'LOOP.COM', states: '1' });
            const errors: string[] = [];
            dos.page.on('console', (m) => { if (/RuntimeError|memory access out of bounds/.test(m.text())) errors.push(m.text()); });
            try {
                const { page } = dos;
                await page.locator('button[title="Save"]:visible').click();
                await waitFor(page, () => (window as any).__states.length === 1, 'the save state', 30_000);
                expect(await page.evaluate(() => (window as any).__states[0].size)).toBeGreaterThan(4 * 1024);
                await page.locator('button[title="Load"]:visible').click();
                await expect.poll(() => page.getByText('State loaded').count(), { timeout: 10_000 }).toBeGreaterThan(0);
                // Saving again shows the emulator still runs after both
                await page.waitForTimeout(1500);
                await page.locator('button[title="Save"]:visible').click();
                await waitFor(page, () => (window as any).__states.length === 2, 'a second save state', 30_000);
                expect(errors).toEqual([]);
            } finally {
                await dos.close();
            }
        });
    }

    it('a save state refused at the DOS prompt leaves DOS running (single core)', async () => {
        const dos = await boot(baseUrl, { states: '1' });
        const errors: string[] = [];
        dos.page.on('console', (m) => { if (/RuntimeError|memory access out of bounds/.test(m.text())) errors.push(m.text()); });
        try {
            await dos.page.locator('button[title="Save"]:visible').click();
            await dos.page.waitForTimeout(3000);
            const box = (await dos.page.locator('#canvas').boundingBox())!;
            await dos.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            await typeLine(dos.page, 'echo alive>a.txt');
            const { content } = await waitForSavedFile(dos.page, 'A.TXT');
            expect(content.trim()).toBe('alive');
            expect(errors).toEqual([]);
        } finally {
            await dos.close();
        }
    });

    it('threaded core on a cross-origin isolated page', async () => {
        const dos = await boot(isolatedUrl);
        try {
            expect(await dos.page.evaluate(() => self.crossOriginIsolated)).toBe(true);
            expect(dos.coreRequests).toContain('/cores/threaded/dosbox_pure_libretro.wasm');
            expect(dos.coreRequests).toContain('/cores/threaded/dosbox_pure_libretro.worker.js');
            await typeLine(dos.page, 'echo threaded>t.txt');
            const { content } = await waitForSavedFile(dos.page, 'T.TXT');
            expect(content.trim()).toBe('threaded');
        } finally {
            await dos.close();
        }
    });
});

describe('MS-DOS without a core location', () => {
    it('reports that dos.coreBaseUrl is needed', async () => {
        const context = await browser.newContext();
        try {
            const page = await context.newPage();
            await page.goto(`${baseUrl}/dos.html?nocore=1`);
            await waitFor(page, () => !!(window as any).__error, 'the missing core to be reported', 20_000);
            expect(await page.evaluate(() => (window as any).__error)).toMatch(/dos\.coreBaseUrl/);
        } finally {
            await context.close();
        }
    });
});
