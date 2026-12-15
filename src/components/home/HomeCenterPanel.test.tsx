import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HomeCenterPanel } from './HomeCenterPanel';
import * as identities from '../../utils/identityMap';

const composerMock = vi.hoisted(() => ({
  useHomeComposer: vi.fn(),
}));

let composerState: any = null;

const presenceMock = vi.hoisted(() => ({
  useHomePresence: vi.fn(),
}));

const mlsMock = vi.hoisted(() => ({
  syncManifests: vi.fn(),
}));

const ownerMock = vi.hoisted(() => ({
  useMlsDeviceOwner: vi.fn(),
}));

const gateMock = vi.hoisted(() => ({
  fetchServerMlsEnabled: vi.fn(),
}));

let presenceState: any = null;

vi.mock('../../contexts/home/useHomePageSelectors', () => ({
  useHomeComposer: composerMock.useHomeComposer,
  useHomePresence: presenceMock.useHomePresence,
}));

const renderMessageThreadMock = vi.fn(() => (
  <div data-testid="message-thread">thread</div>
));

vi.mock('./MessageThread', () => ({
  renderMessageThread: (...args: unknown[]) =>
    (renderMessageThreadMock as (...input: unknown[]) => unknown)(...args),
}));

vi.mock('../../modules/RoomPluginSurface', () => ({
  RoomPluginSurface: ({
    messages,
    scope,
    renderThread,
    composer,
  }: {
    messages: unknown[];
    scope: { roomId: string };
    renderThread: (selected: unknown[]) => React.ReactNode;
    composer: React.ReactNode;
  }) => (
    <div data-testid="plugin-context" data-room-id={scope.roomId}>
      {renderThread(messages)}
      {composer}
    </div>
  ),
}));

vi.mock('../../utils/mls/manifestClient', () => mlsMock);
vi.mock('../../hooks/home/useMlsDeviceOwner', () => ownerMock);
vi.mock('../../utils/mls/featureGate', () => gateMock);
vi.mock('../../utils/gpg', () => ({
  loadKeysAsync: vi.fn(async () => null),
  loadUserPublicKeyEntries: vi.fn(() => null),
}));

