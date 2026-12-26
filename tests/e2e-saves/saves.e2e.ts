/**
 * In-game save data end to end, on cartridge systems: the real <GamePlayer> with the real fceumm
 * core playing a test cartridge with battery RAM (sram-rom.ts). Each press of A adds 1 to the first
 * byte of the battery RAM, the way a game saves from its own menu, and the battery RAM comes back
 * through onSaveData. Restoring it through initialSaveData shows up as the count carrying on.
 */

import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { waitFor } from '../e2e/helpers';

const baseUrl = inject('savesBaseUrl');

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

async function open(initialSaveData?: string): Promise<Page> {
    const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
    const page = await context.newPage();
    if (initialSaveData) await page.addInitScript((data) => { (window as any).__initialSaveData = data; }, initialSaveData);
    await page.goto(`${baseUrl}/saves.html`);
    await waitFor(page, () => (window as any).__ready || (window as any).__error, 'the game to start', 60_000);
    expect(await page.evaluate(() => (window as any).__error ?? null)).toBeNull();
    // The first check (about 2s in) only records what the cartridge booted with
    await page.waitForTimeout(3000);
    return page;
}

const saves = (page: Page): Promise<string[]> => page.evaluate(() => (window as any).__saves);

/** First byte of a save handed to onSaveData (the test cartridge's counter) */
const counter = (save: string) => Buffer.from(save, 'base64')[0];

/** Presses the player's A button (the X key by default) */
async function pressA(page: Page) {
    await page.keyboard.down('KeyX');
    await page.waitForTimeout(150);
    await page.keyboard.up('KeyX');
    await page.waitForTimeout(150); // a frame with A up, so the next press counts
}

/** The save handed over after the first `after` ones */
async function nextSave(page: Page, after: number): Promise<string> {
    await page.waitForFunction((n) => (window as any).__saves.length > n, after, { timeout: 10_000, polling: 100 }).catch(async () => {
        throw new Error(`no save after ${after} (saves: ${(await saves(page)).map(counter)})`);
    });
    return (await saves(page))[after];
}

/** Waits for a save whose counter is `value` */
async function saveWithCounter(page: Page, value: number): Promise<void> {
    await page.waitForFunction((v) => {
        const s = (window as any).__saves as string[];
        return s.length > 0 && atob(s[s.length - 1]).charCodeAt(0) === v;
    }, value, { timeout: 10_000, polling: 100 }).catch(async () => {
        throw new Error(`no save with counter ${value} (saves: ${(await saves(page)).map(counter)})`);
    });
}

describe('battery saves (SRAM)', () => {
    it('hands nothing over until the game saves, then hands over its battery RAM', async () => {
        const page = await open();
        expect(await saves(page)).toEqual([]);

        await pressA(page);
        const save = await nextSave(page, 0);
        expect(Buffer.from(save, 'base64').length).toBe(8192);
        expect(counter(save)).toBe(1);

        await pressA(page);
        expect(counter(await nextSave(page, 1))).toBe(2);
        await page.context().close();
    });

    it('restores initialSaveData before the game boots', async () => {
        const first = await open();
        await pressA(first);
        await pressA(first);
        await pressA(first);
        await saveWithCounter(first, 3);
        const saved = (await saves(first)).at(-1)!;
        await first.context().close();

        const page = await open(saved);
        // What was restored isn't handed straight back
        expect(await saves(page)).toEqual([]);
        await pressA(page);
        expect(counter(await nextSave(page, 0))).toBe(4);
        await page.context().close();
    });

    it('keeps a save made this session across RESET (a fresh emulator boot)', async () => {
        const page = await open();
        await pressA(page);
        await pressA(page);
        // RESET right away: the last change is picked up before the emulator exits
        await page.getByRole('button', { name: /reset/i }).first().click();
        await saveWithCounter(page, 2);
        await page.waitForTimeout(4000); // restarted and past the new boot's first check
        const before = (await saves(page)).length;

        await pressA(page);
        // Counting on from 2: the restarted game booted with this session's save, not an empty cartridge
        expect(counter(await nextSave(page, before))).toBe(3);
        await page.context().close();
    });

    it('hands over a save made just before the player goes away', async () => {
        const page = await open();
        await pressA(page);
        await page.waitForTimeout(300); // well inside the 2s between checks
        await page.evaluate(() => (window as any).__unmount());
        await page.waitForTimeout(500); // onSaveData reads the blob asynchronously
        const all = await saves(page);
        expect(all.length).toBe(1);
        expect(counter(all[0])).toBe(1);
        await page.context().close();
    });
});
