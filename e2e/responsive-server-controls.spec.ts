import type { Locator, Page, TestInfo } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';
import { test, expect } from './fixtures/server';

const password = 'E2e-Only-Password!724';

async function register(page: import('@playwright/test').Page, url: string) {
  const username = `controls-${crypto.randomUUID()}`;
  const loginUrl = new URL(url);
  const localRegistration = loginUrl.pathname === '/' && !loginUrl.search;
  await page.goto(loginUrl.toString());
  await page.getByLabel('username:', { exact: true }).fill(username);
  await page.getByLabel('password:', { exact: true }).fill(password);
  await page.getByLabel('confirm password:', { exact: true }).fill(password);
  const loginResponse = localRegistration ? undefined : page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/login' &&
      response.request().method() === 'POST',
  );
  await page
    .getByRole('button', { name: 'Login / Create User', exact: true })
    .click();
  if (loginResponse) {
    const response = await loginResponse;
    expect(response.ok()).toBe(true);
  }
  await expect(
    page.getByRole('button', { name: 'Add a server' }),
  ).toBeVisible();
  return username;
}

async function createServer(page: Page) {
  const label = `Controls ${crypto.randomUUID().slice(0, 8)}`;
  await page.getByRole('button', { name: 'Add a server' }).click();
  await page
    .getByRole('textbox', { name: 'Server name or invite link' })
    .fill(label);
  await page
    .getByRole('button', { name: 'Create server', exact: true })
    .click();
  await expect(
    page.getByRole('dialog', { name: 'Add/Join a server' }),
  ).toHaveCount(0);
  await expect(page.locator('.app-server-tab--active')).toHaveAttribute(
    'aria-label',
    label,
  );
  await expect(page.locator('#userDraftMessageInput')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Manage invites', exact: true }),
  ).toBeEnabled();
}

async function capture(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path, fullPage: true });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

async function showPeople(page: Page) {
  if ((page.viewportSize()?.width ?? 0) < 768) {
    const carousel = page.locator('.app-layout-row');
    await expect(carousel).toHaveAttribute('data-carousel-mode', 'mobile');
    if (await carousel.getAttribute('data-carousel-active-slide') === '0') {
      await page.getByRole('complementary', { name: 'Rooms panel' })
        .getByRole('button', { name: 'Next panel' }).click();
    }
    if (await carousel.getAttribute('data-carousel-active-slide') !== '2') {
      await page.getByRole('region', { name: 'Messages and composer panel' })
        .getByRole('button', { name: 'Next panel' }).click();
    }
    await expect(page.getByRole('complementary', {
      name: 'Users, logout, and additional info panel',
    })).toBeInViewport();
  }
}

async function assertEdgeContact(page: Page, mobile: boolean) {
  const tab = page.locator('.app-server-tab--active');
  await expect(tab).toBeVisible();
  await expect(tab).toHaveCSS(
    mobile ? 'border-bottom-width' : 'border-right-width',
    '0px',
  );
  await expect(tab).toHaveCSS(
    mobile ? 'border-bottom-left-radius' : 'border-top-right-radius',
    '0px',
  );
  await expect(tab).toHaveCSS('border-bottom-right-radius', '0px');
  await expect(async () => {
    const geometry = await tab.evaluate((element, isMobile) => {
      const tabRect = element.getBoundingClientRect();
      const panels = Array.from(
        document.querySelectorAll('.app-side-panel, .app-main-panel'),
      );
      const contacts = panels.map((panel) => {
        const rect = panel.getBoundingClientRect();
        const style = getComputedStyle(panel);
        return {
          gap: isMobile ? rect.top - tabRect.bottom : rect.left - tabRect.right,
          overlap: isMobile
            ? Math.min(rect.right, tabRect.right) -
              Math.max(rect.left, tabRect.left)
            : Math.min(rect.bottom, tabRect.bottom) -
              Math.max(rect.top, tabRect.top),
          background: style.backgroundColor,
          visible:
            rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden',
        };
      });
      return { background: getComputedStyle(element).backgroundColor, contacts };
    }, mobile);
    expect(
      geometry.contacts.some(
        (contact) =>
          contact.visible &&
          contact.overlap > 1 &&
          Math.abs(contact.gap) <= 1 &&
          contact.background === geometry.background,
      ),
      JSON.stringify(geometry),
    ).toBe(true);
  }).toPass({ timeout: 5000 });
  await expect(page.locator('html')).toHaveJSProperty(
    'scrollWidth',
    await page.locator('html').evaluate((element) => element.clientWidth),
  );
}

