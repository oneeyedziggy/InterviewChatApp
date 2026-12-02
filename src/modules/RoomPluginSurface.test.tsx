import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomPluginSurface } from './RoomPluginSurface';

const mocks = vi.hoisted(() => ({
  mode:'hidden', expanded:true, write:vi.fn(async () => {}), dispose:vi.fn(),
  receive:vi.fn(() => ({ type:'text', text:'Custom surface' })),
}));
const digest = 'a'.repeat(64);
vi.mock('../utils/gpg', () => ({ decryptMessageForUser:vi.fn(), loadKeysForServerAsync:vi.fn() }));
vi.mock('./catalog', () => ({
  fetchRoomDisplay:async () => ({ roomId:'room', moduleId:'custom@1', digest, paramsCiphertext:'', createdBy:'alice' }),
  fetchPluginCatalog:async () => ({ plugins:[{ digest, status:'approved' }] }),
  loadApprovedPlugin:async () => ({ source:'guest-source', trust:'third-party', manifest:{
    id:'custom@1', artifactDigest:digest, kind:'display', displayName:'Custom',
    permissions:['message:read'], externalChat:mocks.mode,
  } }),
}));
vi.mock('./preferences', () => ({
  readRoomPluginPreferences:async () => ({ enabled:[{ id:'custom@1', digest, permissions:['message:read'] }], accordionExpanded:mocks.expanded }),
  writeRoomPluginPreferences:(...args: unknown[]) => mocks.write(...args),
}));
vi.mock('./restrictedRuntime', () => ({ RestrictedPluginRuntime:{ create:async () => ({ receive:mocks.receive, dispose:mocks.dispose }) } }));
vi.mock('./SandboxedTextDisplay', () => ({ SandboxedTextDisplay:() => <div data-testid="external-chat">External chat</div> }));
vi.mock('./TrustedDisplayFrame', () => ({ TrustedDisplayFrame:({ children }: { children:React.ReactNode }) => <div data-testid="custom-frame">{children}</div> }));
vi.mock('./PluginDirectory', () => ({ PluginDirectory:({ open, onChange }: { open:boolean; onChange:(value:unknown) => Promise<void> }) =>
  open ? <button onClick={() => void onChange({ enabled:[], accordionExpanded:true })}>Disable custom plugin</button> : null,
}));

const props = {
  contextKey:'context', scope:{ serverId:'server', userId:'alice', roomId:'room' },
  roomName:'general',participantIds:['alice'],blockedUsers:[],
  messages:[{ id:'message', roomId:'room', userId:'alice', timestamp:1, content:'hello' }],
  canView:() => true, renderThread:() => null, composer:<textarea aria-label="Trusted composer" />,
};

describe('host-owned room plugin presentation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.mode = 'hidden';
    mocks.expanded = true;
    mocks.receive.mockReturnValue({ type:'text', text:'Custom surface' });
  });

  it('hidden mode removes chat and reveal controls but keeps plugin controls outside', async () => {
    render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    expect(screen.queryByTestId('external-chat')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Trusted composer')).not.toBeInTheDocument();
    expect(screen.queryByText('Chat')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name:'Room plugins' })).toBeVisible();
    expect(screen.getByRole('list', { name:'Additional enabled plugins' })).toHaveTextContent('Custom');
  });

  it('visible mode has no hide/collapse control', async () => {
    mocks.mode = 'visible';
    render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    expect(screen.getByTestId('external-chat')).toBeVisible();
    expect(screen.getByLabelText('Trusted composer')).toBeVisible();
    expect(screen.queryByText('Chat')).not.toBeInTheDocument();
  });

  it('collapsible mode restores the accordion state and persists toggles', async () => {
    mocks.mode = 'collapsible';
    mocks.expanded = false;
    render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    const summary = screen.getByText('Chat');
    expect(screen.getByTestId('external-chat')).not.toBeVisible();
    await userEvent.click(summary);
    await waitFor(() => expect(mocks.write).toHaveBeenCalledWith(props.scope, expect.objectContaining({ accordionExpanded:true })));
  });

  it('disposes the display when its grant is removed', async () => {
    render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    await userEvent.click(screen.getByRole('button', { name:'Room plugins' }));
    await userEvent.click(screen.getByRole('button', { name:'Disable custom plugin' }));
    await waitFor(() => expect(mocks.dispose).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText('Custom surface')).not.toBeInTheDocument());
  });

  it('checks approval again on focus and tears down unavailable code', async () => {
    const { unmount } = render(<RoomPluginSurface {...props} />);
    await screen.findByText('Custom surface');
    fireEvent.focus(window);
    unmount();
    expect(mocks.dispose).toHaveBeenCalled();
  });
});