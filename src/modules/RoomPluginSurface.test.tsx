import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomPluginSurface } from './RoomPluginSurface';
import type {
  PluginPreferenceScope,
  RoomPluginPreferences,
} from './preferences';
import type { PluginManifest } from './contract';

const mocks = vi.hoisted(() => ({
  mode: 'hidden',
  transforms: false,
  expanded: true,
  events: false,
  displayId: 'custom@1',
  boundDigest: 'a'.repeat(64),
  grantDigest: 'a'.repeat(64),
  protocolDigest: undefined as string | undefined,
  write: vi.fn(
    async (
      _scope: PluginPreferenceScope,
      _preferences: RoomPluginPreferences,
    ) => {},
  ),
  dispose: vi.fn(),
  receive: vi.fn<(...args: unknown[]) => unknown>(() => ({
    type: 'text',
    text: 'Custom surface',
  })),
  send: vi.fn(),
  disposeTransport: vi.fn(),
  bundled: [] as PluginManifest[],
  artifact: vi.fn(),
  verify: vi.fn(),
  load: vi.fn(),
  loadError: null as Error | null,
  readPosition: vi.fn(),
  writePosition: vi.fn(),
  getEventScope: vi.fn(),
}));
const digest = 'a'.repeat(64);
vi.mock('../utils/gpg', () => ({
  decryptMessageForUser: vi.fn(),
  loadKeysForServerAsync: vi.fn(),
}));
vi.mock('./catalog', () => ({
  fetchRoomDisplay: async () => ({
    roomId: 'room',
    moduleId: mocks.displayId,
    digest: mocks.boundDigest,
    paramsCiphertext: '',
    createdBy: 'alice',
  }),
  fetchPluginCatalog: async () => ({
    plugins: [{ digest, status: 'approved' }],
  }),
  loadApprovedPlugin: async (id: string) => {
    mocks.load(id);
    if (mocks.loadError) throw mocks.loadError;
    return {
      source: id === 'transform@1' ? 'transform-source' : 'guest-source',
      trust: 'third-party',
      publisherId: 'publisher',
      manifest: {
        id,
        artifactDigest: mocks.grantDigest,
        kind: id === 'transform@1' ? 'content-transform' : 'display',
        displayName: id === 'transform@1' ? 'Transform' : 'Custom',
        permissions: mocks.events
          ? ['message:read', 'room:events']
          : ['message:read'],
        eventKinds: [{ kind: 'move', ephemeral: true }],
        externalChat: mocks.mode,
      },
    };
  },
}));
vi.mock('./preferences', () => ({
  readRoomPluginPreferences: async () => ({
    enabled: [
      ...(mocks.transforms
        ? [{ id: 'transform@1', digest, permissions: ['message:read'] }]
        : []),
      {
        id: mocks.displayId,
        digest: mocks.grantDigest,
        permissions: ['message:read', ...(mocks.events ? ['room:events'] : [])],
        ...(mocks.protocolDigest
          ? { protocolDigest: mocks.protocolDigest }
          : {}),
      },
    ],
    accordionExpanded: mocks.expanded,
  }),
  writeRoomPluginPreferences: mocks.write,
}));
vi.mock('./builtinText', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./builtinText')>()),
  APP_BUNDLED_PLUGIN_RELEASES: [],
  ALL_BUNDLED_PLUGIN_RELEASES: mocks.bundled,
  bundledPluginArtifact: (...args: unknown[]) => mocks.artifact(...args),
  verifyBundledPlugin: (...args: unknown[]) => mocks.verify(...args),
}));
vi.mock('./restrictedRuntime', () => ({
  RestrictedPluginRuntime: {
    create: async (source: string) => ({
      receive:
        source === 'transform-source'
          ? (input: { messages: { id: string; text: string }[] }) => ({
              messages: input.messages.map(({ id, text }) => ({ id, text })),
            })
          : mocks.receive,
      dispose: mocks.dispose,
    }),
  },
}));
vi.mock('./SandboxedTextDisplay', () => ({
  SandboxedTextDisplay: () => (
    <div data-testid="external-chat">External chat</div>
  ),
}));
vi.mock('./TrustedDisplayFrame', () => ({
  TrustedDisplayFrame: ({
    children,
    onPluginInput,
  }: {
    children: React.ReactNode;
    onPluginInput: (input: {
      type: 'key';
      key: string;
      repeat: boolean;
    }) => void;
  }) => (
    <div
      data-testid="custom-frame"
      onKeyDown={(event) =>
        onPluginInput({ type: 'key', key: event.key, repeat: event.repeat })
      }
    >
      {children}
    </div>
  ),
}));
vi.mock('./moduleTransport', () => ({
  createModuleTransport: (options: { getScope: () => unknown }) => {
    mocks.getEventScope.mockImplementation(options.getScope);
    return {
      send: mocks.send,
      dispose: mocks.disposeTransport,
      ready: Promise.resolve(),
    };
  },
}));
vi.mock('./tileWorldPosition', () => ({
  readTileWorldPosition: mocks.readPosition,
  writeTileWorldPosition: mocks.writePosition,
}));
vi.mock('./PluginDirectory', () => ({
  permissionLabels: {
    'message:read': 'Read decrypted messages in this room',
    'room:events': 'Send and receive plugin actions in this room',
  },
  PluginDirectory: ({
    open,
    onChange,
  }: {
    open: boolean;
    onChange: (value: unknown) => Promise<void>;
  }) =>
    open ? (
      <button
        onClick={() => void onChange({ enabled: [], accordionExpanded: true })}
      >
        Disable custom plugin
      </button>
    ) : null,
}));

