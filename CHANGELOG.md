# Changelog

All notable changes to `koin.js` (`koin-deck-player`) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.6.0] - 2026-12-27

### Added
- **MS-DOS** (`system="DOS"`) on DOSBox Pure, built for the web by `cores/dosbox-pure` and loaded from the new
  `dos.coreBaseUrl` prop: the threaded build on cross-origin isolated pages, the single-threaded build elsewhere.
  - The keyboard goes straight to DOS; F-key player shortcuts are off for DOS.
  - In-game saves: new `onSaveData` / `initialSaveData` props hand over and restore the game's own save files
    (DOSBox Pure's save zip).
  - `dos.launch` runs DOS commands at boot instead of DOSBox Pure's start menu; `dos.soundFont` enables MIDI music;
    `dos.pointerLock` locks the mouse; `dos.coreOptions` sets DOSBox Pure options.
  - Gamepads use DOSBox Pure's key mapping; on-screen touch buttons send the same keys.
  - js-dos bundles (`.jsdos`) play as they are: the bundle's DOSBox config and autoexec are read in the browser.
  - Browser test suite: `npm run test:e2e:dos`.
- **`autoStart` prop**: starts the game as soon as it's ready instead of showing the PLAY screen, for pages that already had the player click a Play button of their own.
- **Battery saves**: on every system other than DOS, `onSaveData` / `initialSaveData` hand over and restore the
  cartridge's battery save (SRAM), or memory card 1 on the PlayStation. Checked every 2 seconds, when the page is
  hidden and before the emulator exits. Browser test suite: `npm run test:e2e:saves`.
- In-game saves (battery saves and DOS) made during a session survive RESET, cheats and co-op reconfiguration,
  which boot a fresh emulator: it boots from the newest save, not the `initialSaveData` the page started with.

### Fixed
- A save state taken soon after boot could trap ("null function") and break every save after it (rewind, SAVE,
  auto-save), in about 1 boot in 3: the prepare loop could boot two emulators into the page at once.
  `prepare()` is now single-flight too, so pressing PLAY while loading can't do the same.

### Changed
- Save states no longer carry a thumbnail: nothing read it, and RetroArch PNG-encoded one on every rewind capture.

## [1.5.0] - 2026-09-20

### Added
- **Complete Test Harness**: 27 test suites with 195 automated tests (100% pass rate in ~4s) covering:
  - System definitions, resolution, and tier assignments
  - Controls, RetroArch configurations, key mappings, and gamepad mappings
  - ROM caching, deduplication, and failure recovery
  - Save queues, FIFO ordering, and concurrency backpressure
  - Translations (en, es, fr) with 100% key parity
  - CRT shaders and RetroAchievements URL builders
  - Runtime ErrorBoundary recovery and technical details toggle
  - Volume, toast notifications, gamepad detection, and persistence hooks
  - Gameplay recording with MediaRecorder and canvas stream capture
  - Animated visibility transitions and auto-dismissal
  - Modal input capture and Escape cancellation handling
  - Viewport orientation and mobile detection
  - In-game cheat management, persistence, and Emscripten memory injection
  - Save scheduler, manual rewind buffer, and buffer rollover
  - Emulator core status transitions and error handling
  - Headless server-safety contract and distribution package exports
- **Runtime ErrorBoundary**: `<ErrorBoundary />` component with retro CRT error screen to intercept unhandled emulator, WebGL, or render crashes without unmounting host applications.
- **Bundle Size Budget**: Added `size-limit` config `.size-limit.json` and `npm run size` script to enforce payload baselines on `dist/index.mjs` (450 kB limit) and `dist/systems.mjs` (20 kB limit).
- **CI / CD Quality Gates**: Added `.github/workflows/ci.yml` running tests, linting, and build across Node 20 & Node 22 matrix. Updated publish workflow to enforce `npm run verify`.
- **ESLint v10 Flat Config**: Configured `eslint.config.mjs` for TypeScript and React Hooks.

### Fixed
- **Storage Availability & SSR**: Guarded `localStorage` in `useGameCheats.ts`, `usePlayerPersistence.ts`, and `telemetry.ts` against SSR, disabled cookies, and sandboxed iframe environments.
- **Insecure Context Crash**: Guarded `crypto.randomUUID()` in `useToast.ts` with a resilient timestamp fallback for non-secure HTTP LAN testing (`http://192.168.x.x:3000`).
- **Recording Stale Closure**: Fixed `isPaused` duration counter interval in `useGameRecording.ts` using ref mirroring to prevent stale state captures when paused.
- **AudioNode SSR Safety**: Added `typeof AudioNode !== 'undefined'` guard before Web Audio API monkey-patching in `useEmulatorAudio.ts`.
- **Emergency Save Tab Close**: Added queue-busy guard to the `beforeunload` handler in `useAutoSave.ts` to prevent conflicting save attempts during tab exit.
- **Rewind Buffer Retention**: Fixed `useEmulatorSaves.ts` cleanup effect to preserve the active rewind buffer across component re-renders.

### Changed
- Unified `npm run build` to compile the library (`tsup`), Tailwind CSS, and Web Component (`build:element`) in a single step.
