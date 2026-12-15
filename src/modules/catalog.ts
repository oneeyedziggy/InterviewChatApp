import { authenticatedFetch } from '../utils/authenticatedTransport';
import { apiPath } from '../utils/appPaths';
import {
  loadKeysAsync,
  loadUserPublicKeyEntries,
  signDetachedText,
  verifyDetachedTextSignature,
} from '../utils/gpg';
import { getOpenPgpFingerprint } from '../utils/mls/deviceManifest';
import { decodePluginArtifact, pluginArtifactDigest } from './artifact';
import { parsePluginManifest } from './contract';
import { resolvePluginTrust } from './trust';
import { APP_BUNDLED_PLUGIN_RELEASES } from './builtinText';

export type CatalogPlugin = Readonly<{
  digest: string;
  manifest: string;
  publisherUserId: string;
  publisherPublicKey: string;
  signature: string;
  status: 'pending' | 'approved' | 'revoked';
  uploadedAt: number;
}>;

export type PluginCatalog = Readonly<{
  plugins: readonly CatalogPlugin[];
  tenantId: string;
  canPublish: boolean;
  canModerate: boolean;
  url: string;
}>;

export type RoomDisplayBinding = Readonly<{
  roomId: string;
  moduleId: string;
  digest: string;
  paramsCiphertext: string;
  createdBy: string;
  tenantId: string;
  participantIds?: readonly string[];
}>;

export const fetchRoomDisplay = async (
  roomId: string,
  signal?: AbortSignal,
): Promise<RoomDisplayBinding | null> => {
  if (
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
      roomId,
    )
  )
    return null;
  const url = new URL(apiPath('/api/modules/room'), window.location.origin);
  url.searchParams.set('roomId', roomId);
  const response = await checkedResponse(
    await authenticatedFetch(url.pathname + url.search, {
      signal,
      interactive: false,
    }),
  );
  const { display, tenantId, participantIds } = await response.json();
  if (display === null) return null;
  if (
    !display ||
    display.roomId !== roomId ||
    typeof display.moduleId !== 'string' ||
    typeof display.digest !== 'string' ||
    typeof display.paramsCiphertext !== 'string' ||
    typeof tenantId !== 'string'
  ) {
    throw new Error('Invalid room display binding');
  }
  if (
    !Array.isArray(participantIds) ||
    participantIds.length > 10000 ||
    participantIds.some((id) => typeof id !== 'string')
  ) {
    throw new Error('Invalid room participant directory');
  }
  return { ...display, tenantId, participantIds };
};

export const artifactSigningInput = (
  tenantId: string,
  publisherId: string,
  manifest: string,
  digest: string,
): string =>
  JSON.stringify([
    'plugin-artifact:v1',
    tenantId,
    publisherId,
    pluginArtifactDigest(new TextEncoder().encode(manifest)),
    digest,
  ]);

const checkedResponse = async (response: Response) => {
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || 'Plugin request failed');
  }
  return response;
};

const catalogRoute = (catalog: PluginCatalog, suffix: string): string => {
  const url = new URL(catalog.url, window.location.origin);
  url.pathname += suffix;
  return url.pathname + url.search;
};

export const fetchPluginCatalog = async (
  signal?: AbortSignal,
): Promise<PluginCatalog> => {
  const url = apiPath('/api/modules');
  const response = await checkedResponse(
    await authenticatedFetch(url, { signal, interactive: false }),
  );
  const body = await response.json();
  if (
    !body ||
    !Array.isArray(body.plugins) ||
    typeof body.tenantId !== 'string' ||
    !body.tenantId
  ) {
    throw new Error('Invalid plugin catalog');
  }
  return {
    plugins: body.plugins,
    tenantId: body.tenantId,
    canPublish: body.canPublish === true,
    canModerate: body.canModerate === true,
    url,
  };
};

