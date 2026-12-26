# koin.js

## Browser Retro Game Emulation for React

> **24 systems. Cloud saves. Multi-language. Zero backend required.**

[![Try the Demo](https://img.shields.io/badge/PLAY-TRY%20THE%20DEMO-FFD600?style=for-the-badge&logoColor=black&labelColor=black)](https://koin.js.org/)
[![NPM Version](https://img.shields.io/npm/v/koin.js?style=for-the-badge&color=white&labelColor=black)](https://www.npmjs.com/package/koin.js)
[![License](https://img.shields.io/npm/l/koin.js?style=for-the-badge&color=white&labelColor=black)](LICENSE)

The drop-in React component for browser-based retro game emulation. Built on [Nostalgist.js](https://github.com/arianrhodsandlot/nostalgist), adding production-ready features like cloud saves, touch controls, gameplay recording, and RetroAchievements.

![koin.js](./koin-player.png)

## Features

### 🎮 Core Emulation
- **25 Consoles** — NES to PlayStation, Game Boy to Saturn
- **Automatic Core Selection** — Best emulator core per system
- **BIOS Management** — Multi-file BIOS support with UI selection
- **Performance Optimized** — SharedArrayBuffer for maximum speed

### ☁️ Save System
- **Slot-Based Saves** — Multiple save states with screenshots
- **Auto-Save** — Periodic background saves (configurable interval)
- **Emergency Saves** — Automatic save on tab hide/close
- **In-Game Saves** — Battery saves (SRAM) and PlayStation memory cards handed to you whenever the game saves
- **Cloud-Ready API** — Bring your own backend with async handlers

### 🎨 Display & Effects
- **10 CRT Shaders** — Lottes, Geom, Easymode, Hyllian, zFast, and more
- **Runtime Shader Switching** — Change filters without restart
- **System Theming** — Per-console accent colors
- **Screenshot Capture** — PNG snapshots with hotkey support

### 🕹️ Controls
- **Keyboard Remapping** — Per-console custom key bindings
- **Gamepad Support** — Auto-detect Xbox, PlayStation, Nintendo controllers
- **Touch Controls** — GPU-accelerated virtual D-pad and buttons for mobile
- **Control Persistence** — Saves user preferences across sessions

### ⏪ Special Features
- **Rewind** — Time-travel gameplay (auto-enabled for 8/16-bit)
- **Speed Control** — 0.25x to 4x with hotkey toggle
- **Fast-Forward** — Turbo mode for grinding

### 📹 Recording & Overlays
- **Gameplay Recording** — VP9/VP8 WebM capture at 30fps
- **Performance Overlay** — FPS, frame time, memory stats
- **Input Display** — Virtual controller overlay for streaming
- **Toast Notifications** — Non-intrusive save/load feedback

### 🏆 RetroAchievements
- **Official RA Integration** — Track unlocks across sessions
- **Hardcore Mode** — Disable saves/cheats for leaderboard eligibility
- **Achievement Browser** — Filter by locked/unlocked status
- **Progress Tracking** — Points remaining per game

### 🌍 Internationalization
- **3 Built-in Languages** — English, Spanish, French
- **Type-Safe Translations** — Full TypeScript support
- **Partial Overrides** — Customize specific strings
- **Custom Languages** — Implement your own translation set

### 🎯 Developer Experience
- **TypeScript First** — Complete type definitions
- **Zero Config** — Works out of the box
- **Customizable UI** — Accent colors, shaders, controls
- **Web Component** — Use without React

## Installation

```bash
npm install koin.js
# or
yarn add koin.js
# or
pnpm add koin.js
```

## Quick Start

```tsx
import { GamePlayer } from 'koin.js';
import 'koin.js/styles.css';

export default function App() {
  return (
    <GamePlayer
      romId="game-123"
      romUrl="/roms/mario.nes"
      system="NES"
      title="Super Mario Bros."
    />
  );
}
```

## Cloud Integration

```tsx
import { GamePlayer } from 'koin.js';

<GamePlayer
  romId="game-123"
  romUrl="/roms/game.nes"
  system="NES"
  title="My Game"
  
  // Cloud save handlers
  onSaveState={async (slot, blob, screenshot) => {
    await fetch(`/api/saves/${slot}`, {
      method: 'POST',
      body: blob,
    });
  }}
  onLoadState={async (slot) => {
    const res = await fetch(`/api/saves/${slot}`);
    return res.ok ? await res.blob() : null;
  }}
  onAutoSave={async (blob, screenshot) => {
    await fetch('/api/autosave', { method: 'POST', body: blob });
  }}
  
  // Customization
  systemColor="#FF3333"
  shader="crt/crt-lottes"
  initialLanguage="es"
/>
```

### In-game saves

What a game keeps when the player saves from its own menu (the cartridge's battery save, or memory card 1
on the PlayStation) arrives in `onSaveData` whenever the game changes it, including a last check when the
player leaves. Pass the last one back as `initialSaveData` and it's in place before the game boots.

```tsx
<GamePlayer
  romId="zelda"
  romUrl="/roms/zelda.nes"
  system="NES"
  title="The Legend of Zelda"
  initialSaveData={batterySave} // the Blob you stored last time, or undefined
  onSaveData={(sram) => fetch('/api/sram/zelda', { method: 'PUT', body: sram })}
/>
```

Games without a battery save never call `onSaveData`. Simply booting a game doesn't either: only a change
the game makes after it has started.

## MS-DOS

DOS runs on [DOSBox Pure](https://codeberg.org/schelling/dosbox-pure), built for the web by
[`cores/dosbox-pure`](cores/dosbox-pure). No public CDN carries a web build of it, so host that
build's output (the `single/` and `threaded/` folders) and point `dos.coreBaseUrl` at it.

```tsx
<GamePlayer
  romUrl="/games/keen4.zip"
  romFileName="keen4.zip"
  system="DOS"
  title="Commander Keen 4"
  dos={{
    coreBaseUrl: 'https://cdn.example.com/dosbox-pure', // folder with single/ and threaded/
    launch: 'KEEN4E.EXE',                               // optional: skip DOSBox Pure's start menu
    soundFont: 'https://cdn.example.com/gm.sf2',        // optional: General MIDI music
  }}
  // DOS games save by writing files; keep them like any other save
  initialSaveData={savedZip}
  onSaveData={(zip) => fetch('/api/dos-saves/keen4', { method: 'PUT', body: zip })}
/>
```

- **Games**: a `.zip` (or `.dosz`) of the game's folder, which becomes drive C:. `.exe`/`.com`/`.bat`
  files and CD images work too. `.zip` also means Arcade, so pass `system="DOS"` explicitly.
- **js-dos bundles**: `.jsdos` files play as they are (`romFileName` ending in `.jsdos`). koin reads the
  bundle's `.jsdos/dosbox.conf`, keeps its DOSBox settings and the autoexec that starts the game, and drops
  the js-dos-only parts. `dos.launch`, if given, replaces that autoexec.
- **Core build**: the faster threaded build on cross-origin isolated pages (COOP/COEP headers, see
  [Requirements](#requirements)), the single-threaded build anywhere else. `dos.build` forces one.
- **Keyboard**: goes straight to DOS, every key including F-keys and Esc. The player's F-key
  shortcuts are off for DOS; the control bar has the same actions. Its Keyboard button (or Scroll Lock)
  opens DOSBox Pure's on-screen keyboard. Rewind, key remapping and cheats aren't offered on DOS, and Help
  explains the DOS controls.
- **Gamepad and touch**: DOSBox Pure maps the gamepad to keys, per game when it knows the game, else
  d-pad = arrows, Start = Enter, Select = Esc, X = Space, Y = Shift, B = Ctrl, A = Alt, L/R = 1/2.
  L3 opens the on-screen keyboard (its tabs lead to the start menu). The on-screen touch buttons send the same keys.
- **Mouse**: works as is. `dos.pointerLock` captures it on click (Esc releases it; a hint says so),
  for mouse-look games and to keep the DOS cursor with yours. Sensitivity is a slider in the player's
  settings (remembered per browser); `dos.mouseSpeed` sets where it starts (1 = 100%).
- **Saves**: save states work as on consoles. In-game saves arrive in `onSaveData` (one zip with every
  file the game changed) and go back in through `initialSaveData`.
- **Coming from js-dos**: a js-dos 8 save has the same layout. `readJsDosSave(bundleUrl)` finds one in
  the page origin's storage (where js-dos keeps them); pass it as `initialSaveData` the first time.
- **MIDI** is off unless `dos.soundFont` provides a `.sf2`; games then use Sound Blaster/AdLib music.
- **Core options**: `dos.coreOptions` sets any `dosbox_pure_*` option, e.g. `{ dosbox_pure_cycles: 'max' }`.

## Internationalization

```tsx
<GamePlayer
  initialLanguage="es"  // Spanish UI
/>

// Or provide custom translations
import { en } from 'koin.js';

<GamePlayer
  translations={{
    controls: {
      ...en.controls,
      play: 'START GAME',
    }
  }}
/>
```

## Web Component

```html
<script src="https://unpkg.com/koin.js/dist/web-component.global.js"></script>

<retro-game-player
  rom-url="./game.nes"
  system="nes"
  title="My Game"
  rom-id="game-1"
></retro-game-player>
```

## Supported Systems

| System | Key | Core | Source |
|--------|-----|------|--------|
| NES / Famicom | `NES` | fceumm | Nostalgist |
| Super Nintendo | `SNES` | snes9x | Nostalgist |
| Nintendo 64 | `N64` | mupen64plus_next | BinBashBanana |
| Game Boy / Color | `GB`, `GBC` | gambatte | Nostalgist |
| Game Boy Advance | `GBA` | mgba | Nostalgist |
| Nintendo DS | `NDS` | melonds | BinBashBanana |
| PlayStation | `PS1` | pcsx_rearmed | Nostalgist |
| Sega Genesis / Mega Drive | `GENESIS` | genesis_plus_gx | Nostalgist |
| Sega Master System | `MASTER_SYSTEM` | gearsystem | Nostalgist |
| Game Gear | `GAME_GEAR` | gearsystem | Nostalgist |
| Sega Saturn | `SATURN` | yabause | BinBashBanana |
| Neo Geo | `NEOGEO` | fbalpha2012_neogeo | Nostalgist |
| Arcade (FBNeo) | `ARCADE` | fbneo | Nostalgist |
| Atari 2600 | `ATARI_2600` | stella2014 | BinBashBanana |
| Atari 5200 | `ATARI_5200` | a5200 | BinBashBanana |
| Atari 7800 | `ATARI_7800` | prosystem | BinBashBanana |
| Atari Lynx | `LYNX` | handy | Nostalgist |
| PC Engine / TurboGrafx-16 | `PC_ENGINE` | mednafen_pce_fast | Nostalgist |
| WonderSwan / Color | `WONDERSWAN`, `WONDERSWAN_COLOR` | mednafen_wswan | Nostalgist |
| Virtual Boy | `VIRTUAL_BOY` | mednafen_vb | Nostalgist |
| Neo Geo Pocket / Color | `NEOGEO_POCKET`, `NEOGEO_POCKET_COLOR` | mednafen_ngp | Nostalgist |
| Commodore 64 | `C64` | vice_x64 | Nostalgist |
| MS-DOS | `DOS` | dosbox_pure | Self-hosted ([see below](#ms-dos)) |

> **Note:** Systems marked **BinBashBanana** use cores from [BinBashBanana/webretro](https://github.com/BinBashBanana/webretro) via jsDelivr. Dreamcast and PSP are currently unavailable due to lack of compatible WASM cores.

[Full system details →](https://koin.js.org/docs/systems)

## Requirements

**COOP/COEP Headers Required** for `SharedArrayBuffer`:

```js
// next.config.js
async headers() {
  return [{
    source: '/:path*',
    headers: [
      { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
      { key: 'Cross-Origin-Embedder-Policy', value: 'require-corp' },
    ],
  }];
}
```

## Documentation

- **[Quick Start](https://koin.js.org/docs/installation)** — Get up and running
- **[Usage Guide](https://koin.js.org/docs/usage)** — Cloud saves, BIOS, RA integration
- **[API Reference](https://koin.js.org/docs/api)** — Complete props documentation
- **[Advanced Guide](https://koin.js.org/docs/advanced)** — Shaders, recording, controls, i18n
- **[Systems List](https://koin.js.org/docs/systems)** — Per-console configuration

## License

MIT © Mudit Juneja
