'use client';

import { useEffect, type RefObject } from 'react';

/**
 * Mouse sensitivity for DOS, live: scales the movement the emulator reads from each mousemove on
 * the game canvas. (DOSBox Pure's own sensitivity is a core option, read only at boot.)
 *
 * The frontend reads movementX/Y from mousemove events on the canvas. Trusted events are stopped
 * on window, before they get there, and re-sent to the canvas with the movement scaled; fractions
 * carry over to the next event so slow movement isn't lost to rounding.
 */
export function useDosMouseSpeed(canvasRef: RefObject<HTMLCanvasElement | null>, speed: number, enabled: boolean) {
    useEffect(() => {
        if (!enabled || speed === 1) return;
        let carryX = 0;
        let carryY = 0;
        const onMove = (e: MouseEvent) => {
            const canvas = canvasRef.current;
            if (!e.isTrusted || !canvas || e.target !== canvas) return;
            e.stopImmediatePropagation();
            const x = e.movementX * speed + carryX;
            const y = e.movementY * speed + carryY;
            const movementX = Math.trunc(x);
            const movementY = Math.trunc(y);
            carryX = x - movementX;
            carryY = y - movementY;
            canvas.dispatchEvent(new MouseEvent('mousemove', {
                bubbles: true, cancelable: true, composed: true,
                screenX: e.screenX, screenY: e.screenY, clientX: e.clientX, clientY: e.clientY,
                ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey,
                button: e.button, buttons: e.buttons, movementX, movementY,
            }));
        };
        window.addEventListener('mousemove', onMove, true);
        return () => window.removeEventListener('mousemove', onMove, true);
    }, [canvasRef, speed, enabled]);
}
