import { randomUUID } from 'node:crypto';
import type { Locator } from '@playwright/test';
import { test, expect } from './fixtures/server';
import { startIsolatedServer } from './fixtures/server.mjs';

function contrast(first: string, second: string) {
  const luminance = (color: string) => {
    const components = color.match(/\d+(?:\.\d+)?/g);
    if (!components || components.length < 3) throw new Error(`Invalid color: ${color}`);
    const [red, green, blue] = components.slice(0, 3).map(value => {
      const channel = Number(value) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [a, b] = [luminance(first), luminance(second)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

async function colors(locator: Locator) {
  return locator.evaluate(element => {
    const style = getComputedStyle(element);
    return {
      background: style.backgroundColor,
      border: style.borderTopColor,
      borderWidth: style.borderTopWidth,
      foreground: style.color,
      opacity: style.opacity,
    };
  });
}

async function setRoomOrder(sidebar: Locator, label: string, option: string) {
  const actions = sidebar.getByLabel(`Actions for ${label}`);
  const menu = actions.locator('..');
  await actions.click();
  const submenu = menu.getByRole('button', { name: 'Order by' });
  const menuBefore = await menu.locator('.app-category-actions-menu').boundingBox();
  if (await submenu.getAttribute('aria-expanded') !== 'true') await submenu.click();
  const options = sidebar.page().getByRole('group', { name: `${label} room order` });
  await expect(options).toBeVisible();
  const anchor = await submenu.boundingBox();
  const flyout = await options.boundingBox();
  const menuAfter = await menu.locator('.app-category-actions-menu').boundingBox();
  const viewport = sidebar.page().viewportSize();
  if (!anchor || !flyout || !menuBefore || !menuAfter || !viewport) throw new Error('Order submenu geometry unavailable');
  expect(menuAfter.height).toBe(menuBefore.height);
  const expectedX = anchor.x + anchor.width + flyout.width <= viewport.width - 8
    ? anchor.x + anchor.width : Math.max(8, anchor.x - flyout.width);
  expect(flyout.x).toBeCloseTo(expectedX, 0);
  expect(flyout.x + flyout.width).toBeLessThanOrEqual(viewport.width - 8);
  expect(flyout.y).toBeGreaterThanOrEqual(8);
  expect(flyout.y + flyout.height).toBeLessThanOrEqual(viewport.height - 8);
  await options.getByRole('radio', { name: option }).click();
  await expect(options).toHaveCount(0);
}

for (const mobile of [false, true]) {
  test.describe(mobile ? 'mobile' : 'desktop', () => {
  test.use({ hasTouch: mobile, isMobile: mobile });
  test('category creation, room selection and movement', async ({ page }) => {
    const isolatedServer = await startIsolatedServer();
    try {
    const activityResponses: Array<{ success?: boolean; roomId?: string }> = [];
    page.on('websocket', socket => socket.on('framereceived', ({ payload }) => {
      try {
        const frame = JSON.parse(payload.toString());
        if (frame.event === 'serverActionResult' && frame.payload?.action === 'clientCategoryActivity') {
          activityResponses.push(frame.payload);
        }
      } catch {
        // Ignore non-JSON transport frames.
      }
    }));
    if (!mobile) {
      await page.addInitScript(() => localStorage.setItem('home.layout.leftWidthPct', '1'));
    }
    await page.setViewportSize(mobile ? { width: 375, height: 812 } : { width: 1440, height: 1000 });
    await page.goto(`${isolatedServer.url}/login?server=default`);
    await page.getByLabel('username:', { exact: true }).fill(`categories-${randomUUID().slice(0, 8)}`);
    await page.getByLabel('password:', { exact: true }).fill('Category-E2e-Password!927');
    await page.getByLabel('confirm password:', { exact: true }).fill('Category-E2e-Password!927');
    await page.getByRole('button', { name: 'Login / Create User', exact: true }).click();
    await expect(page.locator('#userDraftMessageInput')).toBeVisible();
    if (mobile) {
      await page.getByRole('region', { name: 'Messages and composer panel' })
        .getByRole('button', { name: 'Previous panel' }).click();
    }
    const sidebar = page.getByRole('complementary', { name: 'Rooms panel' });
    await expect(sidebar).toBeInViewport();
    if (!mobile) {
      expect((await page.locator('.app-layout-pane-left').boundingBox())!.width).toBeGreaterThanOrEqual(256);
      expect((await page.locator('.app-layout-pane-left').boundingBox())!.width).toBeLessThanOrEqual(257);
    }
    await expect(sidebar.getByRole('heading', { name: 'Categories' })).toBeVisible();
    await expect(sidebar.getByRole('button', { name: 'Add category' })).toHaveCount(1);
    await expect(sidebar.locator('.app-sort-pill')).toHaveCSS('border-top-width', '1px');
    for (const width of mobile ? [375] : [1440, 1000, 1440]) {
      await page.setViewportSize({width, height:mobile ? 812 : 1000});
      const sort = sidebar.locator('.app-category-sort');
      await expect.poll(() => sort.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      await expect.poll(() => sort.evaluate(element => {
        const pill = element.querySelector('.app-sort-pill')!.getBoundingClientRect();
        const bounds = element.getBoundingClientRect();
        return pill.left >= bounds.left && pill.right <= bounds.right;
      })).toBe(true);
      await expect.poll(() => sidebar.evaluate(element => {
        const panel = element.getBoundingClientRect();
        return Array.from(element.querySelectorAll('.app-category-sort, .app-sort-pill, .app-sort-pill label'))
          .every(child => {
            const rect = child.getBoundingClientRect();
            return rect.left >= panel.left && rect.right <= panel.right;
          });
      })).toBe(true);
    }
    for (const label of await sidebar.locator('.app-sort-pill label span').all()) {
      expect(await label.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    }
    const renameCategory = async (oldName: string, newName: string, touch = false) => {
      const actions = sidebar.getByLabel(`Actions for ${oldName}`);
      if (touch) await actions.tap();
      else await actions.click();
      const rename = sidebar.getByRole('button', { name: 'Rename category' });
      if (touch) await rename.tap();
      else await rename.click();
      const dialog = page.getByRole('dialog', { name: `Rename ${oldName}` });
      await dialog.getByLabel('Category name').fill('😀'.repeat(101));
      await expect(dialog.getByRole('alert')).toContainText('at most 100 characters');
      await expect(dialog.getByRole('button', { name: 'Rename category' })).toBeDisabled();
      if (oldName !== 'Rooms' && await sidebar.getByLabel('Actions for Rooms', { exact: true }).count()) {
        await dialog.getByLabel('Category name').fill(' ROOMS ');
        await expect(dialog.getByRole('alert')).toContainText('already exists');
        await expect(dialog.getByRole('button', { name: 'Rename category' })).toBeDisabled();
      }
      await dialog.getByLabel('Category name').fill(newName);
      await expect(dialog.getByRole('alert')).toHaveCount(0);
      await dialog.getByLabel('Category name').press('Enter');
      await expect(dialog).toHaveCount(0);
      await expect(sidebar.getByRole('button', { name: new RegExp(`^${newName}`) })).toBeVisible();
    };
    if (mobile) {
      await renameCategory('Rooms', 'Workspace');
      const heading = sidebar.getByRole('button', { name: /^Workspace/ });
      await expect(heading).toHaveAttribute('aria-expanded', 'true');
      const oldPreferences = await page.evaluate(() => {
        const key = Object.keys(localStorage).find(value => value.startsWith('category-prefs:v1:'));
        return key ? localStorage.getItem(key) : null;
      });
      await heading.tap();
      await expect(heading).toHaveAttribute('aria-expanded', 'false');
      await expect.poll(() => page.evaluate(() => {
        const key = Object.keys(localStorage).find(value => value.startsWith('category-prefs:v1:'));
        return key ? localStorage.getItem(key) : null;
      })).not.toBe(oldPreferences);
      await page.reload();
      await page.getByRole('region', { name: 'Messages and composer panel' })
        .getByRole('button', { name: 'Previous panel' }).click();
      await expect(heading).toHaveAttribute('aria-expanded', 'false');
      await heading.tap();
      await renameCategory('Workspace', 'Rooms', true);
    }
    if (mobile) await sidebar.getByRole('button', { name: 'Add category' }).tap();
    else await sidebar.getByRole('button', { name: 'Add category' }).click();
    const createDialog = page.getByRole('dialog', { name: 'Create category' });
    await expect(createDialog.getByLabel('Category name')).toBeFocused();
    await createDialog.getByLabel('Category name').fill('😀'.repeat(101));
    await expect(createDialog.getByRole('alert')).toContainText('at most 100 characters');
    await expect(createDialog.getByRole('button', { name: 'Create category' })).toBeDisabled();
    await createDialog.getByLabel('Category name').fill('Projects');
    await createDialog.getByRole('button', { name: 'Create category' }).click();
    await expect(createDialog).toHaveCount(0);
    await expect(sidebar.getByRole('button', { name: /^Projects/ })).toBeVisible();
    await sidebar.getByRole('button', { name: 'Add category' }).click();
    await createDialog.getByLabel('Category name').fill('Empty category');
    await createDialog.getByRole('button', { name: 'Create category' }).click();
    await expect(createDialog).toHaveCount(0);
    await sidebar.getByLabel('Actions for Empty category').click();
    await sidebar.getByRole('button', { name: 'Delete category' }).click();
    const emptyDelete = page.getByRole('dialog', { name: 'Delete Empty category' });
    await expect(emptyDelete.getByLabel('Move rooms to')).toHaveCount(0);
    await expect(emptyDelete.getByRole('button', { name: 'Delete category' })).toBeEnabled();
    await emptyDelete.getByRole('button', { name: 'Delete category' }).click();
    await expect(emptyDelete).toHaveCount(0);
    await sidebar.getByRole('button', { name: 'Add category' }).click();
    await createDialog.getByLabel('Category name').fill('Inline category');
    await createDialog.getByRole('button', { name: 'Create category' }).click();
    await expect(createDialog).toHaveCount(0);

    const room = `room-${randomUUID().slice(0, 8)}`;
    const newRoom = sidebar.getByRole('button', { name: 'Create room in Inline category' });
    if (mobile) await newRoom.tap();
    else await newRoom.click();
    const roomDialog = page.getByRole('dialog', { name: 'Create room' });
    await expect(roomDialog.getByLabel('Room name')).toBeFocused();
    await expect(roomDialog).toContainText('Category: Inline category');
    await expect(roomDialog.getByLabel('Room category')).toHaveCount(0);
    await expect(roomDialog.getByLabel('Category name')).toHaveCount(0);
    await expect(roomDialog.getByRole('button', { name: 'Create room' })).toBeDisabled();
    await roomDialog.getByLabel('Room name').fill('😀'.repeat(101));
    await expect(roomDialog.getByRole('alert')).toContainText('at most 100 characters');
    await expect(roomDialog.getByRole('button', { name: 'Create room' })).toBeDisabled();
    await roomDialog.getByRole('button', { name: 'Cancel' }).click();
    await newRoom.click();
    await expect(roomDialog.getByLabel('Room name')).toHaveValue('');
    await expect(roomDialog.getByRole('radio', {name:'Text', exact:true})).toBeChecked();
    if (!mobile) {
      await roomDialog.getByLabel('Room name').fill('backdrop draft');
      await page.locator('.app-dialog-overlay').click({position:{x:2,y:2}});
      await expect(roomDialog).toHaveCount(0);
      await newRoom.click();
      await expect(roomDialog.getByLabel('Room name')).toHaveValue('');
    }
    await roomDialog.getByLabel('Room name').fill('  GENERAL  ');
    await expect(roomDialog.getByRole('alert')).toContainText('already exists');
    await expect(roomDialog.getByRole('button', { name: 'Create room' })).toBeDisabled();
    await roomDialog.getByLabel('Room name').fill('');
    await expect(roomDialog.getByRole('alert')).toHaveCount(0);
    const originalTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => document.documentElement.setAttribute('data-theme', value), theme);
      const panel = await colors(sidebar.locator('.app-category-header').first());
      const handle = sidebar.getByRole('button', { name: 'Reorder category Rooms' });
      await expect(handle).toHaveAttribute('aria-disabled', 'false');
      expect(contrast((await colors(handle)).foreground, panel.background)).toBeGreaterThanOrEqual(3);
      const style = await colors(sidebar.locator('.app-sort-pill'));
      expect(style.borderWidth).toBe('1px');
      expect(contrast(style.border, style.background)).toBeGreaterThanOrEqual(3);
      expect(contrast(style.border, panel.background)).toBeGreaterThanOrEqual(3);
      const selectedText = await colors(sidebar.locator('.app-sort-pill input:checked + span'));
      const indicator = await colors(sidebar.locator('.app-sort-pill-indicator'));
      expect(contrast(selectedText.foreground, indicator.background)).toBeGreaterThanOrEqual(4.5);
      for (const button of [
        roomDialog.getByRole('button', { name: 'Cancel' }),
        roomDialog.getByRole('button', { name: 'Create room' }),
      ]) {
        const style = await colors(button);
        expect(style.opacity).toBe('1');
        expect(contrast(style.foreground, style.background)).toBeGreaterThanOrEqual(4.5);
        expect(style.background).not.toBe('rgba(0, 0, 0, 0)');
      }
    }
    await page.evaluate(value => {
      if (value === null) document.documentElement.removeAttribute('data-theme');
      else document.documentElement.setAttribute('data-theme', value);
    }, originalTheme);
    await roomDialog.getByLabel('Room name').fill(room);
    await expect(roomDialog.getByRole('button', { name: 'Create room' })).toBeEnabled();
    await roomDialog.getByRole('button', { name: 'Create room' }).click();
    await expect(roomDialog).toHaveCount(0);
    await newRoom.click();
    await expect(roomDialog.getByLabel('Room name')).toHaveValue('');
    await roomDialog.getByRole('button', { name: 'Cancel' }).click();
    const inlineSection = sidebar.getByRole('button', { name: /^Inline category/ }).locator('..').locator('..');
    await expect(inlineSection.getByRole('button', { name: new RegExp(`^#?${room}`) })).toBeVisible();
    const projectsSection = sidebar.getByRole('button', { name: /^Projects/ }).locator('..').locator('..');
    const anchorRoom = `anchor-${randomUUID().slice(0, 8)}`;
    await sidebar.getByRole('button', { name: 'Create room in Projects' }).click();
    await roomDialog.getByLabel('Room name').fill(anchorRoom);
    await roomDialog.getByRole('button', { name: 'Create room' }).click();
    await expect(roomDialog).toHaveCount(0);
    const roomHandle = inlineSection.getByRole('button', { name: new RegExp(`^Reorder room #?${room}$`) });
    const anchorRow = projectsSection.locator('[data-room-target]').filter({ hasText: anchorRoom });
    await roomHandle.scrollIntoViewIfNeeded();
    await anchorRow.scrollIntoViewIfNeeded();
    const roomFrom = await roomHandle.boundingBox();
    const roomTo = await anchorRow.boundingBox();
    if (!roomFrom || !roomTo) throw new Error('Room drag targets are not visible');
    const roomStart = { x: roomFrom.x + roomFrom.width / 2, y: roomFrom.y + roomFrom.height / 2 };
    const roomEnd = { x: roomTo.x + roomTo.width / 2, y: roomTo.y + roomTo.height / 4 };
    const expectRoomPreview = async () => {
      const preview = sidebar.locator('[data-drag-preview]');
      await expect(preview).toContainText(room);
      await expect(preview).toHaveCSS('opacity', '0.55');
      await expect(inlineSection.locator('.app-drag-source')).toHaveCSS('opacity', '0');
      await expect.poll(() => preview.evaluate(element =>
        element.nextElementSibling?.querySelector('[data-room-target]')?.textContent,
      )).toContain(anchorRoom);
    };
    if (mobile) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [roomStart] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [roomEnd] });
      await expectRoomPreview();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
    } else {
      await page.mouse.move(roomStart.x, roomStart.y);
      await page.mouse.down();
      await page.mouse.move(roomEnd.x, roomEnd.y, { steps: 4 });
      await expectRoomPreview();
      const ghost = await sidebar.locator('[data-drag-preview]').boundingBox();
      if (!ghost) throw new Error('Room drag preview is not visible');
      for (const offset of [-1, 0, 1, 0]) {
        await page.mouse.move(ghost.x + ghost.width / 2, ghost.y + ghost.height / 2 + offset);
        await expectRoomPreview();
      }
      await page.mouse.up();
    }
    await expect(projectsSection.getByRole('button', { name: new RegExp(`^#?${room}`) })).toBeVisible();
    await expect.poll(() => projectsSection.locator('[data-room-target]').allTextContents())
      .toEqual([expect.stringContaining(room), expect.stringContaining(anchorRoom)]);
    const sortedRoom = `zroom-${randomUUID().slice(0, 8)}`;
    await newRoom.click();
    await roomDialog.getByLabel('Room name').fill(sortedRoom);
    await roomDialog.getByRole('button', { name: 'Create room' }).click();
    await expect(roomDialog).toHaveCount(0);
    await setRoomOrder(sidebar, 'Projects', 'Alphabetical');
    const sortedHandle = inlineSection.getByRole('button', { name: new RegExp(`^Reorder room #?${sortedRoom}$`) });
    await sortedHandle.scrollIntoViewIfNeeded();
    await anchorRow.scrollIntoViewIfNeeded();
    const sortedFrom = await sortedHandle.boundingBox();
    const sortedTo = await anchorRow.boundingBox();
    if (!sortedFrom || !sortedTo) throw new Error('Sorted room drag targets are not visible');
    const sortedStart = { x: sortedFrom.x + sortedFrom.width / 2, y: sortedFrom.y + sortedFrom.height / 2 };
    const sortedEnd = { x: sortedTo.x + sortedTo.width / 2, y: sortedTo.y + sortedTo.height / 4 };
    const expectSortedPreview = async () => {
      const preview = projectsSection.locator('[data-drag-preview]');
      await expect(preview).toContainText(sortedRoom);
      await expect.poll(() => preview.evaluate(element => element.nextElementSibling)).toBeNull();
    };
    if (mobile) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [sortedStart] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [sortedEnd] });
      await expectSortedPreview();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
    } else {
      await page.mouse.move(sortedStart.x, sortedStart.y);
      await page.mouse.down();
      await page.mouse.move(sortedEnd.x, sortedEnd.y, { steps: 4 });
      await expectSortedPreview();
      await page.mouse.up();
    }
    await expect.poll(() => projectsSection.locator('[data-room-target]').allTextContents())
      .toEqual([expect.stringContaining(anchorRoom), expect.stringContaining(room), expect.stringContaining(sortedRoom)]);
    await setRoomOrder(sidebar, 'Projects', 'Default');
    const inlineHeading = sidebar.getByRole('button', { name: /^Inline category/ });
    await inlineHeading.click();
    await expect(inlineHeading).toHaveAttribute('aria-expanded', 'false');
    const collapsedSource = projectsSection.getByRole('button', { name: new RegExp(`^Reorder room #?${sortedRoom}$`) });
    await collapsedSource.scrollIntoViewIfNeeded();
    await inlineHeading.scrollIntoViewIfNeeded();
    const collapsedFrom = await collapsedSource.boundingBox();
    const collapsedTo = await inlineHeading.boundingBox();
    if (!collapsedFrom || !collapsedTo) throw new Error('Collapsed category drag targets are not visible');
    const collapsedStart = { x: collapsedFrom.x + collapsedFrom.width / 2, y: collapsedFrom.y + collapsedFrom.height / 2 };
    const collapsedEnd = { x: collapsedTo.x + collapsedTo.width / 2, y: collapsedTo.y + collapsedTo.height / 2 };
    if (mobile) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [collapsedStart] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [collapsedEnd] });
      await expect(inlineSection.locator('[data-drag-preview]')).toContainText(sortedRoom);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
    } else {
      await page.mouse.move(collapsedStart.x, collapsedStart.y);
      await page.mouse.down();
      await page.mouse.move(collapsedEnd.x, collapsedEnd.y, { steps: 4 });
      await expect(inlineSection.locator('[data-drag-preview]')).toContainText(sortedRoom);
      await page.mouse.up();
    }
    await expect(inlineHeading).toHaveAttribute('aria-expanded', 'false');
    await inlineHeading.click();
    await expect(inlineSection.getByRole('button', { name: new RegExp(`^#?${sortedRoom}`) })).toBeVisible();
    await projectsSection.getByRole('button', { name: new RegExp(`^Hide #?${room}$`) }).click();
    await sidebar.getByLabel('Actions for Projects').click();
    await sidebar.getByRole('button', { name: 'Show hidden rooms' }).click();
    await projectsSection.getByRole('button', { name: new RegExp(`^Show #?${room}$`) }).click();
    await expect(projectsSection.getByRole('button', { name: new RegExp(`^#?${room}`) })).toBeVisible();
    await renameCategory('Projects', 'Teams');
    const roomId = await sidebar.locator('[data-room-target]').filter({ hasText: room })
      .getAttribute('data-room-target');
    expect(roomId).toBeTruthy();
    const drag = sidebar.getByRole('button', { name: 'Reorder category Inline category' });
    const destination = sidebar.getByRole('button', { name: /^Teams/ });
    await drag.scrollIntoViewIfNeeded();
    await destination.scrollIntoViewIfNeeded();
    const from = await drag.boundingBox();
    const to = await destination.boundingBox();
    if (!from || !to) throw new Error('Category drag targets are not visible');
    const start = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
    const end = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
    if (mobile) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [end] });
      await expect(sidebar.locator('[data-drag-preview]')).toContainText('Inline category');
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
    } else {
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      const targetRoom = sidebar.locator('[data-room-target]').filter({ hasText: anchorRoom });
      const targetRoomBox = await targetRoom.boundingBox();
      if (!targetRoomBox) throw new Error('Category-over-room target is not visible');
      await page.mouse.move(targetRoomBox.x + targetRoomBox.width / 2, targetRoomBox.y + targetRoomBox.height / 2);
      await expect(sidebar.locator('[data-drag-preview]')).toContainText('Inline category');
      const currentDestination = await destination.boundingBox();
      if (!currentDestination) throw new Error('Category drag destination is not visible');
      await page.mouse.move(currentDestination.x + currentDestination.width / 2, currentDestination.y + currentDestination.height / 2);
      await expect(sidebar.locator('[data-drag-preview]')).toContainText('Inline category');
      await expect(sidebar.locator('[data-category-section].app-drag-source')).toHaveCSS('opacity', '0');
      await page.mouse.up();
    }
    await expect.poll(() => sidebar.locator('[data-category-target] .app-category-toggle > span:first-child').allTextContents())
      .toEqual(['Rooms', 'Inline category', 'Teams']);
    await expect(drag).toBeFocused();
    await sidebar.getByRole('group', { name: 'Order' }).getByRole('radio', { name: 'Alphabetical' }).check();
    await expect(sidebar.getByRole('button', { name: 'Reorder category Rooms' })).toHaveCount(0);
    await setRoomOrder(sidebar, 'Teams', 'Activity');
    await expect(sidebar.getByRole('button', { name: new RegExp(`^Reorder room #?${room}$`) })).toHaveCount(0);
    await expect.poll(() => activityResponses.some(response => response.success === true && response.roomId === roomId)).toBe(true);
    await expect(sidebar.getByRole('alert')).toHaveCount(0);
    const previousPreferences = await page.evaluate(() => {
      const key = Object.keys(localStorage).find(value => value.startsWith('category-prefs:v1:'));
      return key ? localStorage.getItem(key) : null;
    });
    await sidebar.getByRole('button', { name: /^Inline category/ }).click();
    await expect.poll(() => page.evaluate(() => {
      const key = Object.keys(localStorage).find(value => value.startsWith('category-prefs:v1:'));
      return key ? localStorage.getItem(key) : null;
    })).not.toBe(previousPreferences);
    await page.reload();
    if (mobile) {
      await page.getByRole('region', { name: 'Messages and composer panel' })
        .getByRole('button', { name: 'Previous panel' }).click();
    }
    await expect(sidebar.getByRole('group', { name: 'Order' }).getByRole('radio', { name: 'Alphabetical' })).toBeChecked();
    await sidebar.getByLabel('Actions for Teams').click();
    const teamsMenu = sidebar.getByLabel('Actions for Teams').locator('..');
    const orderSubmenu = teamsMenu.getByRole('button', { name: 'Order by' });
    if (await orderSubmenu.getAttribute('aria-expanded') !== 'true') await orderSubmenu.click();
    const orderOptions = page.getByRole('group', { name: 'Teams room order' });
    await expect(orderOptions.getByRole('radio', { name: 'Activity' })).toBeChecked();
    await expect(orderOptions.locator('label').filter({ hasText: 'Activity' }).locator('svg')).toBeVisible();
    await sidebar.getByLabel('Actions for Teams').click();
    await expect(sidebar.getByRole('button', { name: /^Inline category/ })).toHaveAttribute('aria-expanded', 'false');
    await expect(sidebar.getByRole('button', { name: /^Teams/ }).locator('..').locator('..')
      .getByRole('button', { name: new RegExp(`^#?${room}`) })).toBeVisible();
    const inlineActions = sidebar.getByLabel('Actions for Inline category');
    if (mobile) await inlineActions.tap();
    else await inlineActions.click();
    const deleteAction = sidebar.getByRole('button', { name: 'Delete category' });
    if (mobile) await deleteAction.tap();
    else await deleteAction.click();
    const deleteDialog = page.getByRole('dialog', { name: 'Delete Inline category' });
    await deleteDialog.getByLabel('Move rooms to').selectOption({ label: 'Rooms' });
    const confirmDelete = deleteDialog.getByRole('button', { name: 'Delete category' });
    if (mobile) await confirmDelete.tap();
    else await confirmDelete.click();
    await expect(deleteDialog).toHaveCount(0);
    await expect(sidebar.getByRole('button', { name: /^Inline category/ })).toHaveCount(0);
    const roomActions = sidebar.getByLabel(`Actions for room ${room}`);
    await roomActions.click();
    await sidebar.getByRole('button', { name: 'Rename room', exact: true }).click();
    const renamedRoom = `日本語-${randomUUID().slice(0, 8)}`;
    const renameRoomDialog = page.getByRole('dialog', { name: `Rename room ${room}` });
    await expect(renameRoomDialog.getByLabel('Room name')).toBeFocused();
    await renameRoomDialog.getByLabel('Room name').fill(' GENERAL ');
    await expect(renameRoomDialog.getByRole('alert')).toContainText('already exists');
    await expect(renameRoomDialog.getByRole('button', { name: 'Rename room' })).toBeDisabled();
    await renameRoomDialog.getByLabel('Room name').fill('😀'.repeat(101));
    await expect(renameRoomDialog.getByRole('alert')).toContainText('at most 100 characters');
    await expect(renameRoomDialog.getByRole('button', { name: 'Rename room' })).toBeDisabled();
    await renameRoomDialog.getByLabel('Room name').fill(renamedRoom);
    await expect(renameRoomDialog.getByRole('alert')).toHaveCount(0);
    await renameRoomDialog.getByLabel('Room name').press('Enter');
    await expect(renameRoomDialog).toHaveCount(0);
    await expect(sidebar.getByLabel(`Actions for room ${renamedRoom}`)).toBeVisible();
    await expect(sidebar.locator(`[data-room-target="${roomId}"]`)).toContainText(renamedRoom);
    await page.reload();
    if (mobile) {
      await page.getByRole('region', { name: 'Messages and composer panel' })
        .getByRole('button', { name: 'Previous panel' }).click();
    }
    await sidebar.getByLabel(`Actions for room ${renamedRoom}`).click();
    await sidebar.getByRole('button', { name: 'Delete room', exact: true }).click();
    const roomDeleteDialog = page.getByRole('dialog', { name: `Delete room ${renamedRoom}` });
    await expect(roomDeleteDialog).toContainText('cannot be undone');
    await roomDeleteDialog.getByRole('button', { name: 'Delete room' }).click();
    await expect(roomDeleteDialog).toHaveCount(0);
    await expect(sidebar.locator(`[data-room-target="${roomId}"]`)).toHaveCount(0);
    await page.reload();
    if (mobile) {
      await page.getByRole('region', { name: 'Messages and composer panel' })
        .getByRole('button', { name: 'Previous panel' }).click();
    }
    await expect(sidebar.getByRole('heading', { name: 'Categories' })).toBeVisible();
    await expect(sidebar.getByLabel(`Actions for room ${renamedRoom}`)).toHaveCount(0);
    } finally {
      await isolatedServer.stop();
    }
  });
  });
}
