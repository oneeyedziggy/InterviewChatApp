import { base64ToBytes, bytesToBase64 } from './crypto/base64';

export type IdentityScope = { serverId: string; accountUserId: string };
let explicitScope: IdentityScope | undefined;
let cachedScopeKey = '';
const normalizeName = (value: string) =>
  value.normalize('NFKC').trim().toLowerCase();

export const captureIdentityScope = (): IdentityScope => {
  if (explicitScope) return { ...explicitScope };
  if (typeof window === 'undefined') return { serverId: '', accountUserId: '' };
  const accountUserId = localStorage.getItem('gpg_user_id') || '';
  const route =
    new URLSearchParams(window.location.search).get('server')?.trim() || '';
  let serverId = route;
  try {
    const memberships = JSON.parse(
      localStorage.getItem('chat_server_memberships_v1') || '[]',
    ) as Array<{ serverId: string; alias?: string; userId: string }>;
    const matches = memberships.filter(
      (entry) =>
        entry.userId === accountUserId &&
        (entry.serverId === route || entry.alias === route),
    );
    const ids = new Set(matches.map((entry) => entry.serverId));
    if (ids.size === 1) serverId = matches[0].serverId;
  } catch {}
  return { serverId, accountUserId };
};

export const setIdentityContext = (scope?: IdentityScope): void => {
  explicitScope = scope ? { ...scope } : undefined;
};

export const isIdentityScopeCurrent = (scope: IdentityScope): boolean => {
  const current = captureIdentityScope();
  return (
    current.serverId === scope.serverId &&
    current.accountUserId === scope.accountUserId
  );
};

const scopeKey = (scope = captureIdentityScope()) =>
  `identity_state_enc_v2:${JSON.stringify([scope.serverId, scope.accountUserId])}`;

type IdentityDirectories = {
  userDirectory?: Record<string, string>; // userId -> username
  roomDirectory?: Record<string, string>; // roomId -> roomName
  userDirectoryUpdatedAt?: Record<string, number>; // userId -> unix ms UTC
  roomDirectoryUpdatedAt?: Record<string, number>; // roomId -> unix ms UTC
  currentUserId?: string;
};

type IdentityState = {
  userIdToName: Record<string, string>;
  userNameToId: Record<string, string>;
  roomIdToName: Record<string, string>;
  roomNameToId: Record<string, string>;
  userIdUpdatedAt: Record<string, number>;
  roomIdUpdatedAt: Record<string, number>;
  currentUserId?: string;
};

const IDENTITY_SECRET = 'identity_secret_v1';

let identityCache: IdentityState | null = null;

const safeParseMap = (raw: string | null): Record<string, string> => {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const next: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof k === 'string' && typeof v === 'string' && k && v) {
        next[k] = v;
      }
    }
    return next;
  } catch {
    return {};
  }
};

const safeParseNumberMap = (raw: string | null): Record<string, number> => {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const next: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof k !== 'string' || k.trim() === '') {
        continue;
      }
      const numeric =
        typeof v === 'number'
          ? v
          : typeof v === 'string'
            ? Number.parseInt(v, 10)
            : NaN;
      if (Number.isFinite(numeric) && numeric > 0) {
        next[k] = Math.trunc(numeric);
      }
    }
    return next;
  } catch {
    return {};
  }
};

const randomHex = (bytes = 16): string => {
  if (typeof crypto === 'undefined' || !crypto.getRandomValues) {
    throw new Error('Secure randomness unavailable');
  }
  const out = new Uint8Array(bytes);
  crypto.getRandomValues(out);
  return Array.from(out)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
};

