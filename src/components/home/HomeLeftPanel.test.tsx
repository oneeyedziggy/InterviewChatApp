import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HomeLeftPanel } from './HomeLeftPanel';
import type { HomeRoomsContextValue } from '../../contexts/home/homePageTypes';

const homeRoomsMock = vi.hoisted(() => ({
  useHomeRooms: vi.fn(),
}));

let homeRoomsState: HomeRoomsContextValue | null = null;

async function setRoomSort(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
  option: string,
) {
  const actions = screen.getByLabelText(`Actions for ${label}`);
  const details = actions.closest('details')!;
  await user.click(actions);
  const order = within(details).getByText('Order by');
  if (order.getAttribute('aria-expanded') !== 'true') await user.click(order);
  const group = screen.getByRole('group', { name: `${label} room order` });
  await user.click(within(group).getByRole('radio', { name: option }));
}

vi.mock('../../contexts/home/useHomePageSelectors', () => homeRoomsMock);
vi.mock('../../modules/catalog', () => ({
  fetchPluginCatalog: async () => ({ plugins: [] }),
}));

vi.mock('../../utils/dmRooms', () => ({
  isDmRoom: (room: string) => room.startsWith('@dmid:'),
  getRoomDisplayLabel: (room: string) => `label:${room}`,
}));
vi.mock('../../utils/identityMap', () => ({
  getRoomIdByName: (name: string) => name,
  getRoomNameByRoomId: (id: string) => id,
  captureIdentityScope: () => ({ serverId: '', accountUserId: '' }),
}));

