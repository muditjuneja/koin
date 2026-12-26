#!/usr/bin/env bash
# Builds the DOSBox Pure libretro core for the browser, linked into RetroArch's
# emscripten frontend the same way libretro's buildbot builds the cores Nostalgist
# loads (one <core>_libretro.js + .wasm pair per core).
#
# Produces two variants in $OUT:
#   single/    No pthreads. Runs on any page. The DOSBox emulation thread runs as an
#              Asyncify fiber (see patches/dosbox-pure-emscripten.patch).
#   threaded/  pthreads. Needs a cross-origin isolated page (COOP/COEP headers),
#              plus dosbox_pure_libretro.worker.js served next to the .js file.
#
# Usage: ./build.sh                      # both variants
#        VARIANTS=single ./build.sh      # one variant
# Env:   WORK (checkout/emsdk dir), OUT (output dir), JOBS, EXTRA_CPUFLAGS
#        (e.g. -DDBP_LOG_NOTIFY to log dosbox_pure's on-screen messages),
#        SEED_ZLIB_PORT=1 when github.com/<owner>/<repo>/archive downloads are blocked
#        (seeds emscripten's zlib port from the zlib release tarball instead).
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="${WORK:-$HERE/.work}"
OUT="${OUT:-$HERE/dist}"
JOBS="${JOBS:-$(nproc)}"
VARIANTS="${VARIANTS:-single threaded}"
EXTRA_CPUFLAGS="${EXTRA_CPUFLAGS:-}"

# Pinned inputs. RetroArch matches the stable release Nostalgist's own cores come from,
# and emsdk matches what libretro's buildbot uses for that release.
EMSDK_VERSION="3.1.46"
RETROARCH_REPO="https://github.com/libretro/RetroArch.git"
RETROARCH_REF="v1.22.2"
# Moved from GitHub to Codeberg in 2026-10; the GitHub repo still mirrors the pinned commit
# (DOSBOX_PURE_REPO=https://github.com/schellingb/dosbox-pure.git when Codeberg is unreachable)
DOSBOX_PURE_REPO="${DOSBOX_PURE_REPO:-https://codeberg.org/schelling/dosbox-pure.git}"
DOSBOX_PURE_REF="9cccfa21cb117edf94fbcd1a26b2dee8b12db598"

log() { printf '\n==> %s\n' "$*"; }

# Shallow-clone $1 into $2 and check out $3 (a tag, branch or commit). Fails rather than
# building anything other than $3.
checkout() {
    local repo="$1" dir="$2" ref="$3"
    if [ ! -d "$dir/.git" ]; then
        git init -q "$dir"
        git -C "$dir" remote add origin "$repo"
    else
        git -C "$dir" remote set-url origin "$repo"
    fi
    if git -C "$dir" fetch -q --depth 1 origin "$ref" 2>/dev/null; then
        git -C "$dir" checkout -q --force FETCH_HEAD
    else
        # Some hosts refuse fetching an arbitrary commit by hash; fall back to recent history
        git -C "$dir" fetch -q --depth 200 origin '+refs/heads/*:refs/remotes/origin/*' '+refs/tags/*:refs/tags/*'
        if ! git -C "$dir" checkout -q --force "$ref" 2>/dev/null; then
            echo "error: $ref not found in $repo" >&2
            exit 1
        fi
    fi
    git -C "$dir" clean -qfdx
}

mkdir -p "$WORK" "$OUT"

log "emsdk $EMSDK_VERSION"
if [ ! -d "$WORK/emsdk" ]; then
    git clone -q --depth 1 https://github.com/emscripten-core/emsdk.git "$WORK/emsdk"
fi
"$WORK/emsdk/emsdk" install "$EMSDK_VERSION" >/dev/null
"$WORK/emsdk/emsdk" activate "$EMSDK_VERSION" >/dev/null
# shellcheck disable=SC1091
source "$WORK/emsdk/emsdk_env.sh" >/dev/null 2>&1

if [ "${SEED_ZLIB_PORT:-0}" = "1" ]; then
    log "seeding emscripten zlib port from release tarball"
    ports="$(dirname "$(command -v emcc)")/cache/ports"
    if [ ! -f "$ports/zlib/.emscripten_url" ]; then
        mkdir -p "$ports/zlib"
        curl -sSL https://github.com/madler/zlib/releases/download/v1.2.13/zlib-1.2.13.tar.gz | tar xz -C "$ports/zlib"
        echo "https://github.com/madler/zlib/archive/refs/tags/v1.2.13.tar.gz" > "$ports/zlib/.emscripten_url"
    fi
fi

