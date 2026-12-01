// @vitest-environment jsdom
/**
 * GamePlayer embedded in a page on a phone (not fullscreen): its mobile
 * controls belong to the player, not the viewport, so they can't float over
 * the host page's content. jsdom has no layout, so this checks how things are
 * anchored; tests/e2e/embed.e2e.ts checks the real layout while a page scrolls.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../src/hooks/useMobile', () => ({
    useMobile: () => ({ isMobile: true, isLandscape: false, isPortrait: true }),
}));

import GamePlayer from '../../src/components/GamePlayer';

function renderEmbedded() {
    const { container } = render(
        <div style={{ position: 'relative', height: 300 }}>
            <GamePlayer romId="test" romUrl="/test.nes" system="NES" title="Test" />
        </div>
    );
    const root = container.querySelector<HTMLElement>('.koin-scope > div')!;
    return { root };
}

const classes = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/);
const POSITIONED = ['relative', 'absolute', 'fixed', 'sticky'];

/** `el`'s ancestors below `root`. */
function ancestorsBelow(el: Element, root: Element): Element[] {
    const out: Element[] = [];
    for (let n = el.parentElement; n && n !== root; n = n.parentElement) out.push(n);
    return out;
}

describe('embedded GamePlayer on a phone', () => {
    it('anchors the "+" toggle and the drawer to the player root, not the viewport', () => {
        const { root } = renderEmbedded();
        // The root clips what it holds, so a closed (slid-down) drawer stays out of sight.
        expect(classes(root)).toEqual(expect.arrayContaining(['absolute', 'overflow-hidden']));

        for (const selector of ['.player-controls-fab', '.player-controls-drawer']) {
            const el = root.querySelector(selector)!;
            expect(el, selector).not.toBeNull();
            expect(classes(el), selector).toContain('absolute');
            expect(classes(el), selector).not.toContain('fixed');
            // Nothing in between is positioned, so the root is the containing block.
            for (const ancestor of ancestorsBelow(el, root)) {
                expect(classes(ancestor).filter((c) => POSITIONED.includes(c)), selector).toEqual([]);
            }
        }
    });

    it('renders nothing anchored to the viewport while embedded', () => {
        // Covers the fullscreen-only VirtualController and its UtilsFAB, which are viewport-fixed by design.
        const { root } = renderEmbedded();
        const fixed = [root, ...root.querySelectorAll('*')].filter((el) => classes(el).includes('fixed'));
        expect(fixed).toEqual([]);
    });

    it('caps the open drawer at the player height and scrolls its controls', () => {
        const { root } = renderEmbedded();
        const drawer = root.querySelector('.player-controls-drawer')!;
        expect(classes(drawer)).toContain('max-h-full');
        const save = screen.getByRole('button', { name: /save/i });
        const scroller = save.closest('.overflow-y-auto');
        expect(scroller).not.toBeNull();
        expect(drawer.contains(scroller)).toBe(true);

        fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
        expect(classes(drawer)).toContain('translate-y-0');
        fireEvent.click(screen.getByRole('button', { name: 'Close menu' }));
        expect(classes(drawer)).toContain('translate-y-full');
    });

    it('fullscreen still takes the whole screen and drops the embedded menu', async () => {
        const { root } = renderEmbedded();
        // jsdom has no Fullscreen API, so this goes through the visual fallback (as on iOS Safari).
        fireEvent.click(screen.getByRole('button', { name: 'Tap for fullscreen controls' }));
        await waitFor(() => expect(classes(root)).toContain('fixed'));
        expect(classes(root)).toEqual(expect.arrayContaining(['z-[9999]', 'w-screen', 'h-screen']));
        expect(root.querySelector('.player-controls-fab')).toBeNull();
        expect(screen.getByRole('button', { name: 'Exit fullscreen' })).toBeDefined();
    });
});
