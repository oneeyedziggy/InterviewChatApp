// Real-browser check for the encrypted MLS state store. Build mls-wasm/pkg first.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import typescript from 'typescript';

const directory = path.dirname(fileURLToPath(import.meta.url));
const pkg = path.join(directory, '..', '..', '..', 'mls-wasm', 'pkg');
const compile = async (file) =>
  typescript.transpileModule(await readFile(file, 'utf8'), {
    compilerOptions: {
      module: typescript.ModuleKind.ES2022,
      target: typescript.ScriptTarget.ES2022,
    },
  }).outputText;

const files = {
  '/src/utils/mls/stateStore.js': {
    type: 'text/javascript',
    body: await compile(path.join(directory, 'stateStore.ts')),
  },
  '/src/utils/crypto/sha256': {
    type: 'text/javascript',
    body: await compile(path.join(directory, '..', 'crypto', 'sha256.ts')),
  },
  '/pkg/chat_mls_wasm.js': {
    type: 'text/javascript',
    body: await readFile(path.join(pkg, 'chat_mls_wasm.js')),
  },
  '/pkg/chat_mls_wasm_bg.wasm': {
    type: 'application/wasm',
    body: await readFile(path.join(pkg, 'chat_mls_wasm_bg.wasm')),
  },
};

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext();
  await context.route('http://localhost/**', async (route) => {
    const requestPath = new URL(route.request().url()).pathname;
    if (requestPath === '/') {
      await route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
    } else if (Object.hasOwn(files, requestPath)) {
      const { type, body } = files[requestPath];
      await route.fulfill({ contentType: type, body });
    } else {
      await route.fulfill({ status: 404, body: 'Not found' });
    }
  });
  const page = await context.newPage();
  await page.goto('http://localhost/');

  const results = await page.evaluate(async () => {
    const { openMlsStateStore, packMlsState, MlsStateFencedError } = await import(
      '/src/utils/mls/stateStore.js'
    );
    const { default: init, MlsIdentity } = await import('/pkg/chat_mls_wasm.js');
    await init();

    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    let wraps = 0;
    const wrapper = {
      wrap: async (raw) => {
        wraps += 1;
        return btoa(String.fromCharCode(...raw));
      },
      unwrap: async (wrapped) => Uint8Array.from(atob(wrapped), (c) => c.charCodeAt(0)),
    };
    const errorOf = async (action) => {
      try {
        await action();
        return null;
      } catch (error) {
        return error;
      }
    };
    const changesOf = (device) => {
      const changes = device.take_changes();
      const out = [];
      for (let index = 0; index < changes.len(); index += 1) {
        out.push({ key: changes.key(index), value: changes.value(index) ?? null });
      }
      changes.free();
      return out;
    };
    const rawRecords = (name) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(['state', 'messages', 'application'], 'readonly');
          const keys = tx.objectStore('state').getAllKeys();
          const values = tx.objectStore('state').getAll();
          const messages = tx.objectStore('messages').getAllKeys();
          const applicationIds = tx.objectStore('application').getAllKeys();
          const applicationValues = tx.objectStore('application').getAll();
          tx.oncomplete = () => {
            db.close();
            resolve({
              ids: keys.result, values: values.result, messages: messages.result,
              applicationIds: applicationIds.result, applicationValues: applicationValues.result,
            });
          };
        };
      });
    const cloneLegacyDatabase = (source, target) =>
      new Promise((resolve, reject) => {
        const sourceOpen = indexedDB.open(source);
        sourceOpen.onerror = () => reject(sourceOpen.error);
        sourceOpen.onsuccess = () => {
          const sourceDb = sourceOpen.result;
          const read = sourceDb.transaction(['meta', 'state'], 'readonly');
          const metaKeys = read.objectStore('meta').getAllKeys();
          const metaValues = read.objectStore('meta').getAll();
          const stateKeys = read.objectStore('state').getAllKeys();
          const stateValues = read.objectStore('state').getAll();
          read.oncomplete = () => {
            sourceDb.close();
            const targetOpen = indexedDB.open(target, 1);
            targetOpen.onupgradeneeded = () => {
              targetOpen.result.createObjectStore('meta');
              targetOpen.result.createObjectStore('state');
            };
            targetOpen.onerror = () => reject(targetOpen.error);
            targetOpen.onsuccess = () => {
              const targetDb = targetOpen.result;
              const write = targetDb.transaction(['meta', 'state'], 'readwrite');
              metaKeys.result.forEach((key, index) =>
                write.objectStore('meta').put(metaValues.result[index], key),
              );
              stateKeys.result.forEach((key, index) =>
                write.objectStore('state').put(stateValues.result[index], key),
              );
              write.oncomplete = () => {
                targetDb.close();
                resolve();
              };
              write.onerror = () => reject(write.error);
            };
          };
          read.onerror = () => reject(read.error);
        };
      });
    const swapFirstTwoRecords = (name, storeName = 'state') =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(storeName, 'readwrite');
          const store = tx.objectStore(storeName);
          const keys = store.getAllKeys();
          const values = store.getAll();
          values.onsuccess = () => {
            store.put(values.result[1], keys.result[0]);
            store.put(values.result[0], keys.result[1]);
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      });

    const name = 'mls-state-test';
    const first = await openMlsStateStore({ name, wrapper, extraStores: ['messages'] });

    // Save a fresh identity and group, plus a message record in the same transaction.
    const alice = new MlsIdentity('alice', 'laptop');
    const aliceKey = hex(alice.signature_public_key());
    const groupId = encoder.encode('room-secret-name');
    alice.create_group(groupId);
    await first.commit(changesOf(alice), (tx) =>
      tx.objectStore('messages').put('message-1', 'm1'),
    );
    alice.confirm_changes();

    const ciphertext = alice.encrypt(groupId, encoder.encode('hello'), new Uint8Array());
    const sendChanges = changesOf(alice);
    const appKey = encoder.encode('room-secret-name');
    const appValue = encoder.encode('message-secret-plaintext');
    await first.commit(sendChanges, undefined, [{ key: appKey, value: appValue }]);
    alice.confirm_changes();
    alice.free();
    const appRead = decoder.decode(await first.getApplication(appKey));
    const appEntries = await first.loadApplication();

    await cloneLegacyDatabase(name, 'legacy-mls-state');
    const migrated = await openMlsStateStore({ name: 'legacy-mls-state', wrapper });
    const migratedState = await migrated.load();
    await migrated.commit([], undefined, [
      { key: appKey, value: appValue },
      { key: encoder.encode('another-key'), value: encoder.encode('another-value') },
    ]);
    const migratedApp = decoder.decode(await migrated.getApplication(appKey));
    migrated.close();
    const missingExtra = await errorOf(() =>
      openMlsStateStore({ name: 'legacy-mls-state', wrapper, extraStores: ['missing'] }),
    );
    await swapFirstTwoRecords('legacy-mls-state', 'application');
    const tamperedApplication = await openMlsStateStore({ name: 'legacy-mls-state', wrapper });
    const tamperedAppRead = await errorOf(() => tamperedApplication.getApplication(appKey));
    const tamperedAppLoad = await errorOf(() => tamperedApplication.loadApplication());
    tamperedApplication.close();

    const raw = await rawRecords(name);
    const groupIdHex = hex(groupId);
    const rawText = JSON.stringify(raw.ids) + raw.values.map((v) => hex(new Uint8Array(v.ciphertext))).join('');
    const rawAppText = JSON.stringify(raw.applicationIds) +
      raw.applicationValues.map((value) => hex(new Uint8Array(value.ciphertext))).join('');
    const failingExtra = await errorOf(() =>
      first.commit([{ key: encoder.encode('extra'), value: encoder.encode('v') }], () => {
        throw new Error('extra write failed');
      }, [{ key: appKey, value: encoder.encode('modified') }]),
    );
    const afterFailedExtra = (await rawRecords(name)).ids.length;
    const failedExtraPreservedApp = decoder.decode(await first.getApplication(appKey)) === appRead;

    const restored = MlsIdentity.restore(packMlsState(await first.load()));
    const restoredKeySame = hex(restored.signature_public_key()) === aliceKey;
    const restoredEpoch = Number(restored.group_epoch(groupId));
    const restoredHasGroup = restored.has_group(groupId);

    // A new owner opens the store; the old owner's writes are fenced off.
    const second = await openMlsStateStore({ name, wrapper, extraStores: ['messages'] });
    const fenced = await errorOf(() => first.getApplication(appKey));
    const firstClosed = await errorOf(() => first.load());
    const loadedBySecond = (await second.load()).length;
    const applicationBySecond = decoder.decode(await second.getApplication(appKey));
    await second.commit([], undefined, [{ key: appKey, value: null }]);
    const applicationDeleted = (await second.getApplication(appKey)) === undefined;

    // Deletions remove records.
    const deleteKey = encoder.encode('temporary');
    await second.commit([{ key: deleteKey, value: encoder.encode('x') }]);
    const withTemporary = (await second.load()).length;
    await second.commit([{ key: deleteKey, value: null }]);
    const withoutTemporary = (await second.load()).length;

    const readsTemporary = (await second.load()).some(
      (entry) => decoder.decode(entry.key) === 'temporary',
    );
    restored.free();
    second.close();

    await swapFirstTwoRecords(name);
    const third = await openMlsStateStore({ name, wrapper, extraStores: ['messages'] });
    const swapped = await errorOf(() => third.load());
    third.close();

    const otherKey = await openMlsStateStore({
      name,
      wrapper: { ...wrapper, unwrap: async () => crypto.getRandomValues(new Uint8Array(64)) },
      extraStores: ['messages'],
    });
    const wrongKey = await errorOf(() => otherKey.load());
    otherKey.close();

    return {
      generations: [first.generation, second.generation],
      wraps,
      messagesStored: raw.messages,
      idsAreOpaque: raw.ids.every((id) => /^[0-9a-f]{64}$/.test(id)),
      groupIdHidden: !rawText.includes(groupIdHex),
      appRead, applicationBySecond, applicationDeleted,
      appEntriesValid:
        appEntries.length === 1 &&
        decoder.decode(appEntries[0].key) === 'room-secret-name' &&
        decoder.decode(appEntries[0].value) === appRead,
      appIdsOpaque: raw.applicationIds.every((id) => /^app:[0-9a-f]{64}$/.test(id)),
      appSecretsHidden:
        !rawAppText.includes(hex(appKey)) && !rawAppText.includes(hex(appValue)),
      migratedStatePreserved: migratedState.length === raw.ids.length,
      migratedApp,
      tamperedAppRejected: tamperedAppRead !== null && tamperedAppLoad !== null,
      missingExtra: missingExtra?.message ?? null,
      failingExtra: failingExtra?.message ?? null,
      failedExtraWroteNothing: afterFailedExtra === raw.ids.length,
      failedExtraPreservedApp,
      sentCiphertext: ciphertext.length > 0,
      restoredKeySame,
      restoredEpoch,
      restoredHasGroup,
      fencedIsTyped: fenced instanceof MlsStateFencedError,
      firstClosed: firstClosed?.message ?? null,
      loadedBySecond: loadedBySecond === raw.ids.length,
      deletion: [withTemporary - loadedBySecond, withoutTemporary - loadedBySecond],
      readsTemporary,
      swappedRejected: swapped !== null,
      wrongKeyRejected: wrongKey !== null,
    };
  });

  assert.deepEqual(results.generations, [1, 2]);
  assert.equal(results.wraps, 1);
  assert.deepEqual(results.messagesStored, ['m1']);
  assert.equal(results.idsAreOpaque, true);
  assert.equal(results.groupIdHidden, true);
  assert.equal(results.appRead, 'message-secret-plaintext');
  assert.equal(results.applicationBySecond, results.appRead);
  assert.equal(results.applicationDeleted, true);
  assert.equal(results.appEntriesValid, true);
  assert.equal(results.appIdsOpaque, true);
  assert.equal(results.appSecretsHidden, true);
  assert.equal(results.migratedStatePreserved, true);
  assert.equal(results.migratedApp, results.appRead);
  assert.equal(results.tamperedAppRejected, true);
  assert.match(results.missingExtra, /missing object store/);
  assert.equal(results.failingExtra, 'extra write failed');
  assert.equal(results.failedExtraWroteNothing, true);
  assert.equal(results.failedExtraPreservedApp, true);
  assert.equal(results.sentCiphertext, true);
  assert.equal(results.restoredKeySame, true);
  assert.equal(results.restoredEpoch, 0);
  assert.equal(results.restoredHasGroup, true);
  assert.equal(results.fencedIsTyped, true);
  assert.match(results.firstClosed, /closed/);
  assert.equal(results.loadedBySecond, true);
  assert.deepEqual(results.deletion, [1, 0]);
  assert.equal(results.readsTemporary, false);
  assert.equal(results.swappedRejected, true);
  assert.equal(results.wrongKeyRejected, true);
  console.log('MLS state store browser checks passed');
} finally {
  await browser.close();
}
