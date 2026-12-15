import * as openpgp from 'openpgp';
import { base64ToBytes, bytesToBase64 } from './crypto/base64';
import { loadKeysAsync } from './gpgStorage';

type MessageEnvelopeV2 = {
  version: 'msg-v2';
  iv: string;
  ciphertext: string;
  keyEnvelopes: Record<string, string>;
};

const toOwnedBytes = (value: ArrayLike<number>): ArrayBuffer => {
  const buffer = new ArrayBuffer(value.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < value.length; index += 1) bytes[index] = value[index];
  return buffer;
};

const parseMessageEnvelope = (value: string): MessageEnvelopeV2 | null => {
  try {
    const parsed = JSON.parse(value) as Partial<MessageEnvelopeV2>;
    if (
      parsed.version !== 'msg-v2' ||
      typeof parsed.iv !== 'string' ||
      typeof parsed.ciphertext !== 'string' ||
      !parsed.keyEnvelopes ||
      typeof parsed.keyEnvelopes !== 'object'
    ) return null;
    return parsed as MessageEnvelopeV2;
  } catch {
    return null;
  }
};

const unwrapMessageContentKey = async (
  envelope: MessageEnvelopeV2,
  privateKey: openpgp.PrivateKey,
): Promise<ArrayBuffer> => {
  for (const recipientKey of Object.values(envelope.keyEnvelopes)) {
    let data: string | Uint8Array;
    try {
      const message = await openpgp.readMessage({ armoredMessage: recipientKey });
      ({ data } = await openpgp.decrypt({ message, decryptionKeys: privateKey }));
    } catch {
      continue;
    }
    const contentKey = toOwnedBytes(
      typeof data === 'string' ? base64ToBytes(data) : data,
    );
    if (contentKey.byteLength !== 32) {
      throw new Error('Message key envelope contained an invalid key length');
    }
    return contentKey;
  }
  throw new Error('Message is not encrypted for this user');
};

export const generateKeyPair = async (
  _accountId?: string,
): Promise<{ privateKey: string; publicKey: string }> => {
  const { privateKey, publicKey } = await openpgp.generateKey({
    type: 'rsa',
    rsaBits: 2048,
    userIDs: [{ name: `account-${crypto.randomUUID()}` }],
    passphrase: '',
  });
  console.log('[GPG] ✓ Key pair generated');
  return { privateKey, publicKey };
};

export const decryptMessage = async (
  encryptedArmored: string,
  privateKeyArmored: string,
): Promise<string> => {
  const privateKey = await openpgp.readPrivateKey({ armoredKey: privateKeyArmored });
  const message = await openpgp.readMessage({ armoredMessage: encryptedArmored });
  const { data: decrypted } = await openpgp.decrypt({
    message,
    decryptionKeys: privateKey,
  });
  return decrypted.toString();
};

export const encryptForServer = async (
  plaintext: string,
  serverPublicKeyArmored: string,
): Promise<string> => {
  const serverPublicKey = await openpgp.readKey({ armoredKey: serverPublicKeyArmored });
  const message = await openpgp.createMessage({ text: plaintext });
  const encrypted = await openpgp.encrypt({ message, encryptionKeys: serverPublicKey });
  return encrypted;
};

export const signDetachedText = async (
  text: string,
  privateKeyArmored: string,
): Promise<string> => {
  const privateKey = await openpgp.readPrivateKey({ armoredKey: privateKeyArmored });
  const message = await openpgp.createMessage({ text });
  return openpgp.sign({ message, signingKeys: privateKey, detached: true });
};

export const verifyDetachedTextSignature = async (
  text: string,
  signatureArmored: string,
  publicKeyArmored: string,
  verificationDate?: Date,
): Promise<boolean> => {
  const effectiveVerificationDate =
    verificationDate || new Date(Date.now() + 5 * 60 * 1000);
  const publicKey = await openpgp.readKey({ armoredKey: publicKeyArmored });
  const signature = await openpgp.readSignature({ armoredSignature: signatureArmored });
  const message = await openpgp.createMessage({ text });
  const result = await openpgp.verify({
    message,
    signature,
    verificationKeys: publicKey,
    date: effectiveVerificationDate,
  });
  const first = result.signatures[0];
  if (!first) return false;
  await first.verified;
  return true;
};

