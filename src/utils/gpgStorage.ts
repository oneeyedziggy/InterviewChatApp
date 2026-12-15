import * as openpgp from 'openpgp';
import {
  decryptPrivateKeyWithPassword,
  encryptPrivateKeyWithPassword,
  isEncryptedPrivateKeyEnvelope,
} from './crypto/privateKeyEnvelope';
import {
  brokerClearAllPrivateKeys,
  brokerClearPrivateKey,
  brokerGetPrivateKey,
  brokerSetPrivateKey,
} from './privateKeyBroker';
import { loadServerMemberships, type ServerMembership } from './serverRegistry';

export const GPG_STORAGE_KEYS = {
  USERNAME: 'gpg_username',
  USER_ID: 'gpg_user_id',
  PRIVATE_KEY: 'gpg_private_key',
  PUBLIC_KEY: 'gpg_public_key',
  SESSION_ID: 'gpg_session_id',
  USER_PUBLIC_KEYS: 'gpg_user_public_keys',
  ALL_USERS: 'gpg_all_users',
} as const;

export type StoredKeyMetadata = {
  username: string;
  userId?: string;
  publicKey: string;
  sessionId?: string;
  privateKeyEncrypted: string;
};

export interface StoredKeys {
  username: string;
  userId?: string;
  privateKey: string;
  publicKey: string;
  serverPublicKey: string;
  sessionId?: string;
}

export type SharedAccountPackage = {
  username: string;
  privateKey: string;
  publicKey: string;
  serverPublicKey: string;
  serverMemberships?: ServerMembership[];
  userPubKeys?: Record<string, UserPublicKeyInput>;
  blockedUsers?: Record<
    string,
    {
      blockedAt?: number;
      blockedBy?: string[];
    }
  >;
};

export type UserPublicKeyEntry = {
  publicKey: string;
  updatedAt?: number;
  blocked?: boolean;
  blockedAt?: number;
  blockedBy?: string[];
};

type UserPublicKeyInput = string | UserPublicKeyEntry;

const unlockedPrivateKeyCache = new Map<string, string>();

const getUserStorageKey = (username: string, key: string): string =>
  `gpg_user_${username}_${key}`;

const getServerSessionMapKey = (username: string) =>
  getUserStorageKey(username, 'encryptedServerSessions');

const getServerPublicKeyMapKey = (username: string) =>
  getUserStorageKey(username, 'encryptedServerPublicKeys');

export const activeServerId = (): string => {
  if (typeof window === 'undefined') return '';
  return new URLSearchParams(window.location.search).get('server')?.trim() || '';
};

const serverStorageId = (routeValue: string): string => {
  if (!routeValue) return '';
  const memberships = loadServerMemberships();
  const exact = memberships.find(
    (membership) => membership.serverId === routeValue,
  );
  if (exact) return exact.serverId;
  const matches = new Set(
    memberships
      .filter((membership) => membership.alias === routeValue)
      .map((membership) => membership.serverId),
  );
  return matches.size === 1 ? Array.from(matches)[0] : routeValue;
};

const activeServerStorageId = (): string =>
  serverStorageId(activeServerId());

const explicitServerStorageId = (serverId?: string): string =>
  serverId ? serverStorageId(serverId) : activeServerStorageId();

const readEncryptedServerSessions = async (
  username: string,
  privateKey: string,
): Promise<Record<string, string>> => {
  const encrypted = localStorage.getItem(getServerSessionMapKey(username));
  if (!encrypted) return {};
  try {
    const message = await openpgp.readMessage({ armoredMessage: encrypted });
    const result = await openpgp.decrypt({
      message,
      decryptionKeys: await openpgp.readPrivateKey({ armoredKey: privateKey }),
    });
    const parsed = JSON.parse(result.data as string) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? Object.fromEntries(
          Object.entries(parsed).filter(
            ([serverId, sessionId]) =>
              serverId.trim() !== '' &&
              typeof sessionId === 'string' &&
              sessionId.trim() !== '',
          ),
        )
      : {};
  } catch {
    return {};
  }
};

const writeEncryptedServerSessions = async (
  username: string,
  publicKey: string,
  privateKey: string,
  sessions: Record<string, string>,
): Promise<void> => {
  const message = await openpgp.createMessage({ text: JSON.stringify(sessions) });
  const encrypted = await openpgp.encrypt({
    message,
    encryptionKeys: await openpgp.readKey({ armoredKey: publicKey }),
  });
  localStorage.setItem(getServerSessionMapKey(username), encrypted);
};