export const createAccountUserId = (): string => {
  if (typeof crypto === 'undefined' || !crypto.getRandomValues) {
    throw new Error('Secure randomness unavailable');
  }
  if (crypto.randomUUID) {
    return crypto.randomUUID();
  }

  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10).join('')}`;
};

const getOrCreateIdentitySecret = (): string => {
  if (typeof window === 'undefined') return '';

  const existing = localStorage.getItem(IDENTITY_SECRET);
  if (existing && existing.trim() !== '') {
    return existing;
  }

  const secret =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}:${randomHex(16)}`;
  localStorage.setItem(IDENTITY_SECRET, secret);
  return secret;
};

const readIdentitySecret = (): string => {
  if (typeof window === 'undefined') return '';
  return localStorage.getItem(IDENTITY_SECRET) || '';
};

const deriveKeyMaterial = (): string => {
  if (typeof window === 'undefined') return '';

  const secret = readIdentitySecret();
  if (secret.trim() !== '') {
    return secret;
  }

  return getOrCreateIdentitySecret();
};

const xorCipher = (value: string, keyMaterial: string): string => {
  if (!value) return '';
  const valueBytes = new TextEncoder().encode(value);
  const keyBytes = new TextEncoder().encode(keyMaterial);
  const out = new Uint8Array(valueBytes.length);
  for (let i = 0; i < valueBytes.length; i += 1) {
    out[i] = valueBytes[i] ^ keyBytes[i % keyBytes.length];
  }
  return bytesToBase64(out);
};

const xorDecipher = (value: string, keyMaterial: string): string => {
  if (!value) return '';
  const inBytes = base64ToBytes(value);
  const keyBytes = new TextEncoder().encode(keyMaterial);
  const out = new Uint8Array(inBytes.length);
  for (let i = 0; i < inBytes.length; i += 1) {
    out[i] = inBytes[i] ^ keyBytes[i % keyBytes.length];
  }
  return new TextDecoder().decode(out);
};

const emptyIdentityState = (): IdentityState => {
  return {
    userIdToName: {},
    userNameToId: {},
    roomIdToName: {},
    roomNameToId: {},
    userIdUpdatedAt: {},
    roomIdUpdatedAt: {},
  };
};

const sanitizeState = (
  raw: Partial<IdentityState> | null | undefined,
): IdentityState => {
  const next = emptyIdentityState();
  if (!raw) {
    return next;
  }

  next.userIdToName = safeParseMap(JSON.stringify(raw.userIdToName || {}));
  next.userNameToId = safeParseMap(JSON.stringify(raw.userNameToId || {}));
  next.roomIdToName = safeParseMap(JSON.stringify(raw.roomIdToName || {}));
  next.roomNameToId = safeParseMap(JSON.stringify(raw.roomNameToId || {}));
  next.userIdUpdatedAt = safeParseNumberMap(
    JSON.stringify(raw.userIdUpdatedAt || {}),
  );
  next.roomIdUpdatedAt = safeParseNumberMap(
    JSON.stringify(raw.roomIdUpdatedAt || {}),
  );

  if (
    typeof raw.currentUserId === 'string' &&
    raw.currentUserId.trim() !== ''
  ) {
    next.currentUserId = raw.currentUserId;
  }

  return next;
};

const saveState = (state: IdentityState, scope?: IdentityScope) => {
  if (typeof window === 'undefined') return;
  const payload = JSON.stringify(state);
  const keyMaterial = deriveKeyMaterial();
  const ciphertext = xorCipher(payload, keyMaterial);
  localStorage.setItem(scopeKey(scope), ciphertext);
  if (!readIdentitySecret()) {
    getOrCreateIdentitySecret();
  }
};

