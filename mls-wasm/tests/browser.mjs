import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium } from '@playwright/test';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const files = {
  '/pkg/chat_mls_wasm.js': ['chat_mls_wasm.js', 'text/javascript'],
  '/pkg/chat_mls_wasm_bg.wasm': ['chat_mls_wasm_bg.wasm', 'application/wasm'],
};

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.route('http://localhost/**', async (route) => {
    const requestPath = new URL(route.request().url()).pathname;
    if (requestPath === '/') {
      await route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
      return;
    }
    const file = files[requestPath];
    if (!file) {
      await route.fulfill({ status: 404, body: 'Not found' });
      return;
    }
    await route.fulfill({
      contentType: file[1],
      body: await readFile(path.join(root, 'pkg', file[0])),
    });
  });
  await page.goto('http://localhost/');
  assert.equal(await page.evaluate(() => window.isSecureContext), true);
  const results = await page.evaluate(async () => {
    const { default: init, MlsIdentity, inspect_key_package } = await import(
      '/pkg/chat_mls_wasm.js'
    );
    await init();

    const alice = new MlsIdentity('alice', 'laptop');
    const anotherDevice = new MlsIdentity('alice', 'phone');
    const escapedIdentity = new MlsIdentity('a"\\lice', 'p\u00e9');
    const first = alice.create_key_package();
    const second = alice.create_key_package();
    const info = inspect_key_package(first);
    const sameBytes = (a, b) =>
      a.length === b.length && a.every((byte, index) => byte === b[index]);
    const rejects = (action) => {
      try {
        action();
        return false;
      } catch {
        return true;
      }
    };
    const tampered = first.slice();
    tampered[tampered.length - 1] ^= 1;
    const withTrailingByte = new Uint8Array(first.length + 1);
    withTrailingByte.set(first);

    return {
      credential: JSON.parse(new TextDecoder().decode(info.credential)),
      publicKeyMatches: sameBytes(
        info.signature_public_key,
        alice.signature_public_key(),
      ),
      publicKeyLength: alice.signature_public_key().length,
      supportsDmBinding: info.supports_dm_binding,
      differentDevicesHaveDifferentKeys: !sameBytes(
        alice.signature_public_key(),
        anotherDevice.signature_public_key(),
      ),
      escapedCredential: JSON.parse(
        new TextDecoder().decode(
          inspect_key_package(escapedIdentity.create_key_package()).credential,
        ),
      ),
      packagesDiffer: !sameBytes(first, second),
      tamperedRejected: rejects(() => inspect_key_package(tampered)),
      trailingByteRejected: rejects(() => inspect_key_package(withTrailingByte)),
      malformedRejected: rejects(() => inspect_key_package(new Uint8Array([0]))),
      emptyIdentityRejected: rejects(() => new MlsIdentity('', 'device')),
      whitespaceIdentityRejected: rejects(() => new MlsIdentity('user', ' ')),
      oversizedIdentityRejected: rejects(
        () => new MlsIdentity('a'.repeat(1025), 'device'),
      ),
    };
  });

  assert.deepEqual(results.credential, { deviceId: 'laptop', userId: 'alice' });
  assert.equal(results.publicKeyMatches, true);
  assert.equal(results.publicKeyLength, 32);
  assert.equal(results.supportsDmBinding, true);
  assert.equal(results.differentDevicesHaveDifferentKeys, true);
  assert.deepEqual(results.escapedCredential, { deviceId: 'p\u00e9', userId: 'a"\\lice' });
  assert.equal(results.packagesDiffer, true);
  assert.equal(results.tamperedRejected, true);
  assert.equal(results.trailingByteRejected, true);
  assert.equal(results.malformedRejected, true);
  assert.equal(results.emptyIdentityRejected, true);
  assert.equal(results.whitespaceIdentityRejected, true);
  assert.equal(results.oversizedIdentityRejected, true);
  console.log('OpenMLS browser identity and KeyPackage checks passed');

  const group = await page.evaluate(async () => {
    const { default: init, MlsIdentity } = await import('/pkg/chat_mls_wasm.js');
    await init();

    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const groupId = encoder.encode('room-1');
    const errorOf = (action) => {
      try {
        action();
        return null;
      } catch (error) {
        return String(error?.message ?? error);
      }
    };
    const concat = (...parts) => {
      const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
      let offset = 0;
      for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
      }
      return out;
    };
    const sameBytes = (a, b) =>
      !!a && !!b && a.length === b.length && a.every((byte, index) => byte === b[index]);
    const read = (device, bytes) => {
      const result = device.process(groupId, bytes);
      return {
        kind: result.kind,
        senderLeaf: result.sender_leaf,
        identity: result.identity ? JSON.parse(result.identity) : null,
        signatureKey: result.signature_key ?? null,
        epoch: Number(result.epoch),
        aad: decoder.decode(result.aad),
        text: result.plaintext ? decoder.decode(result.plaintext) : null,
        commit: result.commit ? JSON.parse(result.commit) : null,
      };
    };
    const identities = (members) => members.map((member) => JSON.parse(member.identity));

    const alice = new MlsIdentity('alice', 'laptop');
    const bob = new MlsIdentity('bob', 'phone');
    const carol = new MlsIdentity('carol', 'tablet');
    const erin = new MlsIdentity('erin', 'desktop');
    const out = {};

    alice.create_group(groupId);
    out.duplicateGroupError = errorOf(() => alice.create_group(groupId));
    const addBob = alice.add_members(groupId, bob.create_key_package());
    out.encryptWhilePendingError = errorOf(() =>
      alice.encrypt(groupId, encoder.encode('x'), new Uint8Array()),
    );
    alice.merge_pending_commit(groupId);
    const bobWelcome = JSON.parse(bob.stage_welcome(addBob.welcome));
    out.bobWelcome = {
      sender: JSON.parse(bobWelcome.sender.identity),
      members: identities(bobWelcome.members),
      ownLeaf: bobWelcome.ownLeaf,
      hasGroupBeforeAccept: bob.has_group(groupId),
    };
    bob.accept_welcome(groupId);

    const hello = alice.encrypt(groupId, encoder.encode('hello bob'), encoder.encode('aad-marker'));
    const tampered = hello.slice();
    const marker = encoder.encode('aad-marker');
    const markerAt = tampered.findIndex((_, index) =>
      marker.every((byte, offset) => tampered[index + offset] === byte),
    );
    tampered[markerAt] ^= 1;
    out.aadTamperError = errorOf(() => bob.process(groupId, tampered));
    const bobReadsHello = read(bob, hello);
    out.helloKeyIsAlice = sameBytes(bobReadsHello.signatureKey, alice.signature_public_key());
    delete bobReadsHello.signatureKey;
    out.bobReadsHello = bobReadsHello;
    out.aliceOwnEcho = read(alice, hello).kind;
    out.bobReply = read(alice, bob.encrypt(groupId, encoder.encode('hi alice'), new Uint8Array()));
    out.wrongGroupError = errorOf(() => bob.process(encoder.encode('room-2'), hello));

    out.duplicateAddError = errorOf(() =>
      alice.add_members(groupId, bob.create_key_package()),
    );
    const addTwo = alice.add_members(
      groupId,
      concat(carol.create_key_package(), erin.create_key_package()),
    );
    alice.merge_pending_commit(groupId);
    const bobSeesAdd = read(bob, addTwo.commit);
    out.bobSeesAdd = {
      kind: bobSeesAdd.kind,
      committer: bobSeesAdd.identity,
      added: bobSeesAdd.commit.added.map((member) => JSON.parse(member.identity)),
      newEpoch: bobSeesAdd.commit.newEpoch,
      epochBeforeAccept: Number(bob.group_epoch(groupId)),
      encryptWhileStagedError: errorOf(() =>
        bob.encrypt(groupId, encoder.encode('x'), new Uint8Array()),
      ),
    };
    bob.accept_staged_commit(groupId);
    out.bobEpochAfterAccept = Number(bob.group_epoch(groupId));
    carol.stage_welcome(addTwo.welcome);
    carol.accept_welcome(groupId);
    erin.stage_welcome(addTwo.welcome);
    erin.accept_welcome(groupId);
    out.carolCannotReadPreJoin = errorOf(() => carol.process(groupId, hello)) !== null;

    // Bob goes offline while traffic and an epoch change happen.
    const offline = [];
    offline.push(alice.encrypt(groupId, encoder.encode('m1'), new Uint8Array()));
    offline.push(carol.encrypt(groupId, encoder.encode('m2'), new Uint8Array()));
    for (const message of offline) {
      read(erin, message);
    }
    const update = alice.self_update(groupId);
    alice.merge_pending_commit(groupId);
    offline.push(update.commit);
    out.carolSeesUpdate = read(carol, update.commit).commit;
    carol.accept_staged_commit(groupId);
    const erinSeesUpdate = read(erin, update.commit);
    erin.reject_staged_commit(groupId);
    out.erinEpochAfterReject = Number(erin.group_epoch(groupId));
    const m3 = alice.encrypt(groupId, encoder.encode('m3'), new Uint8Array());
    offline.push(m3);
    out.erinCannotReadNewEpoch = errorOf(() => erin.process(groupId, m3)) !== null;
    out.erinRejectedKind = erinSeesUpdate.kind;
    out.bobCatchUp = offline.map((message) => {
      const result = read(bob, message);
      if (result.kind === 'commit') bob.accept_staged_commit(groupId);
      return result.kind === 'commit'
        ? `commit:${result.identity.userId}`
        : `${result.identity.userId}:${result.text}`;
    });

    const lastWordEpoch = bob.group_epoch(groupId);
    const lastWord = bob.encrypt(groupId, encoder.encode('last word'), new Uint8Array());
    const bobLeaf = bob.own_leaf(groupId);
    const removeBob = alice.remove_members(groupId, new Uint32Array([bobLeaf]));
    alice.merge_pending_commit(groupId);
    const carolSeesRemove = read(carol, removeBob.commit);
    carol.accept_staged_commit(groupId);
    const bobSeesRemove = read(bob, removeBob.commit);
    bob.accept_staged_commit(groupId);
    out.removal = {
      removed: carolSeesRemove.commit.removed.map((member) => JSON.parse(member.identity)),
      carolSelfRemoved: carolSeesRemove.commit.selfRemoved,
      bobSelfRemoved: bobSeesRemove.commit.selfRemoved,
      bobHasGroup: bob.has_group(groupId),
      members: identities(JSON.parse(alice.members(groupId))),
    };
    const afterRemoval = alice.encrypt(groupId, encoder.encode('after'), new Uint8Array());
    out.carolReadsAfterRemoval = read(carol, afterRemoval).text;
    out.bobCannotReadAfterRemoval = errorOf(() => bob.process(groupId, afterRemoval)) !== null;
    // Dave takes Bob's vacated leaf before Carol reads Bob's delayed message.
    const dave = new MlsIdentity('dave', 'watch');
    const addDave = alice.add_members(groupId, dave.create_key_package());
    alice.merge_pending_commit(groupId);
    read(carol, addDave.commit);
    carol.accept_staged_commit(groupId);
    const late = read(carol, lastWord);
    out.lateEpochMembers = identities(JSON.parse(carol.members_at_epoch(groupId, lastWordEpoch)));
    out.currentEpochMembers = identities(JSON.parse(carol.members_at_epoch(groupId, carol.group_epoch(groupId))));
    out.missingEpochError = errorOf(() => carol.members_at_epoch(groupId, 999n));
    out.lateAttribution = {
      identity: late.identity,
      text: late.text,
      senderLeaf: late.senderLeaf,
      daveLeaf: JSON.parse(carol.members(groupId)).find(
        (member) => JSON.parse(member.identity).userId === 'dave',
      ).leaf,
      keyIsBob: sameBytes(late.signatureKey, bob.signature_public_key()),
      keyIsDave: sameBytes(late.signatureKey, dave.signature_public_key()),
    };
    out.unknownLeafError = errorOf(() =>
      alice.remove_members(groupId, new Uint32Array([99])),
    );
    return out;
  });

  assert.match(group.duplicateGroupError, /already exists/);
  assert.match(group.encryptWhilePendingError, /awaiting acknowledgement/);
  assert.deepEqual(group.bobWelcome, {
    sender: { deviceId: 'laptop', userId: 'alice' },
    members: [
      { deviceId: 'laptop', userId: 'alice' },
      { deviceId: 'phone', userId: 'bob' },
    ],
    ownLeaf: 1,
    hasGroupBeforeAccept: false,
  });
  assert.notEqual(group.aadTamperError, null);
  assert.deepEqual(group.bobReadsHello, {
    kind: 'application',
    senderLeaf: 0,
    identity: { deviceId: 'laptop', userId: 'alice' },
    epoch: 1,
    aad: 'aad-marker',
    text: 'hello bob',
    commit: null,
  });
  assert.equal(group.helloKeyIsAlice, true);
  assert.equal(group.aliceOwnEcho, 'own');
  assert.equal(group.bobReply.text, 'hi alice');
  assert.deepEqual(group.bobReply.identity, { deviceId: 'phone', userId: 'bob' });
  assert.equal(group.bobReply.senderLeaf, 1);
  assert.match(group.wrongGroupError, /different group/);
  assert.match(group.duplicateAddError, /Duplicate member identity/);
  assert.deepEqual(group.bobSeesAdd, {
    kind: 'commit',
    committer: { deviceId: 'laptop', userId: 'alice' },
    added: [
      { deviceId: 'tablet', userId: 'carol' },
      { deviceId: 'desktop', userId: 'erin' },
    ],
    newEpoch: 2,
    epochBeforeAccept: 1,
    encryptWhileStagedError: 'Commit decision pending',
  });
  assert.equal(group.bobEpochAfterAccept, 2);
  assert.equal(group.carolCannotReadPreJoin, true);
  assert.equal(group.carolSeesUpdate.committerLeaf, 0);
  assert.equal(group.carolSeesUpdate.updated.length, 1);
  assert.equal(group.erinRejectedKind, 'commit');
  assert.equal(group.erinEpochAfterReject, 2);
  assert.equal(group.erinCannotReadNewEpoch, true);
  assert.deepEqual(group.bobCatchUp, ['alice:m1', 'carol:m2', 'commit:alice', 'alice:m3']);
  assert.deepEqual(group.removal, {
    removed: [{ deviceId: 'phone', userId: 'bob' }],
    carolSelfRemoved: false,
    bobSelfRemoved: true,
    bobHasGroup: false,
    members: [
      { deviceId: 'laptop', userId: 'alice' },
      { deviceId: 'tablet', userId: 'carol' },
      { deviceId: 'desktop', userId: 'erin' },
    ],
  });
  assert.equal(group.carolReadsAfterRemoval, 'after');
  assert.equal(group.bobCannotReadAfterRemoval, true);
  assert.deepEqual(group.lateAttribution, {
    identity: { deviceId: 'phone', userId: 'bob' },
    text: 'last word',
    senderLeaf: 1,
    daveLeaf: 1,
    keyIsBob: true,
    keyIsDave: false,
  });
  assert.deepEqual(group.lateEpochMembers.map((member) => member.userId).sort(),
    ['alice', 'bob', 'carol', 'erin']);
  assert.deepEqual(group.currentEpochMembers.map((member) => member.userId).sort(),
    ['alice', 'carol', 'dave', 'erin']);
  assert.match(group.missingEpochError, /roster.*unavailable/i);
  assert.match(group.unknownLeafError, /Unknown member leaf/);
  console.log('OpenMLS browser group operation checks passed');

  const persistence = await page.evaluate(async () => {
    const { default: init, MlsIdentity } = await import('/pkg/chat_mls_wasm.js');
    await init();

    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const groupId = encoder.encode('saved-room');
    const errorOf = (action) => {
      try {
        action();
        return null;
      } catch (error) {
        return String(error?.message ?? error);
      }
    };
    const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    const sameBytes = (a, b) =>
      !!a && !!b && a.length === b.length && a.every((byte, index) => byte === b[index]);
    // Simulates the IndexedDB store: applies a change set, then confirms it.
    const save = (device, store) => {
      const changes = device.take_changes();
      let deletions = 0;
      for (let index = 0; index < changes.len(); index += 1) {
        const key = changes.key(index);
        const value = changes.value(index);
        if (value === undefined || value === null) {
          store.delete(hex(key));
          deletions += 1;
        } else {
          store.set(hex(key), [key, value]);
        }
      }
      const count = changes.len();
      changes.free();
      device.confirm_changes();
      return { count, deletions };
    };
    const pack = (store) => {
      const parts = [];
      const length = (n) => {
        const out = new Uint8Array(4);
        new DataView(out.buffer).setUint32(0, n);
        return out;
      };
      for (const [key, value] of store.values()) {
        parts.push(length(key.length), key, length(value.length), value);
      }
      const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
      let offset = 0;
      for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
      }
      return out;
    };
    const text = (device, bytes) => {
      const result = device.process(groupId, bytes);
      return {
        text: result.plaintext ? decoder.decode(result.plaintext) : null,
        signatureKey: result.signature_key ?? null,
      };
    };

    const aliceStore = new Map();
    const bobStore = new Map();
    const alice = new MlsIdentity('alice', 'laptop');
    const aliceKey = alice.signature_public_key();
    alice.create_group(groupId);
    const bob = new MlsIdentity('bob', 'phone');
    const bobPackage = bob.create_key_package();
    save(bob, bobStore);
    const add = alice.add_members(groupId, bobPackage);
    alice.merge_pending_commit(groupId);
    save(alice, aliceStore);

    bob.stage_welcome(add.welcome);
    const saveWhileDecisionPending = errorOf(() => bob.take_changes());
    bob.accept_welcome(groupId);
    const bobJoinSave = save(bob, bobStore);

    alice.take_changes().free();
    const encryptBeforeConfirm = errorOf(() =>
      alice.encrypt(groupId, encoder.encode('blocked'), new Uint8Array()),
    );
    alice.confirm_changes();
    const nothingChanged = save(alice, aliceStore).count;

    const first = alice.encrypt(groupId, encoder.encode('first'), new Uint8Array());
    save(alice, aliceStore);
    const restoredBob = MlsIdentity.restore(pack(bobStore));
    bob.free();
    const restoredReadsFirst = text(restoredBob, first);
    save(restoredBob, bobStore);

    // Bob decrypts but crashes before saving, so the message is redelivered.
    const second = alice.encrypt(groupId, encoder.encode('second'), new Uint8Array());
    save(alice, aliceStore);
    const unsavedRead = text(restoredBob, second).text;
    restoredBob.free();
    const afterCrash = MlsIdentity.restore(pack(bobStore));
    const redeliveredRead = text(afterCrash, second).text;
    save(afterCrash, bobStore);
    const replayAfterSave = errorOf(() => afterCrash.process(groupId, second)) !== null;

    alice.free();
    const restoredAlice = MlsIdentity.restore(pack(aliceStore));
    const restoredAliceKeySame = sameBytes(restoredAlice.signature_public_key(), aliceKey);
    const update = restoredAlice.self_update(groupId);
    restoredAlice.merge_pending_commit(groupId);
    save(restoredAlice, aliceStore);
    const commitKind = afterCrash.process(groupId, update.commit).kind;
    afterCrash.accept_staged_commit(groupId);
    save(afterCrash, bobStore);
    const third = restoredAlice.encrypt(groupId, encoder.encode('third'), new Uint8Array());
    save(restoredAlice, aliceStore);
    afterCrash.free();
    const finalBob = MlsIdentity.restore(pack(bobStore));
    const finalRead = text(finalBob, third);
    const finalEpoch = Number(finalBob.group_epoch(groupId));

    const removal = restoredAlice.remove_members(groupId, [finalBob.own_leaf(groupId)]);
    restoredAlice.merge_pending_commit(groupId);
    save(restoredAlice, aliceStore);
    finalBob.process(groupId, removal.commit);
    finalBob.accept_staged_commit(groupId);
    const removalSave = save(finalBob, bobStore);
    finalBob.free();
    const removedBob = MlsIdentity.restore(pack(bobStore));

    const truncated = pack(aliceStore).slice(0, 10);
    const pendingStore = new Map();
    const pendingGroup = encoder.encode('pending-save-test');
    const pendingDevice = new MlsIdentity('pending', 'device');
    const pendingRecipient = new MlsIdentity('recipient', 'device');
    pendingDevice.create_group(pendingGroup);
    save(pendingDevice, pendingStore);
    const pendingUpdate = pendingDevice.add_members(
      pendingGroup, pendingRecipient.create_key_package(),
    );
    const pendingSaveError = errorOf(() => save(pendingDevice, pendingStore));
    let restoredPendingBlocksSend = false;
    let restoredPendingMerged = false;
    let restoredPendingCanMessage = false;
    if (!pendingSaveError) {
      pendingDevice.free();
      const restoredPending = MlsIdentity.restore(pack(pendingStore));
      restoredPendingBlocksSend = errorOf(() =>
        restoredPending.encrypt(pendingGroup, encoder.encode('blocked'), new Uint8Array()),
      ) !== null;
      restoredPendingMerged = errorOf(() => restoredPending.merge_pending_commit(pendingGroup)) === null;
      if (restoredPendingMerged) {
        save(restoredPending, pendingStore);
        pendingRecipient.stage_welcome(pendingUpdate.welcome);
        pendingRecipient.accept_welcome(pendingGroup);
        const message = restoredPending.encrypt(
          pendingGroup, encoder.encode('after restored invitation'), new Uint8Array(),
        );
        const received = pendingRecipient.process(pendingGroup, message);
        restoredPendingCanMessage = decoder.decode(received.plaintext) === 'after restored invitation';
        received.free();
      }
      restoredPending.free();
    } else {
      pendingDevice.free();
    }
    pendingUpdate.free();
    pendingRecipient.free();
    return {
      pendingSaveError, restoredPendingBlocksSend, restoredPendingMerged, restoredPendingCanMessage,
      saveWhileDecisionPending,
      bobJoinDeletedKeyPackage: bobJoinSave.deletions > 0,
      encryptBeforeConfirm,
      nothingChanged,
      restoredReadsFirst: {
        text: restoredReadsFirst.text,
        keyIsAlice: sameBytes(restoredReadsFirst.signatureKey, aliceKey),
      },
      unsavedRead,
      redeliveredRead,
      replayAfterSave,
      restoredAliceKeySame,
      commitKind,
      finalRead: {
        text: finalRead.text,
        keyIsAlice: sameBytes(finalRead.signatureKey, aliceKey),
        epoch: finalEpoch,
      },
      removalDeletedState: removalSave.deletions > 0,
      removedBobHasGroup: removedBob.has_group(groupId),
      truncatedError: errorOf(() => MlsIdentity.restore(truncated)),
      emptyError: errorOf(() => MlsIdentity.restore(new Uint8Array())),
    };
  });

  assert.match(persistence.saveWhileDecisionPending, /decision pending/);
  assert.equal(persistence.pendingSaveError, null);
  assert.equal(persistence.restoredPendingBlocksSend, true);
  assert.equal(persistence.restoredPendingMerged, true);
  assert.equal(persistence.restoredPendingCanMessage, true);
  assert.equal(persistence.bobJoinDeletedKeyPackage, true);
  assert.match(persistence.encryptBeforeConfirm, /not yet saved/);
  assert.equal(persistence.nothingChanged, 0);
  assert.deepEqual(persistence.restoredReadsFirst, { text: 'first', keyIsAlice: true });
  assert.equal(persistence.unsavedRead, 'second');
  assert.equal(persistence.redeliveredRead, 'second');
  assert.equal(persistence.replayAfterSave, true);
  assert.equal(persistence.restoredAliceKeySame, true);
  assert.equal(persistence.commitKind, 'commit');
  assert.deepEqual(persistence.finalRead, { text: 'third', keyIsAlice: true, epoch: 2 });
  assert.equal(persistence.removalDeletedState, true);
  assert.equal(persistence.removedBobHasGroup, false);
  assert.match(persistence.truncatedError, /Truncated state/);
  assert.match(persistence.emptyError, /Missing identity record/);
  console.log('OpenMLS browser persistence checks passed');

  const binding = await page.evaluate(async () => {
    const { default: init, MlsIdentity } = await import('/pkg/chat_mls_wasm.js');
    await init();
    const groupId = new Uint8Array(32).fill(1);
    const otherGroup = new Uint8Array(32).fill(2);
    const args = ['server-a', 'room-1', 'alice', 'bob'];
    const errorOf = (action) => {
      try {
        action();
        return null;
      } catch (error) {
        return String(error);
      }
    };
    const fixture = (bound = true) => {
      const alice = new MlsIdentity('alice', 'laptop');
      const bob = new MlsIdentity('bob', 'phone');
      if (bound) alice.create_dm_group(groupId, ...args);
      else alice.create_group(groupId);
      const add = alice.add_members(groupId, bob.create_key_package());
      alice.merge_pending_commit(groupId);
      return { alice, bob, welcome: add.welcome };
    };
    const failWelcome = (bound, id, expected) => {
      const { alice, bob, welcome } = fixture(bound);
      const error = errorOf(() => bob.stage_dm_welcome(welcome, id, ...expected));
      alice.free();
      bob.free();
      return error;
    };
    const { alice, bob, welcome } = fixture();
    const outsider = new MlsIdentity('mallory', 'phone');
    const shortGroup = errorOf(() =>
      outsider.create_dm_group(new Uint8Array([1]), ...args),
    );
    const outsiderAdd = errorOf(() =>
      alice.add_members(groupId, outsider.create_key_package()),
    );
    const wrongCreator = errorOf(() =>
      outsider.create_dm_group(otherGroup, ...args),
    );
    const wrongGroup = failWelcome(true, otherGroup, args);
    const wrongAudience = failWelcome(true, groupId, ['server-b', 'room-1', 'alice', 'bob']);
    const wrongRoom = failWelcome(true, groupId, ['server-a', 'room-2', 'alice', 'bob']);
    const wrongParticipant = failWelcome(true, groupId, ['server-a', 'room-1', 'alice', 'mallory']);
    const unbound = failWelcome(false, groupId, args);
    const view = JSON.parse(bob.stage_dm_welcome(
      welcome, groupId, 'server-a', 'room-1', 'bob', 'alice',
    ));
    bob.accept_welcome(groupId);
    bob.verify_dm_group(groupId, ...args);
    const wrongLoadedRoom = errorOf(() =>
      bob.verify_dm_group(groupId, 'server-a', 'room-2', 'alice', 'bob'),
    );
    const update = alice.self_update(groupId);
    alice.merge_pending_commit(groupId);
    const commit = bob.process(groupId, update.commit);
    bob.accept_staged_commit(groupId);
    bob.verify_dm_group(groupId, ...args);
    const epoch = Number(bob.group_epoch(groupId));
    const secondAlice = new MlsIdentity('alice', 'tablet');
    const secondAdd = alice.add_members(groupId, secondAlice.create_key_package());
    alice.merge_pending_commit(groupId);
    bob.process(groupId, secondAdd.commit);
    bob.accept_staged_commit(groupId);
    secondAlice.stage_dm_welcome(secondAdd.welcome, groupId, ...args);
    secondAlice.accept_welcome(groupId);
    secondAlice.verify_dm_group(groupId, ...args);
    const secondDeviceMembers = JSON.parse(secondAlice.members(groupId)).length;

    const changes = bob.take_changes();
    const parts = [];
    const length = (n) => {
      const bytes = new Uint8Array(4);
      new DataView(bytes.buffer).setUint32(0, n);
      return bytes;
    };
    for (let i = 0; i < changes.len(); i++) {
      const key = changes.key(i);
      const value = changes.value(i);
      if (value) parts.push(length(key.length), key, length(value.length), value);
    }
    changes.free();
    bob.confirm_changes();
    const packed = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      packed.set(part, offset);
      offset += part.length;
    }
    const restored = MlsIdentity.restore(packed);
    restored.verify_dm_group(groupId, ...args);
    const restoredMembers = JSON.parse(restored.members(groupId)).length;
    restored.free();
    alice.free();
    bob.free();
    outsider.free();
    secondAlice.free();
    return {
      shortGroup, outsiderAdd, wrongCreator, wrongGroup, wrongAudience, wrongRoom,
      wrongParticipant, unbound, wrongLoadedRoom, members: view.members.length,
      commitKind: commit.kind, epoch, secondDeviceMembers, restoredMembers,
    };
  });
  assert.match(binding.shortGroup, /must be 32 bytes/);
  assert.match(binding.outsiderAdd, /not a DM participant/);
  assert.match(binding.wrongCreator, /not a DM participant/);
  assert.match(binding.wrongGroup, /different group/);
  assert.match(binding.wrongAudience, /does not match/);
  assert.match(binding.wrongRoom, /does not match/);
  assert.match(binding.wrongParticipant, /does not match/);
  assert.match(binding.unbound, /Missing DM binding capability/);
  assert.match(binding.wrongLoadedRoom, /does not match/);
  assert.equal(binding.members, 2);
  assert.equal(binding.commitKind, 'commit');
  assert.equal(binding.epoch, 2);
  assert.equal(binding.secondDeviceMembers, 3);
  assert.equal(binding.restoredMembers, 3);
  console.log('OpenMLS authenticated DM binding checks passed');
} finally {
  await browser.close();
}