const readEncryptedServerPublicKeys = async (
  username: string,
  privateKey: string,
): Promise<Record<string, string>> => {
  const encrypted = localStorage.getItem(getServerPublicKeyMapKey(username));
  if (!encrypted) return {};
  try {
    const message = await openpgp.readMessage({ armoredMessage: encrypted });
    const result = await openpgp.decrypt({
      message,
      decryptionKeys: await openpgp.readPrivateKey({ armoredKey: privateKey }),
    });
    const parsed = JSON.parse(result.data as string) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? Object.fromEntries(
          Object.entries(parsed).filter(
            ([serverId, serverPublicKey]) =>
              serverId.trim() !== '' &&
              typeof serverPublicKey === 'string' &&
              serverPublicKey.trim() !== '',
          ),
        )
      : {};
  } catch {
    return {};
  }
};

const writeEncryptedServerPublicKeys = async (
  username: string,
  publicKey: string,
  privateKey: string,
  serverPublicKeys: Record<string, string>,
): Promise<void> => {
  const message = await openpgp.createMessage({
    text: JSON.stringify(serverPublicKeys),
  });
  const encrypted = await openpgp.encrypt({
    message,
    encryptionKeys: await openpgp.readKey({ armoredKey: publicKey }),
  });
  localStorage.setItem(getServerPublicKeyMapKey(username), encrypted);
};

const cacheUnlockedPrivateKey = async (
  username: string,
  privateKey: string,
): Promise<void> => {
  unlockedPrivateKeyCache.set(username, privateKey);
  await brokerSetPrivateKey(username, privateKey);
};

export const warmPrivateKeyBroker = async (): Promise<void> => {
  await Promise.all(
    Array.from(unlockedPrivateKeyCache, ([username, privateKey]) =>
      brokerSetPrivateKey(username, privateKey),
    ),
  );
};

const getCachedPrivateKey = async (
  username: string,
): Promise<string | null> => {
  const fromMemory = unlockedPrivateKeyCache.get(username);
  if (fromMemory) return fromMemory;
  const fromBroker = await brokerGetPrivateKey(username);
  if (fromBroker) {
    unlockedPrivateKeyCache.set(username, fromBroker);
    return fromBroker;
  }
  return null;
};

const clearCachedPrivateKey = async (
  username: string,
): Promise<void> => {
  unlockedPrivateKeyCache.delete(username);
  await brokerClearPrivateKey(username);
};

export const primeUnlockedPrivateKeyForUser = async (
  username: string,
  privateKey: string,
): Promise<void> => {
  await cacheUnlockedPrivateKey(username, privateKey);
};

export const storeKeys = async (
  keys: StoredKeys,
  password: string,
): Promise<void> => {
  await storeKeysForUser(keys, true, password);
};

export const storeKeysForUser = async (
  keys: StoredKeys,
  setAsCurrent: boolean,
  password?: string,
): Promise<void> => {
  if (typeof window === 'undefined') return;

  let encryptedPrivateKey = keys.privateKey;
  if (isEncryptedPrivateKeyEnvelope(keys.privateKey)) {
    encryptedPrivateKey = keys.privateKey;
  } else {
    if (!password) throw new Error('Password is required to store unencrypted private keys');
    encryptedPrivateKey = await encryptPrivateKeyWithPassword(keys.privateKey, password);
    await cacheUnlockedPrivateKey(keys.username, keys.privateKey);
  }

  localStorage.setItem(getUserStorageKey(keys.username, 'privateKey'), encryptedPrivateKey);
  localStorage.setItem(getUserStorageKey(keys.username, 'publicKey'), keys.publicKey);
  if (keys.userId) localStorage.setItem(getUserStorageKey(keys.username, 'userId'), keys.userId);
  if (keys.sessionId) localStorage.setItem(getUserStorageKey(keys.username, 'sessionId'), keys.sessionId);

  if (setAsCurrent) {
    localStorage.setItem(GPG_STORAGE_KEYS.USERNAME, keys.username);
    if (keys.userId) localStorage.setItem(GPG_STORAGE_KEYS.USER_ID, keys.userId);
    localStorage.setItem(GPG_STORAGE_KEYS.PRIVATE_KEY, encryptedPrivateKey);
    localStorage.setItem(GPG_STORAGE_KEYS.PUBLIC_KEY, keys.publicKey);
    if (keys.sessionId) localStorage.setItem(GPG_STORAGE_KEYS.SESSION_ID, keys.sessionId);
  }

  const serverId = activeServerStorageId();
  const unlockedPrivateKey = await getCachedPrivateKey(keys.username);
  if (keys.sessionId && serverId && unlockedPrivateKey) {
    const sessions = await readEncryptedServerSessions(keys.username, unlockedPrivateKey);
    sessions[serverId] = keys.sessionId;
    await writeEncryptedServerSessions(keys.username, keys.publicKey, unlockedPrivateKey, sessions);
    if (keys.serverPublicKey) {
      const serverPublicKeys = await readEncryptedServerPublicKeys(keys.username, unlockedPrivateKey);
      serverPublicKeys[serverId] = keys.serverPublicKey;
      await writeEncryptedServerPublicKeys(keys.username, keys.publicKey, unlockedPrivateKey, serverPublicKeys);
    }
  }

  const allUsers = getAllLocalUsers();
  if (!allUsers.includes(keys.username)) {
    allUsers.push(keys.username);
    localStorage.setItem(GPG_STORAGE_KEYS.ALL_USERS, JSON.stringify(allUsers));
  }
  console.log('[GPG] ✓ Keys stored in localStorage for user:', keys.username);
};

