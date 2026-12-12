import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JoinServerAsDialog } from './JoinServerAsDialog';
import { loadKeysAsync } from '../utils/gpg';
import { loadServerMemberships } from '../utils/serverRegistry';
import { joinServerFromInvite } from '../utils/serverJoining';

vi.mock('../utils/gpg', () => ({
  loadKeysAsync: vi.fn(),
  signDetachedText: vi.fn().mockResolvedValue('signed-proof'),
}));
vi.mock('../utils/serverRegistry', () => ({ loadServerMemberships: vi.fn() }));
vi.mock('../utils/serverJoining', () => ({ joinServerFromInvite: vi.fn() }));

const invite = {
  serverId: 'tenant-42',
  inviteCode: 'invite-code',
  serverLabel: 'Work server',
};
const keys = {
  username: 'originaluser',
  userId: 'account-id',
  privateKey: 'private-key',
  publicKey: 'public-key',
  serverPublicKey: 'active-server-key',
};
const response = (body: unknown) => ({
  ok: true,
  json: vi.fn().mockResolvedValue(body),
});

describe('JoinServerAsDialog', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
    vi.mocked(loadKeysAsync).mockResolvedValue(keys);
    vi.mocked(loadServerMemberships).mockReturnValue([]);
    fetchMock
      .mockResolvedValueOnce(
        response({
          serverId: 'tenant-42',
          alias: 'bright-field',
          usernameNamespace: 'tenant-namespace',
          usernamePolicyVersion: 1,
        }),
      )
      .mockResolvedValueOnce(response({ available: true }));
    vi.mocked(joinServerFromInvite).mockResolvedValue({
      membership: {
        serverId: 'tenant-42',
        alias: 'bright-field',
        label: 'Work server',
        username: 'newserveruser',
        displayName: 'newserveruser',
        userId: 'account-id',
      },
      sessionId: 'target-session',
      username: 'newserveruser',
    });
  });

  it('defaults to the account name and joins with the selected server name', async () => {
    const onJoined = vi.fn();
    render(
      <JoinServerAsDialog
        invite={invite}
        onClose={vi.fn()}
        onJoined={onJoined}
      />,
    );

    const username = await screen.findByRole('textbox', { name: 'Username' });
    await waitFor(() => expect(username).toHaveValue('originaluser'));
    fireEvent.change(username, { target: { value: 'newserveruser' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await userEvent.click(screen.getByRole('button', { name: 'Join server' }));

    await waitFor(() =>
      expect(joinServerFromInvite).toHaveBeenCalledWith(
        invite,
        'newserveruser',
        keys,
      ),
    );
    expect(onJoined).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'target-session' }),
    );
  });

  it('explains and blocks an overlong username when joining or changing a membership name', async () => {
    render(<JoinServerAsDialog invite={invite} onClose={vi.fn()} onJoined={vi.fn()} />);
    const input = screen.getByRole('textbox', { name: 'Username' });
    await waitFor(() => expect(input).toHaveValue('originaluser'));
    fireEvent.change(input, { target: { value: '😀'.repeat(101) } });
    expect(screen.getByRole('alert')).toHaveTextContent('Username must be at most 100 characters');
    expect(screen.getByRole('button', { name: 'Join server' })).toBeDisabled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(joinServerFromInvite).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '😀'.repeat(100) } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join server' })).toBeEnabled();
  });

  it('keeps a colliding name visible and blocks joining until it is changed', async () => {
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(
        response({
          serverId: 'tenant-42',
          alias: 'bright-field',
          usernameNamespace: 'tenant-namespace',
          usernamePolicyVersion: 1,
        }),
      )
      .mockResolvedValueOnce(response({ available: false }));
    render(
      <JoinServerAsDialog
        invite={invite}
        onClose={vi.fn()}
        onJoined={vi.fn()}
      />,
    );

    const username = await screen.findByRole('textbox', { name: 'Username' });
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'That username is already used on this server. Choose another.',
      ),
    );
    expect(username).toHaveValue('originaluser');
    expect(screen.getByRole('button', { name: 'Join server' })).toBeDisabled();
    expect(joinServerFromInvite).not.toHaveBeenCalled();
  });
});
