#!/usr/bin/env bash
# Uploads the build in $DIST (default ./dist) to a Cloudflare R2 bucket with wrangler, under
# $PREFIX/{single,threaded}/. Use a new PREFIX for every build: the files are cached as immutable.
#
#   BUCKET=my-bucket PREFIX=cores/dosbox-pure/v1 ./upload-r2.sh
#
# Then point koin at it: dos={{ coreBaseUrl: 'https://<bucket domain>/cores/dosbox-pure/v1' }}.
# The bucket's CORS policy must allow GET from the sites that load the core (see README.md).
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
DIST="${DIST:-$HERE/dist}"
: "${BUCKET:?set BUCKET to the R2 bucket name}"
: "${PREFIX:?set PREFIX, e.g. cores/dosbox-pure/v1}"
WRANGLER="${WRANGLER:-npx --yes wrangler@3}"
CACHE="public, max-age=31536000, immutable"

for variant in single threaded; do
    [ -f "$DIST/$variant/dosbox_pure_libretro.wasm" ] || { echo "missing $DIST/$variant (run build.sh)" >&2; exit 1; }
    for file in "$DIST/$variant"/*; do
        name="$(basename "$file")"
        case "$name" in
            *.wasm) type=application/wasm ;;
            *.js) type=text/javascript ;;
            *) type=text/plain ;;
        esac
        echo "-> $PREFIX/$variant/$name"
        $WRANGLER r2 object put "$BUCKET/$PREFIX/$variant/$name" --file "$file" \
            --content-type "$type" --cache-control "$CACHE" --remote
    done
done
