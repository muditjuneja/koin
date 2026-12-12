/**
 * Generate an instrumental track with ElevenLabs Eleven Music from a
 * composition plan (sections with their own styles and durations).
 *
 *   ELEVEN_LABS_KEY=... node studio/music.ts studio/tracks/psy-drop-34s.json
 *
 * The plan file is { "name", "plan": <composition_plan> }. Output:
 * studio/.cache/music/<name>.mp3 (+ <name>.plan.json next to it).
 *
 * Eleven Music's terms forbid artist names, song titles and lyrics from
 * others in prompts — describe the sound, never who it sounds like.
 */
import path from 'node:path';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { cache } from './lib.ts';

const planFile = process.argv[2];
if (!planFile) throw new Error('usage: node studio/music.ts <plan.json>');
const key = process.env.ELEVEN_LABS_KEY ?? process.env.ELEVENLABS_API_KEY;
if (!key) throw new Error('set ELEVEN_LABS_KEY');

const { name, plan } = JSON.parse(readFileSync(planFile, 'utf8'));
const dir = path.join(cache, 'music');
mkdirSync(dir, { recursive: true });
const out = path.join(dir, `${name}.mp3`);
if (existsSync(out) && !process.argv.includes('--force')) {
    console.log(`exists: ${out} (--force to regenerate; generation spends credits)`);
    process.exit(0);
}

const response = await fetch('https://api.elevenlabs.io/v1/music?output_format=mp3_44100_192', {
    method: 'POST',
    headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ composition_plan: plan, model_id: 'music_v1' }),
});
if (!response.ok) throw new Error(`Eleven Music ${response.status}: ${(await response.text()).slice(0, 800)}`);
writeFileSync(out, Buffer.from(await response.arrayBuffer()));
writeFileSync(out.replace(/\.mp3$/, '.plan.json'), JSON.stringify(plan, null, 2));
console.log(`wrote ${out}`);