export const loadStoredKeyMetadataForUser = (
  username: string,
): StoredKeyMetadata | null => {
  if (typeof window === 'undefined') return null;
  const privateKeyEncrypted = localStorage.getItem(getUserStorageKey(username, 'privateKey'));
  const publicKey = localStorage.getItem(getUserStorageKey(username, 'publicKey'));
  const userId = localStorage.getItem(getUserStorageKey(username, 'userId'));
  const sessionId = localStorage.getItem(getUserStorageKey(username, 'sessionId'));
  if (!privateKeyEncrypted || !publicKey) return null;
  return {
    username,
    userId: userId || undefined,
    publicKey,
    sessionId: sessionId || undefined,
    privateKeyEncrypted,
  };
};

export const unlockStoredPrivateKeyForUser = async (
  username: string,
  password: string,
): Promise<boolean> => {
  const metadata = loadStoredKeyMetadataForUser(username);
  if (!metadata) return false;
  try {
    const privateKey = await decryptPrivateKeyWithPassword(metadata.privateKeyEncrypted, password);
    await cacheUnlockedPrivateKey(username, privateKey);
    return true;
  } catch {
    return false;
  }
};

export const clearUnlockedPrivateKeyForUser = async (username: string): Promise<void> => {
  await clearCachedPrivateKey(username);
};

export const loadKeysForUserUnlocked = async (
  username: string,
): Promise<StoredKeys | null> => {
  const metadata = loadStoredKeyMetadataForUser(username);
  if (!metadata) return null;
  const privateKey = await getCachedPrivateKey(username);
  if (!privateKey) return null;
  return {
    username: metadata.username,
    userId: metadata.userId,
    privateKey,
    publicKey: metadata.publicKey,
    serverPublicKey: '',
    sessionId: metadata.sessionId,
  };
};

export const updateStoredSessionForUser = async (params: {
  username: string;
  sessionId: string;
  userId?: string;
  serverPublicKey?: string;
  serverId?: string;
  makeActive?: boolean;
}): Promise<void> => {
  if (typeof window === 'undefined') return;
  const { username, sessionId, userId, serverPublicKey } = params;
  const resolvedServerId = explicitServerStorageId(params.serverId);
  const privateKey = await getCachedPrivateKey(username);
  const metadata = loadStoredKeyMetadataForUser(username);
  if (privateKey && metadata?.publicKey && resolvedServerId) {
    const sessions = await readEncryptedServerSessions(username, privateKey);
    sessions[resolvedServerId] = sessionId;
    await writeEncryptedServerSessions(username, metadata.publicKey, privateKey, sessions);
    if (serverPublicKey) {
      const serverPublicKeys = await readEncryptedServerPublicKeys(username, privateKey);
      serverPublicKeys[resolvedServerId] = serverPublicKey;
      await writeEncryptedServerPublicKeys(username, metadata.publicKey, privateKey, serverPublicKeys);
    }
  }
  if (params.makeActive === false) {
    if (!privateKey || !metadata?.publicKey || !resolvedServerId) {
      throw new Error('Unable to store the target server session. Unlock your account and retry.');
    }
    return;
  }
  localStorage.setItem(getUserStorageKey(username, 'sessionId'), sessionId);
  localStorage.setItem(GPG_STORAGE_KEYS.USERNAME, username);
  localStorage.setItem(GPG_STORAGE_KEYS.SESSION_ID, sessionId);
  if (metadata) {
    localStorage.setItem(GPG_STORAGE_KEYS.PRIVATE_KEY, metadata.privateKeyEncrypted);
    localStorage.setItem(GPG_STORAGE_KEYS.PUBLIC_KEY, metadata.publicKey);
  }
  if (userId) {
    localStorage.setItem(getUserStorageKey(username, 'userId'), userId);
    localStorage.setItem(GPG_STORAGE_KEYS.USER_ID, userId);
  }
};

