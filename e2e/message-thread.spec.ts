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

  await row('root-59').getByRole('button', { name: 'Expand replies' }).click();
  await expect(thread.getByText('nested child', { exact: true })).toBeVisible();
  await row('nested child').getByRole('button', { name: 'Expand replies' }).click();
  await expect(thread.getByText('nested grandchild', { exact: true })).toBeVisible();
  await row('nested grandchild').getByRole('button', { name: 'Message actions' }).click();
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(events).toHaveAttribute('data-reply', '101');

  await thread.getByText('author-59', { exact: true }).click({ button: 'right' });
  await page.getByRole('button', { name: 'Send private key' }).click();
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
  expect(pageErrors).toEqual([]);
});
