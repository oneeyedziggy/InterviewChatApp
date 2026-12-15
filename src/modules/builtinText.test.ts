import { describe, expect, it } from 'vitest';
import {
  bundledTextArtifact,
  TEXT_PLUGIN_MANIFEST,
  verifyBundledPlugin,
} from './builtinText';
import { RestrictedPluginRuntime } from './restrictedRuntime';

describe('app-owned Text plugin release', () => {
  it('verifies shipped bytes and runs the same restricted display contract', async () => {
    const release = await verifyBundledPlugin(
      TEXT_PLUGIN_MANIFEST,
      bundledTextArtifact(),
    );
    expect(release.trust).toBe('first-party');
    const runtime = await RestrictedPluginRuntime.create(release.source);
    try {
      expect(runtime.receive({ messages: [{ id: 'allowed' }] })).toEqual({
        type: 'thread',
        messageIds: ['allowed'],
      });
    } finally {
      runtime.dispose();
    }
  });

  it('rejects altered bytes, copied names and changed manifest permissions', async () => {
    const altered = bundledTextArtifact();
    altered[12] ^= 1;
    await expect(
      verifyBundledPlugin(TEXT_PLUGIN_MANIFEST, altered),
    ).rejects.toThrow('Unapproved');
    await expect(
      verifyBundledPlugin(
        { ...TEXT_PLUGIN_MANIFEST, id: 'copied@1' },
        bundledTextArtifact(),
      ),
    ).rejects.toThrow('Unapproved');
    await expect(
      verifyBundledPlugin(
        {
          ...TEXT_PLUGIN_MANIFEST,
          permissions: ['room:events'],
          eventKinds: [{ kind: 'move', ephemeral: true }],
        },
        bundledTextArtifact(),
      ),
    ).rejects.toThrow('Unapproved');
  });
});