export const publishPlugin = async (
  rawManifest: string,
  artifact: Uint8Array,
  signal?: AbortSignal,
) => {
  const manifest = parsePluginManifest(JSON.parse(rawManifest));
  if (APP_BUNDLED_PLUGIN_RELEASES.some((release) => release.id === manifest.id))
    throw new Error('Reserved app plugin ID');
  await decodePluginArtifact(artifact, manifest.artifactDigest);
  const catalog = await fetchPluginCatalog(signal);
  if (!catalog.canPublish)
    throw new Error('Plugin uploads are disabled for this account');
  const keys = await loadKeysAsync();
  if (!keys?.privateKey || !keys.userId)
    throw new Error('Sign in before publishing a plugin');
  const signature = await signDetachedText(
    artifactSigningInput(
      catalog.tenantId,
      keys.userId,
      rawManifest,
      manifest.artifactDigest,
    ),
    keys.privateKey,
  );
  let binary = '';
  for (let offset = 0; offset < artifact.length; offset += 32768) {
    binary += String.fromCharCode(...artifact.subarray(offset, offset + 32768));
  }
  await checkedResponse(
    await authenticatedFetch(
      catalog.url,
      {
        method: 'POST',
        signal,
        body: JSON.stringify({
          manifest: rawManifest,
          artifact: btoa(binary),
          signature,
        }),
      },
      keys,
    ),
  );
};

export const moderatePlugin = async (
  catalog: PluginCatalog,
  digest: string,
  status: 'approved' | 'revoked',
  signal?: AbortSignal,
) => {
  await checkedResponse(
    await authenticatedFetch(catalogRoute(catalog, '/status'), {
      method: 'POST',
      signal,
      body: JSON.stringify({ digest, status }),
    }),
  );
};

export const loadApprovedPlugin = async (
  pluginId: string,
  digest: string,
  signal?: AbortSignal,
) => {
  const catalog = await fetchPluginCatalog(signal);
  const entry = catalog.plugins.find(
    (plugin) =>
      plugin.digest === digest &&
      plugin.status === 'approved' &&
      parsePluginManifest(JSON.parse(plugin.manifest)).id === pluginId,
  );
  if (!entry) throw new Error('Plugin is not approved or has been revoked');
  const manifest = parsePluginManifest(JSON.parse(entry.manifest));
  if (
    manifest.artifactDigest !== digest ||
    APP_BUNDLED_PLUGIN_RELEASES.some((release) => release.id === manifest.id)
  ) {
    throw new Error('Plugin identity mismatch');
  }
  const ownKeys = await loadKeysAsync();
  const known =
    loadUserPublicKeyEntries()?.[entry.publisherUserId]?.publicKey ||
    (ownKeys?.userId === entry.publisherUserId ? ownKeys.publicKey : undefined);
  if (!known) throw new Error('Publisher identity is not available locally');
  // This is an OpenPGP fingerprint check, not an MLS manifest or group check.
  const fingerprint = await getOpenPgpFingerprint(known);
  if (
    fingerprint !== (await getOpenPgpFingerprint(entry.publisherPublicKey)) ||
    !(await verifyDetachedTextSignature(
      artifactSigningInput(
        catalog.tenantId,
        entry.publisherUserId,
        entry.manifest,
        digest,
      ),
      entry.signature,
      known,
    ))
  )
    throw new Error('Publisher signature or identity verification failed');
  const response = await checkedResponse(
    await authenticatedFetch(catalogRoute(catalog, `/artifacts/${digest}`), {
      signal,
      interactive: false,
    }),
  );
  const bytes = new Uint8Array(await response.arrayBuffer());
  const source = await decodePluginArtifact(bytes, digest);
  const trust = resolvePluginTrust(manifest, {
    artifactDigest: pluginArtifactDigest(bytes),
    manifestDigest: pluginArtifactDigest(
      new TextEncoder().encode(entry.manifest),
    ),
    publisherFingerprint: fingerprint,
    signatureValid: true,
    revoked: false,
  });
  return { manifest, source, trust, publisherId: entry.publisherUserId };
};
