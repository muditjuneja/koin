/**
 * js-dos bundles (.jsdos)
 *
 * A js-dos bundle is a zip: the game's files at the root (mounted as C:), plus
 * `.jsdos/dosbox.conf`, a full DOSBox config whose [autoexec] starts the game
 * (`mount c .`, `c:`, then e.g. `autorun.bat`), and `.jsdos/jsdos.json` (js-dos UI
 * settings, not needed here). DOSBox Pure mounts the same zip as C: itself and reads
 * a DOSBox config from `<game>.conf`, so a bundle plays once its config is lifted out
 * and the js-dos-only lines are dropped (see jsdosToDosboxConf).
 */

/** True for a js-dos bundle file name */
export function isJsDosBundle(fileName: string): boolean {
    return /\.jsdos$/i.test(fileName);
}

/** DOSBox Pure only loads zips under a zip extension: bundle.jsdos -> bundle.zip */
export function jsdosLoadName(fileName: string): string {
    return fileName.replace(/\.jsdos$/i, '.zip');
}

const JSDOS_CONF = '.jsdos/dosbox.conf';

/**
 * Reads one file from a zip without loading the whole archive: the central directory
 * from the end of the blob, then just that entry. Stored and deflated entries
 * (what bundles use); null when the file isn't there.
 */
export async function readZipFile(zip: Blob, path: string): Promise<Uint8Array | null> {
    const bytes = async (start: number, end: number) => new Uint8Array(await zip.slice(start, end).arrayBuffer());

    // End of central directory record: within the last 22 + 65535 (max comment) bytes
    const tailStart = Math.max(0, zip.size - 65557);
    const tail = await bytes(tailStart, zip.size);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
        if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) {
            eocd = i;
            break;
        }
    }
    if (eocd < 0) throw new Error('not a zip file');
    const end = new DataView(tail.buffer, tail.byteOffset + eocd, 22);
    const count = end.getUint16(10, true);
    const cdSize = end.getUint32(12, true);
    const cdOffset = end.getUint32(16, true);
    if (cdOffset === 0xffffffff) throw new Error('zip64 archives are not supported');

    const cd = await bytes(cdOffset, cdOffset + cdSize);
    const view = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
    const decoder = new TextDecoder('latin1');
    const wanted = path.toLowerCase();
    for (let at = 0, i = 0; i < count && at + 46 <= cd.length; i++) {
        const method = view.getUint16(at + 10, true);
        const compressedSize = view.getUint32(at + 20, true);
        const nameLength = view.getUint16(at + 28, true);
        const extraLength = view.getUint16(at + 30, true);
        const commentLength = view.getUint16(at + 32, true);
        const localOffset = view.getUint32(at + 42, true);
        const name = decoder.decode(cd.subarray(at + 46, at + 46 + nameLength));
        at += 46 + nameLength + extraLength + commentLength;
        if (name.toLowerCase() !== wanted) continue;

        const local = await bytes(localOffset, localOffset + 30);
        const localView = new DataView(local.buffer, local.byteOffset, 30);
        const dataStart = localOffset + 30 + localView.getUint16(26, true) + localView.getUint16(28, true);
        const raw = await bytes(dataStart, dataStart + compressedSize);
        if (method === 0) return raw;
        if (method !== 8) throw new Error(`unsupported zip compression method ${method} for ${name}`);
        const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    return null;
}

/**
 * Turns a js-dos bundle's dosbox.conf into a config for DOSBox Pure, which has already
 * mounted the bundle as C: and made it the current drive:
 * - comments go (js-dos signs its configs with a QR code drawn in UTF-8 block characters)
 * - [sdl] goes (host window/mouse settings DOSBox Pure doesn't have)
 * - from [autoexec], `mount c .` (C: is already the bundle) and js-dos's own readme
 *   (`type jsdos~1/readme.txt`) go; the rest, which starts the game, stays
 * - `launch` (DosOptions.launch) replaces the bundle's autoexec when given
 */
export function jsdosToDosboxConf(conf: string, launch?: string | string[]): string {
    const out: string[] = [];
    let section = '';
    for (const rawLine of conf.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (line.startsWith('#')) continue;
        const header = /^\[([^\]]+)\]$/.exec(line);
        if (header) {
            section = header[1].toLowerCase();
            if (section === 'sdl') continue;
            if (section === 'autoexec' && launch !== undefined) continue;
            out.push(line);
            continue;
        }
        if (section === 'sdl') continue;
        if (section === 'autoexec') {
            if (launch !== undefined) continue;
            const lower = line.toLowerCase();
            if (/^mount\s+c\s+\.\s*$/.test(lower)) continue;
            if (/^type\s+\.?jsdos(~1)?[\\/]readme\.txt$/.test(lower)) continue;
        }
        out.push(line);
    }
    if (launch !== undefined) {
        const lines = (Array.isArray(launch) ? launch : launch.split(/\r?\n/)).map((l) => l.trim()).filter(Boolean);
        out.push('[autoexec]', ...lines);
    }
    return out.join('\r\n') + '\r\n';
}

/** The bundle's dosbox.conf (latin1 text), or null for a zip without one */
export async function readJsDosConf(bundle: Blob): Promise<string | null> {
    const data = await readZipFile(bundle, JSDOS_CONF);
    return data ? new TextDecoder('latin1').decode(data) : null;
}

/**
 * Saves made with the js-dos v8 player
 *
 * js-dos keeps a player's progress for a bundle (after they press its Save button) in the page
 * origin's private file system, at `jsdos/saves/<bundle URL without the scheme, ':' and '/' as '_'>.changes`.
 * That file is a zip of the files the game changed, at their paths on C:, which is the layout
 * DOSBox Pure's save zip has too: pass it as GamePlayer `initialSaveData` and the game finds
 * its saves. (js-dos doesn't record deleted files, so there's nothing else to carry over.)
 */
export function jsdosSaveFileName(bundleUrl: string): string {
    return `${bundleUrl.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/[:/]/g, '_')}.changes`;
}

/**
 * The js-dos v8 save for a bundle URL, from this origin's storage, or null when there isn't one
 * (never played with js-dos here, or the browser has no origin private file system).
 */
export async function readJsDosSave(bundleUrl: string): Promise<Blob | null> {
    try {
        const root = await navigator.storage.getDirectory();
        const saves = await (await root.getDirectoryHandle('jsdos')).getDirectoryHandle('saves');
        const file = await (await saves.getFileHandle(jsdosSaveFileName(bundleUrl))).getFile();
        return file.size > 0 ? file : null;
    } catch {
        return null;
    }
}
