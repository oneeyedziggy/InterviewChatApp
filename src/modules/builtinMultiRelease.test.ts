import { describe, expect, it, vi } from 'vitest';

vi.mock('./bundled-releases.json', async importOriginal => {
  const original = await importOriginal<{default: {manifest: Record<string, unknown>; artifactBase64:string}[]}>();
  const [first, second] = original.default;
  return {default:[first, {...second, manifest:{...second.manifest, id:first.manifest.id}}]};
});

import { ALL_BUNDLED_PLUGIN_RELEASES, APP_BUNDLED_PLUGIN_RELEASES, bundledPluginArtifact, verifyBundledPlugin } from './builtinText';

describe('bundled release pins', () => {
  it('loads and verifies both exact releases while exposing only the first as the default', async () => {
    const [current, old] = ALL_BUNDLED_PLUGIN_RELEASES;
    expect(current.id).toBe(old.id);
    expect(APP_BUNDLED_PLUGIN_RELEASES).toEqual([current]);
    for (const manifest of [current, old]) {
      const artifact = bundledPluginArtifact(manifest.id, manifest.artifactDigest);
      expect((await verifyBundledPlugin(manifest, artifact)).manifest).toEqual(manifest);
    }
    await expect(verifyBundledPlugin(old, bundledPluginArtifact(current.id, current.artifactDigest))).rejects.toThrow('Unapproved');
    expect(() => bundledPluginArtifact(old.id, '0'.repeat(64))).toThrow('Unknown bundled plugin');
    expect(() => bundledPluginArtifact('unknown@1', old.artifactDigest)).toThrow('Unknown bundled plugin');
    await expect(verifyBundledPlugin({...old, displayName:'Changed'}, bundledPluginArtifact(old.id, old.artifactDigest)))
      .rejects.toThrow('Unapproved');
  });
});