const loadState = (scope?: IdentityScope): IdentityState => {
  if (typeof window === 'undefined') return emptyIdentityState();
  const key = scopeKey(scope);
  if (identityCache && cachedScopeKey === key) {
    return identityCache;
  }
  cachedScopeKey = key;

  const encrypted = localStorage.getItem(key);
  if (encrypted) {
    try {
      const plaintext = xorDecipher(encrypted, deriveKeyMaterial());
      identityCache = sanitizeState(
        JSON.parse(plaintext) as Partial<IdentityState>,
      );
      if (!readIdentitySecret()) {
        getOrCreateIdentitySecret();
        saveState(identityCache, scope);
      }
      return identityCache;
    } catch {
      identityCache = emptyIdentityState();
      getOrCreateIdentitySecret();
      saveState(identityCache, scope);
      return identityCache;
    }
  }

  identityCache = emptyIdentityState();
  getOrCreateIdentitySecret();
  saveState(identityCache, scope);
  return identityCache;
};

export const storeIdentityDirectories = (
  data: IdentityDirectories,
  scope?: IdentityScope,
) => {
  if (typeof window === 'undefined') return;

  const state = loadState(scope);

  if (data.userDirectory) {
    const byId = { ...state.userIdToName };
    const byUpdatedAt = { ...state.userIdUpdatedAt };
    const incomingUpdatedAt = data.userDirectoryUpdatedAt || {};

    for (const [userId, username] of Object.entries(data.userDirectory)) {
      const incomingTs = Number.isFinite(incomingUpdatedAt[userId])
        ? Math.trunc(incomingUpdatedAt[userId] as number)
        : 0;
      const existingTs = byUpdatedAt[userId] || 0;
      const hasNoExisting =
        typeof byId[userId] !== 'string' || byId[userId] === '';

      if (!hasNoExisting && incomingTs > 0 && existingTs > incomingTs) {
        continue;
      }
      if (!hasNoExisting && incomingTs <= 0 && existingTs > 0) {
        continue;
      }

      byId[userId] = username;

      if (incomingTs > 0) {
        byUpdatedAt[userId] = incomingTs;
      } else if (!(userId in byUpdatedAt)) {
        byUpdatedAt[userId] = 0;
      }
    }

    state.userIdToName = byId;
    state.userNameToId = {};
    state.userIdUpdatedAt = byUpdatedAt;
  }

  if (data.roomDirectory) {
    const byId = { ...state.roomIdToName };
    const byName = { ...state.roomNameToId };
    const byUpdatedAt = { ...state.roomIdUpdatedAt };
    const incomingUpdatedAt = data.roomDirectoryUpdatedAt || {};

    for (const [roomId, roomName] of Object.entries(data.roomDirectory)) {
      const incomingTs = Number.isFinite(incomingUpdatedAt[roomId])
        ? Math.trunc(incomingUpdatedAt[roomId] as number)
        : 0;
      const existingTs = byUpdatedAt[roomId] || 0;
      const hasNoExisting =
        typeof byId[roomId] !== 'string' || byId[roomId] === '';

      if (!hasNoExisting && incomingTs > 0 && existingTs > incomingTs) {
        continue;
      }
      if (!hasNoExisting && incomingTs <= 0 && existingTs > 0) {
        continue;
      }

      byId[roomId] = roomName;
      byName[roomName] = roomId;

      if (incomingTs > 0) {
        byUpdatedAt[roomId] = incomingTs;
      } else if (!(roomId in byUpdatedAt)) {
        byUpdatedAt[roomId] = 0;
      }
    }

    state.roomIdToName = byId;
    state.roomNameToId = byName;
    state.roomIdUpdatedAt = byUpdatedAt;
  }

  if (data.currentUserId) {
    state.currentUserId = data.currentUserId;
  }

  identityCache = state;
  saveState(state, scope);
};

export const removeRoomIdentity = (roomId: string): void => {
  const state = loadState();
  delete state.roomIdToName[roomId];
  delete state.roomIdUpdatedAt[roomId];
  for (const [name, id] of Object.entries(state.roomNameToId)) {
    if (id === roomId) delete state.roomNameToId[name];
  }
  saveState(state);
};

export const getUserIdByUsername = (username: string): string | undefined => {
  if (!username || typeof window === 'undefined') return undefined;
  const matches = Object.entries(loadState().userIdToName).filter(
    ([, name]) => normalizeName(name) === normalizeName(username),
  );
  return matches.length === 1 ? matches[0][0] : undefined;
};