export const clearServerSessionForUser = async (
  username: string,
  serverId: string,
): Promise<void> => {
  const privateKey = await getCachedPrivateKey(username);
  const metadata = loadStoredKeyMetadataForUser(username);
  if (!privateKey || !metadata?.publicKey || !serverId) return;
  const sessions = await readEncryptedServerSessions(username, privateKey);
  delete sessions[serverId];
  await writeEncryptedServerSessions(username, metadata.publicKey, privateKey, sessions);
  const serverPublicKeys = await readEncryptedServerPublicKeys(username, privateKey);
  delete serverPublicKeys[serverId];
  await writeEncryptedServerPublicKeys(username, metadata.publicKey, privateKey, serverPublicKeys);
};

export const getAllLocalUsers = (): string[] => {
  if (typeof window === 'undefined') return [];
  const usersSet = new Set<string>();
  const stored = localStorage.getItem(GPG_STORAGE_KEYS.ALL_USERS);
  if (stored) {
    try {
      const usersFromList = JSON.parse(stored) as string[];
      usersFromList.forEach((user) => usersSet.add(user));
    } catch {}
  }
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (key && key.startsWith('gpg_user_') && key.endsWith('_privateKey')) {
      const match = key.match(/^gpg_user_(.+)_privateKey$/);
      if (match?.[1]) usersSet.add(match[1]);
    }
  }
  const verifiedUsers: string[] = [];
  usersSet.forEach((user) => {
    if (localStorage.getItem(getUserStorageKey(user, 'privateKey'))) {
      verifiedUsers.push(user);
    }
  });
  if (verifiedUsers.length > 0) {
    const uniqueUsers = Array.from(new Set(verifiedUsers));
    localStorage.setItem(GPG_STORAGE_KEYS.ALL_USERS, JSON.stringify(uniqueUsers));
    console.log('[GPG] Found', uniqueUsers.length, 'local users:', uniqueUsers);
  } else {
    localStorage.removeItem(GPG_STORAGE_KEYS.ALL_USERS);
  }
  return verifiedUsers.sort();
};

export const isLocalUser = (username: string): boolean => {
  if (typeof window === 'undefined') return false;
  return !!localStorage.getItem(getUserStorageKey(username, 'privateKey'));
};

export const loadKeysForUser = (username: string): StoredKeys | null => {
  const metadata = loadStoredKeyMetadataForUser(username);
  if (!metadata) return null;
  const privateKey = unlockedPrivateKeyCache.get(username);
  if (!privateKey) return null;
  return {
    username: metadata.username,
    userId: metadata.userId,
    privateKey,
    publicKey: metadata.publicKey,
    serverPublicKey: '',
    sessionId: metadata.sessionId,
  };
};

export const loadKeysForUserAsync = async (
  username: string,
  requestedServerId?: string,
): Promise<StoredKeys | null> => {
  const metadata = loadStoredKeyMetadataForUser(username);
  if (!metadata) return null;
  const privateKey = await getCachedPrivateKey(username);
  if (!privateKey) return null;
  const serverId = requestedServerId
    ? serverStorageId(requestedServerId)
    : activeServerStorageId();
  const sessions = await readEncryptedServerSessions(username, privateKey);
  const serverPublicKeys = await readEncryptedServerPublicKeys(username, privateKey);
  return {
    username,
    userId: metadata.userId,
    privateKey,
    publicKey: metadata.publicKey,
    serverPublicKey: serverId ? serverPublicKeys[serverId] || '' : '',
    sessionId: serverId ? sessions[serverId] : metadata.sessionId,
  };
};

export const loadKeysForServerAsync = async (
  serverId: string,
): Promise<StoredKeys | null> => {
  const activeAccount = await loadKeysAsync();
  if (!activeAccount?.username || !activeAccount.userId) return null;
  return loadKeysForUserAsync(activeAccount.username, serverId);
};