describe('HomeCenterPanel', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/?server=server-1');
    localStorage.setItem('gpg_user_id', 'alice');
    mlsMock.syncManifests.mockReset();
    mlsMock.syncManifests.mockResolvedValue(new Map());
    ownerMock.useMlsDeviceOwner.mockReturnValue({
      error: false,
      retry: vi.fn(),
    });
    gateMock.fetchServerMlsEnabled.mockResolvedValue(true);
    composerState = {
      chatValues: { general: [] },
      currentRoom: 'general',
      roomMembers: { general: new Set(['bob']) },
      username: 'alice',
      blockedUsers: [],
      replyingTo: undefined,
      editingMessageTimestamp: undefined,
      editingMessageId: undefined,
      socket: { connected: true, request: vi.fn() },
      userDraftMessage: '',
      handleRequestAccess: vi.fn(),
      handleGrantAccess: vi.fn(),
      handleSelectVersion: vi.fn(),
      handleReply: vi.fn(),
      handleEdit: vi.fn(),
      handleDeleteMessage: vi.fn(),
      handleVote: vi.fn(),
      setUserDraftMessage: vi.fn(),
      onDraftKeyDownHandler: vi.fn(),
      handleCancelReplyOrEdit: vi.fn(),
      doSend: vi.fn(),
    };
    composerMock.useHomeComposer.mockReturnValue(composerState);

    presenceState = {
      handleMessageUser: vi.fn(),
      handleSendPublicKeyToUser: vi.fn(),
      handleImportTransferredAccount: vi.fn(),
      handleBlockUser: vi.fn(),
      handleUnblockUser: vi.fn(),
    };
    presenceMock.useHomePresence.mockReturnValue(presenceState);

    renderMessageThreadMock.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('renders the message thread and composer for the active room', () => {
    render(<HomeCenterPanel />);

    expect(screen.getByTestId('message-thread')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send/i })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Type something')).toBeInTheDocument();
    expect(renderMessageThreadMock).toHaveBeenCalledTimes(1);
  });

  it('updates the display context when an existing room name resolves to its server ID', () => {
    const resolve = vi
      .spyOn(identities, 'requireRoomIdByName')
      .mockReturnValue('general');
    const { rerender } = render(<HomeCenterPanel />);
    expect(screen.getByTestId('plugin-context')).toHaveAttribute(
      'data-room-id',
      'general',
    );
    resolve.mockReturnValue('server-room-id');
    rerender(<HomeCenterPanel />);
    expect(screen.getByTestId('plugin-context')).toHaveAttribute(
      'data-room-id',
      'server-room-id',
    );
  });

  // MLS setup and trust coverage, not an MLS composer test.
  it('synchronizes manifests for the current room members and account server', async () => {
    render(<HomeCenterPanel />);

    await vi.waitFor(() => {
      expect(mlsMock.syncManifests).toHaveBeenCalledTimes(1);
    });

    const [args] = mlsMock.syncManifests.mock.calls[0];
    expect(args.serverAudience).toBe('server-1');
    expect(args.userIds).toEqual(['alice', 'bob']);
    expect(typeof args.getIdentity).toBe('function');
    expect(ownerMock.useMlsDeviceOwner).toHaveBeenLastCalledWith(
      'server-1',
      'alice',
      composerState.socket,
      true,
    );
  });

  it('skips MLS device setup and manifest checks when the server has MLS disabled', async () => {
    gateMock.fetchServerMlsEnabled.mockResolvedValue(false);
    render(<HomeCenterPanel />);

    await vi.waitFor(() => {
      expect(gateMock.fetchServerMlsEnabled).toHaveBeenCalled();
    });
    await Promise.resolve();
    expect(mlsMock.syncManifests).not.toHaveBeenCalled();
    expect(ownerMock.useMlsDeviceOwner).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      true,
    );
  });

  it('reports device maintenance failure and allows a manual retry', async () => {
    const retry = vi.fn();
    ownerMock.useMlsDeviceOwner.mockReturnValue({ error: true, retry });
    const user = userEvent.setup();
    render(<HomeCenterPanel />);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Current chat is unaffected',
    );
    await user.click(
      screen.getByRole('button', { name: 'Retry device setup' }),
    );
    expect(retry).toHaveBeenCalledOnce();
  });

  it('shows reply/edit state and byte counter when over the warning limit', async () => {
    const user = userEvent.setup();
    const replyState = {
      chatValues: { general: [] },
      currentRoom: 'general',
      username: 'alice',
      blockedUsers: [],
      replyingTo: 123,
      editingMessageTimestamp: 456,
      editingMessageId: 'message-1',
      socket: { connected: true },
      userDraftMessage: 'x'.repeat(1001),
      handleRequestAccess: vi.fn(),
      handleGrantAccess: vi.fn(),
      handleSelectVersion: vi.fn(),
      handleReply: vi.fn(),
      handleEdit: vi.fn(),
      handleDeleteMessage: vi.fn(),
      handleVote: vi.fn(),
      setUserDraftMessage: vi.fn(),
      onDraftKeyDownHandler: vi.fn(),
      handleCancelReplyOrEdit: vi.fn(),
      doSend: vi.fn(),
    };
    composerMock.useHomeComposer.mockReturnValue(replyState as any);

    render(<HomeCenterPanel />);

    expect(screen.getByPlaceholderText(/editing message/i)).toBeInTheDocument();
    expect(screen.getByText(/1001\/1000 bytes/i)).toBeInTheDocument();
    expect(
      screen.getByText(/max message size is 1000 bytes/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /cancel (reply|edit)/i }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: /cancel (reply|edit)/i }),
    );
    expect(replyState.handleCancelReplyOrEdit).toHaveBeenCalled();
  });
});
