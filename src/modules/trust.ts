import { isArtifactDigest, type PluginManifest } from './contract';

export type PluginTrust = 'first-party' | 'trusted' | 'third-party';

export type ApprovedPluginRelease = Readonly<{
  id: string;
  artifactDigest: string;
  manifestDigest: string;
  publisherFingerprint: string;
}>;

export type AppPluginRegistry = Readonly<{
  firstParty: readonly ApprovedPluginRelease[];
  trusted: readonly ApprovedPluginRelease[];
}>;

export type PluginVerification = Readonly<{
  artifactDigest: string;
  manifestDigest: string;
  publisherFingerprint: string;
  signatureValid: boolean;
  revoked: boolean;
}>;

export const APP_PLUGIN_REGISTRY: AppPluginRegistry = Object.freeze({
  firstParty: Object.freeze([]),
  trusted: Object.freeze([]),
});

export const resolvePluginTrust = (
  manifest: PluginManifest,
  verification: PluginVerification,
  registry: AppPluginRegistry = APP_PLUGIN_REGISTRY,
): PluginTrust => {
  if (
    !verification.signatureValid ||
    verification.revoked ||
    !verification.publisherFingerprint ||
    !isArtifactDigest(verification.artifactDigest) ||
    !isArtifactDigest(verification.manifestDigest) ||
    manifest.artifactDigest !== verification.artifactDigest
  ) {
    throw new Error('Plugin artifact verification failed');
  }
  const matches = (release: ApprovedPluginRelease) =>
    release.id === manifest.id &&
    release.artifactDigest === verification.artifactDigest &&
    release.manifestDigest === verification.manifestDigest &&
    release.publisherFingerprint === verification.publisherFingerprint;

  if (registry.firstParty.some(matches)) return 'first-party';
  if (registry.trusted.some(matches)) return 'trusted';
  if (registry.firstParty.some((release) => release.id === manifest.id)) {
    throw new Error('Unapproved release of a reserved first-party plugin');
  }
  return 'third-party';
};
