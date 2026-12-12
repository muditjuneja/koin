/**
 * Beat-synced vertical edit: cut a pool of source videos to a music track.
 *
 *   node studio/beatcut.ts --track song.mp3 --out edit.mp4 \
 *       --src cartoon.mp4 --pixel studio/out/super-c/area-1.webm [--src|--pixel ...] \
 *       [--seed 7] [--cta WEPLAYRETRO.GAMES] [--skip-head 40] [--skip-tail 20]
 *
 * --src    a source with its own cuts (cartoons, films): shots found by scene detection
 * --pixel  gameplay (no cuts): random windows, scaled nearest-neighbour to keep pixels crisp
 *
 * 1. Beat grid + drops from studio/beats.py (librosa).
 * 2. Shot pool from every source.
 * 3. A cut every beat in loud parts, every 2 beats before the first drop,
 *    4-beat slow-motion shots in quiet breaks; sources alternate.
 * 4. Each segment rendered to an exact frame count — frame boundaries come
 *    from absolute beat times, so nothing drifts — with a zoom pulse on every
 *    kick, a flash on drops and bar starts, and an occasional hue sweep.
 * 5. Concatenate, mux the track, burn in the call-to-action.
 */
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { cache, outDir, root } from './lib.ts';

// ---------------------------------------------------------------- args
const argv = process.argv.slice(2);
const many = (name: string) => argv.flatMap((a, i) => (a === `--${name}` ? [argv[i + 1]] : []));
const one = (name: string, fallback?: string) => many(name)[0] ?? fallback;
const track = one('track');
const cutSources = many('src');
const pixelSources = many('pixel');
if (!track || !(cutSources.length + pixelSources.length)) throw new Error('usage: --track <audio> (--src <video> | --pixel <gameplay>)... [--out file.mp4]');
const out = path.resolve(one('out', path.join(outDir, 'beatcut', 'edit.mp4'))!);
const cta = one('cta', 'WEPLAYRETRO.GAMES')!;
const skipHead = Number(one('skip-head', '40')); // titles / credits on film sources
const skipTail = Number(one('skip-tail', '20'));
let seed = Number(one('seed', '7'));
const W = 1080, H = 1920, FPS = 30;
const font = path.join(cache, 'fonts', 'PressStart2P-Regular.ttf');

// deterministic RNG: the same seed reproduces the same edit
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);

const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const ffmpeg = (args: string[]) => run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const duration = (file: string) => {
    const d = Number(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).trim());
    if (Number.isFinite(d)) return d;
    // MediaRecorder WebMs carry no duration: take the last video packet's timestamp
    const pts = run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file])
        .split('\n').map((l) => parseFloat(l)).filter(Number.isFinite);
    return Math.max(0, ...pts);
};
const size = (file: string) => {
    const [w, h] = run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]).trim().split(',').map(Number);
    return { w, h };
};

// ---------------------------------------------------------------- 1. beats
const beatsInfo = JSON.parse(run(path.join(cache, 'venv', 'bin', 'python'), ['-I', path.join(root, 'studio', 'beats.py'), track])) as {
    bpm: number; duration: number; beats: number[]; drops: number[]; energy: [number, number][];
};
const period = 60 / beatsInfo.bpm;
const maxEnergy = Math.max(...beatsInfo.energy.map((e) => e[1]));
const energyAt = (t: number) => beatsInfo.energy.reduce((a, b) => (Math.abs(b[0] - t) < Math.abs(a[0] - t) ? b : a))[1] / maxEnergy;
const firstDrop = beatsInfo.drops[0] ?? 0;
console.log(`track: ${beatsInfo.bpm.toFixed(2)} BPM, ${beatsInfo.duration.toFixed(1)}s, drops at [${beatsInfo.drops.map((d) => d.toFixed(2)).join(', ')}]`);

// ---------------------------------------------------------------- 2. shots
interface Source { file: string; w: number; h: number; pixel: boolean; shots: [number, number][] }

/** Shots between scene cuts (ffmpeg scene score, at low resolution for speed). */
function sceneShots(file: string): [number, number][] {
    const d = duration(file);
    const res = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-vf', "scale=160:-2,select='gt(scene,0.3)',showinfo", '-an', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const cuts = [...res.stderr.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1]));
    const bounds = [skipHead, ...cuts.filter((c) => c > skipHead && c < d - skipTail), d - skipTail];
    const shots: [number, number][] = [];
    for (let i = 0; i + 1 < bounds.length; i++) if (bounds[i + 1] - bounds[i] >= 0.5) shots.push([bounds[i] + 0.05, bounds[i + 1] - 0.05]);
    return shots;
}
/** Gameplay has no cuts: overlapping windows over the whole clip. */
function windowShots(file: string): [number, number][] {
    const d = duration(file);
    const shots: [number, number][] = [];
    for (let t = 0.5; t + 3 < d; t += 1.5) shots.push([t, Math.min(d - 0.2, t + 6)]);
    return shots;
}

