// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import VirtualButton from '../../src/components/VirtualController/VirtualButton';
import { DOS_LAYOUT, NEOGEO_LAYOUT, SNES_LAYOUT } from '../../src/components/VirtualController/layouts';
import type { ButtonConfig } from '../../src/components/VirtualController/layouts';

const noop = () => {};
const button = (layout: { buttons: ButtonConfig[] }, type: string) => layout.buttons.find((b) => b.type === type)!;
const renderButton = (config: ButtonConfig) =>
    render(<VirtualButton config={config} isPressed={false} onPress={noop} onRelease={noop} containerWidth={800} containerHeight={400} />);

describe('VirtualButton labels', () => {
    it('translates the generic START/SELECT labels', () => {
        renderButton(button(SNES_LAYOUT, 'start'));
        renderButton(button(SNES_LAYOUT, 'select'));
        expect(screen.getByRole('button', { name: 'START' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'SEL' })).toBeTruthy();
    });

    it("keeps a layout's own name for the system buttons", () => {
        renderButton(button(DOS_LAYOUT, 'start'));
        renderButton(button(DOS_LAYOUT, 'select'));
        renderButton(button(NEOGEO_LAYOUT, 'select'));
        expect(screen.getByRole('button', { name: 'ENTER' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'ESC' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'COIN' })).toBeTruthy();
    });
});