export const encryptForAllUsers = async (
  plaintext: string,
  userPubKeys: Record<string, string>,
  senderPublicKey?: string,
): Promise<string> => {
  // Opaque indexes prevent the server from learning recipient identities.
  const recipientKeys = new Set<string>();
  for (const armoredKey of Object.values(userPubKeys)) {
    if (typeof armoredKey === 'string' && armoredKey.trim() !== '') {
      recipientKeys.add(armoredKey);
    }
  }
  if (senderPublicKey?.trim()) recipientKeys.add(senderPublicKey);
  if (recipientKeys.size === 0) throw new Error('No encryption recipients available');

  const contentKey = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await crypto.subtle.importKey('raw', contentKey, 'AES-GCM', false, ['encrypt']);
  const bodyCiphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    new TextEncoder().encode(plaintext),
  );
  const keyEnvelopes: Record<string, string> = {};
  let envelopeIndex = 0;
  for (const armoredKey of recipientKeys) {
    const encryptionKey = await openpgp.readKey({ armoredKey });
    const keyMessage = await openpgp.createMessage({ text: bytesToBase64(contentKey) });
    keyEnvelopes[String(envelopeIndex)] = await openpgp.encrypt({
      message: keyMessage,
      encryptionKeys: encryptionKey,
    });
    envelopeIndex += 1;
  }
  return JSON.stringify({
    version: 'msg-v2',
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(bodyCiphertext)),
    keyEnvelopes,
  });
};

export const updateEncryptedDirectoryEntry = async (
  encrypted: string,
  privateKeyArmored: string,
  userPubKeys: Record<string, string>,
  replacement?: string,
): Promise<string> => {
  const envelope = parseMessageEnvelope(encrypted);
  if (!envelope) throw new Error('Invalid encrypted directory entry');
  const privateKey = await openpgp.readPrivateKey({ armoredKey: privateKeyArmored });
  const contentKey = await unwrapMessageContentKey(envelope, privateKey);
  const aesKey = await crypto.subtle.importKey(
    'raw',
    contentKey,
    'AES-GCM',
    false,
    ['decrypt', 'encrypt'],
  );
  await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toOwnedBytes(base64ToBytes(envelope.iv)) },
    aesKey,
    toOwnedBytes(base64ToBytes(envelope.ciphertext)),
  );
  const existingKeyIDs = new Set<string>();
  for (const wrapped of Object.values(envelope.keyEnvelopes)) {
    const message = await openpgp.readMessage({ armoredMessage: wrapped });
    for (const id of message.getEncryptionKeyIDs()) existingKeyIDs.add(id.toHex());
  }
  const keyEnvelopes = { ...envelope.keyEnvelopes };
  let nextIndex = 0;
  let changed = false;
  for (const armoredKey of new Set(Object.values(userPubKeys))) {
    const publicKey = await openpgp.readKey({ armoredKey });
    const id = (await publicKey.getEncryptionKey()).getKeyID().toHex();
    if (existingKeyIDs.has(id)) continue;
    const message = await openpgp.createMessage({
      text: bytesToBase64(new Uint8Array(contentKey)),
    });
    while (Object.hasOwn(keyEnvelopes, String(nextIndex))) nextIndex += 1;
    keyEnvelopes[String(nextIndex)] = await openpgp.encrypt({
      message,
      encryptionKeys: publicKey,
    });
    existingKeyIDs.add(id);
    changed = true;
  }
  if (replacement !== undefined) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      aesKey,
      new TextEncoder().encode(replacement),
    );
    envelope.iv = bytesToBase64(iv);
    envelope.ciphertext = bytesToBase64(new Uint8Array(ciphertext));
    changed = true;
  }
  return changed ? JSON.stringify({ ...envelope, keyEnvelopes }) : encrypted;
};

export const decryptMessageForUser = async (
  encryptedArmored: string,
  privateKeyArmored: string,
  options?: { suppressErrorLog?: boolean },
): Promise<string> => {
  const suppressErrorLog = options?.suppressErrorLog === true;
  try {
    const envelope = parseMessageEnvelope(encryptedArmored);
    const privateKey = await openpgp.readPrivateKey({ armoredKey: privateKeyArmored });
    if (envelope) {
      const contentKey = await unwrapMessageContentKey(envelope, privateKey);
      const aesKey = await crypto.subtle.importKey('raw', contentKey, 'AES-GCM', false, ['decrypt']);
      const plaintext = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: toOwnedBytes(base64ToBytes(envelope.iv)) },
        aesKey,
        toOwnedBytes(base64ToBytes(envelope.ciphertext)),
      );
      return new TextDecoder().decode(plaintext);
    }
    const message = await openpgp.readMessage({ armoredMessage: encryptedArmored });
    const { data: decrypted } = await openpgp.decrypt({
      message,
      decryptionKeys: privateKey,
    });
    return decrypted.toString();
  } catch (error) {
    if (!suppressErrorLog) {
      console.error('[GPG] ✗ Failed to decrypt message:', error);
    }
    throw error;
  }
};

export const encryptJsonForCurrentUser = async (value: unknown): Promise<string> => {
  const keys = await loadKeysAsync();
  if (!keys?.publicKey || !keys?.username) {
    throw new Error('Missing local key material for at-rest encryption');
  }
  return encryptForAllUsers(JSON.stringify(value), {}, keys.publicKey);
};

export const decryptJsonForCurrentUser = async <T>(
  encryptedArmored: string,
): Promise<T> => {
  const keys = await loadKeysAsync();
  if (!keys?.privateKey) throw new Error('Missing local key material for at-rest decryption');
  return JSON.parse(await decryptMessageForUser(encryptedArmored, keys.privateKey)) as T;
};

