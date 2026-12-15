import { getDmParticipants, isDmRoom } from './dmRooms';
import { getUsernameByUserId } from './identityMap';
import { getBlockedUsers } from './userSettings';
import { mergeServerMemberships } from './serverRegistry';
import * as openpgp from 'openpgp';
import { decryptMessageForUser } from './gpgCrypto';
import {
  GPG_STORAGE_KEYS,
  getAllLocalUsers,
  storeKeysForUser,
  type SharedAccountPackage,
  type UserPublicKeyEntry,
} from './gpgStorage';

type UserPublicKeyInput = string | UserPublicKeyEntry;

export const encryptSharedAccountPackageForRecipient = async (
  accountPackage: SharedAccountPackage,
  recipientPublicKeyArmored: string,
): Promise<string> => {
  const recipientPublicKey = await openpgp.readKey({
    armoredKey: recipientPublicKeyArmored,
  });
  const message = await openpgp.createMessage({
    text: JSON.stringify(accountPackage),
  });
  return openpgp.encrypt({
    message,
    encryptionKeys: recipientPublicKey,
  });
};

export const decryptSharedAccountPackageForRecipient = async (
  encryptedArmored: string,
  recipientPrivateKeyArmored: string,
): Promise<SharedAccountPackage> => {
  const decryptedText = await decryptMessageForUser(
    encryptedArmored,
    recipientPrivateKeyArmored,
  );
  const parsed = JSON.parse(decryptedText) as SharedAccountPackage;
  if (
    !parsed ||
    typeof parsed.username !== 'string' ||
    typeof parsed.privateKey !== 'string' ||
    typeof parsed.publicKey !== 'string' ||
    typeof parsed.serverPublicKey !== 'string'
  ) {
    throw new Error('Invalid shared account package payload');
  }
  return parsed;
};

const normalizeUserPublicKeyEntries = (
  input: Record<string, UserPublicKeyInput> | null,
): Record<string, UserPublicKeyEntry> => {
  if (!input) return {};
  const normalized: Record<string, UserPublicKeyEntry> = {};
  for (const [username, raw] of Object.entries(input)) {
    if (typeof raw === 'string') {
      normalized[username] = { publicKey: raw, blocked: false };
    } else if (raw && typeof raw === 'object') {
      normalized[username] = {
        publicKey: raw.publicKey || '',
        updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : undefined,
        blocked: !!raw.blocked,
        blockedAt: typeof raw.blockedAt === 'number' ? raw.blockedAt : undefined,
        blockedBy: Array.isArray(raw.blockedBy)
          ? raw.blockedBy.filter(
              (value): value is string =>
                typeof value === 'string' && value.trim() !== '',
            )
          : undefined,
      };
    }
  }
  return normalized;
};

export const storeUserPublicKeys = (
  userPubKeys: Record<string, UserPublicKeyInput>,
  userPubKeysUpdatedAt?: Record<string, number>,
): void => {
  if (typeof window === 'undefined') return;
  const existing = loadUserPublicKeyEntries() || {};
  const incoming = normalizeUserPublicKeyEntries(userPubKeys);
  const merged: Record<string, UserPublicKeyEntry> = { ...existing };
  for (const [username, nextEntry] of Object.entries(incoming)) {
    const prior = existing[username];
    const incomingUpdatedAtRaw = userPubKeysUpdatedAt?.[username];
    const incomingUpdatedAt =
      Number.isFinite(incomingUpdatedAtRaw) &&
      (incomingUpdatedAtRaw as number) > 0
        ? Math.trunc(incomingUpdatedAtRaw as number)
        : Number.isFinite(nextEntry.updatedAt) &&
            (nextEntry.updatedAt as number) > 0
          ? Math.trunc(nextEntry.updatedAt as number)
          : 0;
    const priorUpdatedAt =
      Number.isFinite(prior?.updatedAt) && (prior?.updatedAt as number) > 0
        ? Math.trunc(prior?.updatedAt as number)
        : 0;
    const shouldReplacePublicKey =
      !prior?.publicKey ||
      incomingUpdatedAt === 0 ||
      priorUpdatedAt === 0 ||
      incomingUpdatedAt >= priorUpdatedAt;
    merged[username] = {
      publicKey: shouldReplacePublicKey
        ? nextEntry.publicKey || prior?.publicKey || ''
        : prior?.publicKey || nextEntry.publicKey || '',
      updatedAt:
        incomingUpdatedAt > 0
          ? Math.max(priorUpdatedAt, incomingUpdatedAt)
          : priorUpdatedAt || undefined,
      blocked: prior?.blocked || nextEntry.blocked || false,
      blockedAt: prior?.blockedAt || nextEntry.blockedAt,
      blockedBy: Array.from(
        new Set([...(prior?.blockedBy || []), ...(nextEntry.blockedBy || [])]),
      ),
    };
  }
  localStorage.setItem(
    GPG_STORAGE_KEYS.USER_PUBLIC_KEYS,
    JSON.stringify(merged),
  );
  console.log(
    '[GPG] ✓ Stored user public keys:',
    Object.keys(merged).length,
    'keys',
  );
};

