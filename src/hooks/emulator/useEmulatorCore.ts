import { useState, useRef, useCallback, MutableRefObject, useEffect } from 'react';
import { Nostalgist } from 'nostalgist';
import { getCore } from '../../lib/emulator-cores';
import { PERFORMANCE_TIER_1_SYSTEMS, PERFORMANCE_TIER_2_SYSTEMS } from '../../lib/systems';
import {
    KeyboardMapping,
    GamepadMapping,
    buildRetroArchConfig,
    coopRetroArchConfig,
    coopRemapFile,
} from '../../lib/controls';
import { EmulatorStatus, SpeedMultiplier, RetroAchievementsConfig, CustomCoreSource } from './types';
import { getCachedRom, fetchAndCacheRom } from '../../lib/rom-cache';
import { getSystem } from '../../lib/systems';
import { describeRomLoadError } from '../../lib/game-player-utils';
import type { SaveDataLink } from '../useSaveData';
import {
    DosOptions,
    isDosSystem,
    resolveDosBuild,
    dosCoreSource,
    dosRetroArchConfig,
    routeDosCommandsThroughMainLoop,
    dosCoreOptions,
    dosRomFileName,
    dosContentBaseName,
    dosSoundFontFile,
    writeDosSaveData,
    writeDosLaunchConf,
    writeDosConf,
} from '../../lib/dos';
import { isJsDosBundle, jsdosLoadName, readJsDosConf, jsdosToDosboxConf } from '../../lib/jsdos';

/**
 * Builds the Error to forward to onError, given the friendlier message
 * already computed for the on-screen overlay. Only re-wraps when the
 * message actually changed, so the original Error identity/stack is
 * preserved otherwise.
 */
function toReportedError(err: unknown, friendlyMessage: string): Error {
    if (!(err instanceof Error)) return new Error(friendlyMessage);
    return err.message === friendlyMessage ? err : Object.assign(new Error(friendlyMessage), { cause: err });
}

interface UseEmulatorCoreProps {
    system: string;
    romUrl: string;
    romId?: string;
    core?: string | CustomCoreSource;
    biosUrl?: string | { url: string; name: string; location?: 'system' | 'rom_folder' };
    initialState?: Blob | Uint8Array;
    getCanvasElement?: () => HTMLCanvasElement | null;
    keyboardControls?: KeyboardMapping;
    gamepadBindings?: GamepadMapping[];
    /**
     * Prepare the emulator to host netplay co-op: players 2-4 are bound to
     * the standard gamepad layout remote guests are injected as, and the
     * core's multitap is enabled where 4 players need one.
     */
    coop?: boolean;
    retroAchievements?: RetroAchievementsConfig;
    initialVolume?: number;
    romFileName?: string;
    shader?: string; // CRT shader preset name (e.g., 'crt/crt-lottes')
    /** MS-DOS settings; read when the emulator is prepared */
    dos?: DosOptions;
    /** In-game save data restored before boot (DOS: DOSBox Pure's save zip); read when prepared */
    initialSaveData?: Blob;
    /** Carries in-game saves across restarts, see SaveDataLink */
    saveDataLink?: MutableRefObject<SaveDataLink>;
    onReady?: () => void;
    onError?: (error: Error) => void;
}

interface UseEmulatorCoreReturn {
    status: EmulatorStatus;
    setStatus: (status: EmulatorStatus) => void;
    error: string | null;
    isPaused: boolean;
    setIsPaused: (paused: boolean) => void;
    speed: SpeedMultiplier;
    nostalgistRef: MutableRefObject<Nostalgist | null>;

    prepare: () => Promise<void>;
    start: () => Promise<void>;
    stop: () => void;
    restart: () => Promise<void>;
    pause: () => void;
    resume: () => void;
    togglePause: () => void;
    setSpeed: (multiplier: SpeedMultiplier) => void;
    screenshot: () => Promise<string | null>;
    resize: (size: { width: number; height: number }) => void;
    getNostalgistInstance: () => Nostalgist | null;
    isPerformanceMode: boolean;
    /** Whether the current emulator was prepared to host co-op; null until the first prepare. */
    preparedForCoop: boolean | null;
}

