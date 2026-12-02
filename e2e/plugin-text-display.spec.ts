import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures/server';
import type { Page } from '@playwright/test';
import { startIsolatedServer } from './fixtures/server.mjs';
import { writeFile } from 'node:fs/promises';

const registerPluginUser=async(page:Page,url:string,username:string)=>{
  const password='Plugin-E2e-Password!927';
  await page.goto(url);
  await page.getByLabel('username:',{exact:true}).fill(username);
  await page.getByLabel('password:',{exact:true}).fill(password);
  await page.getByLabel('confirm password:',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Login / Create User',exact:true}).click();
  await expect(page.locator('#userDraftMessageInput')).toBeVisible();
};

test('Text plugin renders encrypted chat in a passive frame with trusted controls outside', async ({ page, isolatedServer }) => {
  const username = `plugin-${randomUUID().slice(0, 8)}`;
  const password = 'Plugin-E2e-Password!927';
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  await page.goto(`${isolatedServer.url}/login?server=default`);
  await page.getByLabel('username:', { exact: true }).fill(username);
  await page.getByLabel('password:', { exact: true }).fill(password);
  await page.getByLabel('confirm password:', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Login / Create User', exact: true }).click();
  const composer = page.locator('#userDraftMessageInput');
  await expect(composer).toBeVisible();
  await expect(page.getByRole('list', { name: 'Enabled room plugins' })).toContainText('Text');
  await expect(page.getByLabel('First-party, verified by app')).toBeVisible();
  const frameElement = page.getByTitle('Text display plugin');
  await expect(frameElement).toHaveAttribute('sandbox', 'allow-same-origin');
  const frame = page.frameLocator('iframe[title="Text display plugin"]');
  const body = `plugin-message-${randomUUID()}`;
  await composer.fill(body);
  await composer.press('Enter');
  await expect(frame.getByText(body, { exact: true })).toBeVisible();
  await expect(frame.locator('#userDraftMessageInput')).toHaveCount(0);
  await expect(frame.getByRole('list', { name: 'Enabled room plugins' })).toHaveCount(0);
  await expect(frame.locator('script')).toHaveCount(0);
  expect(failures).toEqual([]);
});

test('Tile World is opt-in per participant and shares encrypted deterministic state',async({browser},testInfo)=>{
  const isolatedServer=await startIsolatedServer();
  const aliceContext=await browser.newContext();
  const bobContext=await browser.newContext();
  const alice=await aliceContext.newPage();
  const bob=await bobContext.newPage();
  const diagnostics={socketEvents:0,verificationWarnings:0};
  for(const page of [alice,bob]) {
    page.on('websocket',socket=>socket.on('framereceived',({payload})=>{
      try {if(JSON.parse(payload.toString()).event==='serverModuleEvent') diagnostics.socketEvents++;} catch {}
    }));
    page.on('console',message=>{if(/serverModuleEvent|SERVER_MODULE_EVENT/.test(message.text())) diagnostics.verificationWarnings++;});
    await page.addInitScript(()=>{
      (window as Window&{__moduleDispatches?:number}).__moduleDispatches=0;
      window.addEventListener('chat-module-event',()=>{(window as Window&{__moduleDispatches:number}).__moduleDispatches++;});
    });
  }
  try {
    const aliceName=`game-alice-${randomUUID().slice(0,6)}`;
    const bobName=`game-bob-${randomUUID().slice(0,6)}`;
    await registerPluginUser(alice,`${isolatedServer.url}/login?server=default`,aliceName);
    await alice.getByRole('button',{name:'Create invite',exact:true}).click();
    const invite=await alice.getByLabel('Invite URL',{exact:true}).inputValue();
    await alice.getByRole('dialog',{name:'Invite link'}).getByRole('button',{name:'Close',exact:true}).click();
    await registerPluginUser(bob,invite,bobName);
    await expect(alice.getByRole('button',{name:`Actions for ${bobName}`,exact:true})).toBeVisible();
    const room=`game-${randomUUID().slice(0,6)}`;
    await alice.getByLabel('New Room Name:',{exact:true}).fill(room);
    await alice.getByRole('button',{name:'Make New Room',exact:true}).click();
    await alice.getByRole('radio',{name:'Tile World',exact:true}).check();
    await alice.getByRole('button',{name:'Create room',exact:true}).click();
    const chooseRoom=async(page:Page)=>{
      const button=page.getByRole('complementary',{name:'Rooms panel',exact:true})
        .getByRole('button',{name:new RegExp(`^#?${room}(?: \\(\\d+\\))?$`)});
      await expect(button).toBeVisible();await button.click();
    };
    await chooseRoom(alice);
    await chooseRoom(bob);
    await expect(alice.getByTitle('Tile World display plugin')).toHaveCount(0);
    await expect(bob.getByTitle('Tile World display plugin')).toHaveCount(0);
    const enableGame=async(page:Page)=>{
      await page.getByRole('button',{name:'Room plugins',exact:true}).click();
      const modal=page.getByRole('dialog',{name:'Room plugins',exact:true});
      await modal.getByRole('button',{name:'Review and enable',exact:true}).first().click();
      await page.getByRole('button',{name:'Enable in this room',exact:true}).click();
      await page.getByRole('button',{name:'Close dialog',exact:true}).click();
      await expect(page.getByTitle('Tile World display plugin')).toBeVisible();
    };
    await enableGame(alice);
    await expect(bob.getByTitle('Tile World display plugin')).toHaveCount(0);
    await enableGame(bob);
    const game=(page:Page)=>page.frameLocator('iframe[title="Tile World display plugin"]');
    await expect.poll(async()=>({
      players:(await game(alice).locator('body').innerText()).match(/\d+ players/)?.[0]||'none',
      socketEvents:diagnostics.socketEvents,
      hostDispatches:await alice.evaluate(()=>(window as Window&{__moduleDispatches:number}).__moduleDispatches),
      verificationWarnings:diagnostics.verificationWarnings,
    })).toMatchObject({players:'2 players'});
    await expect(game(bob).getByText(/2 players/)).toBeVisible();
    const terrain=async(page:Page)=>game(page).locator('[aria-hidden="true"][style*="background-color"]')
      .evaluateAll(nodes=>nodes.slice(0,625).map(node=>(node as HTMLElement).style.backgroundColor));
    expect(await terrain(alice)).toEqual(await terrain(bob));
    const requests:string[]=[];
    alice.on('request',request=>{
      if(request.method()==='POST'&&request.url().includes('/api/modules/events')) requests.push(request.postData()||'');
    });
    await game(alice).getByRole('button',{name:'Pick up',exact:true}).click();
    await expect.poll(()=>requests.length).toBeGreaterThan(0);
    for(const raw of requests) {
      const payload=JSON.parse(JSON.parse(raw).auth.payload);
      expect(typeof payload.ciphertext).toBe('string');
      expect(payload.payload).toBeUndefined();
      expect(payload.senderUserId).toBeUndefined();
    }
    const oldFrame=await alice.getByTitle('Tile World display plugin').elementHandle();
    await alice.getByRole('complementary',{name:'Rooms panel',exact:true})
      .getByRole('button',{name:/^#?general(?: \(\d+\))?$/}).click();
    await expect(alice.getByTitle('Tile World display plugin')).toHaveCount(0);
    expect(await oldFrame!.evaluate(element=>element.isConnected)).toBe(false);
  } finally {
    await writeFile(testInfo.outputPath('module-counters.json'),JSON.stringify({
      ...diagnostics,
      aliceHost:await alice.evaluate(()=>(window as Window&{__moduleDispatches:number}).__moduleDispatches).catch(()=>-1),
      bobHost:await bob.evaluate(()=>(window as Window&{__moduleDispatches:number}).__moduleDispatches).catch(()=>-1),
    }));
    await aliceContext.close();await bobContext.close();await isolatedServer.stop();
  }
});