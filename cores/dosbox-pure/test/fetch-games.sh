#!/usr/bin/env bash
# Downloads open-source DOS games from the FreeDOS 1.3 repository and repacks them as
# game-rooted zips in ./games with a DOSBOX.BAT, which DOSBox Pure runs automatically.
#   flpybird  - tiny real-mode game (Flappy Bird clone)
#   kraptor   - Allegro shooter, DPMI (CWSDPMI) + Sound Blaster
#   freedoom  - SMMU Doom port + Freedoom Phase 1 WAD, protected mode (the heavy one)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="https://www.ibiblio.org/pub/micro/pc-stuff/freedos/files/repositories/1.3/games"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$here/games"

for pkg in flpybird kraptor boom freedoom; do
    curl -sSL -o "$tmp/$pkg.zip" "$repo/$pkg.zip"
    unzip -q "$tmp/$pkg.zip" -d "$tmp/$pkg"
done
# FreeDOS packages expect a system-wide DPMI host; boom ships one
cp "$tmp/boom/GAMES/BOOM/CWSDPMI.EXE" "$tmp/kraptor/GAMES/KRAPTOR/"

pack() { # pack <name> <dir> <command>
    printf '@echo off\r\n%s\r\n' "$3" > "$2/DOSBOX.BAT"
    rm -f "$here/games/$1.zip"
    (cd "$2" && zip -qr "$here/games/$1.zip" .)
    echo "games/$1.zip"
}
pack flpybird "$tmp/flpybird/GAMES/FLPYBIRD" FLPYBIRD
pack kraptor "$tmp/kraptor/GAMES/KRAPTOR" KRAPTOR
pack freedoom "$tmp/freedoom/GAMES/FREEDOOM/PHASE1" SMMU
