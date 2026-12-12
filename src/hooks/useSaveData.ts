import { useEffect, useRef } from 'react';
import type { Nostalgist } from 'nostalgist';
import type { EmulatorStatus } from './emulator/types';
import {
    isDosSystem,
    dosRomFileName,
    dosContentBaseName,
    dosSaveDataStamp,
    readDosSaveData,
    type EmscriptenFSLike,
} from '../lib/dos';

interface UseSaveDataProps {
    system: string;
    romUrl: string;
    romFileName?: string;
    status: EmulatorStatus;
    getNostalgistInstance: () => Nostalgist | null;
    onSaveData?: (data: Blob) => void | Promise<void>;
    /** The save data restored at boot: not handed back unless the game changes it */
    initialSaveData?: Blob;
    /** How often the emulator's filesystem is checked while the game runs (default 2s) */
    intervalMs?: number;
}

/**
 * In-game save data. DOS games save by writing their own files, and DOSBox Pure keeps every
 * change in one zip (`<game>.pure.zip`) in the emulator's filesystem. This watches that zip
 * while the game runs and hands the whole thing to `onSaveData` whenever it changes, plus a
 * last check when the game stops. Only DOS has this today.
 */
export function useSaveData({ system, romUrl, romFileName, status, getNostalgistInstance, onSaveData, initialSaveData, intervalMs = 2000 }: UseSaveDataProps): void {
    const onSaveDataRef = useRef(onSaveData);
    onSaveDataRef.current = onSaveData;
    const getInstanceRef = useRef(getNostalgistInstance);
    getInstanceRef.current = getNostalgistInstance;
    // The stamp of the last save data looked at, so each change is sent once
    const lastStampRef = useRef<string | null>(null);
    // Bytes of the save data restored at boot. There's no "baseline" stamp taken at start: a game
    // can rewrite its saves within its first frames, and that change must not be mistaken for the
    // restored data. Instead the first zip found is sent unless it's exactly what was restored.
    const initialBytesRef = useRef<Promise<Uint8Array | null>>(Promise.resolve(null));
    useEffect(() => {
        initialBytesRef.current = initialSaveData
            ? initialSaveData.arrayBuffer().then((b) => new Uint8Array(b)).catch(() => null)
            : Promise.resolve(null);
    }, [initialSaveData]);

    const enabled = isDosSystem(system) && !!onSaveData;
    const active = enabled && (status === 'running' || status === 'paused');
    const base = dosContentBaseName(dosRomFileName(romFileName, romUrl));

    useEffect(() => {
        if (!active) return;

        const fs = (): EmscriptenFSLike | null => {
            try {
                return (getInstanceRef.current()?.getEmscriptenFS() as EmscriptenFSLike) ?? null;
            } catch {
                return null;
            }
        };
        const check = () => {
            const emscriptenFS = fs();
            if (!emscriptenFS) return;
            try {
                const stamp = dosSaveDataStamp(emscriptenFS, base);
                if (stamp === lastStampRef.current) return;
                lastStampRef.current = stamp;
                const data = stamp ? readDosSaveData(emscriptenFS, base) : null;
                if (!data) return;
                void initialBytesRef.current
                    .then((initial) => {
                        if (initial && sameBytes(initial, data)) return;
                        return onSaveDataRef.current?.(new Blob([data as BlobPart], { type: 'application/zip' }));
                    })
                    .catch((err) => console.error('[SaveData] onSaveData failed:', err));
            } catch (err) {
                console.error('[SaveData] Reading save data failed:', err);
            }
        };

        const timer = setInterval(check, intervalMs);
        return () => {
            clearInterval(timer);
            // Stopping, pausing for a restart or unmounting: don't lose a save made since the last check
            check();
        };
    }, [active, base, intervalMs]);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}
