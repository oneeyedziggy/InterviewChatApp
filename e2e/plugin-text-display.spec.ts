import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures/server';
import type { Page } from '@playwright/test';
import { startIsolatedServer } from './fixtures/server.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

declare global {
  interface Window {
    __moduleDispatches?: number;
  }
}

const registerPluginUser = async (
  page: Page,
  url: string,
  username: string,
) => {
  const password = 'Plugin-E2e-Password!927';
  await page.goto(url);
  await page.getByLabel('username:', { exact: true }).fill(username);
  await page.getByLabel('password:', { exact: true }).fill(password);
  await page.getByLabel('confirm password:', { exact: true }).fill(password);
  await page
    .getByRole('button', { name: 'Login / Create User', exact: true })
    .click();
  await expect(page.locator('#userDraftMessageInput')).toBeVisible();
};

test('Text plugin renders encrypted chat in a passive frame with trusted controls outside', async ({
  page,
  isolatedServer,
}) => {
  const username = `plugin-${randomUUID().slice(0, 8)}`;
  const password = 'Plugin-E2e-Password!927';
  const failures: string[] = [];
  page.on('pageerror', (error) => failures.push(error.message));
  await page.goto(`${isolatedServer.url}/login?server=default`);
  await page.getByLabel('username:', { exact: true }).fill(username);
  await page.getByLabel('password:', { exact: true }).fill(password);
  await page.getByLabel('confirm password:', { exact: true }).fill(password);
  await page
    .getByRole('button', { name: 'Login / Create User', exact: true })
    .click();
  const composer = page.locator('#userDraftMessageInput');
  await expect(composer).toBeVisible();
  await expect(
    page.getByRole('list', { name: 'Enabled room plugins' }),
  ).toContainText('Text');
  const toolbar = page.locator('.app-room-plugin-toolbar');
  await expect(toolbar).toContainText('Plugins:');
  await expect(toolbar).toContainText('Text');
  await expect(toolbar).toHaveCSS('overflow-x', 'auto');
  await expect(toolbar).toHaveCSS('white-space', 'nowrap');
  await expect(toolbar.getByRole('list')).toHaveCSS('flex-wrap', 'nowrap');
  await toolbar.evaluate((element) => {
    (element as HTMLElement).style.maxWidth = '90px';
  });
  expect(
    await toolbar.evaluate((element) => element.scrollWidth),
  ).toBeGreaterThan(await toolbar.evaluate((element) => element.clientWidth));
  await toolbar.evaluate((element) => {
    (element as HTMLElement).style.maxWidth = '';
  });
  await expect(page.getByLabel('First-party, verified by app')).toBeVisible();
  const frameElement = page.getByTitle('Text display plugin');
  await expect(frameElement).toHaveAttribute('sandbox', 'allow-same-origin');
  const frame = page.frameLocator('iframe[title="Text display plugin"]');
  const body = `plugin-message-${randomUUID()}`;
  await composer.fill(body);
  await composer.press('Enter');
  await expect(frame.getByText(body, { exact: true })).toBeVisible();
  await expect(frame.locator('#userDraftMessageInput')).toHaveCount(0);
  await expect(
    frame.getByRole('list', { name: 'Enabled room plugins' }),
  ).toHaveCount(0);
  await expect(frame.locator('script')).toHaveCount(0);
  expect(failures).toEqual([]);
});

