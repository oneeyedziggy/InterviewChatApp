import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import typescript from 'typescript';

const directory = path.dirname(fileURLToPath(import.meta.url));
const compile = async (file) =>
  typescript.transpileModule(await readFile(file, 'utf8'), {
    compilerOptions: {
      module: typescript.ModuleKind.ES2022,
      target: typescript.ScriptTarget.ES2022,
    },
  }).outputText;

const scripts = {
  '/src/utils/mls/owner.js': await compile(path.join(directory, 'owner.ts')),
  '/src/utils/mls/manifestClient': await compile(path.join(directory, 'manifestClient.ts')),
  '/src/utils/mls/deviceManifest': await compile(path.join(directory, 'deviceManifest.ts')),
  '/src/utils/mls/trustState': await compile(path.join(directory, 'trustState.ts')),
  '/src/utils/mls/errors': await compile(path.join(directory, 'errors.ts')),
  '/src/constants': await compile(path.join(directory, '..', '..', 'constants', 'index.ts')),
  '/src/utils/crypto/sha256': await compile(
    path.join(directory, '..', 'crypto', 'sha256.ts'),
  ),
};

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext();
  await context.route('http://localhost/**', async (route) => {
    const requestPath = new URL(route.request().url()).pathname;
    if (requestPath === '/') {
      await route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
    } else if (Object.hasOwn(scripts, requestPath)) {
      await route.fulfill({
        contentType: 'text/javascript',
        body: scripts[requestPath],
      });
    } else {
      await route.fulfill({ status: 404, body: 'Not found' });
    }
  });

  const first = await context.newPage();
  const second = await context.newPage();
  await Promise.all([first.goto('http://localhost/'), second.goto('http://localhost/')]);
  await first.evaluate(async () => {
    const { tryRunAsMlsOwner } = await import('/src/utils/mls/owner.js');
    window.ownerStarted = false;
    window.ownerRun = tryRunAsMlsOwner(
      { serverAudience: 'server', userId: 'user', deviceId: 'device' },
      async () => {
        window.ownerStarted = true;
        await new Promise(() => {});
      },
    );
  });
  await first.waitForFunction(() => window.ownerStarted);
  const whileHeld = await second.evaluate(async () => {
    const { tryRunAsMlsOwner } = await import('/src/utils/mls/owner.js');
    return tryRunAsMlsOwner(
      { serverAudience: 'server', userId: 'user', deviceId: 'device' },
      async () => 'should not run',
    );
  });
  assert.deepEqual(whileHeld, { acquired: false });

  await first.close();
  await second.waitForFunction(async () => {
    const { tryRunAsMlsOwner } = await import('/src/utils/mls/owner.js');
    const result = await tryRunAsMlsOwner(
      { serverAudience: 'server', userId: 'user', deviceId: 'device' },
      async () => 'takeover',
    );
    return result.acquired && result.value === 'takeover';
  });

  const manifestOwner = await context.newPage();
  await manifestOwner.goto('http://localhost/');
  await manifestOwner.evaluate(async () => {
    const { syncManifests } = await import('/src/utils/mls/manifestClient');
    window.manifestRequestStarted = false;
    window.manifestRun = syncManifests({
      serverAudience: 'manifest-test',
      userIds: ['alice'],
      getIdentity: async () => ({ publicKey: 'key', fingerprint: 'A'.repeat(40) }),
      request: async () => {
        window.manifestRequestStarted = true;
        await new Promise(() => {});
      },
    }).then((statuses) => { window.manifestStatus = Array.from(statuses); })
      .catch((error) => { window.manifestError = String(error); });
  });
  await manifestOwner.waitForFunction(() => window.manifestRequestStarted || window.manifestError);
  assert.equal(await manifestOwner.evaluate(() => window.manifestError), undefined);
  await second.evaluate(async () => {
    const { syncManifests } = await import('/src/utils/mls/manifestClient');
    window.manifestRequestStarted = false;
    window.manifestRun = syncManifests({
      serverAudience: 'manifest-test',
      userIds: ['alice'],
      getIdentity: async () => ({ publicKey: 'key', fingerprint: 'A'.repeat(40) }),
      request: async (event) => {
        window.manifestRequestStarted = true;
        return {
          outcome: { success: true },
          result: { action: event, success: true, manifests: { alice: [] } },
        };
      },
    }).then((statuses) => { window.manifestStatus = statuses.get('alice').status; });
  });
  await second.waitForFunction(async () => {
    const { pending } = await navigator.locks.query();
    return pending.some((lock) => lock.name.startsWith('mls-manifests:v1:'));
  });
  assert.equal(await second.evaluate(() => window.manifestRequestStarted), false);
  await manifestOwner.close();
  await second.waitForFunction(() => window.manifestStatus === 'no-manifest');
  console.log('MLS browser lock contention and tab-close takeover checks passed');
} finally {
  await browser.close();
}
