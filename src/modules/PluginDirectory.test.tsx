import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PluginDirectory } from './PluginDirectory';
import {
  LEGACY_TILE_WORLD_DIGEST,
  UPDATED_TILE_WORLD_DIGEST,
} from './tileWorldCompatibility';

const manifest = {
  specVersion: 1,
  id: 'custom@1',
  kind: 'display',
  displayName: 'Custom',
  artifactDigest: 'a'.repeat(64),
  artifactEncoding: 'gzip',
  permissions: ['message:read'],
  externalChat: 'visible',
};
const entry = {
  manifest: JSON.stringify(manifest),
  digest: manifest.artifactDigest,
  publisherUserId: 'publisher',
  status: 'approved',
};
const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  verify: vi.fn(),
  artifact: vi.fn(),
  legacy: 'df3ac9dfc5637ac323d288a2ef148331eac8020591987ab9d0f31b8a64be03c8',
  updated: '088eb78b7f73d6b09351330f04d5aa7cb74139ed0b6099ec80a438672f37401d',
}));
vi.mock('./catalog', () => ({
  fetchPluginCatalog: async () => ({
    plugins: [entry],
    canPublish: false,
    canModerate: false,
  }),
  loadApprovedPlugin: (...args: unknown[]) => mocks.load(...args),
  moderatePlugin: vi.fn(),
  publishPlugin: vi.fn(),
}));
vi.mock('./builtinText', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./builtinText')>();
  const current = {
    ...actual.APP_BUNDLED_PLUGIN_RELEASES.find(
      (value) => value.id === 'chat-game@1',
    )!,
    artifactDigest: mocks.updated,
  };
  const old = {
    ...current,
    artifactDigest: 'b'.repeat(64),
    displayName: 'Old Tile World',
  };
  const legacy = {
    ...current,
    artifactDigest: mocks.legacy,
    displayName: 'Legacy Tile World',
  };
  const oldText = {
    ...actual.TEXT_PLUGIN_MANIFEST,
    artifactDigest: 'd'.repeat(64),
    displayName: 'Old Text',
  };
  return {
    ...actual,
    APP_BUNDLED_PLUGIN_RELEASES: [
      ...actual.APP_BUNDLED_PLUGIN_RELEASES.filter(
        (value) => value.id !== 'chat-game@1',
      ),
      current,
    ],
    ALL_BUNDLED_PLUGIN_RELEASES: [
      ...actual.APP_BUNDLED_PLUGIN_RELEASES.filter(
        (value) => value.id !== 'chat-game@1',
      ),
      current,
      old,
      legacy,
      oldText,
    ],
    bundledPluginArtifact: (...args: unknown[]) => mocks.artifact(...args),
    verifyBundledPlugin: (...args: unknown[]) => mocks.verify(...args),
  };
});

