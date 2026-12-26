import { createRoot } from 'react-dom/client';
import GamePlayer from '../../../src/components/GamePlayer';

// ?rom=<fixture file> (default sram.nes)
// window.__initialSaveData (base64, set by the test before load) is passed as initialSaveData.
// window.__saves collects every onSaveData payload (base64); window.__unmount() unmounts the player.
const params = new URLSearchParams(location.search);
const rom = params.get('rom') ?? 'sram.nes';
const w = window as any;
w.__saves = [] as string[];

const toBase64 = (bytes: Uint8Array) => {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
};
const initialSaveData = w.__initialSaveData
    ? new Blob([Uint8Array.from(atob(w.__initialSaveData as string), (c) => c.charCodeAt(0))])
    : undefined;

const root = createRoot(document.getElementById('root')!);
w.__unmount = () => root.unmount();
root.render(
    <div style={{ width: '100vw', height: '100vh' }}>
        <GamePlayer
            romId={`saves-e2e-${rom}`}
            romUrl={`${location.origin}/fixtures/${rom}`}
            romFileName={rom}
            system="NES"
            title="Save data test"
            core={{ name: 'fceumm', js: `${location.origin}/cores/fceumm_libretro.js`, wasm: `${location.origin}/cores/fceumm_libretro.wasm` }}
            autoStart
            initialSaveData={initialSaveData}
            onSaveData={async (blob) => {
                w.__saves.push(toBase64(new Uint8Array(await blob.arrayBuffer())));
            }}
            onReady={() => {
                w.__ready = true;
            }}
            onError={(err) => {
                w.__error = err.message;
            }}
        />
    </div>,
);
