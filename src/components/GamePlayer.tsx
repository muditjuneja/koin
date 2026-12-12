'use client';

import { memo, useState, useEffect, useCallback, useMemo, useRef } from 'react';

import PlayerControls from './PlayerControls';
import ToastContainer from './Overlays/ToastContainer';
import PerformanceOverlay from './Overlays/PerformanceOverlay';
import InputDisplay from './Overlays/InputDisplay';
import RecordingIndicator from './Overlays/RecordingIndicator';
import PerformanceModeBadge from './Overlays/PerformanceModeBadge';
import ShortcutsModal from './Modals/ShortcutsModal';
import { VirtualController } from './VirtualController';
import FloatingExitButton from './UI/FloatingExitButton';
import FloatingFullscreenButton from './UI/FloatingFullscreenButton';
import FloatingPauseButton from './UI/FloatingPauseButton';
import GameCanvas from './GameCanvas';
import GameModals from './GameModals';
import RASidebar from './RASidebar';
import ErrorBoundary from './UI/ErrorBoundary';

import { useGamePlayer } from '../hooks/useGamePlayer';
import { usePlayerPersistence } from '../hooks/usePlayerPersistence';
import { useDosMouseSpeed } from '../hooks/useDosMouseSpeed';
import { useCoopHostBinding } from '../hooks/useCoopHostBinding';
import { useCoopPeerNotifications } from '../hooks/useCoopPeerNotifications';
import { GamePlayerProps } from './types';
import { KeyboardMapping } from '../lib/controls';
import { isDosSystem, isKeyboardSystem, DOS_TOUCH_KEYS, dispatchDosKey } from '../lib/dos';
import { sendTelemetry } from '../lib/telemetry';
import { KoinI18nProvider, useKoinTranslation } from '../hooks/useKoinTranslation';
import { en, es, fr } from '../locales';
import { deepMerge } from '../lib/common-utils';
import { KoinTranslations } from '../locales/types';

interface GamePlayerInnerProps extends GamePlayerProps {
    controls?: KeyboardMapping;
    saveControls?: (controls: KeyboardMapping) => void;
    currentLanguage: 'en' | 'es' | 'fr';
    onLanguageChange: (lang: 'en' | 'es' | 'fr') => void;
}

