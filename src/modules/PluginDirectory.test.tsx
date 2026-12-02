import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PluginDirectory } from './PluginDirectory';

const manifest = { specVersion:1, id:'custom@1', kind:'display', displayName:'Custom', artifactDigest:'a'.repeat(64),
  artifactEncoding:'gzip', permissions:['message:read'], externalChat:'visible' };
const entry = { manifest:JSON.stringify(manifest), digest:manifest.artifactDigest, publisherUserId:'publisher', status:'approved' };
const mocks = vi.hoisted(() => ({ load:vi.fn() }));
vi.mock('./catalog', () => ({
  fetchPluginCatalog: async () => ({ plugins:[entry], canPublish:false, canModerate:false }),
  loadApprovedPlugin: (...args: unknown[]) => mocks.load(...args),
  moderatePlugin: vi.fn(), publishPlugin:vi.fn(),
}));

describe('per-room plugin consent', () => {
  beforeEach(() => mocks.load.mockResolvedValue({ manifest, trust:'third-party', publisherId:'publisher' }));

  it('does not enable published code until review and explicit room consent', async () => {
    const change = vi.fn(async () => {});
    render(<PluginDirectory open onClose={vi.fn()} preferences={{ enabled:[], accordionExpanded:true }} onChange={change} />);
    const row=(await screen.findByText('Custom')).closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name:'Review and enable' }));
    expect(change).not.toHaveBeenCalled();
    expect(screen.getByText('Read decrypted messages in this room')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name:'Enable in this room' }));
    expect(change).toHaveBeenCalledWith({ accordionExpanded:true, enabled:[{
      id:'custom@1', digest:manifest.artifactDigest, permissions:['message:read'],
    }] });
  });
});