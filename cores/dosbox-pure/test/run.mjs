// Drives the test page in headless Chromium.
//   node run.mjs <game> [build=single] [seconds=20] [port=8080] [extra query, e.g. perf=detailed]
//   node run.mjs --interact [build=single] [port=8080]
// --interact runs a Freedoom keyboard + save state round trip:
//   title -> Enter (menu opens) -> saveState -> Escape (menu closes) -> loadState (menu back)
// Screenshots and the full console log go to $SHOTS (default ./shots).
// Set CHROMIUM_PATH to use a specific Chromium binary.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const interact = argv[0] === '--interact';
const [game, build = 'single', secs = '20', port = '8080', extra = ''] = interact
    ? ['freedoom', argv[1], '0', argv[2]]
    : argv;
const outDir = process.env.SHOTS || path.join(here, 'shots');
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
        '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 660, height: 540 } });
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
const tag = `${build}-${interact ? 'interact' : game}`;
const shot = (name) => page.screenshot({ path: path.join(outDir, `${tag}-${name}.png`), timeout: 10000 });
// Hold keys briefly: the core polls input once per frame, so an instant press can be missed
const tap = async (key) => { await page.keyboard.down(key); await page.waitForTimeout(250); await page.keyboard.up(key); };

try {
    await page.goto(`http://localhost:${port}/index.html?game=${game}&build=${build}&${extra}`);
    await page.waitForFunction(() => /^(running|error)/.test(window.__status || ''), null, { timeout: 60000 });
    if (interact) {
        await page.waitForTimeout(15000);
        await shot('1-title');
        await page.mouse.click(320, 240); // focus the canvas (Nostalgist listens on it)
        await tap('Enter');
        await page.waitForTimeout(3000);
        await shot('2-menu');
        const t0 = Date.now();
        const size = await page.evaluate(async () => {
            const { state } = await window.nostalgist.saveState();
            window.__savedState = state;
            return state.size;
        });
        console.log(`saveState: ${size} bytes in ${Date.now() - t0}ms`);
        await tap('Escape');
        await page.waitForTimeout(3000);
        await shot('3-after-escape');
        const t1 = Date.now();
        await page.evaluate(() => window.nostalgist.loadState(window.__savedState));
        console.log(`loadState in ${Date.now() - t1}ms`);
        await page.waitForTimeout(3000);
        await shot('4-after-load');
    } else {
        for (let t = 5; t <= Number(secs); t += 5) {
            await page.waitForTimeout(5000);
            await shot(`${String(t).padStart(3, '0')}s`);
        }
    }
    console.log(JSON.stringify(await page.evaluate(() => ({ ...window.__info, status: window.__status })), null, 2));
} catch (err) {
    console.log('HARNESS ERROR:', err.message.split('\n')[0]);
}

const cycles = [...logs.join('\n').matchAll(/Cycles: (\d+)/g)].map((m) => Number(m[1])).sort((a, b) => a - b);
if (cycles.length) console.log(`perf: ${cycles.length} samples, median ${cycles[cycles.length >> 1]} cycles`);
console.log(logs.filter((l) => /\[(error|pageerror)\]/.test(l) && !/libretro INFO|\[INFO\]/.test(l)).slice(0, 30).join('\n'));
fs.writeFileSync(path.join(outDir, `${tag}.log`), logs.join('\n'));
await browser.close();
