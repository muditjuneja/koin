# DOSBox Pure for the browser (spike)

Builds the [DOSBox Pure](https://codeberg.org/schelling/dosbox-pure) libretro core for the web, linked into
RetroArch's emscripten frontend the same way libretro's buildbot builds the cores Nostalgist already loads.
The output is a normal `dosbox_pure_libretro.js` + `.wasm` pair that koin can pass to Nostalgist as a
custom core (`{ name: 'dosbox_pure', js, wasm }`).

Nobody publishes a web build of this core: dosbox-pure's CI has no emscripten target, so libretro's
buildbot (and therefore Nostalgist's core CDN) doesn't include it. This folder is that missing build.

## Variants

| Variant | Runs on | How | wasm size |
|---|---|---|---|
| `single` | any page | No pthreads. The DOSBox emulation thread runs as an emscripten fiber, linked with full Asyncify (`ASYNC=1`). | 7.1 MB |
| `threaded` | cross-origin isolated pages only (COOP/COEP headers) | pthreads (`HAVE_THREADS=1`). Also needs `dosbox_pure_libretro.worker.js` next to the `.js`. | 4.6 MB |

Why the single-threaded variant is possible: dosbox_pure runs DOSBox on its own thread, but that thread
only ever runs in lockstep with `retro_run` — one side always waits on a semaphore while the other runs
(`DBP_ThreadControl`). That is coroutine behaviour, so `include/dbp_threads.h` gets a fiber-based
`Thread`/`Semaphore` for emscripten builds without pthreads (see the patch).

## Build

```sh
./build.sh                    # both variants into ./dist
VARIANTS=single ./build.sh    # one variant
```

Pinned inputs (see the top of `build.sh`): emsdk 3.1.46 (what libretro's buildbot uses),
RetroArch v1.22.2 (the release Nostalgist 0.21.1's own cores come from), and a dosbox-pure commit.
A clean build of both variants takes about 3 minutes on 4 cores.

`patches/dosbox-pure-emscripten.patch` contains every change to dosbox-pure:
- `Makefile`: `platform=emscripten` target producing a static archive (`-pthread` only with `HAVE_THREADS=1`).
- `include/dbp_threads.h`: fiber-based `Thread`/`Semaphore` and no-op `Mutex` for non-pthread emscripten builds.
- `libretro-common/features/features_cpu.inl`: report 1 core there, so Voodoo doesn't start worker threads.
- `dosbox_pure_libretro.cpp`: opt-in `-DDBP_LOG_NOTIFY` that also logs on-screen notifications (used to read
  performance stats, since the web frontend has no OSD font). Off by default.

All of these are small and self-contained, and would make sense to offer upstream.

## Test harness

```sh
cd test
npm install --no-package-lock
./fetch-games.sh                      # open-source DOS games from the FreeDOS 1.3 repo
npm run serve                         # :8080, cross-origin isolated (threaded + single)
npm run serve:no-coi                  # :8081, not isolated (single only)
node run.mjs flpybird single 20 8081  # screenshots every 5s into test/shots
node run.mjs freedoom single 60 8081 perf=detailed   # needs a -DDBP_LOG_NOTIFY build
node run.mjs --interact threaded 8080 # keyboard + save state round trip
```

`index.html` loads the core through Nostalgist 0.21.1, the version koin pins.

## Spike results (2026-11-29)

Headless Chromium, SwiftShader (software WebGL) on 4 shared vCPUs. Absolute speed numbers are therefore
pessimistic; the single vs threaded comparison is the useful part.

| Check | single (not isolated) | threaded (isolated) |
|---|---|---|
| Flappy Bird clone (real mode) | runs | runs |
| Kraptor (Allegro, CWSDPMI, mouse) | reaches menu, mouse cursor active | loads |
| Freedoom on SMMU (protected-mode Doom) | runs | runs |
| Keyboard into DOS (Enter/Escape in Doom menu) | works | works |
| `saveState` / `loadState` round trip | works (4.2 MB state) | works (4.2 MB state) |
| Launch time (Nostalgist.launch) | ~0.8 s | ~0.9 s |
| CPU budget in Freedoom (median auto cycles) | ~42k | ~66k |

dosbox_pure's own "Speed" stat reads ~85% in Freedoom on both builds. That is an artefact of comparing
against the 70 Hz VGA refresh while the browser calls the core 60 times a second: a batch file printing
the DOS clock (which counts emulated timer ticks; host clock sync is compiled out) advanced 30.4 s over
30 s of wall time, so emulation keeps real time.

The single-threaded build gets about 64% of the threaded build's CPU budget here. Part of that is the
Asyncify cost; part is that the threaded build runs DOSBox on a second core next to the (software)
renderer. For reference, dosbox_pure's "typical PC of year" table (`DBP_CyclesForYear`) uses 27k cycles
for 1992, 44k for 1993 and 55k for 1994.

## Findings that matter for integrating into koin

1. **Nostalgist bug with threaded cores.** Nostalgist 0.21.1 patches `readyPromiseResolve(Module)` in the core
   JS with `.replace()`, which only hits the first occurrence. pthread builds have two (worker path first),
   so the main thread never gets `JSEvents` and launch fails in `updateKeyboardEventHandlers`. Fix:
   `.replaceAll()`. The test server applies it in memory; koin would carry it in
   `patches/nostalgist+0.21.1.patch` until it's fixed upstream. The single-threaded build doesn't need it.
2. **emsdk 3.1.x threaded workers.** They load a separate `*.worker.js` and `import()` `mainScriptUrlOrBlob`,
   but Nostalgist passes a Blob, which `import()` rejects. Workaround: pass `emscriptenModule.locateFile`
   and `emscriptenModule.mainScriptUrlOrBlob` (see `test/index.html`). A newer emsdk avoids both; untested.
3. **DOS file saves.** Games that write their own save files go to
   `saves/DOSBox-pure/<game>.pure.zip` in the emulator's filesystem. koin's cloud saves are save-state
   based today, so this file needs to be persisted too, like SRAM.
4. **MIDI.** dosbox_pure defaults to frontend MIDI, which the web build doesn't have
   ("The frontend MIDI output is not set up correctly"). Default `dosbox_pure_midi` to the built-in SoundFont
   synth (needs a small `.sf2` in the system folder) or disable it.
5. **3dfx Voodoo.** dosbox_pure asks for a desktop OpenGL context for hardware Voodoo rendering; RetroArch's
   web build is GLES, so it falls back to software. Only affects Glide games.
6. **Packaging.** Real-world zips need care: FreeDOS packages expect a system-wide DPMI host (CWSDPMI had to be
   added to Kraptor's zip). A `DOSBOX.BAT` at the zip root makes dosbox_pure skip its start menu.
7. **Hosting.** Not on any CDN yet. The output needs to be published (R2, or a GitHub repo via jsDelivr like
   koin's other cores) together with the GPL sources: the pinned refs plus the patch in this folder.

Not verified here: audio output (the WebAudio driver starts, but headless Chromium can't confirm sound),
real devices (desktop GPUs, phones, Safari), and touch/gamepad mapping.