describe('HomeLeftPanel', () => {
  beforeEach(() => {
    homeRoomsState = {
      currentRoom: 'general',
      username: 'alice',
      canManageRooms: true,
      renameRoom: vi.fn().mockResolvedValue(undefined),
      deleteRoom: vi.fn().mockResolvedValue(undefined),
      socket: undefined,
      blockedUsers: [],
      roomOrganization: {
        defaultCategoryId: 'default',
        revision: 1,
        categories: [
          {
            id: 'default',
            label: 'Rooms',
            directoryUpdatedAt: 0,
            roomIds: ['general', 'random', 'hidden-room'],
          },
        ],
      },
      createCategory: vi.fn(),
      moveRoomCategory: vi.fn().mockResolvedValue(undefined),
      renameCategory: vi.fn(),
      deleteCategory: vi.fn().mockResolvedValue(undefined),
      reorderCategory: vi.fn().mockResolvedValue(undefined),
      reorderCategoryRoom: vi.fn().mockResolvedValue(undefined),
      roomList: ['general', 'random', '@dmid:alice|bob', 'hidden-room'],
      leftRooms: new Set(['hidden-room']),
      roomNotifications: {
        random: 2,
        '@dmid:alice|bob': 1,
      },
      newRoomName: '',
      setCurrentRoom: vi.fn(),
      setNewRoomName: vi.fn(),
      hideRoom: vi.fn(),
      showRoom: vi.fn(),
      makeNewRoom: vi.fn(),
    };
    homeRoomsMock.useHomeRooms.mockReturnValue(homeRoomsState);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it('renders room and dm sections, hides rooms, and toggles collapse', async () => {
    const user = userEvent.setup();

    render(<HomeLeftPanel />);

    expect(screen.getByRole('button', { name: /^Rooms/ })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Direct Messages' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'label:general' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /label:random \(2\)/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /label:@dmid:alice\|bob \(1\)/i }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: /hide label:random/i }),
    );
    expect(homeRoomsState?.hideRoom).toHaveBeenCalledWith('random');

    await user.click(screen.getByRole('button', { name: /^Rooms/ }));
    expect(
      screen.queryByRole('button', { name: /label:general/i }),
    ).not.toBeInTheDocument();
  });

  it.each(['room', 'category'] as const)(
    'validates %s rename live and submits valid names with Enter',
    async (kind) => {
      const user = userEvent.setup();
      homeRoomsState!.roomOrganization!.categories.push({
        id: 'existing',
        label: 'Existing',
        directoryUpdatedAt: 0,
        roomIds: [],
      });
      render(<HomeLeftPanel />);
      const room = kind === 'room';
      const label = room ? 'Room name' : 'Category name';
      const action = room ? 'Rename room' : 'Rename category';
      const menu = screen.getByLabelText(
        room ? 'Actions for room label:general' : 'Actions for Rooms',
      );
      await user.click(menu);
      await user.click(
        within(menu.closest('details')!).getByRole('button', { name: action }),
      );
      const dialog = within(screen.getByRole('dialog'));
      const input = screen.getByLabelText(label);
      await user.clear(input);
      await user.type(input, room ? ' RANDOM ' : ' EXISTING ');
      expect(screen.getByRole('alert')).toHaveTextContent('already exists');
      expect(dialog.getByRole('button', { name: action })).toBeDisabled();
      await user.keyboard('{Enter}');
      const rename = room
        ? homeRoomsState!.renameRoom
        : homeRoomsState!.renameCategory;
      expect(rename).not.toHaveBeenCalled();
      fireEvent.change(input, { target: { value: '😀'.repeat(101) } });
      expect(screen.getByRole('alert')).toHaveTextContent(
        'at most 100 characters',
      );
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(rename).not.toHaveBeenCalled();
      fireEvent.change(input, { target: { value: '😀'.repeat(100) } });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
      expect(rename).not.toHaveBeenCalled();
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() =>
        expect(rename).toHaveBeenCalledWith(
          room ? 'general' : 'default',
          '😀'.repeat(100),
        ),
      );
    },
  );

  it('explains the category creation length limit and disables submission', async () => {
    const user = userEvent.setup();
    render(<HomeLeftPanel />);
    await user.click(screen.getByRole('button', { name: 'Add category' }));
    const input = screen.getByLabelText('Category name');
    fireEvent.change(input, { target: { value: 'x'.repeat(101) } });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Category name must be at most 100 characters',
    );
    expect(
      screen.getByRole('button', { name: 'Create category' }),
    ).toBeDisabled();
    fireEvent.submit(input.closest('form')!);
    expect(homeRoomsState!.createCategory).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'x'.repeat(100) } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Create category' }),
    ).toBeEnabled();
  });

  it('opens room creation from the selected category and restores focus', async () => {
    const user = userEvent.setup();
    homeRoomsState = {
      ...homeRoomsState!,
      newRoomName: 'new-room',
      roomOrganization: {
        defaultCategoryId: 'default',
        revision: 3,
        categories: [
          {
            id: 'default',
            label: 'Rooms',
            directoryUpdatedAt: 0,
            roomIds: ['general'],
          },
          {
            id: 'projects',
            label: 'Projects',
            directoryUpdatedAt: 0,
            roomIds: [],
          },
        ],
      },
    };
    homeRoomsMock.useHomeRooms.mockReturnValue(homeRoomsState);
    render(<HomeLeftPanel />);
    expect(
      screen.queryByRole('button', { name: 'Make New Room' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Create room in Direct Messages/ }),
    ).not.toBeInTheDocument();
    const plus = screen.getByRole('button', {
      name: 'Create room in Projects',
    });
    expect(plus.nextElementSibling).toBe(
      screen.getByLabelText('Actions for Projects').closest('details'),
    );
    expect(plus.nextElementSibling?.nextElementSibling).toBe(
      screen.getByRole('button', { name: 'Collapse Projects' }),
    );
    await user.click(plus);
    expect(homeRoomsState.setNewRoomName).toHaveBeenLastCalledWith('');
    expect(
      screen.getByRole('dialog', { name: 'Create room' }),
    ).toHaveTextContent('Projects');
    expect(screen.getByLabelText('Room name')).toHaveFocus();
    expect(homeRoomsState?.makeNewRoom).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Create room' }));
    expect(homeRoomsState.makeNewRoom).toHaveBeenCalledWith(
      expect.objectContaining({ moduleId: 'text@1' }),
      { categoryId: 'projects', revision: 3 },
    );
    expect(plus).toHaveFocus();
  });

  it('focuses the category name each time category creation opens', async () => {
    const user = userEvent.setup();
    render(<HomeLeftPanel />);
    for (let count = 0; count < 2; count += 1) {
      await user.click(screen.getByRole('button', { name: 'Add category' }));
      expect(screen.getByLabelText('Category name')).toHaveFocus();
      await user.click(screen.getByRole('button', { name: 'Close dialog' }));
    }
  });

  it('offers permission-gated room rename and confirmed shared deletion, but not for DMs', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<HomeLeftPanel />);
    expect(
      screen.getByRole('heading', { name: 'Categories' }),
    ).toBeInTheDocument();
    const add = screen.getByRole('button', { name: 'Add category' });
    expect(add).toHaveAttribute('title', 'Add category');
    expect(
      screen.queryByRole('button', { name: 'New category' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText('Actions for room label:@dmid:alice|bob'),
    ).not.toBeInTheDocument();
    const actions = screen.getByLabelText('Actions for room label:general');
    await user.click(actions);
    await user.click(
      within(actions.closest('details')!).getByRole('button', {
        name: 'Rename room',
      }),
    );
    const rename = screen.getByRole('dialog', {
      name: 'Rename room label:general',
    });
    await user.clear(within(rename).getByLabelText('Room name'));
    await user.type(within(rename).getByLabelText('Room name'), '新しい部屋');
    await user.click(
      within(rename).getByRole('button', { name: 'Rename room' }),
    );
    expect(homeRoomsState?.renameRoom).toHaveBeenCalledWith(
      'general',
      '新しい部屋',
    );
    await user.click(actions);
    await user.click(
      within(actions.closest('details')!).getByRole('button', {
        name: 'Delete room',
      }),
    );
    const remove = screen.getByRole('dialog', {
      name: 'Delete room label:general',
    });
    expect(homeRoomsState?.deleteRoom).not.toHaveBeenCalled();
    expect(remove).toHaveTextContent('cannot be undone');
    await user.click(
      within(remove).getByRole('button', { name: 'Delete room' }),
    );
    expect(homeRoomsState?.deleteRoom).toHaveBeenCalledWith('general');
    homeRoomsState = { ...homeRoomsState!, canManageRooms: false };
    homeRoomsMock.useHomeRooms.mockReturnValue(homeRoomsState);
    rerender(<HomeLeftPanel />);
    expect(
      screen.queryByLabelText('Actions for room label:general'),
    ).not.toBeInTheDocument();
  });

  it('restores a hidden room through its category actions', async () => {
    const user = userEvent.setup();
    render(<HomeLeftPanel />);
    const actions = screen.getByLabelText('Actions for Rooms');
    await user.click(actions);
    await user.click(
      within(actions.closest('details')!).getByRole('button', {
        name: 'Show hidden rooms',
      }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Show label:hidden-room' }),
    );
    expect(homeRoomsState?.showRoom).toHaveBeenCalledWith('hidden-room');
  });

  it('closes category actions on outside clicks without closing on inside clicks', async () => {
    const user = userEvent.setup();
    homeRoomsState = {
      ...homeRoomsState!,
      roomOrganization: {
        defaultCategoryId: 'default',
        revision: 1,
        categories: [
          {
            id: 'default',
            label: 'Rooms',
            directoryUpdatedAt: 0,
            roomIds: ['general'],
          },
          {
            id: 'projects',
            label: 'Projects',
            directoryUpdatedAt: 0,
            roomIds: [],
          },
        ],
      },
    };
    homeRoomsMock.useHomeRooms.mockReturnValue(homeRoomsState);
    render(<HomeLeftPanel />);
    const rooms = screen.getByLabelText('Actions for Rooms');
    const projects = screen.getByLabelText('Actions for Projects');
    const roomsDetails = rooms.closest('details')!;
    const projectsDetails = projects.closest('details')!;

    await user.click(rooms);
    expect(roomsDetails).toHaveAttribute('open');
    await user.click(roomsDetails.querySelector('.app-category-actions-menu')!);
    expect(roomsDetails).toHaveAttribute('open');
    await user.click(projects);
    expect(roomsDetails).not.toHaveAttribute('open');
    expect(projectsDetails).toHaveAttribute('open');
    await user.click(document.body);
    expect(projectsDetails).not.toHaveAttribute('open');
  });

  it('moves regular rooms between categories with the keyboard without offering DM moves', async () => {
    const user = userEvent.setup();
    homeRoomsState = {
      ...homeRoomsState!,
      roomOrganization: {
        defaultCategoryId: 'default',
        revision: 1,
        categories: [
          {
            id: 'default',
            label: 'Rooms',
            directoryUpdatedAt: 0,
            roomIds: ['general', 'random'],
          },
          {
            id: 'projects',
            label: 'Projects',
            directoryUpdatedAt: 1,
            roomIds: [],
          },
        ],
      },
    };
    homeRoomsMock.useHomeRooms.mockReturnValue(homeRoomsState);
    const { rerender } = render(<HomeLeftPanel />);

    expect(
      screen.getByRole('button', { name: /^Projects/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByLabelText(/Move .* to category/),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(screen.getByRole('group', { name: 'Order' })).getByRole(
          'radio',
          { name: 'Default' },
        ),
      ).toBeEnabled(),
    );
    await setRoomSort(user, 'Projects', 'Alphabetical');
    const handle = await screen.findByRole('button', {
      name: 'Reorder room label:random',
    });
    handle.focus();
    await user.keyboard('{ArrowRight}');
    expect(homeRoomsState.reorderCategoryRoom).toHaveBeenCalledWith(
      'projects',
      'random',
    );
    expect(
      screen.queryByRole('button', { name: /Reorder room label:@dmid/ }),
    ).not.toBeInTheDocument();
    homeRoomsState = {
      ...homeRoomsState,
      roomOrganization: {
        defaultCategoryId: 'default',
        revision: 2,
        categories: [
          {
            id: 'default',
            label: 'Rooms',
            directoryUpdatedAt: 0,
            roomIds: ['general'],
          },
          {
            id: 'projects',
            label: 'Projects',
            directoryUpdatedAt: 1,
            roomIds: ['random'],
          },
        ],
      },
    };
    homeRoomsMock.useHomeRooms.mockReturnValue(homeRoomsState);
    rerender(<HomeLeftPanel />);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Projects' })).toHaveFocus(),
    );
  });

  it('reorders categories by keyboard and requires a destination when deleting', async () => {
    const user = userEvent.setup();
    homeRoomsState = {
      ...homeRoomsState!,
      roomOrganization: {
        defaultCategoryId: 'default',
        revision: 1,
        categories: [
          {
            id: 'default',
            label: 'Rooms',
            directoryUpdatedAt: 0,
            roomIds: ['hidden-room'],
          },
          {
            id: 'projects',
            label: 'Projects',
            directoryUpdatedAt: 1,
            roomIds: [],
          },
        ],
      },
    };
    homeRoomsMock.useHomeRooms.mockReturnValue(homeRoomsState);
    render(<HomeLeftPanel />);
    expect(
      screen.queryByRole('button', { name: 'Manage categories' }),
    ).not.toBeInTheDocument();
    const handle = screen.getByRole('button', {
      name: 'Reorder category Projects',
    });
    await waitFor(() =>
      expect(handle).toHaveAttribute('aria-disabled', 'false'),
    );
    handle.focus();
    await user.keyboard('{ArrowUp}');
    expect(homeRoomsState.reorderCategory).toHaveBeenCalledWith(
      'projects',
      'default',
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Reorder category Projects' }),
      ).toHaveFocus(),
    );
    const actions = screen.getByLabelText('Actions for Rooms');
    await user.click(actions);
    await user.click(
      within(actions.closest('details')!).getByRole('button', {
        name: 'Show hidden rooms',
      }),
    );
    expect(screen.getByText('label:hidden-room (hidden)')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Reorder room label:hidden-room' }),
    ).toBeInTheDocument();
    await user.click(actions);
    await user.click(
      within(actions.closest('details')!).getByRole('button', {
        name: 'Delete category',
      }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Delete Rooms' });
    const confirm = within(dialog).getByRole('button', {
      name: 'Delete category',
    });
    expect(confirm).toBeDisabled();
    await user.selectOptions(
      within(dialog).getByLabelText('Move rooms to'),
      'projects',
    );
    await user.click(confirm);
    expect(homeRoomsState.deleteCategory).toHaveBeenCalledWith(
      'default',
      'projects',
    );
    expect(actions).toHaveFocus();
  });

  it('deletes an empty category without asking for a destination', async () => {
    const user = userEvent.setup();
    homeRoomsState = {
      ...homeRoomsState!,
      roomOrganization: {
        defaultCategoryId: 'default',
        revision: 1,
        categories: [
          {
            id: 'default',
            label: 'Rooms',
            directoryUpdatedAt: 0,
            roomIds: ['general'],
          },
          {
            id: 'projects',
            label: 'Projects',
            directoryUpdatedAt: 0,
            roomIds: [],
          },
        ],
      },
    };
    homeRoomsMock.useHomeRooms.mockReturnValue(homeRoomsState);
    render(<HomeLeftPanel />);
    const actions = screen.getByLabelText('Actions for Projects');
    await user.click(actions);
    await user.click(
      within(actions.closest('details')!).getByRole('button', {
        name: 'Delete category',
      }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Delete Projects' });
    expect(
      within(dialog).queryByLabelText('Move rooms to'),
    ).not.toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', {
      name: 'Delete category',
    });
    expect(confirm).toBeEnabled();
    await user.click(confirm);
    expect(homeRoomsState.deleteCategory).toHaveBeenCalledWith(
      'projects',
      'default',
    );
  });

  it('disables shared drag when a personal sort controls the display', async () => {
    const user = userEvent.setup();
    render(<HomeLeftPanel />);
    const sort = screen.getByRole('group', { name: 'Order' });
    const alphabetical = within(sort).getByRole('radio', {
      name: 'Alphabetical',
    });
    await waitFor(() => expect(alphabetical).toBeEnabled());
    await user.click(alphabetical);
    expect(alphabetical).toBeChecked();
    expect(
      screen.queryByRole('button', { name: 'Reorder category Rooms' }),
    ).not.toBeInTheDocument();
    expect(homeRoomsState?.reorderCategory).not.toHaveBeenCalled();
    await setRoomSort(user, 'Rooms', 'Alphabetical');
    expect(
      screen.queryByRole('button', { name: 'Reorder room label:random' }),
    ).not.toBeInTheDocument();
    const actions = screen.getByLabelText('Actions for Rooms');
    await user.click(actions);
    await user.click(within(actions.closest('details')!).getByText('Order by'));
    const roomOrder = screen.getByRole('group', { name: 'Rooms room order' });
    expect(
      within(roomOrder).getByRole('radio', { name: 'Alphabetical' }),
    ).toBeChecked();
  });

  it('keeps unassigned and category room-order controls distinct', async () => {
    const user = userEvent.setup();
    homeRoomsState = {
      ...homeRoomsState!,
      roomOrganization: {
        defaultCategoryId: 'default',
        revision: 1,
        categories: [
          {
            id: 'default',
            label: 'Rooms',
            directoryUpdatedAt: 0,
            roomIds: ['general'],
          },
        ],
      },
    };
    homeRoomsMock.useHomeRooms.mockReturnValue(homeRoomsState);
    render(<HomeLeftPanel />);
    await waitFor(() =>
      expect(
        within(screen.getByRole('group', { name: 'Order' })).getByRole(
          'radio',
          { name: 'Default' },
        ),
      ).toBeEnabled(),
    );
    await setRoomSort(user, 'Unassigned rooms', 'Alphabetical');
    const categoryActions = screen.getByLabelText('Actions for Rooms');
    await user.click(categoryActions);
    await user.click(
      within(categoryActions.closest('details')!).getByText('Order by'),
    );
    expect(
      within(screen.getByRole('group', { name: 'Rooms room order' })).getByRole(
        'radio',
        { name: 'Default' },
      ),
    ).toBeChecked();
  });

  it('positions room order beside the context menu, flips at the viewport edge and dismisses outside', async () => {
    const user = userEvent.setup();
    let anchorLeft = 100;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        return this.classList.contains('app-category-order-trigger')
          ? new DOMRect(anchorLeft, 700, 150, 35)
          : new DOMRect(0, 0, 180, 160);
      },
    );
    render(<HomeLeftPanel />);
    const actions = screen.getByLabelText('Actions for Rooms');
    await user.click(actions);
    const order = within(actions.closest('details')!).getByRole('button', {
      name: 'Order by',
    });
    await user.click(order);
    let submenu = screen.getByRole('group', { name: 'Rooms room order' });
    expect(submenu.parentElement).toBe(document.body);
    expect(submenu).toHaveStyle({
      left: '250px',
      top: `${window.innerHeight - 168}px`,
    });
    await user.keyboard('{Escape}');
    expect(order).toHaveFocus();
    expect(
      screen.queryByRole('group', { name: 'Rooms room order' }),
    ).not.toBeInTheDocument();
    anchorLeft = window.innerWidth - 200;
    await user.keyboard('{ArrowRight}');
    submenu = screen.getByRole('group', { name: 'Rooms room order' });
    expect(submenu).toHaveStyle({ left: `${anchorLeft - 180}px` });
    await user.click(document.body);
    expect(actions.closest('details')).not.toHaveAttribute('open');
    expect(
      screen.queryByRole('group', { name: 'Rooms room order' }),
    ).not.toBeInTheDocument();
  });

  it('keeps drag sources hidden while showing a stable drop preview over rooms and headers', async () => {
    homeRoomsState = {
      ...homeRoomsState!,
      roomOrganization: {
        defaultCategoryId: 'default',
        revision: 1,
        categories: [
          {
            id: 'default',
            label: 'Rooms',
            directoryUpdatedAt: 0,
            roomIds: ['general', 'random'],
          },
          {
            id: 'projects',
            label: 'Projects',
            directoryUpdatedAt: 0,
            roomIds: [],
          },
        ],
      },
    };
    homeRoomsMock.useHomeRooms.mockReturnValue(homeRoomsState);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        const section = this.closest<HTMLElement>('[data-category-section]')
          ?.dataset.categorySection;
        if (this.hasAttribute('data-drag-preview'))
          return new DOMRect(0, section === 'projects' ? 130 : 0, 200, 30);
        if (this.hasAttribute('data-category-target'))
          return new DOMRect(0, section === 'projects' ? 100 : 0, 200, 30);
        if (this.hasAttribute('data-category-section'))
          return new DOMRect(
            0,
            section === 'projects' ? 100 : 0,
            200,
            section === 'projects' ? 40 : 100,
          );
        if (this.hasAttribute('data-room-target'))
          return new DOMRect(
            0,
            this.dataset.roomTarget === 'general' ? 30 : 55,
            200,
            25,
          );
        return new DOMRect(0, 0, 200, 200);
      },
    );
    const pointer = (element: Element, type: string, y: number) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: y,
      });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      fireEvent(element, event);
    };
    const { container } = render(<HomeLeftPanel />);
    const categoryHandle = await screen.findByRole('button', {
      name: 'Reorder category Projects',
    });
    await waitFor(() => expect(categoryHandle).toBeEnabled());
    pointer(categoryHandle, 'pointerdown', 115);
    pointer(categoryHandle, 'pointermove', 20);
    const categoryGhost = container.querySelector('[data-drag-preview]')!;
    expect(categoryGhost).toHaveTextContent('Projects');
    expect(categoryGhost.closest('[data-category-section]')).toHaveAttribute(
      'data-category-section',
      'default',
    );
    expect(categoryHandle.closest('[data-category-section]')).toHaveClass(
      'app-drag-source',
    );
    pointer(categoryHandle, 'pointermove', 25);
    expect(container.querySelector('[data-drag-preview]')).toBe(categoryGhost);
    pointer(categoryHandle, 'pointerup', 25);
    await waitFor(() =>
      expect(homeRoomsState?.reorderCategory).toHaveBeenCalledWith(
        'projects',
        'default',
      ),
    );

    const roomHandle = await screen.findByRole('button', {
      name: 'Reorder room label:random',
    });
    pointer(roomHandle, 'pointerdown', 65);
    pointer(roomHandle, 'pointermove', 110);
    const roomGhost = container.querySelector('[data-drag-preview]')!;
    expect(roomGhost).toHaveTextContent('label:random');
    expect(roomGhost.closest('[data-category-section]')).toHaveAttribute(
      'data-category-section',
      'projects',
    );
    expect(roomHandle.closest('.app-drag-source')).toBeInTheDocument();
    pointer(roomHandle, 'pointermove', 111);
    expect(container.querySelector('[data-drag-preview]')).toBe(roomGhost);
    pointer(roomHandle, 'pointerup', 111);
    await waitFor(() =>
      expect(homeRoomsState?.reorderCategoryRoom).toHaveBeenCalledWith(
        'projects',
        'random',
        undefined,
      ),
    );
  });

  it('can reorder visible rooms relative to hidden rooms in shared order', async () => {
    const user = userEvent.setup();
    homeRoomsState = {
      ...homeRoomsState!,
      roomOrganization: {
        defaultCategoryId: 'default',
        revision: 1,
        categories: [
          {
            id: 'default',
            label: 'Rooms',
            directoryUpdatedAt: 0,
            roomIds: ['general', 'hidden-room', 'random'],
          },
        ],
      },
    };
    homeRoomsMock.useHomeRooms.mockReturnValue(homeRoomsState);
    render(<HomeLeftPanel />);
    const actions = screen.getByLabelText('Actions for Rooms');
    await user.click(actions);
    await user.click(
      within(actions.closest('details')!).getByRole('button', {
        name: 'Show hidden rooms',
      }),
    );
    const handle = screen.getByRole('button', {
      name: 'Reorder room label:random',
    });
    await waitFor(() =>
      expect(handle).toHaveAttribute('aria-disabled', 'false'),
    );
    handle.focus();
    await user.keyboard('{ArrowUp}');
    expect(homeRoomsState.reorderCategoryRoom).toHaveBeenCalledWith(
      'default',
      'random',
      'hidden-room',
    );
  });

  it('hides category management controls without category access', () => {
    homeRoomsState = { ...homeRoomsState!, username: '' };
    homeRoomsMock.useHomeRooms.mockReturnValue(homeRoomsState);
    render(<HomeLeftPanel />);
    expect(
      screen.queryByRole('button', { name: 'Add category' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Reorder category Rooms' }),
    ).not.toBeInTheDocument();
    const actions = screen.getByLabelText('Actions for Rooms');
    expect(
      within(actions.closest('details')!).queryByRole('button', {
        name: 'Delete category',
        hidden: true,
      }),
    ).not.toBeInTheDocument();
  });

  it('explains why category controls are unavailable while organization is missing', () => {
    homeRoomsState = { ...homeRoomsState!, roomOrganization: undefined };
    homeRoomsMock.useHomeRooms.mockReturnValue(homeRoomsState);
    render(<HomeLeftPanel />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Waiting for room categories from the server',
    );
    expect(
      screen.queryByRole('button', { name: 'Add category' }),
    ).not.toBeInTheDocument();
  });

  it('can restore unassigned hidden rooms while category data is unavailable', async () => {
    const user = userEvent.setup();
    homeRoomsState = { ...homeRoomsState!, roomOrganization: undefined };
    homeRoomsMock.useHomeRooms.mockReturnValue(homeRoomsState);
    render(<HomeLeftPanel />);
    await user.click(screen.getByRole('button', { name: 'Show hidden rooms' }));
    await user.click(
      screen.getByRole('button', { name: 'Show label:hidden-room' }),
    );
    expect(homeRoomsState.showRoom).toHaveBeenCalledWith('hidden-room');
  });
});
