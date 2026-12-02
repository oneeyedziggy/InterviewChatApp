import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { readKey } from 'openpgp';
import type { BrowserContext, Page } from '@playwright/test';
import { test, expect } from './fixtures/server';

const root = fileURLToPath(new URL('../', import.meta.url));
const password = 'E2e-Only-Password!724';
type Frame = { event: string; payload?: { auth?: { payload?: string } } };
type Participant = { context: BrowserContext; page: Page; frames: Frame[] };
type Client = typeof import('./fixtures/mlsBrowserClient');

test.use({ mls: true });
async function call<K extends keyof Client>(
  page: Page,
  method: K,
  ...args: Parameters<Client[K]>
): Promise<Awaited<ReturnType<Client[K]>>> {
  return page.evaluate(async ({ method, args }) => {
    const url = '/__mls-test-client.js';
    const client = await import(url);
    return client[method](...args);
  }, { method, args });
}

async function register(page: Page, url: string, username: string) {
  await page.goto(url);
  await page.getByLabel('username:', { exact: true }).fill(username);
  await page.getByLabel('password:', { exact: true }).fill(password);
  await page.getByLabel('confirm password:', { exact: true }).fill(password);
  const pending = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/login' &&
    response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Login / Create User', exact: true }).click();
  const response = await pending;
  const request = response.request().postDataJSON();
  const result = await response.json();
  expect(response.ok()).toBe(true);
  expect(result.userId).toBeTruthy();
  await page.getByRole('button', { name: `Actions for ${username}`, exact: true }).waitFor();
  await page.waitForFunction(() =>
    (window as Window & { __socket?: { connected: boolean } }).__socket?.connected,
  );
  return { id: result.userId as string, publicKey: request.publicKey as string };
}