export function useEmulatorCore({
    system,
    romUrl,
    romId,
    core: coreOverride,
    biosUrl,
    initialState,
    getCanvasElement,
    keyboardControls,
    gamepadBindings,
    coop = false,
    retroAchievements,
    initialVolume = 100,
    romFileName,
    shader,
    dos,
    initialSaveData,
    saveDataLink,
    onReady,
    onError,
}: UseEmulatorCoreProps): UseEmulatorCoreReturn {
    const [status, setStatus] = useState<EmulatorStatus>('idle');
    const [error, setError] = useState<string | null>(null);
    const [isPaused, setIsPaused] = useState(false);
    const [speed, setSpeedState] = useState<SpeedMultiplier>(1);
    const [isFastForwardOn, setIsFastForwardOn] = useState(false);
    const [isPerformanceMode, setIsPerformanceMode] = useState(false);
    const [preparedForCoop, setPreparedForCoop] = useState<boolean | null>(null);

    const nostalgistRef = useRef<Nostalgist | null>(null);
    const getNostalgistInstance = useCallback(() => nostalgistRef.current, []);
    const isStartingRef = useRef(false); // Prevent double start

    // Boot-time settings that are commonly passed as inline objects: read at prepare time
    // rather than listed as prepare's dependencies, so a re-render doesn't recreate it
    const dosRef = useRef(dos);
    dosRef.current = dos;
    const initialSaveDataRef = useRef(initialSaveData);
    initialSaveDataRef.current = initialSaveData;
    const saveDataLinkRef = useRef(saveDataLink);
    saveDataLinkRef.current = saveDataLink;
    // The save data to boot with: the newest this session (after a restart), else what the host passed
    const bootSaveData = () => saveDataLinkRef.current?.current.latest ?? initialSaveDataRef.current;

    // Keep callbacks in refs so caller inline functions do not invalidate prepare, start, or screenshot callbacks
    const getCanvasElementRef = useRef(getCanvasElement);
    useEffect(() => {
        getCanvasElementRef.current = getCanvasElement;
    }, [getCanvasElement]);

    const onErrorRef = useRef(onError);
    useEffect(() => {
        onErrorRef.current = onError;
    }, [onError]);

    const onReadyRef = useRef(onReady);
    useEffect(() => {
        onReadyRef.current = onReady;
    }, [onReady]);

    // Prepare the emulator (load files without starting)
    const doPrepare = useCallback(async () => {

        if (!romUrl || !system) {
            console.warn('[Nostalgist] Missing romUrl or system');
            return;
        }

        // Already prepared
        if (nostalgistRef.current) {
            return;
        }

        /**
         * Performance Optimization Strategy
         * ==================================
         * RetroArch settings are tuned based on system complexity to balance
         * input latency vs stability. Two tiers:
         *
         * TIER 1 ("Zero Lag") - Lightweight 8-bit/16-bit systems
         *   - Run-Ahead: Predicts next frame to eliminate ~1 frame of input lag
         *   - Single thread video: Keeps everything synchronized for tighter feel
         *   - Small audio buffer: Minimizes audio latency
         *   - Rewind: Enabled (low memory overhead)
         *
         * TIER 2 ("Max Smoothness") - Heavy 32-bit+ and arcade systems
         *   - No Run-Ahead: Too CPU-intensive for complex emulation
         *   - Threaded video: Prevents UI freezes during heavy rendering
         *   - Larger audio buffer: Prevents crackling on demanding games
         *   - Rewind: Disabled (saves significant RAM/CPU)
         *
         * @param sysKey - System identifier (e.g., 'NES', 'PS1')
         * @returns RetroArch config overrides for optimal performance
         */
        const getOptimizedConfig = (sysKey: string): Record<string, unknown> => {
            const sys = sysKey.toUpperCase();

            // TIER 1: Lightweight systems - optimize for minimal input lag
            // These systems have low CPU requirements, so we can afford Run-Ahead
            if (PERFORMANCE_TIER_1_SYSTEMS.has(sys)) {
                return {
                    run_ahead_enabled: true,      // Predict next frame to cut 1 frame of lag
                    run_ahead_frames: 1,          // Only 1 frame - more would increase CPU load
                    run_ahead_secondary_instance: false, // Single instance for WASM (dual is too heavy)
                    video_threaded: false,        // Keep on main thread for tightest sync
                    audio_latency: 64,            // 64ms buffer - good balance of latency vs stability
                };
            }

            // TIER 2: Heavy systems - optimize for smooth, stutter-free gameplay
            // These systems push the CPU hard, so we prioritize stability over latency
            if (PERFORMANCE_TIER_2_SYSTEMS.has(sys)) {
                // Check if environment supports SharedArrayBuffer (required for threading)
                const supportsThreading = typeof window !== 'undefined' && window.crossOriginIsolated;

                if (supportsThreading) {
                    return {
                        run_ahead_enabled: false,     // Too expensive for N64/PS1 in WASM
                        video_threaded: true,         // Offload to prevent UI blocking
                        audio_latency: 96,            // Larger buffer prevents audio crackle
                        rewind_enable: false,         // Save RAM - savestate buffer is expensive
                        video_max_swapchain_images: 3, // Smoother frame delivery on mobile
                    };
                } else {
                    console.warn('[Nostalgist] SharedArrayBuffer not available. Falling back to main-thread rendering for heavy system.');
                    return {
                        run_ahead_enabled: false,
                        video_threaded: false,        // Fallback: Main thread (might stutter)
                        audio_latency: 128,           // Increase latency further to handle main thread blocking
                        rewind_enable: false,
                        video_max_swapchain_images: 3, // Smoother frame delivery on mobile
                    };
                }
            }

            // DEFAULT: Unknown systems get balanced settings
            return {
                run_ahead_enabled: false,
                video_threaded: true,
                audio_latency: 64,
            };
        };

        try {
            setStatus('loading');
            setError(null);
            setPreparedForCoop(coop);

            // `coreOverride` may be a plain core name (must be one Nostalgist ships out
            // of the box), or a fully custom { name, js, wasm } source — see CustomCoreSource.
            const isDos = isDosSystem(system);
            const dosOptions = dosRef.current ?? {};
            let dosEmscriptenModule: ReturnType<typeof dosCoreSource>['emscriptenModule'];
            let core: string | CustomCoreSource = coreOverride || getCore(system);
            if (isDos && !coreOverride) {
                // DOSBox Pure isn't on Nostalgist's CDN: it's the koin-built core (cores/dosbox-pure)
                if (!dosOptions.coreBaseUrl) {
                    throw new Error('MS-DOS needs the DOSBox Pure web core: set dos.coreBaseUrl to where cores/dosbox-pure/build.sh output is hosted');
                }
                const source = dosCoreSource(dosOptions.coreBaseUrl, resolveDosBuild(dosOptions.build));
                core = source.core;
                dosEmscriptenModule = source.emscriptenModule;
            }
            // DOSBox Pure decides how to load the game from its extension and names the save zip after it.
            // A js-dos bundle is a zip, loaded under a .zip name (DOSBox Pure doesn't know .jsdos).
            const dosSourceName = isDos ? dosRomFileName(romFileName, romUrl) : undefined;
            const isBundle = !!dosSourceName && isJsDosBundle(dosSourceName);
            const dosFileName = dosSourceName && isBundle ? jsdosLoadName(dosSourceName) : dosSourceName;

            let romOption: any = isDos ? { fileName: dosFileName, fileContent: romUrl } : romUrl;

            // Attempt to load from cache if romId is provided
            if (romId) {
                try {
                    let blob = await getCachedRom(romId);

                    if (!blob) {
                        console.log(`[Nostalgist] Fetching and caching ROM ${romId}`);
                        blob = await fetchAndCacheRom(romId, romUrl);
                    } else {
                        console.log(`[Nostalgist] Loaded ROM ${romId} from cache`);
                    }

                    if (blob) {
                        romOption = {
                            fileName: dosFileName || romFileName || 'rom.bin',
                            fileContent: blob
                        };
                    }
                } catch (err) {
                    console.error(
                        '[Nostalgist] Cache/Fetch error, falling back to direct URL:',
                        describeRomLoadError(err, romUrl)
                    );
                    // Fallback to URL is implicit (romOption = romUrl)
                }
            } else if (romFileName && !isDos) {
                romOption = { fileName: romFileName, fileContent: romUrl };
            }

            // js-dos bundle: its DOSBox config (with the autoexec that starts the game) lives inside the
            // zip, so the bundle is fetched here, once, and handed to Nostalgist as a blob
            let dosConf: string | undefined;
            if (isBundle) {
                if (!(romOption.fileContent instanceof Blob)) {
                    const response = await fetch(romUrl);
                    if (!response.ok) throw new Error(`Failed to download ${dosSourceName}: HTTP ${response.status}`);
                    romOption = { fileName: dosFileName, fileContent: await response.blob() };
                }
                const bundleConf = await readJsDosConf(romOption.fileContent as Blob);
                if (bundleConf) dosConf = jsdosToDosboxConf(bundleConf, dosOptions.launch);
            }

            // Build input configuration from custom controls. On DOS the keyboard is the
            // machine's keyboard, so no key -> gamepad mapping (dosRetroArchConfig clears them all).
            const inputConfig = {
                ...buildRetroArchConfig({ keyboard: isDos ? undefined : keyboardControls, gamepads: gamepadBindings }),
                ...(coop ? coopRetroArchConfig() : {}),
            };

            // 2. Get optimized config based on system tier
            const currentSystem = system;
            const specificConfig = {
                ...getOptimizedConfig(currentSystem),
                ...(isDos ? dosRetroArchConfig() : {}),
            };

            // Check if performance mode (threading) is active
            if (specificConfig.video_threaded) {
                setIsPerformanceMode(true);
            } else {
                setIsPerformanceMode(false);
            }

            // Convert volume percentage (0-100) to RetroArch dB format
            // RetroArch audio_volume: 0.0 dB = 100%, -20 dB ≈ 10%, -40 dB ≈ 1%
            // Formula: dB = 20 * Math.log10(volume / 100)
            const volumeDb = initialVolume === 0 ? -80 : 20 * Math.log10(initialVolume / 100);

            // Note: element can be selector string or HTMLCanvasElement
            const canvasElement = getCanvasElementRef.current?.() || '';




            // Resolve core URL if needed
            // Resolve core configuration
            const sysConfig = getSystem(system);
            let coreOption: string | CustomCoreSource = core;

            if (typeof core === 'string' && sysConfig?.coreSource === 'linuxserver') {
                // linuxserver/libretro-cores via jsDelivr - verified working (2025-12-22)
                const baseUrl = `https://cdn.jsdelivr.net/gh/linuxserver/libretro-cores@master/data/${core}_libretro`;
                // Nostalgist expects { name, js, wasm } format for custom core URLs
                coreOption = {
                    name: core,
                    js: `${baseUrl}.js`,
                    wasm: `${baseUrl}.wasm`,
                };
            }
            // Otherwise: `core` is either a plain core name Nostalgist resolves itself,
            // or an explicit { name, js, wasm } CustomCoreSource passed straight through
            // (e.g. via the `core` prop) — either way it's already the right shape.

            const prepareOptions: any = {
                core: coreOption,
                rom: romOption,
                element: canvasElement,
                retroarchConfig: {
                    menu_driver: 'null',
                    // Nothing reads the state thumbnail, and RetroArch would read back and PNG-encode
                    // the frame on every save state, including each rewind capture
                    savestate_thumbnail_enable: false,
                    rgui_show_start_screen: false,
                    video_font_enable: false,
                    input_menu_toggle_gamepad_combo: 0,
                    rewind_enable: true, // Default, can be overridden by optimizedConfig
                    rewind_granularity: 1,
                    rewind_buffer_size: 100,
                    fastforward_ratio: 2.0,
                    fastforward_frameskip: 0,
                    audio_volume: volumeDb.toFixed(2),
                    input_volume_up: 'add',
                    input_volume_down: 'subtract',
                    input_audio_mute: 'f9',
                    // Cheat hotkeys
                    quick_menu_show_cheats: true,
                    input_cheat_index_plus: 'y',
                    input_cheat_index_minus: 't',
                    input_cheat_toggle: 'u',
                    ...inputConfig,
                    ...specificConfig, // Apply system-specific optimizations
                    ...(retroAchievements ? {
                        cheevos_enable: true,
                        cheevos_username: retroAchievements.username,
                        cheevos_token: retroAchievements.token,
                        cheevos_hardcore_mode_enable: retroAchievements.hardcore ?? false,
                        cheevos_verbose_enable: true,
                    } : {}),
                } as Record<string, unknown>,
                // Core-specific options (e.g., FBNeo CPU clock)
                retroarchCoreConfig: system.toUpperCase() === 'ARCADE' ? {
                    'fbneo_cpu_speed_adjust': '150',  // 150% CPU clock reduces slowdowns on mobile
                } : {},
            };

            const soundFont = isDos && dosOptions.soundFont ? dosSoundFontFile(dosOptions.soundFont) : undefined;
            if (isDos) {
                prepareOptions.retroarchCoreConfig = dosCoreOptions({
                    soundFontName: soundFont?.fileName,
                    conf: !!dosConf || !!dosOptions.launch,
                    overrides: dosOptions.coreOptions,
                });
                if (dosEmscriptenModule) prepareOptions.emscriptenModule = dosEmscriptenModule;
            }

            // Handle BIOS
            if (biosUrl) {
                // Pass BIOS URL or object directly to Nostalgist
                prepareOptions.bios = biosUrl;
            }
            // The SoundFont goes into the system folder alongside any BIOS
            if (soundFont) {
                prepareOptions.bios = [...(biosUrl ? [biosUrl] : []), soundFont];
            }

            // Note: Custom resolvers are NOT needed when using { name, js, wasm } format
            // Nostalgist will fetch the URLs directly from the core object

            // Cartridge battery save (SRAM): Nostalgist writes it where RetroArch loads it from
            const sram = isDos ? undefined : bootSaveData();
            if (sram) prepareOptions.sram = sram;

            // Handle initial state
            if (initialState) {
                if (initialState instanceof Blob) {
                    prepareOptions.state = initialState;
                } else {
                    // Convert Uint8Array to Blob if needed, or pass as is if Nostalgist supports it
                    // Nostalgist supports Blob for state
                    prepareOptions.state = new Blob([initialState as any]);
                }
            }

            // Handle shader (CRT effects)
            if (shader) {
                prepareOptions.shader = shader;
            }

            const nostalgist = await Nostalgist.prepare(prepareOptions);

            // RetroArch reads per-port device types (multitap) only from remap
            // files, so write it between prepare() and start().
            const remap = coop ? coopRemapFile(typeof core === 'string' ? core : core.name) : null;
            if (remap) {
                const fs = nostalgist.getEmscriptenFS();
                fs.mkdirTree(remap.path.slice(0, remap.path.lastIndexOf('/')));
                fs.writeFile(remap.path, remap.contents);
            }

            // DOS: put the game's save zip back and write its config (bundle config or launch commands), before it boots
            if (isDos) routeDosCommandsThroughMainLoop(nostalgist.getEmscriptenModule() as unknown as Record<string, unknown>);
            if (isDos && dosFileName) {
                const fs = nostalgist.getEmscriptenFS();
                const base = dosContentBaseName(dosFileName);
                const saveData = bootSaveData();
                if (saveData) writeDosSaveData(fs, base, new Uint8Array(await saveData.arrayBuffer()));
                if (dosConf) writeDosConf(fs, base, dosConf);
                else if (dosOptions.launch) writeDosLaunchConf(fs, base, dosOptions.launch);
            }

            nostalgistRef.current = nostalgist;

            setStatus('ready');
        } catch (err) {
            const errorMessage = err instanceof Error
                ? describeRomLoadError(err, romUrl)
                : 'Failed to prepare emulator';
            console.error('[Nostalgist] Prepare error:', err);
            setError(errorMessage);
            setStatus('error');
            // Forward the friendlier message to onError too — not just the on-screen
            // overlay — since consumers commonly surface err.message in their own
            // toasts/logging.
            onErrorRef.current?.(toReportedError(err, errorMessage));
        }
    }, [system, romUrl, coreOverride, biosUrl, initialState, keyboardControls, gamepadBindings, coop, initialVolume, retroAchievements, romFileName, romId, shader]);

    // One preparation at a time. `nostalgistRef` is only set once a preparation finishes, so a
    // second call while one is in flight (the prepare loop firing twice, PLAY pressed while loading)
    // would boot a second RetroArch into the page. The two share Emscripten state, and the
    // survivor's save states then trap with "null function" (rewind, SAVE and auto-save all fail).
    const preparingRef = useRef<Promise<void> | null>(null);
    const prepare = useCallback((): Promise<void> => {
        if (!preparingRef.current) {
            preparingRef.current = doPrepare().finally(() => {
                preparingRef.current = null;
            });
        }
        return preparingRef.current;
    }, [doPrepare]);

    // Start the emulator (must be called after prepare, ideally from user click)
    const start = useCallback(async () => {
        // Prevent double start
        if (isStartingRef.current) {
            console.log('[Nostalgist] Already starting');
            return;
        }

        // Wait for prepare if needed
        if (!nostalgistRef.current) {
            await prepare();
        }

        // Still no instance? Prepare failed or was cleaned up
        if (!nostalgistRef.current) {
            console.warn('[Nostalgist] No emulator instance available');
            return;
        }

        isStartingRef.current = true;

        try {
            setStatus('loading');

            await nostalgistRef.current.start();

            // Verify instance still exists after await
            if (!nostalgistRef.current) {
                isStartingRef.current = false;
                return;
            }

            setStatus('running');
            setIsPaused(false);

            onReadyRef.current?.();
        } catch (err) {
            const errorMessage = err instanceof Error
                ? describeRomLoadError(err, romUrl)
                : 'Failed to start emulator';
            console.error('[Nostalgist] Start error:', err);
            setError(errorMessage);
            setStatus('error');
            onErrorRef.current?.(toReportedError(err, errorMessage));
        } finally {
            isStartingRef.current = false;
        }
    }, [prepare, romUrl]);

    // Stop the emulator
    const stop = useCallback(() => {
        if (nostalgistRef.current) {
            try {
                // Last look at in-game saves while the emulator can still write them out
                saveDataLinkRef.current?.current.beforeExit?.();
            } catch (err) {
                console.error('[Nostalgist] Save data check before exit failed:', err);
            }
            try {
                nostalgistRef.current.exit({ removeCanvas: false });
            } catch (err) {
                console.error('[Nostalgist] Exit error:', err);
            }
            nostalgistRef.current = null;
            isStartingRef.current = false;
            setStatus('idle');
            setIsPaused(false);
        }
    }, []);

    // Cleanup on unmount
    useEffect(() => {
        return () => {
            if (nostalgistRef.current) {
                console.log('[Nostalgist] Cleaning up emulator on unmount');
            }
            stop(); // Also cleans up the autoconfig suppressor
        };
    }, [stop]);

    // Restart the emulator (full restart with fresh config for cheats)
    const restart = useCallback(async () => {
        if (nostalgistRef.current) {
            try {
                console.log('[Nostalgist] Full restart - stopping, re-preparing with fresh config, starting');

                // Full stop
                stop();

                // Re-prepare with fresh config (this reads getActiveCheats() for new cheats)
                await prepare();

                // Start again
                await start();
            } catch (err) {
                console.error('[Nostalgist] Restart error:', err);
            }
        }
    }, [stop, prepare, start]);

    // Pause
    const pause = useCallback(() => {
        if (nostalgistRef.current && !isPaused && status === 'running') {
            try {
                nostalgistRef.current.pause();
                setIsPaused(true);
                setStatus('paused');
            } catch (err) {
                console.error('[Nostalgist] Pause error:', err);
            }
        }
    }, [isPaused, status]);

    // Resume - always attempt to resume, let the emulator handle if already running
    const resume = useCallback(() => {
        if (nostalgistRef.current) {
            try {
                nostalgistRef.current.resume();
                setIsPaused(false);
                // Only transition to running if we were paused
                // This prevents 'ready' state from being overwritten if called prematurely
                if (status === 'paused') {
                    setStatus('running');
                }
            } catch (err) {
                console.error('[Nostalgist] Resume error:', err);
            }
        }
    }, [status]);

    // Toggle pause
    const togglePause = useCallback(() => {
        if (isPaused) {
            resume();
        } else {
            pause();
        }
    }, [isPaused, pause, resume]);

    // Set speed
    const setSpeed = useCallback((multiplier: SpeedMultiplier) => {
        if (!nostalgistRef.current) return;

        try {
            const nostalgist = nostalgistRef.current;

            if (typeof nostalgist.sendCommand === 'function') {
                // Simple toggle logic: only 1x and 2x supported
                if (multiplier === 2 && !isFastForwardOn) {
                    // Enable fast forward
                    nostalgist.sendCommand('FAST_FORWARD');
                    setIsFastForwardOn(true);
                } else if (multiplier === 1 && isFastForwardOn) {
                    // Disable fast forward
                    nostalgist.sendCommand('FAST_FORWARD');
                    setIsFastForwardOn(false);
                }

                setSpeedState(multiplier);
            } else {
                console.warn('[Nostalgist] sendCommand not available');
            }
        } catch (err) {
            console.error('[Nostalgist] Set speed error:', err);
        }
    }, [isFastForwardOn]);

    // Screenshot - use Nostalgist's official screenshot() method
    const screenshot = useCallback(async (): Promise<string | null> => {
        if (!nostalgistRef.current) {
            return null;
        }

        try {
            // Primary method: Use Nostalgist's official screenshot() API
            const screenshotBlob = await nostalgistRef.current.screenshot();

            if (screenshotBlob instanceof Blob) {
                // Convert Blob to data URL
                return new Promise<string>((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onloadend = () => {
                        if (reader.result) {
                            resolve(reader.result as string);
                        } else {
                            reject(new Error('FileReader result is null'));
                        }
                    };
                    reader.onerror = () => reject(new Error('FileReader error'));
                    reader.readAsDataURL(screenshotBlob);
                });
            }

            // Fallback: Try to get canvas directly
            const canvas =
                nostalgistRef.current.getCanvas?.() ||
                getCanvasElementRef.current?.() ||
                document.querySelector('.game-canvas-container canvas') as HTMLCanvasElement ||
                document.querySelector('canvas') as HTMLCanvasElement;

            if (canvas) {
                return canvas.toDataURL('image/png');
            }

            return null;
        } catch (err) {
            console.error('[Nostalgist] Screenshot error:', err);
            return null;
        }
    }, []);



    // Resize canvas using Nostalgist's resize API
    const resize = useCallback((size: { width: number; height: number }) => {
        if (!nostalgistRef.current) {
            console.warn('[Nostalgist] Cannot resize: emulator not ready');
            return;
        }
        try {
            nostalgistRef.current.resize(size);
        } catch (err) {
            console.error('[Nostalgist] Resize error:', err);
        }
    }, []);

    // Get raw Nostalgist instance (for advanced usage)


    return {
        status,
        setStatus,
        error,
        isPaused,
        setIsPaused,
        speed,
        nostalgistRef,
        prepare,
        start,
        stop,
        restart,
        pause,
        resume,
        togglePause,
        setSpeed,
        screenshot,
        resize,
        getNostalgistInstance,
        isPerformanceMode,
        preparedForCoop,
    };
}
