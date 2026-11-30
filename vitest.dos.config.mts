import { defineConfig } from 'vitest/config';

// End-to-end MS-DOS suite: real browsers and the real DOSBox Pure web core.
// Needs the core built first (cores/dosbox-pure/build.sh, or KOIN_DOS_CORE_DIR);
// skipped without it. Runs separately from `npm test` — see `npm run test:e2e:dos`.
export default defineConfig({
    test: {
        include: ['tests/e2e-dos/**/*.e2e.ts'],
        globalSetup: ['tests/e2e-dos/setup.ts'],
        environment: 'node',
        testTimeout: 120_000,
        hookTimeout: 180_000,
        fileParallelism: false,
    },
});
