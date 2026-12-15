import { decodePluginArtifact, pluginArtifactDigest } from './artifact';
import { parsePluginManifest, type PluginManifest } from './contract';
import bundledReleases from './bundled-releases.json';

export const ALL_BUNDLED_PLUGIN_RELEASES: readonly PluginManifest[] =
  Object.freeze(
    bundledReleases.map((release) => parsePluginManifest(release.manifest)),
  );
// The first release for each ID is the default for new rooms; later entries are retained pins.
export const APP_BUNDLED_PLUGIN_RELEASES: readonly PluginManifest[] =
  Object.freeze(
    ALL_BUNDLED_PLUGIN_RELEASES.filter(
      (release, index, releases) =>
        releases.findIndex((value) => value.id === release.id) === index,
    ),
  );
export const TEXT_PLUGIN_MANIFEST = APP_BUNDLED_PLUGIN_RELEASES.find(
  (release) => release.id === 'text@1',
)!;
if (!TEXT_PLUGIN_MANIFEST) throw new Error('App Text plugin release missing');

export const bundledPluginArtifact = (
  id: string,
  digest: string,
): Uint8Array => {
  const release = bundledReleases.find(
    (value) =>
      value.manifest.id === id && value.manifest.artifactDigest === digest,
  );
  if (!release) throw new Error('Unknown bundled plugin');
  return Uint8Array.from(atob(release.artifactBase64), (character) =>
    character.charCodeAt(0),
  );
};

export const bundledTextArtifact = (): Uint8Array =>
  bundledPluginArtifact(
    TEXT_PLUGIN_MANIFEST.id,
    TEXT_PLUGIN_MANIFEST.artifactDigest,
  );

export const verifyBundledPlugin = async (
  input: unknown,
  artifact: Uint8Array,
) => {
  const manifest = parsePluginManifest(input);
  const approved = ALL_BUNDLED_PLUGIN_RELEASES.find(
    (release) =>
      release.id === manifest.id &&
      release.artifactDigest === manifest.artifactDigest,
  );
  if (
    !approved ||
    JSON.stringify(approved) !== JSON.stringify(manifest) ||
    pluginArtifactDigest(artifact) !== approved.artifactDigest
  ) {
    throw new Error('Unapproved bundled plugin release');
  }
  return Object.freeze({
    manifest,
    source: await decodePluginArtifact(artifact, approved.artifactDigest),
    trust: 'first-party' as const,
  });
};