const GamePlayerInner = memo(function GamePlayerInner(
    props: GamePlayerInnerProps
) {
    // -- Persistence Hook --
    const t = useKoinTranslation();
    const { settings, updateSettings, isLoaded: settingsLoaded } = usePlayerPersistence();

    // Stable string label for the active core, whether `core` is a plain name or a
    // CustomCoreSource object. Using this (rather than props.core directly) as a dep/value
    // avoids re-firing telemetry or busting memoization when a consumer passes a fresh
    // inline core object (e.g. `core={{ name, js, wasm }}`) on every render.
    const coreLabel = typeof props.core === 'string' ? props.core : props.core?.name;

    // -- Telemetry --
    useEffect(() => {
        sendTelemetry('game_start', {
            system: props.system,
            core: coreLabel,
            game: props.title || 'unknown'
        });
    }, [props.system, coreLabel, props.title]);

    // -- Internal State --
    const [biosModalOpen, setBiosModalOpen] = useState(false);
    const [showShortcutsModal, setShowShortcutsModal] = useState(false);
    const [settingsModalOpen, setSettingsModalOpen] = useState(false);
    const [virtualControlsVisible, setVirtualControlsVisible] = useState(true);

    // -- Derived Props from Persistence (if not overridden by direct props) --
    // Use props.shader if provided, otherwise persistent shader
    const effectiveShader = props.shader !== undefined ? props.shader : settings.shader;


    const {
        // Refs
        containerRef,
        canvasRef,

        // State

        isMobile,
        isFullscreen,
        toasts,
        showToast,
        dismissToast,
        raSidebarOpen,
        setRaSidebarOpen,

        // Controls
        controls,
        saveControls,

        // Gamepads
        gamepads,
        connectedCount,
        reloadGamepadBindings,

        // Co-op
        onAudioAvailable,

        // Modals
        gamepadModalOpen,
        setGamepadModalOpen,
        controlsModalOpen,
        setControlsModalOpen,
        cheatsModalOpen,
        setCheatsModalOpen,

        // Save Modal
        saveModalOpen,
        setSaveModalOpen,
        saveModalMode,
        saveSlots,
        isSlotLoading,
        actioningSlot,
        handleSlotSelect,
        handleSlotDelete,
        autoSaveEnabled,
        autoSavePaused,
        autoSaveState,
        autoSaveProgress,
        handleAutoSaveToggle,

        // Restrictions
        hardcoreRestrictions,

        // Cheats
        activeCheats,
        allCheats,
        handleToggleCheat,
        handleAddManualCheat,

        // Emulator Instance & State
        nostalgist, // Contains start, restart, etc.
        volumeState: {
            volume,
            isMuted: muted,
            setVolume,
            toggleMute,
        },

        // Handlers
        handleFullscreen,
        handleSave, // Use handleSave instead of handleSaveState
        handleLoad, // Use handleLoad instead of handleLoadState

        // Actions (Destructured from nostalgist wrapper in useGamePlayer)
        pause,
        resume,

        // Recording
        isRecording,
        isRecordingPaused,
        recordingDuration,
        startRecording,
        stopRecording,
        pauseRecording,
        resumeRecording,
        recordingSupported,
    } = useGamePlayer({
        ...props,
        onToggleCheat: props.onToggleCheat,
        onSessionStart: props.onSessionStart,
        onSessionEnd: props.onSessionEnd,
        shader: effectiveShader, // Pass effective shader to hook
    });

    // Destructure remaining emulator actions from nostalgist instance
    const {
        start,
        restart,
        togglePause,
        setSpeed,
        startRewind,
        stopRewind,
        screenshot,
        speed,
        isRewinding,
        rewindBufferSize,
        error,
        isPaused,
        status,
        isPerformanceMode,
    } = nostalgist;

    // Co-op hosting: connect the running emulator to the session, and block
    // anything that would restart it while guests are connected.
    const coopGuests = useCoopHostBinding({
        coop: props.coop,
        live: status === 'running' || status === 'paused',
        getNostalgistInstance: nostalgist.getNostalgistInstance,
        getAudioStream: nostalgist.getAudioStream,
        onAudioAvailable,
        isPaused,
        isRewinding,
    });
    useCoopPeerNotifications(props.coop, showToast);
    const isCoopActive = coopGuests > 0;
    const coopRestrictions = useMemo(() => ({
        isCoopActive,
        canChangeShader: !isCoopActive,
        canManualRestart: !isCoopActive,
        canOpenControlsModal: !isCoopActive,
        canOpenGamepadModal: !isCoopActive,
    }), [isCoopActive]);

    // Auto-hide virtual controls when a physical gamepad connects, restore on disconnect
    useEffect(() => {
        setVirtualControlsVisible(connectedCount === 0);
    }, [connectedCount]);

    // -- Debug: High Performance Mode --
    useEffect(() => {
        if (status === 'running') {
            console.log('[Koin Debug] Status:', status);
            console.log('[Koin Debug] isPerformanceMode:', isPerformanceMode);
            console.log('[Koin Debug] crossOriginIsolated:', typeof window !== 'undefined' ? window.crossOriginIsolated : 'N/A');
        }
    }, [status, isPerformanceMode]);

    // Sync volume from persistence on load
    const hasSyncedVolume = useRef(false);
    useEffect(() => {
        if (settingsLoaded && !hasSyncedVolume.current) {
            hasSyncedVolume.current = true;
            setVolume(settings.volume);
            if (muted !== settings.muted) toggleMute();
        }
    }, [settingsLoaded, settings.volume, settings.muted, muted, setVolume, toggleMute]);

    const { system, systemColor = '#00FF41', onExit, onScreenshotCaptured, onShaderChange } = props;

    // -- Memoized Handlers --

    const handlePauseToggle = useCallback(() => {
        status === 'ready' ? start() : togglePause();
    }, [status, start, togglePause]);

    // autoStart: start as soon as the emulator is ready, skipping the PLAY screen. For pages where the
    // player already pressed a Play button of their own (browsers allow sound after any click on the page).
    const autoStartedRef = useRef(false);
    useEffect(() => {
        if (!props.autoStart || status !== 'ready' || autoStartedRef.current) return;
        autoStartedRef.current = true;
        void start();
    }, [props.autoStart, status, start]);

    const handleScreenshot = useCallback(async () => {
        const result = await screenshot();
        if (result && onScreenshotCaptured) {
            onScreenshotCaptured(result);
        }
    }, [screenshot, onScreenshotCaptured]);

    const handleShowControls = useCallback(() => {
        pause();
        setControlsModalOpen(true);
    }, [pause, setControlsModalOpen]);

    const handleShowCheats = useCallback(() => {
        pause();
        setCheatsModalOpen(true);
    }, [pause, setCheatsModalOpen]);

    const handleShowRA = useCallback(() => {
        pause();
        setRaSidebarOpen(true);
    }, [pause, setRaSidebarOpen]);

    const handleShowGamepadSettings = useCallback(() => {
        pause();
        setGamepadModalOpen(true);
    }, [pause, setGamepadModalOpen]);

    const handleShowSettings = useCallback(() => {
        pause();
        setSettingsModalOpen(true);
    }, [pause, setSettingsModalOpen]);

    const handleExitClick = useCallback(() => {
        onExit?.();
    }, [onExit]);

    const handleBiosSelection = useCallback(() => {
        setBiosModalOpen(true);
    }, [setBiosModalOpen]);

    // -- Persistence Updaters --

    const handleVolumeChange = useCallback((val: number) => {
        setVolume(val);
        updateSettings({ volume: val });
    }, [setVolume, updateSettings]);

    const handleToggleMute = useCallback(() => {
        toggleMute();
        updateSettings({ muted: !muted }); // Current muted state toggled
    }, [toggleMute, updateSettings, muted]);

    const handleShaderChange = useCallback((newShader: string, requiresRestart: boolean) => {
        updateSettings({ shader: newShader as any });
        if (onShaderChange) {
            onShaderChange(newShader, requiresRestart);
        }
    }, [updateSettings, onShaderChange]);


    const handleTogglePerformanceOverlay = useCallback(() => {
        updateSettings({ showPerformanceOverlay: !settings.showPerformanceOverlay });
    }, [updateSettings, settings.showPerformanceOverlay]);

    const handleToggleInputDisplay = useCallback(() => {
        updateSettings({ showInputDisplay: !settings.showInputDisplay });
    }, [updateSettings, settings.showInputDisplay]);

    const handleToggleHaptics = useCallback(() => {
        updateSettings({ hapticsEnabled: !settings.hapticsEnabled });
    }, [updateSettings, settings.hapticsEnabled]);

    // Recording Toggle Handler (F5) - with auto-download
    const handleToggleRecording = useCallback(async () => {
        if (!recordingSupported) {
            console.warn('[Recording] Not supported in this browser');
            return;
        }

        if (isRecording) {
            const blob = await stopRecording();
            if (blob) {
                // Auto-download the recording
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `gameplay-${Date.now()}.webm`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
            }
        } else {
            startRecording();
        }
    }, [isRecording, recordingSupported, startRecording, stopRecording]);

    // Shortcuts Modal Toggle (F1) - pauses game when opening, resumes when closing
    const handleToggleShortcuts = useCallback(() => {
        setShowShortcutsModal(prev => {
            // Schedule side effects AFTER state update completes
            if (!prev) {
                setTimeout(() => pause(), 0);
            } else {
                setTimeout(() => resume(), 0);
            }
            return !prev;
        });
    }, [pause, resume]);

    // On a computer (DOS) every key belongs to the emulated machine: F-keys are game keys there,
    // so the player's F-key shortcuts are off (the same actions stay in the control bar)
    const keyboardSystem = isKeyboardSystem(system);

    // DOS touch buttons send keys (DOSBox Pure's Generic Keyboard preset) rather than gamepad presses
    const isDos = isDosSystem(system);
    const dosTouchDown = useCallback((button: string) => dispatchDosKey(canvasRef.current, button, 'keydown'), [canvasRef]);
    const dosTouchUp = useCallback((button: string) => dispatchDosKey(canvasRef.current, button, 'keyup'), [canvasRef]);
    // Toolbar Keyboard button: a press of the key bound to L3, which opens DOSBox Pure's on-screen keyboard.
    // Held for a few frames, since the core reads input once per frame.
    const handleDosKeyboard = useCallback(() => {
        dispatchDosKey(canvasRef.current, 'l3', 'keydown');
        setTimeout(() => dispatchDosKey(canvasRef.current, 'l3', 'keyup'), 100);
    }, [canvasRef]);

    // dos.pointerLock: clicking the game locks the mouse to it (the browser releases it on Esc)
    const dosPointerLock = isDos && !!props.dos?.pointerLock && !isMobile;
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!dosPointerLock || !canvas) return;
        const lock = () => {
            if (document.pointerLockElement === canvas) return;
            // Promise-returning in current browsers; a refused lock (no user gesture) isn't an error worth surfacing
            void Promise.resolve(canvas.requestPointerLock?.()).catch(() => {});
        };
        canvas.addEventListener('click', lock);
        return () => canvas.removeEventListener('click', lock);
    }, [dosPointerLock, canvasRef]);

    // "Click to capture the mouse" hint: until the first capture, and for a few seconds after the
    // browser releases it (Esc), so players know how to get it back
    const [mouseCaptured, setMouseCaptured] = useState(false);
    const [captureHint, setCaptureHint] = useState(true);
    useEffect(() => {
        if (!dosPointerLock) return;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const onChange = () => {
            const locked = document.pointerLockElement === canvasRef.current && !!canvasRef.current;
            setMouseCaptured(locked);
            clearTimeout(timer);
            if (locked) setCaptureHint(false);
            else {
                setCaptureHint(true);
                timer = setTimeout(() => setCaptureHint(false), 4000);
            }
        };
        document.addEventListener('pointerlockchange', onChange);
        return () => {
            clearTimeout(timer);
            document.removeEventListener('pointerlockchange', onChange);
        };
    }, [dosPointerLock, canvasRef]);

    // DOS mouse sensitivity: the player's choice (remembered), else dos.mouseSpeed
    const dosMouseSpeed = Math.min(3, Math.max(0.2, settings.dosMouseSpeed ?? props.dos?.mouseSpeed ?? 1));
    useDosMouseSpeed(canvasRef, dosMouseSpeed, isDos);
    const handleMouseSpeedChange = useCallback((speed: number) => updateSettings({ dosMouseSpeed: speed }), [updateSettings]);

    // Keyboard shortcuts
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (keyboardSystem) return;
            if (e.key === 'F1') {
                e.preventDefault();
                handleToggleShortcuts();
            }
            if (e.key === 'F3') {
                e.preventDefault();
                handleTogglePerformanceOverlay();
            }
            if (e.key === 'F4') {
                e.preventDefault();
                handleToggleInputDisplay();
            }
            if (e.key === 'F5') {
                e.preventDefault();
                handleToggleRecording();
            }
            if (e.key === 'F9') {
                e.preventDefault();
                handleToggleMute();
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [keyboardSystem, handleToggleShortcuts, handleTogglePerformanceOverlay, handleToggleInputDisplay, handleToggleRecording, handleToggleMute]);

    return (
        <div className="koin-scope" style={{ display: 'contents' }}>
            <div
                ref={containerRef}
                className={`absolute inset-0 bg-black overflow-hidden select-none flex flex-col ${isFullscreen ? 'fixed !inset-0 z-[9999] w-screen h-screen touch-none' : ''
                    } ${props.className || ''}`}
                style={props.style}
            >
                {/* Game canvas area */}
                <div className="flex-1 relative min-h-0">
                    <GameCanvas
                        status={status}
                        system={system}
                        error={error}
                        isPaused={isPaused}
                        onStart={start}
                        systemColor={systemColor}
                        isFullscreen={isFullscreen}
                        canvasRef={canvasRef}
                        onSelectBios={props.onSelectBios ? handleBiosSelection : undefined}
                    />

                    {dosPointerLock && status === 'running' && !mouseCaptured && captureHint && (
                        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 pointer-events-none px-3 py-1.5 rounded-full bg-black/75 border border-white/15 text-xs text-white/90 whitespace-nowrap">
                            {t.notifications.dosCaptureMouse}
                        </div>
                    )}

                    {/* Virtual controller only shows in fullscreen to avoid overlaying page content */}
                    {isFullscreen && (
                        <VirtualController
                            system={system}
                            isRunning={status === 'running' || status === 'paused'}
                            controls={isDos ? DOS_TOUCH_KEYS : controls}
                            systemColor={systemColor}
                            hapticsEnabled={settings.hapticsEnabled}
                            onButtonDown={isDos ? dosTouchDown : nostalgist.pressDown}
                            onButtonUp={isDos ? dosTouchUp : nostalgist.pressUp}
                            onPause={nostalgist.pause}
                            onResume={nostalgist.resume}
                            virtualControlsVisible={virtualControlsVisible}
                            onToggleVirtualControls={() => setVirtualControlsVisible(v => !v)}
                        />
                    )}

                    {!isFullscreen && isMobile && (
                        <FloatingFullscreenButton
                            onClick={handleFullscreen}
                            disabled={status === 'loading' || status === 'error'}
                        />
                    )}

                    {isFullscreen && isMobile && (
                        <FloatingExitButton
                            onClick={handleFullscreen}
                            disabled={status === 'loading' || status === 'error'}
                        />
                    )}

                    {isFullscreen && isMobile && (status === 'running' || status === 'paused') && (
                        <FloatingPauseButton
                            isPaused={isPaused}
                            onClick={handlePauseToggle}
                            systemColor={systemColor}
                        />
                    )}

                    {/* ===== UNIFIED TOP-RIGHT HUD ===== */}
                    <div className="absolute top-2 right-2 z-40 flex flex-col items-end gap-2 pointer-events-auto">
                        {/* Recording Indicator */}
                        <RecordingIndicator
                            isRecording={isRecording}
                            isPaused={isRecordingPaused}
                            duration={recordingDuration}
                            onPause={pauseRecording}
                            onResume={resumeRecording}
                            onStop={handleToggleRecording}
                        />

                        {/* Performance Overlay */}
                        {settings.showPerformanceOverlay && (status === 'running' || status === 'paused') && (
                            <PerformanceOverlay
                                isVisible={true}
                                coreName={coreLabel}
                                systemColor={systemColor}
                            />
                        )}

                        {/* Performance Mode Badge - Desktop only */}
                        {!isMobile && (status === 'running' || status === 'paused') && (
                            <PerformanceModeBadge
                                isHighPerformance={isPerformanceMode}
                                systemColor={systemColor}
                            />
                        )}

                        {/* Input Display */}
                        {settings.showInputDisplay && (status === 'running' || status === 'paused') && (
                            <InputDisplay
                                isVisible={true}
                                system={system}
                                systemColor={systemColor}
                                position="inline"
                            />
                        )}
                    </div>

                    {/* ===== MOBILE BOTTOM-RIGHT PERF BADGE ===== */}
                    {isMobile && (status === 'running' || status === 'paused') && (
                        <div className="absolute bottom-3 right-3 z-40 pointer-events-none">
                            <PerformanceModeBadge
                                isHighPerformance={isPerformanceMode}
                                systemColor={systemColor}
                            />
                        </div>
                    )}
                </div>

                {/* Controls bar */}
                {!isFullscreen && (
                    <div className="shrink-0 z-50">
                        <PlayerControls
                            isPaused={isPaused}
                            isRunning={status === 'running' || status === 'paused'}
                            speed={speed}
                            isRewinding={isRewinding}
                            rewindBufferSize={rewindBufferSize}
                            onPauseToggle={handlePauseToggle}
                            onRestart={restart}
                            onSave={handleSave}
                            onLoad={handleLoad}
                            onSpeedChange={setSpeed}
                            // DOS: no rewind (off for its large states), no key remapping (the keyboard goes
                            // to the game), no cheats; a button for the on-screen keyboard instead
                            onRewindStart={isDos ? undefined : startRewind}
                            onRewindStop={isDos ? undefined : stopRewind}
                            onScreenshot={handleScreenshot}
                            onFullscreen={handleFullscreen}
                            onControls={isDos ? undefined : handleShowControls}
                            onCheats={isDos ? undefined : handleShowCheats}
                            onKeyboard={isDos ? handleDosKeyboard : undefined}
                            onRetroAchievements={handleShowRA}
                            onExit={handleExitClick}
                            disabled={status === 'loading' || status === 'error'}
                            loadDisabled={status === 'loading' || status === 'error'}
                            saveDisabled={status === 'ready'}
                            systemColor={systemColor}
                            gamepadCount={connectedCount}
                            onGamepadSettings={handleShowGamepadSettings}
                            onSettings={handleShowSettings}
                            volume={volume}
                            isMuted={muted} // Use local 'muted' which is aliased from 'isMuted'
                            onVolumeChange={handleVolumeChange} // Wrapped
                            onToggleMute={handleToggleMute} // Wrapped
                            hardcoreRestrictions={hardcoreRestrictions}
                            coopRestrictions={coopRestrictions}
                            raConnected={!!props.raUser}
                            raGameFound={!!props.raGame}
                            raAchievementCount={props.raAchievements?.length}
                            raIsIdentifying={props.raIsLoading}
                            autoSaveEnabled={autoSaveEnabled}
                            autoSavePaused={autoSavePaused}
                            autoSaveState={autoSaveState}
                            autoSaveProgress={autoSaveProgress}
                            onAutoSaveToggle={handleAutoSaveToggle}
                            onShowShortcuts={handleToggleShortcuts}
                            onRecordToggle={handleToggleRecording}
                            isRecording={isRecording}
                            currentShader={effectiveShader as import('../lib/shader-presets').ShaderPresetId}
                            onShaderChange={handleShaderChange} // Wrapped
                            isMobile={isMobile}
                        />
                    </div>
                )}

                {/* Modals */}
                <ShortcutsModal
                    isOpen={showShortcutsModal}
                    dos={isDos ? { pointerLock: dosPointerLock } : undefined}
                    onClose={() => {
                        setShowShortcutsModal(false);
                        resume();
                    }}
                    systemColor={systemColor}
                />

                <GameModals
                    controlsModalOpen={controlsModalOpen}
                    setControlsModalOpen={setControlsModalOpen}
                    controls={controls}
                    saveControls={saveControls}
                    system={system}
                    onResume={resume}

                    gamepadModalOpen={gamepadModalOpen}
                    setGamepadModalOpen={setGamepadModalOpen}
                    gamepads={gamepads}
                    systemColor={systemColor}
                    onGamepadSave={reloadGamepadBindings}

                    cheatsModalOpen={cheatsModalOpen}
                    setCheatsModalOpen={setCheatsModalOpen}
                    cheats={allCheats}
                    activeCheats={activeCheats}
                    onToggleCheat={handleToggleCheat}
                    onAddManualCheat={handleAddManualCheat}

                    saveModalOpen={saveModalOpen}
                    setSaveModalOpen={setSaveModalOpen}
                    saveModalMode={saveModalMode}
                    saveSlots={saveSlots}
                    isSlotLoading={isSlotLoading}
                    actioningSlot={actioningSlot}
                    onSlotSelect={handleSlotSelect}
                    onSlotDelete={handleSlotDelete}
                    maxSlots={props.maxSlots}
                    currentTier={props.currentTier}
                    onUpgrade={props.onUpgrade}

                    biosModalOpen={biosModalOpen}
                    setBiosModalOpen={setBiosModalOpen}
                    availableBios={props.availableBios}
                    currentBiosId={props.currentBiosId}
                    onSelectBios={props.onSelectBios}

                    settingsModalOpen={settingsModalOpen}
                    mouseSpeed={dosMouseSpeed}
                    onMouseSpeedChange={isDos && !isMobile ? handleMouseSpeedChange : undefined}
                    setSettingsModalOpen={setSettingsModalOpen}
                    // Props passed from wrapper
                    currentLanguage={props.currentLanguage}
                    onLanguageChange={props.onLanguageChange}
                    hapticsEnabled={settings.hapticsEnabled}
                    onToggleHaptics={handleToggleHaptics}
                />

                {/* RASidebar */}
                {!isMobile && (
                    <RASidebar
                        isOpen={raSidebarOpen}
                        onClose={() => setRaSidebarOpen(false)}
                        isLoggedIn={!!props.raUser}
                        credentials={props.raUser || null}
                        isLoading={props.raIsLoading || false}
                        error={props.raError}
                        onLogin={props.onRALogin || (async () => false)}
                        onLogout={props.onRALogout || (() => { })}
                        hardcoreEnabled={props.retroAchievementsConfig?.hardcore || false}
                        onHardcoreChange={props.onRAHardcoreChange || (() => { })}
                        currentGame={props.raGame || null}
                        achievements={props.raAchievements || []}
                        unlockedIds={props.raUnlockedAchievements || new Set()}
                    />
                )}

                <ToastContainer toasts={toasts} onDismiss={dismissToast} />
            </div>
        </div>
    );
});

export const GamePlayer = memo(function GamePlayer(
    props: GamePlayerProps & {
        controls?: KeyboardMapping;
        saveControls?: (controls: KeyboardMapping) => void;
        initialLanguage?: 'en' | 'es' | 'fr';
    }
) {
    const [currentLanguage, setCurrentLanguage] = useState<'en' | 'es' | 'fr'>(props.initialLanguage || 'en');

    const effectiveTranslations = useMemo(() => {
        const base = currentLanguage === 'es' ? es : currentLanguage === 'fr' ? fr : en;
        if (props.translations) {
            return deepMerge(base, props.translations) as KoinTranslations;
        }
        return base;
    }, [currentLanguage, props.translations]);

    const handleLanguageChange = useCallback((lang: 'en' | 'es' | 'fr') => {
        setCurrentLanguage(lang);
    }, []);

    return (
        <ErrorBoundary onError={props.onError} onExit={props.onExit}>
            <KoinI18nProvider translations={effectiveTranslations}>
                <GamePlayerInner
                    {...props}
                    currentLanguage={currentLanguage}
                    onLanguageChange={handleLanguageChange}
                />
            </KoinI18nProvider>
        </ErrorBoundary>
    );
});

export default GamePlayer;