test('MLS DM invitation and offline catch-up use the real signed Go service', async ({
  browser,
  isolatedServer,
}) => {
  const bundled = await build({
    entryPoints: [path.join(root, 'e2e', 'fixtures', 'mlsBrowserClient.ts')],
    tsconfig: path.join(root, 'tsconfig.json'),
    define: { 'process.env.NEXT_PUBLIC_BASE_PATH': '""' },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    write: false,
  });
  const contexts: BrowserContext[] = [];
  const pageErrors: string[] = [];
  const createParticipant = async (): Promise<Participant> => {
    const context = await browser.newContext({ serviceWorkers: 'allow' });
    contexts.push(context);
    await context.route('**/__mls-test-client.js', (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: bundled.outputFiles[0].text,
      }),
    );
    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const frames: Frame[] = [];
    page.on('websocket', (socket) => {
      socket.on('framesent', ({ payload }) => {
        try {
          frames.push(JSON.parse(payload.toString()) as Frame);
        } catch {
          pageErrors.push('Invalid client WebSocket frame');
        }
      });
    });
    return { context, page, frames };
  };
  try {
    const alice = await createParticipant();
    const bob = await createParticipant();
    const suffix = randomUUID().slice(0, 8);
    const aliceName = `Alice${suffix}`;
    const bobName = `Bob${suffix}`;
    const aliceAccount = await register(
      alice.page, `${isolatedServer.url}/login/?server=default`, aliceName,
    );
    await alice.page.getByRole('button', { name: 'Create invite', exact: true }).click();
    const invite = await alice.page.getByLabel('Invite URL', { exact: true }).inputValue();
    await alice.page.getByRole('dialog', { name: 'Invite link' })
      .getByRole('button', { name: 'Close', exact: true }).click();
    const bobAccount = await register(bob.page, invite, bobName);
    for (const [participant, peer] of [[alice, bobName], [bob, aliceName]] as const) {
      await participant.page.getByRole('button', { name: `Actions for ${peer}`, exact: true }).click();
      await participant.page.getByRole('button', { name: 'Message', exact: true }).click();
      await participant.page.locator('#userDraftMessageInput').waitFor();
    }

    await alice.page.locator('#userDraftMessageInput').fill('isolated setup');
    await alice.page.locator('#userDraftMessageInput').press('Enter');
    await expect.poll(() =>
      alice.frames.find((frame) => frame.event === 'clientMessage')?.payload?.auth?.payload,
    ).toBeTruthy();
    const frame = alice.frames.find((item) => item.event === 'clientMessage');
    const signedPayload = frame?.payload?.auth?.payload;
    if (!signedPayload) throw new Error('DM creation was not observed');
    const roomId: string = JSON.parse(signedPayload).roomId;
    const participants: [string, string] = [aliceAccount.id, bobAccount.id].sort() as [string, string];
    expect(roomId).toBe(`@dmid:${participants.join('|')}`);
    const publicKeys = {
      [aliceAccount.id]: aliceAccount.publicKey,
      [bobAccount.id]: bobAccount.publicKey,
    };
    const aliceDevice = await call(alice.page, 'initialize', roomId, participants, publicKeys);
    const bobDevice = await call(bob.page, 'initialize', roomId, participants, publicKeys);
    expect(aliceDevice.serverAudience).toBe(bobDevice.serverAudience);
    if (!aliceDevice.previousDeviceId) throw new Error('The original browser device was not initialized');
    await expect.poll(() => alice.frames.some((item) => {
      if (item.event !== 'clientMlsUploadKeyPackages' || !item.payload?.auth?.payload) return false;
      return JSON.parse(item.payload.auth.payload).deviceId === aliceDevice.previousDeviceId;
    })).toBe(true);
    const group = await call(alice.page, 'createGroup');
    expect(group.status).toBe('registered');
    await call(alice.page, 'invite', bobAccount.id);
    expect((await call(bob.page, 'acceptWelcome')).groupId).toBe(group.groupId);

    await bob.context.setOffline(true);
    await call(alice.page, 'invite', aliceAccount.id);
    await call(alice.page, 'send', 'MLS offline delivery');
    await bob.context.setOffline(false);
    await bob.page.waitForFunction(() =>
      (window as Window & { __socket?: { connected: boolean } }).__socket?.connected,
    );
    await expect(call(
      bob.page, 'sync', aliceAccount.id, 'unexpected-device',
    )).rejects.toThrow('The MLS DM commit violates the membership policy.');
    const history = await call(bob.page, 'sync', aliceAccount.id, aliceDevice.previousDeviceId);
    const received = history.messages.find((message) => message.body === 'MLS offline delivery');
    expect(received?.userId).toBe(aliceAccount.id);
    expect(received?.security?.identityFingerprint).toBe(
      (await readKey({ armoredKey: aliceAccount.publicKey })).getFingerprint().toUpperCase(),
    );
    expect(history.gaps).toEqual([]);
    const sent = alice.frames.find((frame) => frame.event === 'clientMlsSend');
    expect(sent?.payload?.auth?.payload).toBeTruthy();
    expect(JSON.stringify(sent)).not.toContain('MLS offline delivery');
    await call(bob.page, 'send', 'MLS reply after reconnect');
    const aliceHistory = await call(alice.page, 'sync');
    expect(aliceHistory.messages.find((message) =>
      message.body === 'MLS reply after reconnect',
    )?.userId).toBe(bobAccount.id);

    const attemptsBeforeOffline = alice.frames.filter((frame) =>
      frame.event === 'clientMlsSend',
    ).length;
    const offlineAttempt = call(alice.page, 'sendWhenOffline', 'Retry manually');
    await alice.page.waitForFunction(() =>
      document.documentElement.dataset.mlsTestOwnerReady === 'true',
    );
    await alice.context.setOffline(true);
    const failure = await offlineAttempt;
    expect(failure.error).toContain('offline');
    expect(failure.after).toBe(failure.before);
    expect(alice.frames.filter((frame) =>
      frame.event === 'clientMlsSend',
    )).toHaveLength(attemptsBeforeOffline);
    await alice.context.setOffline(false);
    await alice.page.waitForFunction(() =>
      (window as Window & { __socket?: { connected: boolean } }).__socket?.connected,
    );
    await call(alice.page, 'send', 'Retry manually');
    expect((await call(bob.page, 'sync')).messages.some((message) =>
      message.body === 'Retry manually',
    )).toBe(true);
    const timeline = await call(alice.page, 'timeline', group.groupId);
    const renderedMessages = timeline.items.flatMap((item) =>
      item.kind === 'received' || item.kind === 'outgoing' ? [item.message] : [],
    );
    expect(renderedMessages.map((message) => message.body)).toEqual([
      'MLS offline delivery', 'MLS reply after reconnect', 'Retry manually',
    ]);
    expect(timeline.security[0]?.senderUserId).toBe(bobAccount.id);
    expect(JSON.stringify(timeline.security)).not.toContain('MLS reply after reconnect');

    await call(alice.page, 'sync');
    const additionalAlice = await call(alice.page, 'initialize', roomId, participants, publicKeys);
    await call(alice.page, 'initialize', roomId, participants, publicKeys, aliceDevice.deviceId);
    await call(alice.page, 'invite', aliceAccount.id);
    await call(bob.page, 'sync', aliceAccount.id, additionalAlice.deviceId);
    await call(alice.page, 'initialize', roomId, participants, publicKeys, additionalAlice.deviceId);
    expect((await call(alice.page, 'acceptWelcome')).groupId).toBe(group.groupId);
    expect((await call(alice.page, 'sync')).messages).toEqual([]);
    await call(alice.page, 'send', 'MLS from another device');
    const bobMultiDeviceHistory = await call(bob.page, 'sync');
    expect(bobMultiDeviceHistory.messages.find((message) =>
      message.body === 'MLS from another device',
    )).toMatchObject({ userId: aliceAccount.id, deviceId: additionalAlice.deviceId });
    await call(alice.page, 'initialize', roomId, participants, publicKeys, aliceDevice.deviceId);
    expect((await call(alice.page, 'sync')).messages.find((message) =>
      message.body === 'MLS from another device',
    )?.deviceId).toBe(additionalAlice.deviceId);

    if (!bobDevice.previousDeviceId) throw new Error('The original browser device was not initialized');
    await bob.page.evaluate(({ serverAudience, userId, deviceId }) => {
      localStorage.setItem(
        `mls-device-id-v1:${JSON.stringify([serverAudience, userId])}`,
        deviceId,
      );
    }, {
      serverAudience: bobDevice.serverAudience,
      userId: bobDevice.userId,
      deviceId: bobDevice.previousDeviceId,
    });
    await bob.page.reload();
    await bob.page.getByRole('button', { name: `Actions for ${bobName}`, exact: true }).waitFor();
    await bob.page.waitForFunction(async ({ serverAudience, userId, deviceId }) => {
      const bytes = new TextEncoder().encode(JSON.stringify([serverAudience, userId, deviceId]));
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      const name = `mls-owner:v1:${Array.from(hash, (byte) =>
        byte.toString(16).padStart(2, '0')).join('')}`;
      const locks = await navigator.locks.query();
      return locks.held?.some((lock) => lock.name === name);
    }, {
      serverAudience: bobDevice.serverAudience,
      userId: bobDevice.userId,
      deviceId: bobDevice.previousDeviceId,
    });
    const restoredDevice = await call(
      bob.page, 'initialize', roomId, participants, publicKeys, bobDevice.deviceId,
    );
    expect(restoredDevice.deviceId).toBe(bobDevice.deviceId);
    const restoredHistory = await call(bob.page, 'sync');
    expect(restoredHistory.messages.some((message) =>
      message.body === 'MLS offline delivery' && !!message.security,
    )).toBe(true);
    expect(restoredHistory.messages.some((message) =>
      message.body === 'Retry manually',
    )).toBe(true);
    await call(alice.page, 'send', 'MLS after reload');
    expect((await call(bob.page, 'sync')).messages.some((message) =>
      message.body === 'MLS after reload',
    )).toBe(true);
    const attemptsBeforeRevocation = alice.frames.filter((item) =>
      item.event === 'clientMlsSend',
    ).length;
    const blocked = await call(alice.page, 'checkRevokedSend', bobAccount.id, bobDevice.deviceId);
    expect(blocked.sendError).toContain('not trusted');
    expect(blocked.retryError).toContain('not trusted');
    expect(alice.frames.filter((item) => item.event === 'clientMlsSend')).toHaveLength(
      attemptsBeforeRevocation + 1,
    );
    expect((await call(bob.page, 'sync')).messages.some((message) =>
      message.body === 'revoked retry',
    )).toBe(true);
    expect(pageErrors).toEqual([]);
  } finally {
    for (const context of contexts) await context.close();
  }
});
