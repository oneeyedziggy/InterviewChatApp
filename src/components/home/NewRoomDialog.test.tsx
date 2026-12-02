import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { NewRoomDialog } from './NewRoomDialog';
import { TEXT_PLUGIN_MANIFEST } from '../../modules/builtinText';

vi.mock('../../modules/catalog', () => ({ fetchPluginCatalog: async () => ({ plugins: [] }) }));

describe('supported room type dialog', () => {
  it('defaults to Text and sends its pinned release only after confirmation', async () => {
    const create = vi.fn();
    const close = vi.fn();
    render(<NewRoomDialog open roomName="new-room" onClose={close} onCreate={create} />);
    expect(screen.getByRole('radio', { name: 'Text' })).toBeChecked();
    expect(create).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Create room' }));
    expect(create).toHaveBeenCalledWith({ moduleId:'text@1', moduleDigest:TEXT_PLUGIN_MANIFEST.artifactDigest });
    expect(close).toHaveBeenCalledOnce();
  });
});