test('Tile World is opt-in per participant and shares encrypted deterministic state', async ({
  browser,
}, testInfo) => {
  const isolatedServer = await startIsolatedServer();
  const aliceContext = await browser.newContext();
  const bobContext = await browser.newContext();
  const alice = await aliceContext.newPage();
  const bob = await bobContext.newPage();
  const diagnostics = { socketEvents: 0, verificationWarnings: 0 };
  for (const page of [alice, bob]) {
    page.on('websocket', (socket) =>
      socket.on('framereceived', ({ payload }) => {
        try {
          if (JSON.parse(payload.toString()).event === 'serverModuleEvent')
            diagnostics.socketEvents++;
        } catch {}
      }),
    );
    page.on('console', (message) => {
      if (/serverModuleEvent|SERVER_MODULE_EVENT/.test(message.text()))
        diagnostics.verificationWarnings++;
    });

    await page.addInitScript(() => {
      window.__moduleDispatches = 0;
      window.addEventListener('chat-module-event', () => {
        window.__moduleDispatches = (window.__moduleDispatches ?? 0) + 1;
      });
    });
  }
  try {
    const aliceName = `game-alice-${randomUUID().slice(0, 6)}`;
    const bobName = `game-bob-${randomUUID().slice(0, 6)}`;
    await registerPluginUser(
      alice,
      `${isolatedServer.url}/login?server=default`,
      aliceName,
    );
    await alice
      .getByRole('button', { name: 'Create invite', exact: true })
      .click();
    const invite = await alice
      .getByLabel('Invite URL', { exact: true })
      .inputValue();
    await alice
      .getByRole('dialog', { name: 'Invite link' })
      .getByRole('button', { name: 'Close', exact: true })
      .click();
    await registerPluginUser(bob, invite, bobName);
    await expect(
      alice.getByRole('button', {
        name: `Actions for ${bobName}`,
        exact: true,
      }),
    ).toBeVisible();
    const room = `game-${randomUUID().slice(0, 6)}`;
    await alice
      .getByRole('button', { name: 'Create room in Rooms', exact: true })
      .click();
    await alice
      .getByRole('dialog', { name: 'Create room' })
      .getByLabel('Room name')
      .fill(room);
    await alice.getByRole('radio', { name: 'Tile World', exact: true }).check();
    await alice
      .getByRole('button', { name: 'Create room', exact: true })
      .click();
    const chooseRoom = async (page: Page) => {
      const button = page
        .getByRole('complementary', { name: 'Rooms panel', exact: true })
        .getByRole('button', {
          name: new RegExp(`^#?${room}(?: \\(\\d+\\))?$`),
        });
      await expect(button).toBeVisible();
      await button.click();
    };
    await chooseRoom(alice);
    await chooseRoom(bob);
    await expect(alice.getByTitle('Tile World display plugin')).toHaveCount(0);
    await expect(bob.getByTitle('Tile World display plugin')).toHaveCount(0);
    const enableGame = async (page: Page) => {
      await expect(
        page.getByRole('list', { name: 'Enabled room plugins' }),
      ).toContainText('Tile World (consent required)');
      await page
        .getByRole('button', { name: 'Review room display', exact: true })
        .click();
      const modal = page.getByRole('dialog', {
        name: 'Room plugins',
        exact: true,
      });
      for (const theme of ['light', 'dark']) {
        await page.evaluate(
          (value) => document.documentElement.setAttribute('data-theme', value),
          theme,
        );
        const review = modal
          .getByRole('button', { name: 'Review and enable', exact: true })
          .first();
        await expect(review).toHaveCSS('background-color', 'rgb(0, 76, 168)');
        await expect(review).toHaveCSS('color', 'rgb(255, 255, 255)');
        await expect(review).toHaveCSS('border-top-width', '1px');
      }
      await page.evaluate(() =>
        document.documentElement.removeAttribute('data-theme'),
      );
      await modal
        .getByRole('button', { name: 'Review and enable', exact: true })
        .first()
        .click();
      const approval = page.getByRole('dialog', {
        name: 'Enable Tile World',
        exact: true,
      });
      await expect(
        approval.getByText('Publisher:', { exact: true }),
      ).toBeVisible();
      await expect(
        approval.getByText('Plugin ID:', { exact: true }),
      ).toBeVisible();
      await expect(
        approval.getByText('Release digest:', { exact: true }),
      ).toBeVisible();
      await expect(
        approval.getByText('Verification:', { exact: true }),
      ).toBeVisible();
      await expect(
        approval.getByText('Requested permissions:', { exact: true }),
      ).toBeVisible();
      for (const theme of ['light', 'dark']) {
        await page.evaluate(
          (value) => document.documentElement.setAttribute('data-theme', value),
          theme,
        );
        for (const name of ['Cancel', 'Enable in this room']) {
          const button = approval.getByRole('button', { name, exact: true });
          await expect(button).toHaveCSS('border-top-width', '1px');
          await expect(button).toHaveCSS('padding-top', '8px');
          await expect(button).not.toHaveCSS(
            'background-color',
            'rgba(0, 0, 0, 0)',
          );
        }
      }
      await page.evaluate(() =>
        document.documentElement.removeAttribute('data-theme'),
      );
      await page
        .getByRole('button', { name: 'Enable in this room', exact: true })
        .click();
      await page
        .getByRole('button', { name: 'Close dialog', exact: true })
        .click();
      await expect(page.getByTitle('Tile World display plugin')).toBeVisible();
    };
    await enableGame(alice);
    await expect(
      alice
        .frameLocator('iframe[title="Tile World display plugin"]')
        .getByText(/Move: arrow keys or WASD/),
    ).toBeVisible();
    await alice.evaluate(() =>
      document.documentElement.setAttribute('data-theme', 'dark'),
    );
    await expect(
      alice
        .frameLocator('iframe[title="Tile World display plugin"]')
        .locator('html'),
    ).toHaveAttribute('data-theme', 'dark');
    await alice.evaluate(() =>
      document.documentElement.removeAttribute('data-theme'),
    );
    await expect(bob.getByTitle('Tile World display plugin')).toHaveCount(0);
    await enableGame(bob);
    const game = (page: Page) =>
      page.frameLocator('iframe[title="Tile World display plugin"]');
    await expect
      .poll(async () => ({
        players:
          (await game(alice).locator('body').innerText()).match(
            /\d+ players/,
          )?.[0] || 'none',
        socketEvents: diagnostics.socketEvents,
        hostDispatches: await alice.evaluate(
          () => window.__moduleDispatches ?? -1,
        ),
        verificationWarnings: diagnostics.verificationWarnings,
      }))
      .toMatchObject({ players: '2 players' });
    await expect(game(bob).getByText(/2 players/)).toBeVisible();
    const playerColors = async (page: Page) =>
      game(page)
        .locator('[aria-hidden="true"][style*="background-color"]')
        .evaluateAll((nodes) =>
          nodes
            .slice(-2)
            .map((node) => (node as HTMLElement).style.backgroundColor),
        );
    const aliceColors = await playerColors(alice);
    const bobColors = await playerColors(bob);
    expect(aliceColors[0]).toBe(bobColors[1]);
    expect(aliceColors[1]).toBe(bobColors[0]);
    const terrain = async (page: Page) =>
      game(page)
        .locator('[aria-hidden="true"][style*="background-color"]')
        .evaluateAll((nodes) =>
          nodes
            .slice(0, 625)
            .map((node) => (node as HTMLElement).style.backgroundColor),
        );
    expect(await terrain(alice)).toEqual(await terrain(bob));
    const position = (page: Page) =>
      game(page).getByText(/^Tile World · -?\d+, -?\d+ · World/);
    const initialPosition = await position(alice).innerText();
    await game(alice).locator('#plugin-root').focus();
    let movedPosition = initialPosition;
    for (const direction of [
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
    ]) {
      await alice.keyboard.press(direction);
      await alice.waitForTimeout(500);
      movedPosition = await position(alice).innerText();
      if (movedPosition !== initialPosition) break;
    }
    expect(movedPosition).not.toBe(initialPosition);
    await expect
      .poll(() =>
        alice.evaluate(() =>
          Object.keys(localStorage).some((key) =>
            key.startsWith('tile_world_position:v1:'),
          ),
        ),
      )
      .toBe(true);
    await alice.reload();
    await expect(alice.locator('#userDraftMessageInput')).toBeVisible();
    await chooseRoom(alice);
    await expect(position(alice)).toHaveText(movedPosition);
    const coordinates = (text: string) => {
      const match = /Tile World · (-?\d+), (-?\d+)/.exec(text);
      if (!match) throw new Error('Tile World position unavailable');
      return { x: Number(match[1]), y: Number(match[2]) };
    };
    const alicePosition = coordinates(movedPosition);
    const bobPosition = coordinates(await position(bob).innerText());
    await expect
      .poll(() =>
        game(bob)
          .locator('[aria-hidden="true"][style*="background-color"]')
          .evaluateAll((nodes) => {
            const cells = nodes as HTMLElement[];
            const self = cells.at(-2);
            const other = cells.at(-1);
            if (!self || !other || cells.length < 627) return null;
            const size = parseInt(cells[0].style.width, 10);
            return {
              x:
                (parseInt(other.style.left, 10) -
                  parseInt(self.style.left, 10)) /
                size,
              y:
                (parseInt(other.style.top, 10) - parseInt(self.style.top, 10)) /
                size,
            };
          }),
      )
      .toEqual({
        x: alicePosition.x - bobPosition.x,
        y: alicePosition.y - bobPosition.y,
      });
    const requests: string[] = [];
    alice.on('request', (request) => {
      if (
        request.method() === 'POST' &&
        request.url().includes('/api/modules/events')
      )
        requests.push(request.postData() || '');
    });
    await game(alice)
      .getByRole('button', { name: 'Pick up', exact: true })
      .click();
    await expect.poll(() => requests.length).toBeGreaterThan(0);
    for (const raw of requests) {
      const payload = JSON.parse(JSON.parse(raw).auth.payload);
      expect(typeof payload.ciphertext).toBe('string');
      expect(payload.payload).toBeUndefined();
      expect(payload.senderUserId).toBeUndefined();
    }
    const beforeRepeat = requests.length;
    await game(alice).locator('#plugin-root').focus();
    for (let index = 0; index < 120; index++) await alice.keyboard.down('g');
    await alice.keyboard.up('g');
    for (const direction of ['ArrowRight', 'ArrowLeft']) {
      for (let index = 0; index < 40; index++)
        await alice.keyboard.down(direction);
      await alice.keyboard.up(direction);
    }
    for (let index = 0; index < 60; index++) {
      const direction = index % 2 ? 'ArrowLeft' : 'ArrowRight';
      await alice.keyboard.down(direction);
      await alice.keyboard.up(direction);
    }
    await alice.waitForTimeout(3000);
    await expect(alice.getByRole('alert')).toHaveCount(0);
    await expect(alice.getByTitle('Tile World display plugin')).toBeVisible();
    await expect.poll(() => requests.length).toBeGreaterThan(beforeRepeat);
    const afterRepeat = requests.length;
    await game(alice)
      .getByRole('button', { name: 'Pick up', exact: true })
      .click();
    await expect.poll(() => requests.length).toBeGreaterThan(afterRepeat);
    const oldFrame = await alice
      .getByTitle('Tile World display plugin')
      .elementHandle();
    await alice
      .getByRole('complementary', { name: 'Rooms panel', exact: true })
      .getByRole('button', { name: /^#?general(?: \(\d+\))?$/ })
      .click();
    await expect(alice.getByTitle('Tile World display plugin')).toHaveCount(0);
    expect(await oldFrame!.evaluate((element) => element.isConnected)).toBe(
      false,
    );
  } finally {
    await writeFile(
      testInfo.outputPath('module-counters.json'),
      JSON.stringify({
        ...diagnostics,
        aliceHost: await alice
          .evaluate(() => window.__moduleDispatches ?? -1)
          .catch(() => -1),
        bobHost: await bob
          .evaluate(() => window.__moduleDispatches ?? -1)
          .catch(() => -1),
      }),
    );
    await aliceContext.close();
    await bobContext.close();
    await isolatedServer.stop();
  }
});

test('a legacy Tile World room can opt into the updated display without changing its event protocol', async ({
  page,
  isolatedServer,
}) => {
  const bundledReleases: {
    manifest: { id: string; artifactDigest: string };
    artifactBase64: string;
  }[] = JSON.parse(
    await readFile(
      resolve(process.cwd(), 'src', 'modules', 'bundled-releases.json'),
      'utf8',
    ),
  );
  const legacyDigest =
    'df3ac9dfc5637ac323d288a2ef148331eac8020591987ab9d0f31b8a64be03c8';
  const current = bundledReleases.find(
    (release) => release.manifest.id === 'chat-game@1',
  )!;
  const legacy = bundledReleases.find(
    (release) =>
      release.manifest.id === 'chat-game@1' &&
      release.manifest.artifactDigest === legacyDigest,
  )!;
  const currentJSON = JSON.stringify(current);
  const legacyJSON = JSON.stringify(legacy);
  let swapped = false;
  await page.route('**/*.js', async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    if (!source.includes(currentJSON) || !source.includes(legacyJSON)) {
      await route.fulfill({ response });
      return;
    }
    swapped = true;
    const marker = '__LEGACY_GAME_RELEASE_TEST_MARKER__';
    await route.fulfill({
      response,
      body: source
        .replace(currentJSON, marker)
        .replace(legacyJSON, currentJSON)
        .replace(marker, legacyJSON),
    });
  });
  await registerPluginUser(
    page,
    `${isolatedServer.url}/login?server=default`,
    `legacy-${randomUUID().slice(0, 6)}`,
  );
  const room = `legacy-game-${randomUUID().slice(0, 6)}`;
  await page.getByRole('button', { name: 'Create room in Rooms' }).click();
  await page
    .getByRole('dialog', { name: 'Create room' })
    .getByLabel('Room name')
    .fill(room);
  await page.getByRole('radio', { name: 'Tile World', exact: true }).check();
  await page.getByRole('button', { name: 'Create room', exact: true }).click();
  const chooseRoom = () =>
    page
      .getByRole('complementary', { name: 'Rooms panel' })
      .getByRole('button', { name: new RegExp(`^#?${room}(?: \\(\\d+\\))?$`) })
      .click();
  await chooseRoom();
  expect(swapped).toBe(true);
  await page.getByRole('button', { name: 'Review room display' }).click();
  await page
    .getByRole('button', { name: 'Review and enable', exact: true })
    .first()
    .click();
  await expect(
    page.getByRole('dialog', { name: 'Enable Tile World' }),
  ).toContainText(legacyDigest);
  await page.getByRole('button', { name: 'Enable in this room' }).click();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  const game = () =>
    page.frameLocator('iframe[title="Tile World display plugin"]');
  const position = () => game().getByText(/^Tile World · -?\d+, -?\d+ · World/);
  await expect(position()).toBeVisible();
  const start = await position().innerText();
  await game().locator('#plugin-root').focus();
  let moved = start;
  for (const direction of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
    await page.keyboard.press(direction);
    await page.waitForTimeout(500);
    moved = await position().innerText();
    if (moved !== start) break;
  }
  expect(moved).not.toBe(start);
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(localStorage).some((key) =>
          key.startsWith('tile_world_position:v1:'),
        ),
      ),
    )
    .toBe(true);
  const firstSend = page.waitForResponse(
    (response) =>
      response.url().includes('/api/modules/events') &&
      response.request().method() === 'POST',
  );
  await game().getByRole('button', { name: 'Pick up' }).click();
  expect((await firstSend).ok()).toBe(true);
  await page.unroute('**/*.js');
  await page.route('**/*.js', (route) => route.continue());
  await page.reload();
  await expect(page.locator('#userDraftMessageInput')).toBeVisible();
  await chooseRoom();
  await expect(
    page.getByRole('button', { name: 'Review Tile World update' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Review Tile World update' }).click();
  await page.getByRole('button', { name: 'Review updated Tile World' }).click();
  const approval = page.getByRole('dialog', { name: 'Enable Tile World' });
  await expect(approval).toContainText(current.manifest.artifactDigest);
  await expect(approval).toContainText(/legacy room protocol/i);
  await approval.getByRole('button', { name: 'Enable in this room' }).click();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await expect(position()).toHaveText(moved);
  const sent = page.waitForResponse(
    (response) =>
      response.url().includes('/api/modules/events') &&
      response.request().method() === 'POST',
  );
  await game().getByRole('button', { name: 'Pick up' }).click();
  const response = await sent;
  expect(response.ok()).toBe(true);
  const payload = JSON.parse(
    JSON.parse(response.request().postData()!).auth.payload,
  );
  expect(payload.digest).toBe(legacyDigest);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
