import { createRoot } from 'react-dom/client';
import GamePlayer from '../../../src/components/GamePlayer';
import { dispatchDosKey } from '../../../src/lib/dos';
import { readJsDosSave } from '../../../src/lib/jsdos';

// ?game=<fixture>  ?file=<fixture file name, default <game>.zip>  ?build=single|threaded
// ?launch=<DOS command>  ?nocore=1 (leave dos.coreBaseUrl unset)  ?autostart=1 (GamePlayer autoStart)
// ?pointerlock=1 (dos.pointerLock)  ?states=1 (onSaveState/onLoadState keep states in window.__states)
// window.__initialSaveData (base64, set by the test before load) is passed as initialSaveData.
const params = new URLSearchParams(location.search);
const game = params.get('game') ?? 'prompt';
const file = params.get('file') ?? `${game}.zip`;
const w = window as any;
w.__saves = [] as string[];
w.__states = [] as Blob[];
w.__readJsDosSave = async (url: string) => (await readJsDosSave(url))?.size ?? null;
/** What an on-screen touch button does on DOS (GamePlayer wires the VirtualController to this) */
w.__touch = (button: string, type: 'keydown' | 'keyup') => dispatchDosKey(document.querySelector('canvas'), button, type);

const toBase64 = (bytes: Uint8Array) => {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
};
const initialSaveData = w.__initialSaveData
    ? new Blob([Uint8Array.from(atob(w.__initialSaveData as string), (c) => c.charCodeAt(0))])
    : undefined;

function Dos() {
    return (
        <div style={{ width: '100vw', height: '100vh' }}>
            <GamePlayer
                romUrl={`${location.origin}/fixtures/${file}`}
                romFileName={file}
                system="DOS"
                title="DOS test"
                autoStart={params.has('autostart')}
                dos={{
                    coreBaseUrl: params.has('nocore') ? undefined : `${location.origin}/cores`,
                    build: (params.get('build') as 'single' | 'threaded' | null) ?? 'auto',
                    launch: params.get('launch') ?? undefined,
                    pointerLock: params.has('pointerlock'),
                }}
                initialSaveData={initialSaveData}
                {...(params.has('states') ? {
                    onSaveState: async (_slot: number, state: Blob) => { w.__states.push(state); },
                    onLoadState: async () => w.__states[w.__states.length - 1] ?? null,
                } : {})}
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
        </div>
    );
}

createRoot(document.getElementById('root')!).render(<Dos />);
