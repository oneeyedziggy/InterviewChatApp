import { test as base, expect } from '@playwright/test';
import { startIsolatedServer } from './server.mjs';

type IsolatedServer = Awaited<ReturnType<typeof startIsolatedServer>>;

export const test = base.extend<{ isolatedServer: IsolatedServer }, { mls: boolean }>({
  // MLS-only: specs that exercise MLS opt in with test.use({ mls: true }).
  mls: [false, { option: true, scope: 'worker' }],
  isolatedServer: [
    async ({ mls }, run, testInfo) => {
      const server = await startIsolatedServer({ mls });
      console.log(`Isolated test ${testInfo.title}: ${server.url}`);
      try {
        await run(server);
      } finally {
        await server.stop();
      }
    },
    { timeout: 180_000 },
  ],
});

export { expect };
