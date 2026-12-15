import { authenticatedFetch } from '../utils/authenticatedTransport';
import { apiPath } from '../utils/appPaths';
import {
  decryptMessageForUser,
  encryptForAllUsers,
  filterPubKeysForEncryption,
  loadKeysForServerAsync,
  loadUserPublicKeyEntries,
  signDetachedText,
  verifyDetachedTextSignature,
} from '../utils/gpg';
import type { PluginManifest } from './contract';
import type { RoomDisplayBinding } from './catalog';
import type { PluginPreferenceScope } from './preferences';
import type { PluginAction } from './pluginUpdate';
import { isSendBlocked } from '../utils/mls/trustState';

export type ModuleEventWire = Readonly<{
  id: string;
  roomId: string;
  moduleId: string;
  digest: string;
  kind: string;
  senderUserId: string;
  ciphertext: string;
  sequence: number;
  createdAt: number;
  ephemeral: boolean;
}>;
export type ReceivedModuleEvent = Readonly<{
  id: string;
  nonce: string;
  sequence: number;
  senderUserId: string;
  kind: string;
  payload: unknown;
  ephemeral: boolean;
  createdAt: number;
}>;
export type ModuleEventScope = Readonly<{
  account: PluginPreferenceScope;
  roomName: string;
  participantIds: readonly string[];
  blockedUsers: readonly string[];
  binding: RoomDisplayBinding;
  manifest: PluginManifest;
}>;

export const moduleEventSigningInput = (
  scope: ModuleEventScope,
  sender: string,
  nonce: string,
  action: PluginAction,
  payload: string,
): string =>
  JSON.stringify([
    'module-event:v1',
    scope.binding.tenantId,
    scope.account.roomId,
    scope.manifest.id,
    scope.manifest.artifactDigest,
    sender,
    nonce,
    action.kind,
    action.ephemeral,
    payload,
  ]);

export const moduleEventURL = (scope: ModuleEventScope): URL => {
  const url = new URL(apiPath('/api/modules/events'), window.location.origin);
  url.searchParams.set('server', scope.account.serverId);
  return url;
};

const requireKeys = async (scope: ModuleEventScope) => {
  const keys = await loadKeysForServerAsync(scope.account.serverId);
  if (
    keys?.userId !== scope.account.userId ||
    !keys.privateKey ||
    !keys.publicKey
  )
    throw new Error('Module account is locked or changed');
  return keys;
};

export const sendModuleAction = async (
  scope: ModuleEventScope,
  action: PluginAction,
  signal: AbortSignal,
) => {
  signal.throwIfAborted();
  const declaration = scope.manifest.eventKinds?.find(
    (event) => event.kind === action.kind,
  );
  const payload = JSON.stringify(action.payload);
  if (
    !scope.manifest.permissions.includes('room:events') ||
    !declaration ||
    declaration.ephemeral !== action.ephemeral ||
    scope.manifest.id !== scope.binding.moduleId ||
    scope.manifest.artifactDigest !== scope.binding.digest ||
    payload === undefined ||
    new TextEncoder().encode(payload).length > 65536
  )
    throw new Error('Module action exceeds its grant');
  const keys = await requireKeys(scope);
  const participantIds = scope.binding.participantIds || scope.participantIds;
  // Shared identity gate; module events use their own signed, OpenPGP-wrapped envelope.
  if (isSendBlocked(scope.account.serverId, participantIds))
    throw new Error('Room identity verification is pending');
  const nonce = `${Date.now()}:${crypto.randomUUID()}`;
  const signature = await signDetachedText(
    moduleEventSigningInput(scope, keys.userId!, nonce, action, payload),
    keys.privateKey,
  );
  const filtered = filterPubKeysForEncryption(
    loadUserPublicKeyEntries() || {},
    { room: scope.roomName, blockedUsers: [...scope.blockedUsers] },
  );
  const recipients: Record<string, string> = {};
  for (const id of participantIds) {
    if (filtered[id]) recipients[id] = filtered[id];
  }
  recipients[keys.userId!] = keys.publicKey;
  const ciphertext = await encryptForAllUsers(
    JSON.stringify({
      version: 1,
      nonce,
      senderId: keys.userId,
      kind: action.kind,
      ephemeral: action.ephemeral,
      payload,
      signature,
    }),
    recipients,
    keys.publicKey,
  );
  signal.throwIfAborted();
  const url = moduleEventURL(scope);
  const response = await authenticatedFetch(
    url.pathname + url.search,
    {
      method: 'POST',
      signal,
      interactive: false,
      body: JSON.stringify({
        roomId: scope.account.roomId,
        moduleId: scope.manifest.id,
        digest: scope.manifest.artifactDigest,
        kind: action.kind,
        ephemeral: action.ephemeral,
        ciphertext,
      }),
    },
    keys,
  );
  if (!response.ok) throw new Error('Module action could not be sent');
  return response.json() as Promise<{
    eventId: string;
    sequence: number;
    createdAt: number;
  }>;
};

