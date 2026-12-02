import { decodePluginArtifact, pluginArtifactDigest } from './artifact';
import { parsePluginManifest, type PluginManifest } from './contract';
import bundledReleases from './bundled-releases.json';

export const APP_BUNDLED_PLUGIN_RELEASES: readonly PluginManifest[] = Object.freeze(
  bundledReleases.map(release=>parsePluginManifest(release.manifest)),
);
export const TEXT_PLUGIN_MANIFEST = APP_BUNDLED_PLUGIN_RELEASES.find(release=>release.id==='text@1')!;
if (!TEXT_PLUGIN_MANIFEST) throw new Error('App Text plugin release missing');

export const bundledPluginArtifact = (id:string):Uint8Array => {
  const release=bundledReleases.find(value=>value.manifest.id===id);
  if (!release) throw new Error('Unknown bundled plugin');
  return Uint8Array.from(atob(release.artifactBase64),character=>character.charCodeAt(0));
};

export const bundledTextArtifact = (): Uint8Array => bundledPluginArtifact('text@1');

export const verifyBundledPlugin = async (input: unknown, artifact: Uint8Array) => {
  const manifest = parsePluginManifest(input);
  const approved = APP_BUNDLED_PLUGIN_RELEASES.find(release => release.id === manifest.id);
  if (!approved || JSON.stringify(approved) !== JSON.stringify(manifest) ||
      pluginArtifactDigest(artifact) !== approved.artifactDigest) {
    throw new Error('Unapproved bundled plugin release');
  }
  return Object.freeze({
    manifest,
    source: await decodePluginArtifact(artifact, approved.artifactDigest),
    trust: 'first-party' as const,
  });
};