log "sources"
checkout "$RETROARCH_REPO" "$WORK/retroarch" "$RETROARCH_REF"
# RetroArch asks for a screen wake lock without handling a refusal (a hidden page, a headless
# browser, an iframe without the permission), so the page gets an unhandled promise rejection
# ("Wake Lock permission request denied"). Handle it: the emulator runs the same either way.
node -e '
    const fs = require("fs"), file = process.argv[1];
    const js = fs.readFileSync(file, "utf8");
    const call = "RPE.sentinelPromise = navigator.wakeLock.request(\"screen\");";
    if (js.split(call).length !== 2) { console.error("build.sh: RetroArch wake lock call not found once in " + file); process.exit(1); }
    fs.writeFileSync(file, js.replace(call, call + "\n            RPE.sentinelPromise.catch(function () { RPE.sentinelPromise = null; });"));
' "$WORK/retroarch/emscripten/library_platform_emscripten.js"
checkout "$DOSBOX_PURE_REPO" "$WORK/dosbox-pure" "$DOSBOX_PURE_REF"
git -C "$WORK/dosbox-pure" apply "$HERE/patches/dosbox-pure-emscripten.patch"

for variant in $VARIANTS; do
    case "$variant" in
        single)   core_flags="";              ra_flags="ASYNC=1" ;;
        threaded) core_flags="HAVE_THREADS=1"; ra_flags="HAVE_THREADS=1" ;;
        *) echo "unknown variant: $variant" >&2; exit 1 ;;
    esac

    log "[$variant] dosbox_pure core"
    (
        cd "$WORK/dosbox-pure"
        emmake make platform=emscripten clean >/dev/null 2>&1 || true
        rm -f dosbox_pure_libretro_emscripten.a
        MAKE_CPUFLAGS="$EXTRA_CPUFLAGS" emmake make platform=emscripten $core_flags -j"$JOBS" >/dev/null
    )

    log "[$variant] RetroArch frontend"
    (
        cd "$WORK/retroarch"
        emmake make -f Makefile.emscripten clean >/dev/null 2>&1 || true
        cp "$WORK/dosbox-pure/dosbox_pure_libretro_emscripten.a" libretro_emscripten.a
        # dosbox_pure uses C++ exceptions, so exception catching must be on at link time too
        EMCC_CFLAGS="-fexceptions" emmake make -f Makefile.emscripten LIBRETRO=dosbox_pure $ra_flags -j"$JOBS" >/dev/null
    )

    rm -rf "${OUT:?}/$variant" && mkdir -p "$OUT/$variant"
    cp "$WORK/retroarch/dosbox_pure_libretro.js" "$WORK/retroarch/dosbox_pure_libretro.wasm" "$OUT/$variant/"
    if [ "$variant" = "threaded" ]; then
        cp "$WORK/retroarch/dosbox_pure_libretro.worker.js" "$OUT/$variant/"
        # Nostalgist (0.21.x) patches the first `readyPromiseResolve(Module)` in a core's JS with
        # String.replace. pthread builds have a second one on the worker path, which comes first,
        # so Nostalgist patches that one and the main thread never gets JSEvents (launch fails).
        # Respell the worker's call so the main thread's is the only match; workers don't need
        # what Nostalgist adds.
        node -e '
            const fs = require("fs"), file = process.argv[1];
            const js = fs.readFileSync(file, "utf8");
            const worker = "if(ENVIRONMENT_IS_PTHREAD){readyPromiseResolve(Module);";
            if (js.split(worker).length !== 2 || js.split("readyPromiseResolve(Module)").length !== 3) {
                console.error("unexpected core JS layout, can not apply the Nostalgist workaround"); process.exit(1);
            }
            fs.writeFileSync(file, js.replace(worker, "if(ENVIRONMENT_IS_PTHREAD){readyPromiseResolve( Module);"));
        ' "$OUT/$variant/dosbox_pure_libretro.js"
    fi
    cp "$WORK/dosbox-pure/LICENSE" "$OUT/$variant/LICENSE.dosbox-pure"
    cp "$WORK/retroarch/COPYING" "$OUT/$variant/LICENSE.retroarch"
    cat > "$OUT/$variant/BUILDINFO.txt" <<EOF
dosbox_pure_libretro ($variant) for RetroArch emscripten
emsdk:       $EMSDK_VERSION
RetroArch:   $RETROARCH_REPO @ $RETROARCH_REF ($(git -C "$WORK/retroarch" rev-parse HEAD))
DOSBox Pure: $DOSBOX_PURE_REPO @ $DOSBOX_PURE_REF
Patch:       patches/dosbox-pure-emscripten.patch (koin.js, cores/dosbox-pure)
Flags:       core: platform=emscripten $core_flags $EXTRA_CPUFLAGS | frontend: LIBRETRO=dosbox_pure $ra_flags
EOF
    log "[$variant] done: $(du -h "$OUT/$variant/dosbox_pure_libretro.wasm" | cut -f1) wasm in $OUT/$variant"
done
