import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { gunzipSync } from 'node:zlib';

export function reuseEquivalentRelease(release, previous) {
  const contents = gunzipSync(Buffer.from(release.artifactBase64, 'base64'));
  return previous.find(existing =>
    isDeepStrictEqual({...existing.manifest, artifactDigest:release.manifest.artifactDigest}, release.manifest) &&
    gunzipSync(Buffer.from(existing.artifactBase64, 'base64')).equals(contents)) || release;
}

export function mergeBundledReleases(current, previous) {
  if (!Array.isArray(previous) || !Array.isArray(current)) throw new Error('Invalid bundled release list');
  const releases = [];
  const byKey = new Map();
  for (const release of [...current, ...previous]) {
    const { id, artifactDigest } = release?.manifest || {};
    if (typeof id !== 'string' || !id || !/^[0-9a-f]{64}$/.test(artifactDigest) ||
        typeof release.artifactBase64 !== 'string' ||
        createHash('sha256').update(Buffer.from(release.artifactBase64, 'base64')).digest('hex') !== artifactDigest) {
      throw new Error('Invalid bundled release');
    }
    const key = JSON.stringify([id, artifactDigest]);
    const existing = byKey.get(key);
    if (existing) {
      if (!isDeepStrictEqual(existing.manifest, release.manifest)) throw new Error('Conflicting bundled release manifest');
      continue;
    }
    byKey.set(key, release);
    releases.push(release);
  }
  return releases;
}
