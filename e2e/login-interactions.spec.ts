import { test, expect } from './fixtures/server';

test('login synchronizes autofill and allows deletion confirmation to be dismissed', async ({
  page,
  isolatedServer,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'gpg_user_localUser_privateKey',
      'test-only-encrypted-envelope',
    );
  });
  await page.goto(`${isolatedServer.url}/login/`);
  const login = page.getByRole('button', { name: 'Login as localUser' });
  await expect(login).toBeDisabled();

  await page.getByLabel('password:', { exact: true }).evaluate((input) => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;
    setter.call(input, 'Autofill-Password!42');
    window.dispatchEvent(new Event('focus'));
  });
  await expect(login).toBeEnabled();

  await page.getByRole('button', { name: 'Delete Account' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete account?' });
  await expect(dialog).toContainText('localUser');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: 'Delete Account' }).click();
  await dialog.evaluate((element) =>
    element.dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true })),
  );
  await expect(dialog).toBeHidden();
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem('gpg_user_localUser_privateKey')),
    )
    .toBe('test-only-encrypted-envelope');
});