export const getRoomIdByName = (roomName: string): string | undefined => {
  if (!roomName || typeof window === 'undefined') return undefined;
  return loadState().roomNameToId[roomName];
};

export const getUsernameByUserId = (userId: string): string | undefined => {
  if (!userId || typeof window === 'undefined') return undefined;
  return loadState().userIdToName[userId];
};

export const getRoomNameByRoomId = (roomId: string): string | undefined => {
  if (!roomId || typeof window === 'undefined') return undefined;
  return loadState().roomIdToName[roomId];
};

export const getCurrentUserId = (): string | undefined => {
  if (typeof window === 'undefined') return undefined;
  return captureIdentityScope().accountUserId || loadState().currentUserId;
};

export const requireCurrentUserId = (_displayName?: string): string => {
  const userId = getCurrentUserId();
  if (!userId) throw new Error('Missing authoritative account userId');
  return userId;
};

export const getServerDisplayName = (
  accountLabel: string,
  scope = captureIdentityScope(),
): string => {
  if (typeof window === 'undefined') return accountLabel;
  try {
    const memberships = JSON.parse(
      localStorage.getItem('chat_server_memberships_v1') || '[]',
    ) as Array<{
      serverId: string;
      userId: string;
      displayName?: string;
      username?: string;
    }>;
    const membership = memberships.find(
      (entry) =>
        entry.serverId === scope.serverId &&
        entry.userId === scope.accountUserId,
    );
    return membership?.displayName || membership?.username || accountLabel;
  } catch {
    return accountLabel;
  }
};

export const getUserDirectorySnapshot = (): Record<string, string> => {
  if (typeof window === 'undefined') {
    return {};
  }
  return { ...loadState().userIdToName };
};

export const getRoomDirectorySnapshot = (): Record<string, string> => {
  if (typeof window === 'undefined') {
    return {};
  }
  return { ...loadState().roomIdToName };
};

export const getUserDirectoryTimestampSnapshot = (): Record<string, number> => {
  if (typeof window === 'undefined') {
    return {};
  }
  return { ...loadState().userIdUpdatedAt };
};

export const getRoomDirectoryTimestampSnapshot = (): Record<string, number> => {
  if (typeof window === 'undefined') {
    return {};
  }
  return { ...loadState().roomIdUpdatedAt };
};

export const requireUserIdByUsername = (username: string): string => {
  const existing = getUserIdByUsername(username);
  if (existing) {
    return existing;
  }

  throw new Error(
    `Missing or ambiguous userId mapping for username: ${username}`,
  );
};

export const getUserDisplayLabel = (userId: string): string => {
  const directory = loadState().userIdToName;
  const name = directory[userId];
  if (!name) return userId;
  const duplicates = Object.keys(directory).filter(
    (id) => normalizeName(directory[id]) === normalizeName(name),
  );
  if (duplicates.length < 2) return name;
  let length = Math.min(8, userId.length);
  while (
    length < userId.length &&
    duplicates.some(
      (id) => id !== userId && id.slice(0, length) === userId.slice(0, length),
    )
  )
    length += 1;
  return `${name} (${userId.slice(0, length)})`;
};

export const requireRoomIdByName = (roomName: string): string => {
  if (!roomName || typeof window === 'undefined') {
    throw new Error(`Missing roomId mapping for room: ${roomName}`);
  }

  if (
    roomName.startsWith('@dmid:') ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      roomName,
    )
  ) {
    return roomName;
  }

  const existingById = getRoomNameByRoomId(roomName);
  if (existingById) {
    return roomName;
  }

  const existing = getRoomIdByName(roomName);
  if (existing) {
    return existing;
  }

  throw new Error(`Missing roomId mapping for room: ${roomName}`);
};
