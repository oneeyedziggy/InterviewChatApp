import { describe, expect, it } from 'vitest';
import { parsePluginManifest } from './contract';
import { parsePluginUpdate } from './pluginUpdate';

const manifest = parsePluginManifest({
  specVersion: 1,
  id: 'game@1',
  kind: 'display',
  displayName: 'Game',
  artifactDigest: 'a'.repeat(64),
  artifactEncoding: 'gzip',
  permissions: ['room:events'],
  externalChat: 'hidden',
  eventKinds: [{ kind: 'move', ephemeral: true }],
});
const view = { type: 'text', text: 'Game' };

describe('host-mediated action output', () => {
  it('derives persistence from the signed manifest, not guest output', () => {
    expect(
      parsePluginUpdate(
        { view, actions: [{ kind: 'move', payload: { dx: 1 } }] },
        manifest,
      ).actions,
    ).toEqual([{ kind: 'move', payload: { dx: 1 }, ephemeral: true }]);
  });
  it.each([
    { kind: 'send-chat', payload: 'impersonation' },
    { kind: 'move', payload: { dx: 1 }, roomId: 'another-room' },
    { kind: 'move', payload: { dx: 1 }, ephemeral: false },
  ])(
    'rejects undeclared actions and forged routing/persistence fields %j',
    (action) => {
      expect(() =>
        parsePluginUpdate({ view, actions: [action] }, manifest),
      ).toThrow();
    },
  );
});