const pool: Source[] = [
    ...cutSources.map((file) => ({ file, ...size(file), pixel: false, shots: sceneShots(file) })),
    ...pixelSources.map((file) => ({ file, ...size(file), pixel: true, shots: windowShots(file) })),
].filter((s) => {
    console.log(`source: ${path.basename(s.file)} ${s.w}x${s.h}, ${s.shots.length} shots${s.shots.length ? '' : ' — skipped'}`);
    return s.shots.length > 0;
});
if (!pool.length) throw new Error('no usable shots in any source');
const films = pool.filter((s) => !s.pixel);
const games = pool.filter((s) => s.pixel);

// ---------------------------------------------------------------- 3. cut plan
interface Segment { start: number; end: number; frames: number; source: Source; at: number; speed: number; flash: boolean; hue: boolean; pulse: boolean }
const beats = beatsInfo.beats.filter((b) => b < beatsInfo.duration);
const grid = [0, ...beats.filter((b) => b > 0.05), beatsInfo.duration];
const segments: Segment[] = [];
const frameOf = (t: number) => Math.round(t * FPS);
let i = 0, n = 0, lastShot = '';
while (i < grid.length - 1) {
    const t = grid[i];
    const loud = energyAt(t + period / 2) > 0.55;
    const beforeDrop = firstDrop > 0 && t < firstDrop - 0.05;
    const step = beforeDrop ? 2 : loud ? 1 : 4;
    let j = Math.min(i + step, grid.length - 1);
    // never straddle the drop: the drop must land exactly on a cut
    for (const d of beatsInfo.drops) {
        const k = grid.findIndex((g) => Math.abs(g - d) < 0.02);
        if (k > i && k < j) j = k;
    }
    const start = grid[i], end = grid[j];
    const frames = frameOf(end) - frameOf(start);
    if (frames <= 0) { i = j; continue; }
    const slowmo = !loud && !beforeDrop;
    const speed = slowmo ? 0.5 : loud && rand() < 0.2 ? 1.6 : 1;
    // alternate film / game (more film), never the same shot twice in a row
    const useGame = games.length && (!films.length || (!beforeDrop && n % 3 === 2));
    const from = useGame ? games : films;
    let source: Source, shot: [number, number];
    do {
        source = from[Math.floor(rand() * from.length)];
        shot = source.shots[Math.floor(rand() * source.shots.length)];
    } while (`${source.file}@${shot[0]}` === lastShot && source.shots.length > 1);
    lastShot = `${source.file}@${shot[0]}`;
    const need = (frames / FPS) * speed;
    const at = shot[0] + Math.max(0, (shot[1] - shot[0] - need)) * rand();
    const onDrop = beatsInfo.drops.some((d) => Math.abs(d - start) < 0.02);
    const onBar = beats.length ? Math.round((start - beats[0]) / period) % 4 === 0 : false;
    segments.push({ start, end, frames, source, at, speed, flash: onDrop || (loud && onBar && !beforeDrop), hue: loud && rand() < 0.15, pulse: !beforeDrop || loud });
    i = j;
    n++;
}
console.log(`plan: ${segments.length} cuts`);

// ---------------------------------------------------------------- 4. render segments
const work = path.join(cache, 'beatcut', path.basename(out, '.mp4'));
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
mkdirSync(path.dirname(out), { recursive: true });

const segFiles: string[] = [];
segments.forEach((seg, k) => {
    const { w, h, pixel } = seg.source;
    const cover = Math.max(W / w, H / h);
    // zoom pulse: +8% on every kick, decaying over ~a third of a beat (t is output time)
    const zoom = seg.pulse ? `(1+0.08*exp(-14*mod(t+${(seg.start % period).toFixed(4)},${period.toFixed(5)})))` : '1';
    const filters = [
        `setpts=${(1 / seg.speed).toFixed(4)}*(PTS-STARTPTS)`,
        `fps=${FPS}`,
        `scale=w='trunc(${w}*${cover.toFixed(5)}*${zoom}/2)*2':h=-2:eval=frame:flags=${pixel ? 'neighbor' : 'bicubic'}`,
        `crop=${W}:${H}`,
        ...(seg.hue ? [`hue=h='t*300'`] : []),
        ...(seg.flash ? [`eq=brightness='0.45*exp(-12*t)':eval=frame`] : []),
        'format=yuv420p',
    ];
    const file = path.join(work, `seg-${String(k).padStart(4, '0')}.mp4`);
    ffmpeg([
        '-ss', seg.at.toFixed(3), '-i', seg.source.file,
        '-vf', filters.join(','),
        '-frames:v', String(seg.frames), '-an',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-r', String(FPS), file,
    ]);
    segFiles.push(file);
});

// ---------------------------------------------------------------- 5. assemble
const list = path.join(work, 'list.txt');
writeFileSync(list, segFiles.map((f) => `file '${f}'`).join('\n'));
const silent = path.join(work, 'video.mp4');
ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', silent]);
const text = `drawtext=fontfile=${font}:text='${cta}':fontsize=40:fontcolor=0xFFD600:borderw=5:bordercolor=black:x=(w-text_w)/2:y=h-220`;
ffmpeg([
    '-i', silent, '-i', track,
    '-vf', text,
    '-map', '0:v', '-map', '1:a',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', String(FPS),
    '-c:a', 'aac', '-b:a', '256k', '-shortest', '-movflags', '+faststart', out,
]);
console.log(`wrote ${out} (${duration(out).toFixed(2)}s, ${segments.length} cuts)`);