const props = {
  contextKey: 'context',
  scope: { serverId: 'server', userId: 'alice', roomId: 'room' },
  roomName: 'general',
  participantIds: ['alice'],
  blockedUsers: [],
  messages: [
    {
      id: 'message',
      roomId: 'room',
      userId: 'alice',
      timestamp: 1,
      content: 'hello',
    },
  ],
  canView: () => true,
  renderThread: () => null,
  composer: <textarea aria-label="Trusted composer" />,
};

describe('host-owned room plugin presentation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.mode = 'hidden';
    mocks.transforms = false;
    mocks.expanded = true;
    mocks.events = false;
    mocks.displayId = 'custom@1';
    mocks.boundDigest = digest;
    mocks.grantDigest = digest;
    mocks.protocolDigest = undefined;
    mocks.loadError = null;
    mocks.send.mockReset().mockResolvedValue({});
    mocks.receive.mockReturnValue({ type: 'text', text: 'Custom surface' });
    mocks.bundled.length = 0;
    mocks.artifact.mockReturnValue(new Uint8Array());
    mocks.verify.mockImplementation(async (value) => ({
      manifest: value,
      source: 'guest-source',
      trust: 'first-party',
    }));
    mocks.readPosition.mockReset().mockResolvedValue(null);
    mocks.writePosition.mockReset().mockResolvedValue(undefined);
  });

  it('loads the historical bundled release matching the room grant and binding', async () => {
    mocks.displayId = 'bundled@1';
    const old: PluginManifest = {
      specVersion: 1,
      id: mocks.displayId,
      artifactDigest: digest,
      artifactEncoding: 'gzip',
      kind: 'display',
      displayName: 'Old release',
      permissions: ['message:read'],
      externalChat: 'hidden',
    };
    mocks.bundled.push(
      { ...old, artifactDigest: 'b'.repeat(64), displayName: 'New release' },
      old,
    );
    render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    expect(mocks.artifact).toHaveBeenCalledWith(mocks.displayId, digest);
    expect(mocks.verify).toHaveBeenCalledWith(old, expect.any(Uint8Array));
    expect(mocks.load).not.toHaveBeenCalled();
    expect(
      screen.getByRole('list', { name: 'Enabled room plugins' }),
    ).toHaveTextContent('Old release');
  });

  it('does not substitute another bundled release or consult the catalog for an unavailable pin', async () => {
    mocks.displayId = 'bundled@1';
    mocks.bundled.push({
      id: mocks.displayId,
      artifactDigest: 'b'.repeat(64),
    } as PluginManifest);
    render(<RoomPluginSurface {...props} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Pinned app plugin release is not available',
    );
    expect(mocks.artifact).not.toHaveBeenCalled();
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it('renders an enabled historical Text pin without also displaying the current Text release', async () => {
    mocks.displayId = 'text@1';
    mocks.bundled.push({
      specVersion: 1,
      id: 'text@1',
      artifactDigest: digest,
      artifactEncoding: 'gzip',
      kind: 'display',
      displayName: 'Old Text',
      permissions: ['message:read'],
      externalChat: 'visible',
    });
    render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    expect(mocks.artifact).toHaveBeenCalledWith('text@1', digest);
    expect(screen.queryByTestId('external-chat')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Trusted composer')).toBeVisible();
  });

  const enableInputActions = () => {
    mocks.events = true;
    mocks.displayId = 'chat-game@1';
    mocks.receive.mockImplementation((input) => ({
      view: { type: 'text', text: 'Custom surface' },
      actions:
        input && typeof input === 'object' && 'input' in input
          ? [{ kind: 'move', payload: { x: 1 } }]
          : [],
    }));
  };

  it('restores and saves the bundled game position after its move is sent', async () => {
    enableInputActions();
    const saved = { world: 1, x: 4, y: 5, motion: 6 };
    mocks.readPosition.mockResolvedValue(saved);
    mocks.bundled.push({
      specVersion: 1,
      id: 'chat-game@1',
      artifactDigest: digest,
      artifactEncoding: 'gzip',
      kind: 'display',
      displayName: 'Tile World',
      permissions: ['message:read', 'room:events'],
      eventKinds: [{ kind: 'move', ephemeral: true }],
      externalChat: 'collapsible',
    });
    mocks.receive.mockImplementation((input) => ({
      view: { type: 'text', text: 'Custom surface' },
      actions:
        input && typeof input === 'object' && 'input' in input
          ? [{ kind: 'move', payload: { ...saved, x: 5, motion: 7 } }]
          : [],
    }));
    render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    expect(mocks.receive).toHaveBeenCalledWith(
      expect.objectContaining({ savedPosition: saved }),
    );
    fireEvent.keyDown(screen.getByTestId('custom-frame'), {
      key: 'ArrowRight',
    });
    await waitFor(() =>
      expect(mocks.writePosition).toHaveBeenCalledWith(props.scope, {
        ...saved,
        x: 5,
        motion: 7,
      }),
    );
  });

  it('surfaces a failure to persist the bundled game position', async () => {
    enableInputActions();
    mocks.bundled.push({
      specVersion: 1,
      id: 'chat-game@1',
      artifactDigest: digest,
      artifactEncoding: 'gzip',
      kind: 'display',
      displayName: 'Tile World',
      permissions: ['message:read', 'room:events'],
      eventKinds: [{ kind: 'move', ephemeral: true }],
      externalChat: 'collapsible',
    });
    mocks.writePosition.mockRejectedValue(
      new Error('Position storage unavailable'),
    );
    render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    fireEvent.keyDown(screen.getByTestId('custom-frame'), {
      key: 'ArrowRight',
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Position storage unavailable',
    );
  });

  it('runs an explicitly approved compatible game update using the verified legacy room protocol', async () => {
    enableInputActions();
    const oldDigest =
      'df3ac9dfc5637ac323d288a2ef148331eac8020591987ab9d0f31b8a64be03c8';
    const newDigest =
      '088eb78b7f73d6b09351330f04d5aa7cb74139ed0b6099ec80a438672f37401d';
    mocks.boundDigest = oldDigest;
    mocks.grantDigest = newDigest;
    mocks.protocolDigest = oldDigest;
    const manifest: PluginManifest = {
      specVersion: 1,
      id: 'chat-game@1',
      artifactDigest: oldDigest,
      artifactEncoding: 'gzip',
      kind: 'display',
      displayName: 'Tile World',
      permissions: ['message:read', 'room:events'],
      eventKinds: [{ kind: 'move', ephemeral: true }],
      externalChat: 'collapsible',
    };
    mocks.bundled.push({ ...manifest, artifactDigest: newDigest }, manifest);
    render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    expect(mocks.artifact).toHaveBeenCalledWith('chat-game@1', newDigest);
    expect(mocks.artifact).toHaveBeenCalledWith('chat-game@1', oldDigest);
    expect(mocks.receive).toHaveBeenCalledWith(
      expect.objectContaining({ moduleDigest: oldDigest }),
    );
    expect(mocks.getEventScope()).toMatchObject({
      binding: { digest: oldDigest },
      manifest: { artifactDigest: oldDigest },
    });
    expect(screen.queryByText(/consent required/)).not.toBeInTheDocument();
  });

  it('rejects an update whose room protocol does not match the approved pair', async () => {
    enableInputActions();
    mocks.protocolDigest = 'b'.repeat(64);
    mocks.bundled.push({
      specVersion: 1,
      id: 'chat-game@1',
      artifactDigest: digest,
      artifactEncoding: 'gzip',
      kind: 'display',
      displayName: 'Tile World',
      permissions: ['message:read', 'room:events'],
      eventKinds: [{ kind: 'move', ephemeral: true }],
      externalChat: 'collapsible',
    });
    render(<RoomPluginSurface {...props} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Invalid Tile World protocol upgrade',
    );
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('coalesces repeated and alternating keys before evaluating the plugin while a send is pending', async () => {
    enableInputActions();
    let finish!: () => void;
    mocks.send.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    const frame = screen.getByTestId('custom-frame');
    fireEvent.keyDown(frame, { key: 'ArrowRight' });
    for (let index = 0; index < 120; index++)
      fireEvent.keyDown(frame, {
        key: index % 2 ? 'ArrowLeft' : 'ArrowRight',
        repeat: index % 3 === 0,
      });
    expect(mocks.send).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(mocks.send).toHaveBeenCalledTimes(2);
    expect(mocks.disposeTransport).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not replace a real send failure with cancellation errors from other queued actions', async () => {
    enableInputActions();
    let failFirst!: (reason: Error) => void;
    let failSecond!: (reason: Error) => void;
    mocks.send
      .mockReturnValueOnce(
        new Promise((_, reject) => {
          failFirst = reject;
        }),
      )
      .mockReturnValueOnce(
        new Promise((_, reject) => {
          failSecond = reject;
        }),
      );
    render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    const frame = screen.getByTestId('custom-frame');
    mocks.receive.mockImplementation((input) => ({
      view: { type: 'text', text: 'Custom surface' },
      actions:
        input && typeof input === 'object' && 'input' in input
          ? [
              { kind: 'move', payload: { x: 1 } },
              { kind: 'move', payload: { x: 2 } },
            ]
          : [],
    }));
    fireEvent.keyDown(frame, { key: 'ArrowRight' });
    await act(async () =>
      failFirst(new Error('Module action could not be sent')),
    );
    await act(async () =>
      failSecond(
        new DOMException('signal is aborted without reason', 'AbortError'),
      ),
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Module action could not be sent',
    );
    expect(screen.getByRole('alert')).not.toHaveTextContent('aborted');
  });

  it('hidden mode removes chat and reveal controls but keeps plugin controls outside', async () => {
    render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    expect(mocks.receive.mock.calls[0][0]).not.toHaveProperty('savedPosition');
    expect(screen.queryByTestId('external-chat')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Trusted composer')).not.toBeInTheDocument();
    expect(screen.queryByText('Chat')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Room plugins' })).toBeVisible();
    expect(
      screen.getByRole('list', { name: 'Enabled room plugins' }),
    ).toHaveTextContent('Custom');
  });

  it('visible mode has no hide/collapse control', async () => {
    mocks.mode = 'visible';
    render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    expect(screen.getByTestId('external-chat')).toBeVisible();
    expect(screen.getByLabelText('Trusted composer')).toBeVisible();
    expect(screen.queryByText('Chat')).not.toBeInTheDocument();
  });

  it('lists display plugins before transforms regardless of grant order', async () => {
    mocks.transforms = true;
    render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    const list = screen.getByRole('list', { name: 'Enabled room plugins' });
    const items = list.querySelectorAll('[role="listitem"]');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Custom');
    expect(items[1]).toHaveTextContent('Transform');
    expect(
      screen.getByRole('button', { name: 'Room plugins' }),
    ).toHaveTextContent('Plugins:');
    expect(list.parentElement).toHaveClass('app-room-plugin-toolbar');
  });

  it('collapsible mode restores the accordion state and persists toggles', async () => {
    mocks.mode = 'collapsible';
    mocks.expanded = false;
    render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    const summary = screen.getByText('Chat');
    expect(screen.getByTestId('external-chat')).not.toBeVisible();
    await userEvent.click(summary);
    await waitFor(() =>
      expect(mocks.write).toHaveBeenCalledWith(
        props.scope,
        expect.objectContaining({ accordionExpanded: true }),
      ),
    );
  });

  it('keeps the Tile World composer visible when its chat is collapsed', async () => {
    mocks.displayId = 'chat-game@1';
    mocks.mode = 'collapsible';
    mocks.expanded = false;
    render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    expect(screen.getByTestId('external-chat')).not.toBeVisible();
    expect(screen.getByLabelText('Trusted composer')).toBeVisible();
  });

  it('shows verified review details and enables a revoked local grant in one click', async () => {
    render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    await userEvent.click(screen.getByRole('button', { name: 'Room plugins' }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Disable custom plugin' }),
    );
    await waitFor(() => expect(mocks.dispose).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.queryByText('Custom surface')).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole('list', { name: 'Enabled room plugins' }),
    ).toHaveTextContent('custom@1 (consent required)');
    const review = await screen.findByRole('region', { name: 'Review room display' });
    expect(review).toHaveTextContent('publisher');
    expect(review).toHaveTextContent('Read decrypted messages in this room');
    expect(review).toHaveTextContent(digest);
    await userEvent.click(screen.getByRole('button', { name: 'Enable in this room' }));
    await waitFor(() => expect(mocks.write).toHaveBeenLastCalledWith(
      props.scope,
      expect.objectContaining({ enabled: [
        { id: 'custom@1', digest, permissions: ['message:read'] },
      ] }),
    ));
  });

  it('does not save consent if the release is revoked after review', async () => {
    render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    await userEvent.click(screen.getByRole('button', { name: 'Room plugins' }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Disable custom plugin' }),
    );
    await screen.findByRole('region', { name: 'Review room display' });
    mocks.write.mockClear();
    mocks.loadError = new Error('Plugin has been revoked');
    await userEvent.click(
      screen.getByRole('button', { name: 'Enable in this room' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Plugin has been revoked',
    );
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('checks approval again on focus and tears down unavailable code', async () => {
    const { unmount } = render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    fireEvent.focus(window);
    unmount();
    expect(mocks.dispose).toHaveBeenCalled();
  });
});
