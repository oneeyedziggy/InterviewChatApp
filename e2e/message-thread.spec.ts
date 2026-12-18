import { build } from 'esbuild';
import { resolve } from 'node:path';
import { test, expect } from '@playwright/test';

test('message thread preserves nested interactions and virtual scrolling', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const bundle = await build({
    entryPoints: [resolve('e2e', 'fixtures', 'message-thread-browser.tsx')],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    define: { 'process.env': '{}' },
    write: false,
  });
  await page.route('http://localhost/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html><body><div id="root"></div></body></html>',
    }),
  );
  await page.goto('http://localhost/');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });

  const thread = page.locator('.app-message-thread-card');
  await expect(thread).toBeVisible({ timeout: 5000 });
  const events = page.locator('#events');
  const row = (text: string) =>
    thread
      .getByText(text, { exact: true })
      .locator('xpath=ancestor::div[.//button[@aria-label="Message actions"]][1]');
  await expect
    .poll(() =>
      thread.evaluate((element) => element.scrollHeight > element.clientHeight),
    )
    .toBe(true);
  await expect
    .poll(async () => {
      await thread.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      return thread.getByText('root-59', { exact: true }).isVisible();
    })
    .toBe(true);

  const initialScrollHeight = await thread.evaluate(
    (element) => element.scrollHeight,
  );
  await row('root-59').getByRole('button', { name: 'Expand replies' }).click();
  await expect(thread.getByText('nested child', { exact: true })).toBeVisible();
  await row('nested child').getByRole('button', { name: 'Expand replies' }).click();
  await expect(thread.getByText('nested grandchild', { exact: true })).toBeVisible();
  await expect
    .poll(() => thread.evaluate((element) => element.scrollHeight))
    .toBeGreaterThan(initialScrollHeight);
  const rowBounds = await thread.getByRole('listitem').evaluateAll((elements) =>
    elements.map((element) => {
      const { top, bottom } = element.getBoundingClientRect();
      return { top, bottom };
    }),
  );
  expect(
    rowBounds.every(
      (bounds, index) =>
        index === 0 || bounds.top >= rowBounds[index - 1].bottom - 1,
    ),
  ).toBe(true);
  await row('nested grandchild').getByRole('button', { name: 'Message actions' }).click();
  await page.getByRole('menuitem', { name: 'Reply', exact: true }).click();
  await expect(events).toHaveAttribute('data-reply', '101');

  await thread.getByText('author-59', { exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Send private key' }).click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByLabel('AES password').fill('browser-password');
  await page.getByRole('button', { name: 'Verify and send' }).click();
  await expect(events).toHaveAttribute('data-sent-to', 'author-59:browser-password');

  await thread.getByRole('button', { name: 'Add key locally' }).click();
  await expect(events).toHaveAttribute('data-imported-from', 'author-59');
  await expect(thread.getByText(/Imported on this device/)).toBeVisible();

  const before = Number(await events.getAttribute('data-older-calls'));
  await thread.evaluate((element) => {
    element.scrollTop = 0;
    element.dispatchEvent(new Event('scroll', { bubbles: true }));
  });
  await expect(thread.getByText('root-0', { exact: true })).toBeVisible();
  await expect
    .poll(async () => Number(await events.getAttribute('data-older-calls')))
    .toBeGreaterThan(before);
  expect(await thread.locator('.app-message-content').count()).toBeLessThan(60);

  const firstMessage = thread.getByText('root-0', { exact: true });
  const firstMessageBefore = await firstMessage.boundingBox();
  await page.getByRole('button', { name: 'Prepend older' }).click();
  await expect(firstMessage).toBeVisible();
  await expect
    .poll(() => thread.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
  const firstMessageAfter = await firstMessage.boundingBox();
  expect(firstMessageAfter?.y).toBeCloseTo(firstMessageBefore?.y ?? 0, 0);

  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.parse(
          localStorage.getItem('home_message_expansions_viewer_room') || '[]',
        ).includes('root-59'),
      ),
    )
    .toBe(true);
  const beforeAppend = await firstMessage.boundingBox();
  await page.getByRole('button', { name: 'Append message' }).click();
  await expect(firstMessage).toBeVisible();
  const afterAppend = await firstMessage.boundingBox();
  expect(afterAppend?.y).toBeCloseTo(beforeAppend?.y ?? 0, 0);

  await page.getByRole('button', { name: 'Switch room' }).click();
  await expect(thread.getByText('other-room-root', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Switch room' }).click();
  await expect(thread.getByText('nested child', { exact: true })).toBeVisible();
  expect(pageErrors).toEqual([]);
});

for (const width of [320, 1440]) {
  test(`compact timestamp does not obscure message actions at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const bundle = await build({
      entryPoints: [resolve('e2e', 'fixtures', 'message-thread-browser.tsx')],
      bundle: true,
      platform: 'browser',
      format: 'iife',
      jsx: 'automatic',
      define: { 'process.env': '{}' },
      write: false,
    });
    await page.route('http://localhost/', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html><body><div id="root"></div></body></html>',
      }),
    );
    await page.goto('http://localhost/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByRole('button', { name: 'Switch room' }).click();
    const compactRow = page.getByText('other-room-compact', { exact: true })
      .locator('xpath=ancestor::div[.//button[@aria-label="Message actions"]][1]');
    const compactAction = compactRow.getByRole('button', { name: 'Message actions' });
    const timestamp = compactRow.locator('.app-message-timestamp');
    await compactAction.hover();
    await expect(timestamp).toHaveCSS('opacity', '1');
    const timestampBounds = await timestamp.boundingBox();
    const actionBounds = await compactAction.boundingBox();
    expect(timestampBounds).not.toBeNull();
    expect(actionBounds).not.toBeNull();
    expect(timestampBounds!.x + timestampBounds!.width).toBeLessThanOrEqual(actionBounds!.x);
    await compactAction.click();
    await page.getByRole('menuitem', { name: 'Reply', exact: true }).click();
    await expect(page.locator('#events')).toHaveAttribute('data-reply', '2');
  });
}