export const loadUserPublicKeyEntries = (): Record<
  string,
  UserPublicKeyEntry
> | null => {
  if (typeof window === 'undefined') return null;
  const stored = localStorage.getItem(GPG_STORAGE_KEYS.USER_PUBLIC_KEYS);
  if (!stored) {
    console.log('[GPG] No user public keys found in localStorage');
    return null;
  }
  try {
    return normalizeUserPublicKeyEntries(
      JSON.parse(stored) as Record<string, UserPublicKeyInput>,
    );
  } catch (error) {
    console.error('[GPG] ✗ Failed to parse user public keys:', error);
    return null;
  }
};

export const loadUserPublicKeys = (): Record<string, string> | null => {
  const entries = loadUserPublicKeyEntries();
  if (!entries) return null;
  const keys: Record<string, string> = {};
  for (const [username, entry] of Object.entries(entries)) {
    if (entry.publicKey) keys[username] = entry.publicKey;
  }
  console.log('[GPG] ✓ Loaded user public keys:', Object.keys(keys).length, 'keys');
  return keys;
};

export const getAllUsersWithPublicKeys = (): string[] => {
  if (typeof window === 'undefined') return [];
  const users = new Set(getAllLocalUsers());
  const publicKeys = loadUserPublicKeys();
  if (publicKeys) {
    Object.keys(publicKeys).forEach((username) => users.add(username));
  }
  return Array.from(users).sort();
};

export const importSharedAccountPackage = (
  fromUser: string,
  accountPackage: SharedAccountPackage,
): void => {
  if (typeof window === 'undefined') return;
  if (
    !accountPackage.username ||
    !accountPackage.privateKey ||
    !accountPackage.publicKey ||
    !accountPackage.serverPublicKey
  ) {
    console.warn('[GPG] Invalid shared account package received');
    return;
  }
  if (Array.isArray(accountPackage.serverMemberships)) {
    mergeServerMemberships(accountPackage.serverMemberships);
  }
  void storeKeysForUser(
    {
      username: accountPackage.username,
      privateKey: accountPackage.privateKey,
      publicKey: accountPackage.publicKey,
      serverPublicKey: accountPackage.serverPublicKey,
    },
    false,
  ).catch((error) => {
    console.warn(
      '[GPG] Skipped shared account private key import because encrypted storage now requires a password:',
      error,
    );
  });
  const mergedPubKeys: Record<string, UserPublicKeyInput> = {
    ...(accountPackage.userPubKeys || {}),
    [accountPackage.username]: {
      publicKey: accountPackage.publicKey,
      blocked: false,
    },
  };
  if (accountPackage.blockedUsers) {
    for (const [blockedUser, blockedInfo] of Object.entries(
      accountPackage.blockedUsers,
    )) {
      const existing =
        (mergedPubKeys[blockedUser] as UserPublicKeyEntry | undefined) ||
        ({ publicKey: '' } as UserPublicKeyEntry);
      const blockedBy = new Set([
        ...(existing.blockedBy || []),
        ...(blockedInfo.blockedBy || [fromUser]),
      ]);
      mergedPubKeys[blockedUser] = {
        ...existing,
        blocked: blockedBy.size > 0,
        blockedAt: blockedInfo.blockedAt || existing.blockedAt,
        blockedBy: Array.from(blockedBy),
      };
    }
  }
  storeUserPublicKeys(mergedPubKeys);
  console.log(
    '[GPG] ✓ Imported shared account package for',
    accountPackage.username,
  );
};

export const filterPubKeysForEncryption = (
  userPubKeys: Record<string, UserPublicKeyInput>,
  options: { room?: string; blockedUsers?: string[] },
): Record<string, string> => {
  const entries = normalizeUserPublicKeyEntries(userPubKeys);
  const blocked = new Set(options.blockedUsers ?? getBlockedUsers());
  const filtered: Record<string, string> = {};
  for (const [user, entry] of Object.entries(entries)) {
    const displayName = getUsernameByUserId(user);
    if (
      !blocked.has(user) &&
      !(displayName && blocked.has(displayName)) &&
      !entry.blocked &&
      entry.publicKey
    ) {
      filtered[user] = entry.publicKey;
    }
  }
  if (options.room && isDmRoom(options.room)) {
    const participants = getDmParticipants(options.room);
    if (participants) {
      const dmKeys: Record<string, string> = {};
      for (const participant of participants) {
        if (filtered[participant]) dmKeys[participant] = filtered[participant];
      }
      return dmKeys;
    }
  }
  return filtered;
};
