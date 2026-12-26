import { useEffect, useRef, type MutableRefObject } from 'react';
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
import { flushSram, readSram, sameBytes, type SramFSLike, type SramModuleLike } from '../lib/sram';

/**
 * Shared with useEmulatorCore so in-game saves survive a restart (RESET, cheats, co-op), which boots a
 * fresh emulator: it boots from `latest` rather than the stale `initialSaveData`, and calls
 * `beforeExit` while the old emulator is still alive so the last change isn't lost.
 */
export interface SaveDataLink {
    /** The newest save data handed to onSaveData this session */
    latest: Blob | null;
    /** A final check, run by the emulator just before it exits */
    beforeExit: (() => void) | null;
}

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
    link?: MutableRefObject<SaveDataLink>;
}

/**
 * In-game save data: what a game keeps when the player saves from its own menu. Watched while the
 * game runs and handed to `onSaveData` whenever it changes, plus a last check when the game stops
 * and when the page is hidden (tab switched or closed).
 *
 * - DOS: games save by writing their own files, and DOSBox Pure keeps every change in one zip
 *   (`<game>.pure.zip`). That zip is the save data.
 * - Every other system: the cartridge's battery save (SRAM), or PlayStation memory card 1. RetroArch
 *   is asked to write it out on each check, and the bytes are handed over when they change.
 */
export function useSaveData({ system, romUrl, romFileName, status, getNostalgistInstance, onSaveData, initialSaveData, intervalMs = 2000, link }: UseSaveDataProps): void {
    const linkRef = useRef(link);
    linkRef.current = link;
    const onSaveDataRef = useRef(onSaveData);
    onSaveDataRef.current = onSaveData;
    const getInstanceRef = useRef(getNostalgistInstance);
    getInstanceRef.current = getNostalgistInstance;
    // DOS: the stamp of the last save data looked at, so each change is sent once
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

    const isDos = isDosSystem(system);
    const enabled = !!onSaveData;
    const active = enabled && (status === 'running' || status === 'paused');
    const base = isDos ? dosContentBaseName(dosRomFileName(romFileName, romUrl)) : '';

    useEffect(() => {
        if (!active) return;

        const instance = () => {
            try {
                return getInstanceRef.current();
            } catch {
                return null;
            }
        };
        const send = (data: Uint8Array, type: string) => {
            const blob = new Blob([data as BlobPart], { type });
            if (linkRef.current) linkRef.current.current.latest = blob;
            try {
                void Promise.resolve(onSaveDataRef.current?.(blob))
                    .catch((err) => console.error('[SaveData] onSaveData failed:', err));
            } catch (err) {
                console.error('[SaveData] onSaveData failed:', err);
            }
        };

        const checkDos = () => {
            const emscriptenFS = (instance()?.getEmscriptenFS() as EmscriptenFSLike | undefined) ?? null;
            if (!emscriptenFS) return;
            const stamp = dosSaveDataStamp(emscriptenFS, base);
            if (stamp === lastStampRef.current) return;
            lastStampRef.current = stamp;
            const data = stamp ? readDosSaveData(emscriptenFS, base) : null;
            if (!data) return;
            void initialBytesRef.current
                .then((initial) => {
                    if (initial && sameBytes(initial, data)) return;
                    send(data, 'application/zip');
                })
                .catch((err) => console.error('[SaveData] onSaveData failed:', err));
        };

        // SRAM: the first check only records what the cartridge holds once booted (the restored save,
        // a fresh one, or none yet): that isn't something the player saved. Later checks send changes.
        let sramBaseline = false;
        let lastSram: Uint8Array | null = null;
        const checkSram = () => {
            const nostalgist = instance();
            if (!nostalgist) return;
            flushSram((nostalgist.getEmscripten() as { Module?: SramModuleLike } | undefined)?.Module);
            const data = readSram(nostalgist.getEmscriptenFS() as SramFSLike);
            if (!sramBaseline) {
                sramBaseline = true;
                lastSram = data;
                return;
            }
            if (!data || sameBytes(data, lastSram)) return;
            lastSram = data;
            send(data, 'application/octet-stream');
        };

        const check = () => {
            try {
                if (isDos) checkDos();
                else checkSram();
            } catch (err) {
                console.error('[SaveData] Reading save data failed:', err);
            }
        };

        const onHidden = () => {
            if (document.visibilityState === 'hidden') check();
        };
        const timer = setInterval(check, intervalMs);
        document.addEventListener('visibilitychange', onHidden);
        window.addEventListener('pagehide', check);
        const sharedLink = linkRef.current?.current;
        if (sharedLink) sharedLink.beforeExit = check;
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', onHidden);
            window.removeEventListener('pagehide', check);
            // Stopping, pausing for a restart or unmounting: don't lose a save made since the last check
            check();
            if (sharedLink && sharedLink.beforeExit === check) sharedLink.beforeExit = null;
        };
    }, [active, isDos, base, intervalMs]);
}