export const openModuleEvent = async (
  scope: ModuleEventScope,
  input: unknown,
): Promise<ReceivedModuleEvent> => {
  if (!input || typeof input !== 'object')
    throw new Error('Invalid module event');
  const event = input as ModuleEventWire;
  const declaration = scope.manifest.eventKinds?.find(
    (kind) => kind.kind === event.kind,
  );
  if (
    event.roomId !== scope.account.roomId ||
    event.moduleId !== scope.manifest.id ||
    event.digest !== scope.manifest.artifactDigest ||
    !declaration ||
    declaration.ephemeral !== event.ephemeral ||
    typeof event.id !== 'string' ||
    !event.id ||
    event.id.length > 128 ||
    typeof event.senderUserId !== 'string' ||
    !event.senderUserId ||
    typeof event.ciphertext !== 'string' ||
    event.ciphertext.length > 256 * 1024 ||
    !Number.isSafeInteger(event.sequence) ||
    (event.ephemeral ? event.sequence !== 0 : event.sequence < 1) ||
    !Number.isSafeInteger(event.createdAt) ||
    event.createdAt < 1
  ) {
    throw new Error('Module event scope or schema mismatch');
  }
  const keys = await requireKeys(scope);
  const publicKey =
    event.senderUserId === keys.userId
      ? keys.publicKey
      : loadUserPublicKeyEntries()?.[event.senderUserId]?.publicKey;
  if (!publicKey) throw new Error('Unknown module event sender');
  const decoded = await decryptMessageForUser(
    event.ciphertext,
    keys.privateKey,
    { suppressErrorLog: true },
  );
  if (decoded.length > 128 * 1024)
    throw new Error('Module proof exceeds limit');
  const proof = JSON.parse(decoded);
  if (
    proof.version !== 1 ||
    proof.senderId !== event.senderUserId ||
    proof.kind !== event.kind ||
    proof.ephemeral !== event.ephemeral ||
    typeof proof.nonce !== 'string' ||
    proof.nonce.length > 128 ||
    typeof proof.payload !== 'string' ||
    new TextEncoder().encode(proof.payload).length > 65536 ||
    typeof proof.signature !== 'string' ||
    proof.signature.length > 16384
  )
    throw new Error('Invalid module proof');
  if (event.ephemeral) {
    const sentAt = Number(proof.nonce.split(':')[0]);
    if (
      !Number.isSafeInteger(sentAt) ||
      Date.now() - sentAt > 120000 ||
      sentAt - Date.now() > 30000
    ) {
      throw new Error('Expired ephemeral module proof');
    }
  }
  if (
    !(await verifyDetachedTextSignature(
      moduleEventSigningInput(
        scope,
        event.senderUserId,
        proof.nonce,
        { kind: event.kind, ephemeral: event.ephemeral, payload: null },
        proof.payload,
      ),
      proof.signature,
      publicKey,
    ))
  ) {
    throw new Error('Module sender signature verification failed');
  }
  return {
    id: event.id,
    nonce: proof.nonce,
    sequence: event.sequence,
    senderUserId: event.senderUserId,
    kind: event.kind,
    payload: JSON.parse(proof.payload),
    ephemeral: event.ephemeral,
    createdAt: event.createdAt,
  };
};
