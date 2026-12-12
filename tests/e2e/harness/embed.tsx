import { createRoot } from 'react-dom/client';
import GamePlayer from '../../../src/components/GamePlayer';

/**
 * GamePlayer embedded in a normal scrolling content page, the way game sites
 * use it: article text above and below, the player in a sized box between.
 */
const TEXT = 'Article text that belongs to the page, not to the player. '.repeat(6);

function Page() {
    return (
        <main style={{ maxWidth: 720, margin: '0 auto', padding: 16 }}>
            <h1>Input test</h1>
            {Array.from({ length: 3 }, (_, i) => <p key={i} data-page-content>{TEXT}</p>)}
            <div id="player-box" style={{ position: 'relative', width: '100%', aspectRatio: '4 / 3' }}>
                <GamePlayer
                    romId="input-test"
                    romUrl={`${location.origin}/fixtures/input-test.nes`}
                    romFileName="input-test.nes"
                    system="NES"
                    title="Input test"
                    core={{ name: 'fceumm', js: `${location.origin}/cores/fceumm_libretro.js`, wasm: `${location.origin}/cores/fceumm_libretro.wasm` }}
                />
            </div>
            {Array.from({ length: 30 }, (_, i) => <p key={i} data-page-content>{TEXT}</p>)}
        </main>
    );
}

createRoot(document.getElementById('root')!).render(<Page />);
