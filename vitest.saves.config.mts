import { defineConfig } from 'vitest/config';

// End-to-end in-game save data suite: real browsers and the real fceumm core playing a
// test cartridge with battery RAM. Needs network for the first core download, so it runs
// separately from `npm test` — see `npm run test:e2e:saves`.
export default defineConfig({
    test: {
        include: ['tests/e2e-saves/**/*.e2e.ts'],
        globalSetup: ['tests/e2e-saves/setup.ts'],
        environment: 'node',
        testTimeout: 120_000,
        hookTimeout: 180_000,
        fileParallelism: false,
    },
});