async function createInvite(page: Page) {
  await showPeople(page);
  const responsePromise = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/invites' &&
      response.request().method() === 'POST',
  );
  await page
    .getByRole('button', { name: 'Create invite', exact: true })
    .click();
  const response = await responsePromise;
  expect(response.ok()).toBe(true);
  const data = (await response.json()) as { inviteId: string; code: string };
  const dialog = page.getByRole('dialog', { name: 'Invite link', exact: true });
  const input = dialog.getByRole('textbox', {
    name: 'Invite URL',
    exact: true,
  });
  await expect(input).toBeVisible();
  const url = await input.inputValue();
  expect(new URL(url).searchParams.get('invite')).toBe(data.code);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Manage invites', exact: true }),
  ).toBeEnabled();
  return { ...data, url };
}

async function openManagement(page: Page) {
  await showPeople(page);
  await page
    .getByRole('button', { name: 'Manage invites', exact: true })
    .click();
  const dialog = page.getByRole('dialog', {
    name: 'Manage invites',
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole('region', { name: 'Recent invites', exact: true }),
  ).toHaveAttribute('aria-busy', 'false');
  return dialog;
}

async function scrollMetrics(region: Locator) {
  return region.evaluate((element) => ({
    top: element.scrollTop,
    height: element.clientHeight,
    total: element.scrollHeight,
  }));
}

for (const width of [375, 1440]) {
  test(`server rail scroll controls and attached spacing at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 812 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const bundle = await build({
      entryPoints: [resolve('e2e', 'fixtures', 'server-rail-browser.tsx')],
      bundle: true,
      platform: 'browser',
      format: 'iife',
      jsx: 'automatic',
      alias: { '@': resolve('src') },
      define: { 'process.env': '{}' },
      outdir: 'fixture-build',
      write: false,
    });
    await page.route('http://localhost/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' }),
    );
    await page.goto('http://localhost/?server=fixture-active');
    await page.evaluate(() => {
      localStorage.setItem('chat_server_memberships_v1', JSON.stringify([{
        serverId: 'fixture-active', label: 'Active', username: 'fixture', userId: 'fixture-user',
      }]));
    });
    const script = bundle.outputFiles.find((file) => file.path.endsWith('.js'));
    const styles = bundle.outputFiles.find((file) => file.path.endsWith('.css'));
    if (!script || !styles) throw new Error('Missing fixture bundle');
    await page.addStyleTag({ content: styles.text });
    await page.addScriptTag({ content: script.text });
    const rail = page.locator('.app-server-tabs-panel');
    const list = rail.locator('.app-server-tabs-list');
    await expect(rail.locator('.app-server-tab--active')).toBeVisible();
    if (width < 768) {
      await page.getByRole('region', { name: 'Messages and composer panel' })
        .getByRole('button', { name: 'Previous panel' }).click();
      await expect(page.getByRole('complementary', { name: 'Rooms panel' }))
        .toBeInViewport();
      const headerGaps = await page.evaluate(() => {
        const tab = document.querySelector('.app-server-tab--active')!;
        return Array.from(document.querySelectorAll('.app-mobile-panel-header'), (header) =>
          header.getBoundingClientRect().top - tab.getBoundingClientRect().bottom);
      });
      expect(headerGaps).toHaveLength(3);
      for (const gap of headerGaps) expect(Math.abs(gap)).toBeLessThanOrEqual(1);
    }
    await expect(rail.getByRole('button', { name: 'Scroll servers forward' })).toHaveCount(0);
    await page.evaluate(() => {
      const key = 'chat_server_memberships_v1';
      const entries = JSON.parse(localStorage.getItem(key) || '[]');
      const extra = Array.from({ length: 20 }, (_, index) => ({
        serverId: `fixture-server-${index}`,
        label: `Fixture ${index}`,
        username: 'fixture',
        userId: 'fixture-user',
      }));
      localStorage.setItem(key, JSON.stringify([...entries, ...extra]));
      window.dispatchEvent(new Event('chat-server-memberships-changed'));
    });
    const forward = rail.getByRole('button', { name: 'Scroll servers forward' });
    const backward = rail.getByRole('button', { name: 'Scroll servers backward' });
    await expect(forward).toBeVisible();
    await expect(backward).toBeDisabled();
    const reorderTrigger = rail.getByRole('button', { name: 'Actions for Fixture 0' });
    await reorderTrigger.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('menuitem', { name: 'Move server earlier' }).focus();
    await page.keyboard.press('Enter');
    await expect(reorderTrigger).toBeFocused();
    await expect.poll(() => page.evaluate(() =>
      JSON.parse(localStorage.getItem('chat_server_memberships_v1') || '[]')
        .slice(0, 2).map((entry: { serverId: string }) => entry.serverId),
    )).toEqual(['fixture-server-0', 'fixture-active']);
    await page.keyboard.press('Enter');
    await page.getByRole('menuitem', { name: 'Move server later' }).focus();
    await page.keyboard.press('Enter');
    await assertEdgeContact(page, width < 768);
    const bounds = await rail.evaluate((element) => {
      const active = element.querySelector('.app-server-tab--active')!.getBoundingClientRect();
      const other = element.querySelector('.app-server-tab-row:not(.app-server-tab-row--active) .app-server-tab')!.getBoundingClientRect();
      const add = element.querySelector('.app-server-tab--add')!;
      const addBounds = add.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(add);
      const label = range.getBoundingClientRect();
      return {
        activeRight: active.right,
        otherRight: other.right,
        activeBottom: active.bottom,
        otherBottom: other.bottom,
        addCenter: addBounds.left + addBounds.width / 2,
        labelCenter: label.left + label.width / 2,
      };
    });
    expect(width < 768 ? bounds.activeBottom - bounds.otherBottom : bounds.activeRight - bounds.otherRight)
      .toBeGreaterThanOrEqual(3);
    expect(Math.abs(bounds.addCenter - bounds.labelCenter)).toBeLessThanOrEqual(1);
    await forward.click();
    await expect.poll(() => list.evaluate((element, mobile) =>
      mobile ? element.scrollLeft : element.scrollTop, width < 768)).toBeGreaterThan(0);
    await expect(backward).toBeEnabled();
    await backward.click();
    await expect.poll(() => list.evaluate((element, mobile) =>
      mobile ? element.scrollLeft : element.scrollTop, width < 768)).toBeLessThanOrEqual(1);
    await forward.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => list.evaluate((element, mobile) =>
      mobile ? element.scrollLeft : element.scrollTop, width < 768)).toBeGreaterThan(0);
    await backward.click();
    await expect.poll(() => list.evaluate((element, mobile) =>
      mobile ? element.scrollLeft : element.scrollTop, width < 768)).toBeLessThanOrEqual(1);
    const arrowBounds = await forward.boundingBox();
    if (!arrowBounds) throw new Error('Missing scroll arrow bounds');
    await page.mouse.move(arrowBounds.x + arrowBounds.width / 2, arrowBounds.y + arrowBounds.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(400);
    await page.mouse.up();
    await expect.poll(() => list.evaluate((element, mobile) =>
      mobile ? element.scrollLeft : element.scrollTop, width < 768)).toBeGreaterThan(80);
    const pluginRoot = page.frameLocator('iframe[title="Text display plugin"]').locator('#plugin-root');
    for (const scheme of ['light', 'dark']) {
      await page.evaluate((theme) => document.documentElement.setAttribute('data-theme', theme), scheme);
      const panelColor = await page.locator('.app-main-panel')
        .evaluate((element) => getComputedStyle(element).backgroundColor);
      await expect(pluginRoot).toHaveCSS('background-color', panelColor);
      await capture(page, testInfo, `rail-${width}-${scheme}`);
    }
  });
}

test('owner badges and invite buttons remain visible and padded', async ({
  page,
  isolatedServer,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const username = await register(page, isolatedServer.url);
  await createServer(page);
  for (const width of [1440, 375, 320]) {
    await page.setViewportSize({ width, height: 812 });
    await showPeople(page);
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      for (const name of ['Create invite', 'Manage invites']) {
        const button = page.getByRole('button', { name, exact: true });
        await expect(button).toBeVisible();
        const metrics = await button.evaluate((element) => {
          const buttonRect = element.getBoundingClientRect();
          const label = Array.from(element.querySelectorAll('span')).find(
            (span) => getComputedStyle(span).display !== 'none',
          )!.getBoundingClientRect();
          return {
            height: buttonRect.height,
            left: label.left - buttonRect.left,
            right: buttonRect.right - label.right,
          };
        });
        const labelHeight = await page.locator('.app-people-heading-labels').evaluate(
          (element) => element.getBoundingClientRect().height,
        );
        expect(metrics.height).toBeGreaterThanOrEqual(24);
        expect(Math.abs(metrics.height - labelHeight)).toBeLessThanOrEqual(2);
        expect(metrics.left).toBeGreaterThanOrEqual(12);
        expect(metrics.right).toBeGreaterThanOrEqual(12);
      }
      await capture(page, testInfo, `invite-${width}-${colorScheme}`);
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  const row = page.getByRole('button', { name: `Actions for ${username}` }).locator('..');
  await expect(row.getByLabel('Server owner', { exact: true })).toBeVisible();
  await expect(row.getByLabel('Room owner, inherited from server')).toBeVisible();
  await row.getByRole('button', { name: `Actions for ${username}` }).click();
  await page.getByRole('menuitem', { name: 'Ownership', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Manage server ownership' })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Server owner', { exact: true })).toBeVisible();
});

for (const mobile of [false, true]) {
  const mode = mobile ? 'mobile' : 'desktop';
  test(`${mode} selected tab contacts the panel in light/dark and collapsed labels`, async ({
    page,
    isolatedServer,
  }, testInfo) => {
    await page.setViewportSize(
      mobile ? { width: 375, height: 812 } : { width: 1440, height: 1000 },
    );
    await page.emulateMedia({ colorScheme: 'light' });
    await register(page, isolatedServer.url);
    await createServer(page);
    if (mobile) {
      await page
        .getByRole('region', {
          name: 'Messages and composer panel',
          exact: true,
        })
        .getByRole('button', { name: 'Previous panel', exact: true })
        .click();
      await expect(
        page.getByRole('complementary', { name: 'Rooms panel', exact: true }),
      ).toBeInViewport();
    }
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator('html')).toHaveAttribute(
        'data-theme',
        colorScheme,
      );
      await assertEdgeContact(page, mobile);
      await capture(page, testInfo, `${mode}-${colorScheme}-expanded`);
      await page.getByRole('button', { name: 'Collapse servers' }).click();
      await assertEdgeContact(page, mobile);
      await capture(page, testInfo, `${mode}-${colorScheme}-collapsed`);
      await page.getByRole('button', { name: 'Expand servers' }).click();
    }
  });

  test(`${mode} invite archive keeps fixed height and independently scrolling lists`, async ({
    page,
    isolatedServer,
  }, testInfo) => {
    await page.setViewportSize(
      mobile ? { width: 375, height: 812 } : { width: 1440, height: 1000 },
    );
    await register(page, isolatedServer.url);
    await createServer(page);
    const invite = await createInvite(page);
    const now = Math.floor(Date.now() / 1000);
    const day = 86_400;
    const entries = [
      {
        inviteId: invite.inviteId,
        createdAt: now - 60,
        expiresAt: now + day - 60,
        status: 'active',
        usedCount: 0,
      },
      ...Array.from({ length: 35 }, (_, index) => ({
        inviteId: `recent-${index}`,
        createdAt: now - day - 3600 - index,
        expiresAt: now - 3600 - index,
        status: 'expired',
        usedCount: 0,
      })),
      ...Array.from({ length: 35 }, (_, index) => ({
        inviteId: `old-${index}`,
        createdAt: now - 2 * day - 3600 - index,
        expiresAt: now - day - 3600 - index,
        status: 'expired',
        usedCount: 0,
      })),
    ];
    await page.route('**/api/invites?*', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      await route.fulfill({ json: entries });
    });
    const dialog = await openManagement(page);
    const card = page.locator('.app-dialog-card--invites');
    const main = dialog.getByRole('region', {
      name: 'Recent invites',
      exact: true,
    });
    const disclosure = dialog.getByRole('button', {
      name: 'Older invites (35)',
      exact: true,
    });
    await expect(main.locator('li')).toHaveCount(36);
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    await expect(
      dialog.getByRole('region', { name: 'Older invites', exact: true }),
    ).toHaveCount(0);
    const before = await card.boundingBox();
    await capture(page, testInfo, `${mode}-invites-closed`);
    await disclosure.click();
    await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    const archive = dialog.getByRole('region', {
      name: 'Older invites',
      exact: true,
    });
    await expect(archive.locator('li')).toHaveCount(35);
    const after = await card.boundingBox();
    expect(before).not.toBeNull();
    expect(after).not.toBeNull();
    expect(Math.abs(after!.height - before!.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(after!.y - before!.y)).toBeLessThanOrEqual(1);
    for (const region of [main, archive]) {
      const metrics = await scrollMetrics(region);
      expect(metrics.height).toBeGreaterThan(40);
      expect(metrics.total).toBeGreaterThan(metrics.height);
    }
    await main.evaluate((element) => {
      element.scrollTop = 150;
    });
    expect((await scrollMetrics(main)).top).toBeGreaterThan(0);
    expect((await scrollMetrics(archive)).top).toBe(0);
    const mainTop = (await scrollMetrics(main)).top;
    await archive.evaluate((element) => {
      element.scrollTop = 150;
    });
    expect((await scrollMetrics(archive)).top).toBeGreaterThan(0);
    expect((await scrollMetrics(main)).top).toBe(mainTop);
    await expect(card).toHaveCSS('overflow-y', 'hidden');
    const overflow = await card.evaluate((element) => ({
      vertical: element.scrollHeight - element.clientHeight,
      horizontal: element.scrollWidth - element.clientWidth,
      top: element.scrollTop,
      rows: Array.from(element.querySelectorAll('.app-invite-url-row')).map(
        (row) => {
          const rowRect = row.getBoundingClientRect();
          const children = Array.from(row.children).map((child) =>
            child.getBoundingClientRect(),
          );
          return children.every(
            (child, index) =>
              child.left >= rowRect.left - 1 &&
              child.right <= rowRect.right + 1 &&
              (index === 0 || child.left >= children[index - 1].right - 1),
          );
        },
      ),
    }));
    expect(overflow).toEqual({
      vertical: 0,
      horizontal: 0,
      top: 0,
      rows: Array(entries.length).fill(true),
    });
    await expect(
      dialog.getByRole('button', { name: 'Close', exact: true }),
    ).toBeInViewport();
    await expect(disclosure).toBeInViewport();
    await main.evaluate((element) => {
      element.scrollTop = 0;
    });
    await expect(
      main.getByRole('textbox', {
        name: `Invite URL ${invite.inviteId}`,
        exact: true,
      }),
    ).toHaveValue(invite.url);
    await capture(page, testInfo, `${mode}-invites-expanded`);
    await disclosure.click();
    expect((await card.boundingBox())!.height).toBe(before!.height);
  });
}

test('new tenant bootstraps general without a stale roomData Notice', async ({
  page,
  isolatedServer,
}, testInfo) => {
  const failures: string[] = [];
  const sent: Array<{
    event: string;
    payload?: { auth?: { payload?: string } };
  }> = [];
  page.on('websocket', (socket) => {
    socket.on('framesent', ({ payload }) => {
      try {
        sent.push(JSON.parse(payload.toString()));
      } catch {}
    });
    socket.on('framereceived', ({ payload }) => {
      try {
        const frame = JSON.parse(payload.toString());
        if (
          frame.event === 'error' ||
          (frame.event === 'serverActionResult' &&
            frame.payload?.success === false)
        )
          failures.push(payload.toString());
      } catch {}
    });
  });
  await register(page, `${isolatedServer.url}/login/?server=default`);
  await expect(
    page
      .getByRole('complementary', { name: 'Rooms panel', exact: true })
      .getByRole('button', { name: /^general(?: \(\d+\))?$/ }),
  ).toBeVisible();
  await page
    .locator('#userDraftMessageInput')
    .fill('Default general establishes the global room mapping');
  await page.locator('#userDraftMessageInput').press('Enter');
  await expect(
    page
      .frameLocator('iframe[title="Text display plugin"]')
      .locator('.app-message-thread-card')
      .getByText('Default general establishes the global room mapping'),
  ).toBeVisible();
  const defaultMessage = sent.find((frame) => frame.event === 'clientMessage');
  const defaultRoomId = JSON.parse(defaultMessage?.payload?.auth?.payload ?? '{}').roomId;
  expect(defaultRoomId).toBeTruthy();
  const sentBeforeNewTenant = sent.length;
  failures.length = 0;
  await createServer(page);
  await page
    .locator('#userDraftMessageInput')
    .fill('New tenant general is usable');
  await page.locator('#userDraftMessageInput').press('Enter');
  await expect(
    page
      .frameLocator('iframe[title="Text display plugin"]')
      .locator('.app-message-thread-card')
      .getByText('New tenant general is usable'),
  ).toBeVisible();
  const newTenantMessage = sent.slice(sentBeforeNewTenant)
    .find((frame) => frame.event === 'clientMessage');
  const newRoomId = JSON.parse(newTenantMessage?.payload?.auth?.payload ?? '{}').roomId;
  expect(newRoomId).toBeTruthy();
  expect(newRoomId).not.toBe(defaultRoomId);
  await expect(
    page.getByRole('dialog', { name: 'Notice', exact: true }),
  ).toHaveCount(0);
  expect(failures).toEqual([]);
  await capture(page, testInfo, 'new-tenant-general');
});

test('created invite URL copies from management and recovers after reload', async ({
  page,
  context,
  isolatedServer,
}, testInfo) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const username = await register(page, isolatedServer.url);
  await createServer(page);
  const invite = await createInvite(page);
  expect(new URL(invite.url).origin).toBe(isolatedServer.url);
  const verify = async () => {
    const dialog = await openManagement(page);
    await expect(
      dialog.getByRole('textbox', {
        name: `Invite URL ${invite.inviteId}`,
        exact: true,
      }),
    ).toHaveValue(invite.url);
    const copy = dialog.getByRole('button', {
      name: `Copy invite URL ${invite.inviteId}`,
      exact: true,
    });
    await expect(copy).toBeEnabled();
    await copy.click();
    await expect(dialog.getByRole('status')).toHaveText('Copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      invite.url,
    );
    await capture(page, testInfo, 'recovered-invite-management');
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  };
  await verify();
  await page.reload();
  const unlock = page.getByRole('button', {
    name: `Login as ${username}`,
    exact: true,
  });
  await expect(
    page
      .getByRole('button', { name: 'Manage invites', exact: true })
      .or(unlock),
  ).toBeVisible();
  if (await unlock.isVisible()) {
    await page.getByLabel('password:', { exact: true }).fill(password);
    await unlock.click();
  }
  await expect(
    page.getByRole('button', { name: 'Manage invites', exact: true }),
  ).toBeEnabled();
  await verify();
});

for (const width of [1440, 375]) {
  test(`home layout places rail and all three panels correctly at ${width}px`, async ({
    isolatedServer,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await register(page, isolatedServer.url);
    await createServer(page);

    const rail = await page.locator('.app-server-tabs-panel').boundingBox();
    const panes = await page
      .locator('.app-layout-pane')
      .evaluateAll((elements) =>
        elements.map((element) => {
          const rect = element.getBoundingClientRect();
          return {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            children: element.childElementCount,
          };
        }),
      );
    expect(rail).not.toBeNull();
    expect(panes).toHaveLength(3);
    expect(panes.every((pane) => pane.children === 1)).toBe(true);

    const thread = page.locator('.app-message-thread-area');
    const pluginRoot = page.frameLocator('iframe[title="Text display plugin"]').locator('#plugin-root');
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
      const panelColor = await page.locator('.app-main-panel')
        .evaluate((element) => getComputedStyle(element).backgroundColor);
      await expect(pluginRoot).toHaveCSS('background-color', panelColor);
      await capture(page, testInfo, `chat-corners-${width}-${scheme}`);
    }
    if (width >= 768) {
      // Rail sits beside the panels and the row fills the remaining width.
      expect(panes[0].left).toBeGreaterThanOrEqual(rail!.x + rail!.width - 1);
      expect(Math.abs(panes[0].top - rail!.y)).toBeLessThanOrEqual(1);
      const right = panes[2].left + panes[2].width;
      expect(right).toBeGreaterThan(width - 2);
      await expect(thread).toBeVisible();
      expect((await thread.boundingBox())!.height).toBeGreaterThan(200);
    } else {
      const roomsHeader = page
        .getByRole('complementary', { name: 'Rooms panel', exact: true })
        .locator('.app-mobile-panel-header');
      const messages = page.getByRole('region', {
        name: 'Messages and composer panel',
        exact: true,
      });
      await expect(messages.locator('.app-conversation-header')).toBeHidden();
      await expect(messages.locator('.app-mobile-panel-header')).toBeVisible();
      await expect(thread).toBeInViewport();
      expect((await thread.boundingBox())!.height).toBeGreaterThan(200);
      await messages
        .getByRole('button', { name: 'Previous panel', exact: true })
        .click();
      await expect(roomsHeader).toBeInViewport();
      const header = await roomsHeader.boundingBox();
      expect(Math.abs(header!.y - (rail!.y + rail!.height))).toBeLessThanOrEqual(1);
    }
  });
}

test('desktop server rail has no outer frame, background or trailing spacing', async ({
  isolatedServer,
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 800 });
  await register(page, isolatedServer.url);

  const rail = page.locator('.app-server-tabs-panel');
  await expect(rail).toBeVisible();
  await expect(rail).toHaveCSS('border-top-width', '0px');
  await expect(rail).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(rail).toHaveCSS('padding-top', '0px');
  await expect(rail).toHaveCSS('margin-right', '0px');
  const serverList = rail.locator('.app-server-tabs-list');
  const addButton = serverList.getByRole('button', { name: 'Add a server' });
  await expect(addButton).toBeVisible();
  await expect(addButton).toHaveCSS('margin-bottom', '0px');
  await expect(serverList).toHaveCSS('padding-bottom', '0px');
  await expect(serverList.locator(':scope > :last-child')).toHaveAttribute(
    'aria-label',
    'Add a server',
  );
});

test('mobile rail collapses to abbreviations and Add/Join validates invite links', async ({
  isolatedServer,
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await register(page, isolatedServer.url);

  const rail = page.locator('.app-server-tabs-panel');
  await expect(rail).toBeVisible();
  await page.getByRole('button', { name: 'Collapse servers' }).click();
  await expect(rail).toHaveClass(/app-server-tabs-panel--collapsed/);
  await page.getByRole('button', { name: 'Expand servers' }).click();
  await expect(rail).not.toHaveClass(/app-server-tabs-panel--collapsed/);

  await page.getByRole('button', { name: 'Add a server' }).click();
  await expect(
    page.getByRole('dialog', { name: 'Add/Join a server' }),
  ).toBeVisible();
  await expect(
    page.getByRole('textbox', { name: 'Server name or invite link' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Close dialog' }),
  ).toBeVisible();

  await page
    .getByRole('textbox', { name: 'Server name or invite link' })
    .fill('https://foreign.example/login?invite=code&server=other');
  await page.getByRole('button', { name: 'Join server' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(
    page.getByRole('dialog', { name: 'Add/Join a server' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await expect(
    page.getByRole('dialog', { name: 'Add/Join a server' }),
  ).toHaveCount(0);
});