describe('per-room plugin consent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.load.mockResolvedValue({
      manifest,
      trust: 'third-party',
      publisherId: 'publisher',
    });
    mocks.artifact.mockReturnValue(new Uint8Array());
    mocks.verify.mockImplementation(async (value) => ({
      manifest: value,
      trust: 'first-party',
    }));
  });

  it('can verify the actual audited updated bundled artifact', async () => {
    const actual =
      await vi.importActual<typeof import('./builtinText')>('./builtinText');
    const release = actual.ALL_BUNDLED_PLUGIN_RELEASES.find(
      (value) =>
        value.id === 'chat-game@1' &&
        value.artifactDigest === UPDATED_TILE_WORLD_DIGEST,
    );
    expect(release).toBeDefined();
    expect(
      (
        await actual.verifyBundledPlugin(
          release,
          actual.bundledPluginArtifact(
            'chat-game@1',
            UPDATED_TILE_WORLD_DIGEST,
          ),
        )
      ).trust,
    ).toBe('first-party');
  });

  it('reviews and grants the room-pinned historical digest rather than the current release', async () => {
    const change = vi.fn(async () => {});
    render(
      <PluginDirectory
        open
        onClose={vi.fn()}
        binding={{ moduleId: 'chat-game@1', digest: 'b'.repeat(64) }}
        preferences={{ enabled: [], accordionExpanded: true }}
        onChange={change}
      />,
    );
    const row = (await screen.findByText('Old Tile World')).closest('li')!;
    await userEvent.click(
      within(row).getByRole('button', { name: 'Review and enable' }),
    );
    expect(mocks.artifact).toHaveBeenCalledWith('chat-game@1', 'b'.repeat(64));
    expect(screen.getByText('b'.repeat(64))).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Enable in this room' }),
    );
    expect(change).toHaveBeenCalledWith(
      expect.objectContaining({
        enabled: [
          expect.objectContaining({
            id: 'chat-game@1',
            digest: 'b'.repeat(64),
          }),
        ],
      }),
    );
  });

  it('does not offer a substitute when the pinned release is unavailable', async () => {
    render(
      <PluginDirectory
        open
        onClose={vi.fn()}
        binding={{ moduleId: 'chat-game@1', digest: 'c'.repeat(64) }}
        preferences={{ enabled: [], accordionExpanded: true }}
        onChange={vi.fn()}
      />,
    );
    const row = (
      await screen.findByText(/Pinned release .* is unavailable/)
    ).closest('li')!;
    expect(
      within(row).queryByRole('button', { name: 'Review and enable' }),
    ).not.toBeInTheDocument();
  });

  it('offers consent for an older pinned Text release', async () => {
    const change = vi.fn(async () => {});
    render(
      <PluginDirectory
        open
        onClose={vi.fn()}
        binding={{ moduleId: 'text@1', digest: 'd'.repeat(64) }}
        preferences={{ enabled: [], accordionExpanded: true }}
        onChange={change}
      />,
    );
    const row = (await screen.findByText('Old Text')).closest('li')!;
    await userEvent.click(
      within(row).getByRole('button', { name: 'Review and enable' }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Enable in this room' }),
    );
    expect(change).toHaveBeenCalledWith(
      expect.objectContaining({
        enabled: [
          expect.objectContaining({ id: 'text@1', digest: 'd'.repeat(64) }),
        ],
      }),
    );
  });

  it('requires explicit consent to run the updated artifact with the legacy protocol', async () => {
    const change = vi.fn(async () => {});
    render(
      <PluginDirectory
        open
        onClose={vi.fn()}
        binding={{ moduleId: 'chat-game@1', digest: LEGACY_TILE_WORLD_DIGEST }}
        preferences={{ enabled: [], accordionExpanded: true }}
        onChange={change}
      />,
    );
    const row = (await screen.findByText('Legacy Tile World')).closest('li')!;
    expect(
      within(row).getByRole('button', { name: 'Review and enable' }),
    ).toBeInTheDocument();
    await userEvent.click(
      within(row).getByRole('button', { name: 'Review updated Tile World' }),
    );
    expect(mocks.artifact).toHaveBeenCalledWith(
      'chat-game@1',
      UPDATED_TILE_WORLD_DIGEST,
    );
    expect(screen.getByText(UPDATED_TILE_WORLD_DIGEST)).toBeInTheDocument();
    expect(screen.getByText(LEGACY_TILE_WORLD_DIGEST)).toBeInTheDocument();
    expect(
      screen.getByText(
        /updated release locally while retaining the legacy room protocol/i,
      ),
    ).toBeInTheDocument();
    expect(change).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(change).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole('button', { name: 'Review updated Tile World' }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Enable in this room' }),
    );
    expect(change).toHaveBeenCalledWith({
      accordionExpanded: true,
      enabled: [
        {
          id: 'chat-game@1',
          digest: UPDATED_TILE_WORLD_DIGEST,
          protocolDigest: LEGACY_TILE_WORLD_DIGEST,
          permissions: ['message:read', 'room:events'],
        },
      ],
    });
  });

  it('preserves legacy enable and disable alongside explicit upgrade controls', async () => {
    const change = vi.fn(async () => {});
    const binding = {
      moduleId: 'chat-game@1',
      digest: LEGACY_TILE_WORLD_DIGEST,
    };
    const legacy = {
      id: 'chat-game@1',
      digest: LEGACY_TILE_WORLD_DIGEST,
      permissions: ['message:read' as const],
    };
    const upgraded = {
      ...legacy,
      digest: UPDATED_TILE_WORLD_DIGEST,
      protocolDigest: LEGACY_TILE_WORLD_DIGEST,
    };
    const { rerender } = render(
      <PluginDirectory
        open
        onClose={vi.fn()}
        binding={binding}
        preferences={{ enabled: [legacy], accordionExpanded: true }}
        onChange={change}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Disable' }));
    expect(change).toHaveBeenLastCalledWith({
      enabled: [],
      accordionExpanded: true,
    });
    expect(
      screen.getByRole('button', { name: 'Review updated Tile World' }),
    ).toBeInTheDocument();
    rerender(
      <PluginDirectory
        open
        onClose={vi.fn()}
        binding={binding}
        preferences={{ enabled: [upgraded], accordionExpanded: true }}
        onChange={change}
      />,
    );
    expect(
      within(screen.getByText('Legacy Tile World').closest('li')!).getByRole(
        'button',
        { name: 'Review and enable' },
      ),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Disable updated Tile World' }),
    );
    expect(change).toHaveBeenLastCalledWith({
      enabled: [],
      accordionExpanded: true,
    });
  });

  it('fails closed if verification fails or the room binding changes before consent', async () => {
    const change = vi.fn(async () => {});
    const binding = {
      moduleId: 'chat-game@1',
      digest: LEGACY_TILE_WORLD_DIGEST,
    };
    mocks.verify.mockImplementation(async (value) => {
      if (value.artifactDigest === UPDATED_TILE_WORLD_DIGEST)
        throw new Error('Verification failed');
      return { manifest: value, trust: 'first-party' };
    });
    const { rerender } = render(
      <PluginDirectory
        open
        onClose={vi.fn()}
        binding={binding}
        preferences={{ enabled: [], accordionExpanded: true }}
        onChange={change}
      />,
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Review updated Tile World' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Verification failed',
    );
    expect(change).not.toHaveBeenCalled();
    mocks.verify.mockImplementation(async (value) => ({
      manifest: value,
      trust: 'first-party',
    }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Review updated Tile World' }),
    );
    expect(screen.getByText(UPDATED_TILE_WORLD_DIGEST)).toBeInTheDocument();
    rerender(
      <PluginDirectory
        open
        onClose={vi.fn()}
        binding={{ moduleId: 'chat-game@1', digest: 'c'.repeat(64) }}
        preferences={{ enabled: [], accordionExpanded: true }}
        onChange={change}
      />,
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Enable in this room' }),
    );
    expect(screen.getByRole('alert')).toHaveTextContent('binding changed');
    expect(change).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(
      screen.queryByRole('button', { name: 'Review updated Tile World' }),
    ).not.toBeInTheDocument();
  });

  it('does not enable published code until review and explicit room consent', async () => {
    const change = vi.fn(async () => {});
    render(
      <PluginDirectory
        open
        onClose={vi.fn()}
        preferences={{ enabled: [], accordionExpanded: true }}
        onChange={change}
      />,
    );
    const row = (await screen.findByText('Custom')).closest('li')!;
    await userEvent.click(
      within(row).getByRole('button', { name: 'Review and enable' }),
    );
    expect(change).not.toHaveBeenCalled();
    expect(
      screen.getByText('Read decrypted messages in this room'),
    ).toBeInTheDocument();
    expect(screen.getByText('Plugin ID:')).toBeInTheDocument();
    expect(screen.getByText('Release digest:')).toBeInTheDocument();
    expect(screen.getByText(manifest.artifactDigest)).toBeInTheDocument();
    expect(screen.getByText('Verification:')).toBeInTheDocument();
    expect(screen.getByText('Requested permissions:')).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Enable in this room' }),
    );
    expect(change).toHaveBeenCalledWith({
      accordionExpanded: true,
      enabled: [
        {
          id: 'custom@1',
          digest: manifest.artifactDigest,
          permissions: ['message:read'],
        },
      ],
    });
  });

  it('uses themed buttons and announces pending review and enable operations', async () => {
    let finishReview!: (value: {
      manifest: typeof manifest;
      trust: string;
      publisherId: string;
    }) => void;
    mocks.load.mockReturnValue(
      new Promise((resolve) => {
        finishReview = resolve;
      }),
    );
    let finishSave!: () => void;
    const change = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishSave = resolve;
        }),
    );
    render(
      <PluginDirectory
        open
        onClose={vi.fn()}
        preferences={{ enabled: [], accordionExpanded: true }}
        onChange={change}
      />,
    );
    const row = (await screen.findByText('Custom')).closest('li')!;
    const review = within(row).getByRole('button', {
      name: 'Review and enable',
    });
    expect(review).toHaveClass('app-primary-button');
    await userEvent.click(review);
    expect(review).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Working on plugin changes',
    );
    expect(screen.getByRole('button', { name: 'Close dialog' })).toBeDisabled();
    await act(async () =>
      finishReview({
        manifest,
        trust: 'third-party',
        publisherId: 'publisher',
      }),
    );
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass(
      'app-secondary-button',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Enable in this room' }),
    );
    expect(screen.getByRole('button', { name: 'Enabling...' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Working on plugin changes',
    );
    await act(async () => finishSave());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close dialog' })).toBeEnabled();
  });
});
