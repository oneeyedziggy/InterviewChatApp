import { nameLengthError } from './nameValidation';

export const USERNAME_POLICY_VERSION = 1 as const;
export const USERNAME_TAKEN_MESSAGE =
  'That username is already used on this server. Choose another.';

export type UsernameContext = {
  serverId: string;
  usernameNamespace: string;
  usernamePolicyVersion: 1;
  alias?: string;
};

export const normalizeUsername = (name: string): string =>
  name.normalize('NFKC').trim();

export const validateUsername = (name: string): string => {
  if (/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u.test(name)) {
    return 'Username cannot contain control or invisible characters.';
  }
  const normalized = normalizeUsername(name);
  if (/\s/u.test(normalized)) {
    return 'Username cannot contain whitespace.';
  }
  const length = Array.from(normalized).length;
  if (length < 8) return 'Username must be at least 8 characters.';
  const lengthError = nameLengthError(normalized, 'Username');
  if (lengthError) return lengthError;
  return '';
};

export const usernameHash = async (
  namespace: string,
  name: string,
): Promise<string> => {
  if (!namespace) throw new Error('Server username context is unavailable.');
  const error = validateUsername(name);
  if (error) throw new Error(error);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(
      JSON.stringify([
        'username:v1',
        namespace,
        normalizeUsername(name).toLowerCase(),
      ]),
    ),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
};

export const parseUsernameContext = (value: unknown): UsernameContext => {
  const context = value as Partial<UsernameContext> | null;
  if (
    !context?.serverId ||
    !context.usernameNamespace ||
    context.usernamePolicyVersion !== 1
  ) {
    throw new Error(
      'This server does not provide a supported username policy.',
    );
  }
  return context as UsernameContext;
};

export class UsernameClaimError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(code === 'username_taken' ? USERNAME_TAKEN_MESSAGE : message);
  }
}

export const registrationSigningText = (
  namespace: string,
  userId: string,
  hash: string,
  ciphertext: string,
  timestamp: number,
  nonce: string,
  usernameLength: number,
) =>
  JSON.stringify([
    'username-register:v2',
    namespace,
    userId,
    hash,
    ciphertext,
    timestamp,
    nonce,
    usernameLength,
  ]);

export const availabilitySigningText = (
  serverId: string,
  userId: string,
  hash: string,
  timestamp: number,
  nonce: string,
  usernameLength: number,
) =>
  JSON.stringify([
    'username-availability:v2',
    serverId,
    userId,
    hash,
    timestamp,
    nonce,
    usernameLength,
  ]);

export const serverCreationSigningText = (
  capability: string,
  userId: string,
  hash: string,
  ciphertext: string,
  policyVersion: number,
  usernameLength: number,
  serverNameLength: number,
) =>
  JSON.stringify([
    'server-create:v3',
    capability,
    userId,
    hash,
    ciphertext,
    policyVersion,
    usernameLength,
    serverNameLength,
  ]);
