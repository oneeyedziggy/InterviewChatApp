import { useState } from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { NewRoomDialog } from './NewRoomDialog';
import { TEXT_PLUGIN_MANIFEST } from '../../modules/builtinText';

vi.mock('../../modules/catalog', () => ({
  fetchPluginCatalog: async () => ({ plugins: [] }),
}));

const organization = {
  defaultCategoryId: 'default',
  revision: 3,
  categories: [
    { id: 'default', label: 'Rooms', directoryUpdatedAt: 0, roomIds: [] },
    { id: 'projects', label: 'Projects', directoryUpdatedAt: 0, roomIds: [] },
  ],
};

describe('room creation dialog', () => {
  it.each(['cancel', 'outside'] as const)(
    'resets the draft, type and error after closing by %s',
    async (method) => {
      const user = userEvent.setup();
      const Dialog = () => {
        const [categoryId, setCategoryId] = useState<string | null>('projects');
        const [name, setName] = useState('');
        return (
          <>
            <button onClick={() => setCategoryId('projects')}>
              Open room dialog
            </button>
            <NewRoomDialog
              categoryId={categoryId}
              roomName={name}
              setRoomName={setName}
              roomList={[]}
              roomOrganization={organization}
              onClose={() => setCategoryId(null)}
              onCreate={async () => {
                throw new Error('Try again');
              }}
            />
          </>
        );
      };
      render(<Dialog />);
      await user.type(screen.getByLabelText('Room name'), 'draft');
      await user.click(screen.getByRole('radio', { name: 'Tile World' }));
      await user.click(screen.getByRole('button', { name: 'Create room' }));
      expect(await screen.findByRole('status')).toHaveTextContent('Try again');
      if (method === 'cancel')
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
      else fireEvent.mouseDown(screen.getByRole('dialog').parentElement!);
      await user.click(
        screen.getByRole('button', { name: 'Open room dialog' }),
      );
      expect(screen.getByLabelText('Room name')).toHaveValue('');
      expect(screen.getByRole('radio', { name: 'Text' })).toBeChecked();
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    },
  );
  it('blocks overlong names with a clear error while accepting 100 Unicode characters', () => {
    const props = {
      categoryId: 'projects',
      setRoomName: vi.fn(),
      roomList: [],
      onClose: vi.fn(),
      onCreate: vi.fn(),
      roomOrganization: organization,
    };
    const { rerender } = render(
      <NewRoomDialog {...props} roomName={'😀'.repeat(101)} />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Room name must be at most 100 characters',
    );
    expect(screen.getByRole('button', { name: 'Create room' })).toBeDisabled();
    fireEvent.keyDown(screen.getByLabelText('Room name'), { key: 'Enter' });
    expect(props.onCreate).not.toHaveBeenCalled();
    rerender(<NewRoomDialog {...props} roomName={'😀'.repeat(100)} />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create room' })).toBeEnabled();
  });
  it('limits entered room names by Unicode code point', () => {
    const setRoomName = vi.fn();
    render(
      <NewRoomDialog
        categoryId="projects"
        roomName=""
        setRoomName={setRoomName}
        roomList={[]}
        onClose={vi.fn()}
        onCreate={vi.fn()}
        roomOrganization={organization}
      />,
    );
    fireEvent.change(screen.getByLabelText('Room name'), {
      target: { value: '😀'.repeat(101) },
    });
    expect(setRoomName).toHaveBeenCalledWith('😀'.repeat(100));
  });
  it('creates a named room in the originating category with the pinned Text release', async () => {
    const user = userEvent.setup();
    const create = vi.fn();
    const close = vi.fn();
    const Dialog = () => {
      const [name, setName] = useState('');
      return (
        <NewRoomDialog
          categoryId="projects"
          roomName={name}
          setRoomName={setName}
          roomList={['general']}
          onClose={close}
          onCreate={create}
          roomOrganization={organization}
        />
      );
    };
    render(<Dialog />);
    expect(screen.getByText('Projects')).toBeInTheDocument();
    expect(screen.queryByLabelText('Room category')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Category name')).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Text' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Create room' })).toBeDisabled();
    await user.type(screen.getByLabelText('Room name'), 'new-room{Enter}');
    expect(create).toHaveBeenCalledWith(
      {
        moduleId: 'text@1',
        moduleDigest: TEXT_PLUGIN_MANIFEST.artifactDigest,
      },
      { categoryId: 'projects', revision: 3 },
    );
    expect(close).toHaveBeenCalledOnce();
    expect(screen.getByLabelText('Room name')).toHaveValue('');
  });

  it('focuses the room name each time the dialog opens', async () => {
    const props = {
      roomName: '',
      setRoomName: vi.fn(),
      roomList: [],
      onClose: vi.fn(),
      onCreate: vi.fn(),
      roomOrganization: organization,
    };
    const { rerender } = render(<NewRoomDialog {...props} categoryId={null} />);
    rerender(<NewRoomDialog {...props} categoryId="projects" />);
    await waitFor(() =>
      expect(screen.getByLabelText('Room name')).toHaveFocus(),
    );
    rerender(<NewRoomDialog {...props} categoryId={null} />);
    rerender(<NewRoomDialog {...props} categoryId="default" />);
    await waitFor(() =>
      expect(screen.getByLabelText('Room name')).toHaveFocus(),
    );
  });

  it('rejects duplicate names and reports if the originating category disappears', () => {
    const props = {
      categoryId: 'projects',
      roomName: '  GENERAL  ',
      setRoomName: vi.fn(),
      roomList: ['general'],
      onClose: vi.fn(),
      onCreate: vi.fn(),
    };
    const { rerender } = render(
      <NewRoomDialog {...props} roomOrganization={organization} />,
    );
    expect(screen.getByLabelText('Room name')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(screen.getByRole('alert')).toHaveTextContent('already exists');
    expect(screen.getByRole('button', { name: 'Create room' })).toBeDisabled();
    rerender(
      <NewRoomDialog
        {...props}
        roomName="new"
        roomOrganization={{
          ...organization,
          categories: [organization.categories[0]],
        }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'category is no longer available',
    );
    expect(screen.getByRole('button', { name: 'Create room' })).toBeDisabled();
  });

  it('keeps the name and dialog open when creation fails', async () => {
    const create = vi.fn().mockRejectedValue(new Error('Organization changed'));
    const close = vi.fn();
    render(
      <NewRoomDialog
        categoryId="projects"
        roomName="draft"
        setRoomName={vi.fn()}
        roomList={[]}
        onClose={close}
        onCreate={create}
        roomOrganization={organization}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Create room' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Organization changed',
    );
    expect(screen.getByLabelText('Room name')).toHaveValue('draft');
    expect(close).not.toHaveBeenCalled();
  });

  it('validates canonically equivalent names as the user types and blocks submission', async () => {
    const user = userEvent.setup();
    const create = vi.fn();
    const Dialog = () => {
      const [name, setName] = useState('');
      return (
        <NewRoomDialog
          categoryId="projects"
          roomName={name}
          setRoomName={setName}
          roomList={['Café']}
          onClose={vi.fn()}
          onCreate={create}
          roomOrganization={organization}
        />
      );
    };
    render(<Dialog />);
    const input = screen.getByLabelText('Room name');
    await user.type(input, '  CAFE\u0301  ');
    expect(screen.getByRole('alert')).toHaveTextContent('already exists');
    expect(screen.getByRole('button', { name: 'Create room' })).toBeDisabled();
    await user.type(input, '{Enter}');
    expect(create).not.toHaveBeenCalled();
    await user.type(input, '2');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create room' })).toBeEnabled();
  });

  it('does not flash a duplicate warning when the created room arrives before the request completes', async () => {
    let finish!: () => void;
    const create = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const props = {
      categoryId: 'projects',
      roomName: 'new-room',
      setRoomName: vi.fn(),
      onClose: vi.fn(),
      onCreate: create,
      roomOrganization: organization,
    };
    const { rerender } = render(
      <NewRoomDialog {...props} roomList={['general']} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Create room' }));
    rerender(<NewRoomDialog {...props} roomList={['general', 'new-room']} />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Room name')).toHaveAttribute(
      'aria-invalid',
      'false',
    );
    expect(screen.getByRole('button', { name: 'Create room' })).toBeDisabled();
    await act(async () => finish());
    expect(props.onClose).toHaveBeenCalledOnce();
  });
});
