import { sha256Hex } from './crypto/sha256';

export const AUTH_REQUEST_LIFETIME_MS = 120_000;
export const AUTH_CLOCK_SKEW_MS = 30_000;

export type SignedAuthRequest = {
  version: 'auth-request:v2';
  purpose: string;
  tenant: string;
  userId: string;
  session: string;
  createdAt: number;
  expiresAt: number;
  sequence: number;
  operationId: string;
  payload: string;
  signature: string;
};

const encode = (value: string): string => {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
};

const decode = (value: string): string => {
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder('utf-8', { fatal: true }).decode(
    Uint8Array.from(binary, (character) => character.charCodeAt(0)),
  );
};

export const requestSigningInput = async (
  request: Omit<SignedAuthRequest, 'signature'>,
): Promise<string> =>
  [
    request.version,
    encode(request.purpose),
    encode(request.tenant),
    encode(request.userId),
    encode(request.session),
    String(request.createdAt),
    String(request.expiresAt),
    String(request.sequence),
    encode(request.operationId),
    await sha256Hex(request.payload),
  ].join('|');

export const validateLoginChallenge = (
  challenge: string,
  tenant: string,
  userId: string,
  now = Date.now(),
): string => {
  const fields = challenge.split('|');
  if (fields.length !== 7 || fields[0] !== 'auth-login:v2') {
    throw new Error('Unsupported login challenge.');
  }
  const [, audience, subject, sequenceText, createdText, expiresText, nonce] =
    fields;
  const sequence = Number(sequenceText);
  const createdAt = Number(createdText);
  const expiresAt = Number(expiresText);
  if (
    !tenant ||
    !userId ||
    decode(audience) !== tenant ||
    decode(subject) !== userId ||
    !Number.isSafeInteger(sequence) ||
    sequence <= 0 ||
    String(sequence) !== sequenceText ||
    !Number.isSafeInteger(createdAt) ||
    createdAt <= 0 ||
    String(createdAt) !== createdText ||
    !Number.isSafeInteger(expiresAt) ||
    String(expiresAt) !== expiresText ||
    createdAt > now + AUTH_CLOCK_SKEW_MS ||
    expiresAt <= now ||
    expiresAt <= createdAt ||
    expiresAt - createdAt > AUTH_REQUEST_LIFETIME_MS ||
    !/^[A-Za-z0-9_-]{43}$/.test(nonce)
  ) {
    throw new Error('Invalid, mismatched, or expired login challenge.');
  }
  return challenge;
};

export const allocateAuthSequence = async (
  tenant: string,
  userId: string,
  session: string,
): Promise<number> => {
  if (!tenant || !userId || !session)
    throw new Error('Missing session identity.');
  if (typeof navigator === 'undefined' || !navigator.locks?.request) {
    throw new Error(
      'Cross-tab session coordination is unavailable in this browser.',
    );
  }
  const key = `auth-sequence:v2:${await sha256Hex(JSON.stringify([tenant, userId, session]))}`;
  return navigator.locks.request(key, () => {
    const stored = localStorage.getItem(key);
    if (stored !== null && !/^(0|[1-9][0-9]*)$/.test(stored)) {
      throw new Error('Invalid session counter. Please sign in again.');
    }
    const previous = stored === null ? 0 : Number(stored);
    const next = previous + 1;
    if (!Number.isSafeInteger(next) || next <= 0) {
      throw new Error('Session counter exhausted. Please sign in again.');
    }
    localStorage.setItem(key, String(next));
    return next;
  });
};

export const buildSignedAuthRequest = async (args: {
  purpose: string;
  tenant: string;
  userId: string;
  session: string;
  payload: Record<string, unknown>;
  operationId?: string;
  sign: (input: string) => Promise<string>;
}): Promise<SignedAuthRequest> => {
  if (!args.purpose || !args.tenant || !args.userId || !args.session) {
    throw new Error('Missing request authentication context.');
  }
  const operationId = args.operationId ?? crypto.randomUUID();
  if (operationId.length < 16 || operationId.length > 128) {
    throw new Error('Invalid operation identifier.');
  }
  const payload = JSON.stringify(args.payload);
  if (new TextEncoder().encode(payload).length > 512 * 1024) {
    throw new Error('Authenticated request is too large.');
  }
  const sequence = await allocateAuthSequence(
    args.tenant,
    args.userId,
    args.session,
  );
  const createdAt = Date.now();
  const unsigned: Omit<SignedAuthRequest, 'signature'> = {
    version: 'auth-request:v2',
    purpose: args.purpose,
    tenant: args.tenant,
    userId: args.userId,
    session: args.session,
    createdAt,
    expiresAt: createdAt + AUTH_REQUEST_LIFETIME_MS,
    sequence,
    operationId,
    payload,
  };
  return {
    ...unsigned,
    signature: await args.sign(await requestSigningInput(unsigned)),
  };
};