export const loadKeys = (): StoredKeys | null => {
  if (typeof window === 'undefined') return null;
  const username = localStorage.getItem(GPG_STORAGE_KEYS.USERNAME);
  const userId = localStorage.getItem(GPG_STORAGE_KEYS.USER_ID);
  const publicKey = localStorage.getItem(GPG_STORAGE_KEYS.PUBLIC_KEY);
  const sessionId = localStorage.getItem(GPG_STORAGE_KEYS.SESSION_ID);
  const privateKey = username ? unlockedPrivateKeyCache.get(username) || null : null;
  if (!username || !privateKey || !publicKey) {
    console.log('[GPG] No unlocked keys available in volatile cache');
    return null;
  }
  console.log('[GPG] ✓ Keys loaded from localStorage');
  return {
    username,
    userId: userId || undefined,
    privateKey,
    publicKey,
    serverPublicKey: '',
    sessionId: sessionId || undefined,
  };
};

export const loadKeysAsync = async (): Promise<StoredKeys | null> => {
  if (typeof window === 'undefined') return null;
  const username = localStorage.getItem(GPG_STORAGE_KEYS.USERNAME);
  if (!username) return null;
  const metadata = loadStoredKeyMetadataForUser(username);
  if (!metadata) return null;
  const privateKey = await getCachedPrivateKey(username);
  if (!privateKey) return null;
  const serverId = activeServerStorageId();
  const sessions = await readEncryptedServerSessions(username, privateKey);
  const serverPublicKeys = await readEncryptedServerPublicKeys(username, privateKey);
  return {
    username,
    userId: metadata.userId,
    privateKey,
    publicKey: metadata.publicKey,
    serverPublicKey: serverId ? serverPublicKeys[serverId] || '' : '',
    sessionId: serverId ? sessions[serverId] : metadata.sessionId,
  };
};

export const clearSession = (): void => {
  if (typeof window === 'undefined') return;
  const username = localStorage.getItem(GPG_STORAGE_KEYS.USERNAME);
  if (username) void clearCachedPrivateKey(username);
  localStorage.removeItem(GPG_STORAGE_KEYS.USERNAME);
  localStorage.removeItem(GPG_STORAGE_KEYS.USER_ID);
  localStorage.removeItem(GPG_STORAGE_KEYS.PRIVATE_KEY);
  localStorage.removeItem(GPG_STORAGE_KEYS.PUBLIC_KEY);
  localStorage.removeItem(GPG_STORAGE_KEYS.SESSION_ID);
  if (username) localStorage.removeItem(getUserStorageKey(username, 'sessionId'));
  console.log('[GPG] ✓ Session cleared (keys preserved for re-login)');
};

export const clearKeys = (): void => {
  if (typeof window === 'undefined') return;
  const username = localStorage.getItem(GPG_STORAGE_KEYS.USERNAME);
  unlockedPrivateKeyCache.clear();
  if (username) void clearCachedPrivateKey(username);
  void brokerClearAllPrivateKeys();
  localStorage.removeItem(GPG_STORAGE_KEYS.USERNAME);
  localStorage.removeItem(GPG_STORAGE_KEYS.USER_ID);
  localStorage.removeItem(GPG_STORAGE_KEYS.PRIVATE_KEY);
  localStorage.removeItem(GPG_STORAGE_KEYS.PUBLIC_KEY);
  localStorage.removeItem(GPG_STORAGE_KEYS.SESSION_ID);
  if (username) {
    localStorage.removeItem(getUserStorageKey(username, 'privateKey'));
    localStorage.removeItem(getUserStorageKey(username, 'publicKey'));
    localStorage.removeItem(getUserStorageKey(username, 'sessionId'));
  }
  console.log('[GPG] ✓ All keys cleared from localStorage');
};

export const deleteUserKeys = (username: string): void => {
  if (typeof window === 'undefined') return;
  void clearCachedPrivateKey(username);
  localStorage.removeItem(getUserStorageKey(username, 'privateKey'));
  localStorage.removeItem(getUserStorageKey(username, 'publicKey'));
  localStorage.removeItem(getUserStorageKey(username, 'userId'));
  localStorage.removeItem(getUserStorageKey(username, 'sessionId'));
  const updatedUsers = getAllLocalUsers().filter((user) => user !== username);
  if (updatedUsers.length === 0) {
    localStorage.removeItem(GPG_STORAGE_KEYS.ALL_USERS);
  } else {
    localStorage.setItem(GPG_STORAGE_KEYS.ALL_USERS, JSON.stringify(updatedUsers));
  }
  if (localStorage.getItem(GPG_STORAGE_KEYS.USERNAME) === username) clearKeys();
  console.log('[GPG] ✓ Deleted keys for user:', username);
};

