import { describe, expect, it } from 'vitest';
import {
  APP_BUNDLED_PLUGIN_RELEASES,
  bundledPluginArtifact,
  verifyBundledPlugin,
} from './builtinText';
import { RestrictedPluginRuntime } from './restrictedRuntime';
import { parsePluginUpdate } from './pluginUpdate';

describe('packaged chatGame restricted runtime', () => {
  it('runs self-contained game code with constrained views and declared actions', async () => {
    const manifest = APP_BUNDLED_PLUGIN_RELEASES.find(
      (value) => value.id === 'chat-game@1',
    )!;
    expect(manifest).toBeDefined();
    const release = await verifyBundledPlugin(
      manifest,
      bundledPluginArtifact(manifest.id, manifest.artifactDigest),
    );
    const first = await RestrictedPluginRuntime.create(release.source);
    const second = await RestrictedPluginRuntime.create(release.source);
    const input = {
      self: { userId: 'alice' },
      params: { seed: 42, generatorVersion: 1 },
      moduleDigest: manifest.artifactDigest,
      messages: [],
    };
    try {
      const output = first.receive(input);
      expect(second.receive(input)).toEqual(output);
      const update = parsePluginUpdate(output, manifest);
      expect(update.view.type).toBe('column');
      expect(update.actions[0].kind).toBe('presence');
      const action = parsePluginUpdate(
        first.receive({ ...input, input: { type: 'key', key: 'g' } }),
        manifest,
      );
      expect(action.actions.some((value) => value.kind === 'tile:mutate')).toBe(
        true,
      );
    } finally {
      first.dispose();
      second.dispose();
    }
  });
});
