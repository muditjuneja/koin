/**
 * GamePlayer embedded in a scrolling content page, on a phone. The mobile
 * control drawer and its "+" toggle belong to the player: they stay inside
 * it while the page scrolls and never float over the page's own content.
 * koin's fullscreen player keeps its own controls.
 */

import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { IDLE, pressStart, waitFor, waitForGrid } from './helpers';

const baseUrl = inject('baseUrl');

let browser: Browser;

beforeAll(async () => {
    browser = await chromium.launch();
});

afterAll(async () => {
    await browser?.close();
});

interface Box { top: number; bottom: number; left: number; right: number }

/** Viewport boxes of the page's player box and the drawer's parts (null when not rendered). */
function layout(page: Page) {
    return page.evaluate(() => {
        const box = (el: Element | null) => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
        };
        return {
            player: box(document.getElementById('player-box'))!,
            fab: box(document.querySelector('.player-controls-fab')),
            drawer: box(document.querySelector('.player-controls-drawer')),
            scrollY: window.scrollY,
        };
    });
}

function expectInside(inner: Box | null, outer: Box, what: string) {
    expect(inner, `${what} is rendered`).not.toBeNull();
    const fits = inner!.top >= outer.top - 1 && inner!.bottom <= outer.bottom + 1
        && inner!.left >= outer.left - 1 && inner!.right <= outer.right + 1;
    expect(fits, `${what} ${JSON.stringify(inner)} lies inside the player ${JSON.stringify(outer)}`).toBe(true);
}

/** Scrolls the page top to bottom, calling `check` at each step. */
async function scrollThrough(page: Page, check: () => Promise<void>) {
    const max = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    for (let y = 0; y <= max; y += 120) {
        await page.evaluate((top) => window.scrollTo(0, top), y);
        await check();
    }
    await page.evaluate(() => window.scrollTo(0, 0));
}

describe('embedded player on a phone', () => {
    it('keeps the controls toggle and drawer inside the player while the page scrolls', async () => {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
        const page = await context.newPage();
        page.on('pageerror', (err) => console.error('[embed pageerror]', err.message));
        await page.goto(`${baseUrl}/embed.html`);
        await pressStart(page);
        await waitForGrid(page, page.locator('#canvas'), [IDLE], 30_000);

        // Closed: the "+" sits on the player, wherever the page is scrolled.
        await scrollThrough(page, async () => {
            const { player, fab } = await layout(page);
            expectInside(fab, player, 'the "+" toggle');
        });

        // With the player scrolled away, the bottom of the screen is the page's own text.
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        const covering = await page.evaluate(() => {
            const el = document.elementFromPoint(window.innerWidth / 2, window.innerHeight - 52);
            return el?.closest('.koin-scope') ? 'player UI' : el?.closest('[data-page-content]') ? 'page content' : el?.tagName;
        });
        expect(covering).toBe('page content');
        await page.evaluate(() => window.scrollTo(0, 0));

        // Open: the drawer opens over the player, and its content scrolls within it.
        await page.getByRole('button', { name: 'Open menu' }).tap();
        await waitFor(page, () => getComputedStyle(document.querySelector('.player-controls-drawer')!).opacity === '1', 'drawer open');
        await scrollThrough(page, async () => {
            const { player, fab, drawer } = await layout(page);
            expectInside(fab, player, 'the open toggle');
            expectInside(drawer, player, 'the open drawer');
        });
        // Every control is reachable: scrolled to the end, the drawer's last control is on the player, clear of the toggle.
        await page.locator('.player-controls-drawer').scrollIntoViewIfNeeded();
        const lastBox = await page.evaluate(() => {
            const drawer = document.querySelector('.player-controls-drawer')!;
            const scroller = [...drawer.querySelectorAll('div')].find((el) => getComputedStyle(el).overflowY === 'auto')!;
            scroller.scrollTop = scroller.scrollHeight;
            const r = [...drawer.querySelectorAll('button')].pop()!.getBoundingClientRect();
            return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
        });
        const open = await layout(page);
        expectInside(lastBox, open.player, 'the drawer\'s last control');
        expect(lastBox.bottom).toBeLessThanOrEqual(open.fab!.top + 1);

        await page.getByRole('button', { name: 'Close menu' }).tap();
        await waitFor(page, () => getComputedStyle(document.querySelector('.player-controls-drawer')!).opacity === '0', 'drawer closed');

        await context.close();
    });

    it('fullscreen still fills the screen with its own controls', async () => {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
        const page = await context.newPage();
        page.on('pageerror', (err) => console.error('[embed pageerror]', err.message));
        await page.goto(`${baseUrl}/embed.html`);
        await pressStart(page);
        await waitForGrid(page, page.locator('#canvas'), [IDLE], 30_000);

        await page.getByRole('button', { name: 'Tap for fullscreen controls' }).tap();
        await waitFor(page, () => !!document.querySelector('[aria-label="Exit fullscreen"]'), 'fullscreen player');
        const root = await page.evaluate(() => {
            const r = document.querySelector('.koin-scope > div')!.getBoundingClientRect();
            return { top: r.top, left: r.left, width: r.width, height: r.height, vw: window.innerWidth, vh: window.innerHeight };
        });
        expect(root).toMatchObject({ top: 0, left: 0, width: root.vw, height: root.vh });
        // The drawer is the embedded player's menu; fullscreen has its own floating controls.
        expect(await page.locator('.player-controls-fab').count()).toBe(0);

        await context.close();
    });
});
