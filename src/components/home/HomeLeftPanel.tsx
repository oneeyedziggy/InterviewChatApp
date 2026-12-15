import { useEffect, useMemo, useRef, useState } from 'react';
import { GripVertical, Plus, X } from 'lucide-react';
import { getRoomDisplayLabel, isDmRoom } from '../../utils/dmRooms';
import { SidePanel, MobilePanelHeader } from './LayoutPrimitives';
import { useHomeRooms } from '../../contexts/home/useHomePageSelectors';
import { NewRoomDialog } from './NewRoomDialog';
import { AppModal } from '../AppModal';
import { CategoryCreateForm } from './CategoryCreateForm';
import { CategoryActions } from './CategoryActions';
import { RoomActions } from './RoomActions';
import { SharedOrderHandle } from './SharedOrderHandle';
import { useCategoryPreferences } from '../../hooks/home/useCategoryPreferences';
import { useRoomActivity } from '../../hooks/home/useRoomActivity';
import { getRoomIdByName, getRoomNameByRoomId } from '../../utils/identityMap';
import { sortCategorySections } from '../../utils/categorySorting';
import { CATEGORY_SORT_OPTIONS } from '../../utils/categoryPreferences';
import {
  categoryDropBefore,
  containsDragPoint,
  roomDropBefore,
  roomDropCategory,
} from '../../utils/categoryDrag';

type RoomTreeNode = {
  id: string;
  label: string;
  roomId: string;
  canonicalId?: string;
  children?: RoomTreeNode[];
};

type RoomTreeSection = {
  id: string;
  label: string;
  nodes: RoomTreeNode[];
};

type DragPreview = {
  kind: 'category' | 'room';
  id: string;
  label: string;
  categoryId?: string;
  beforeId?: string;
};

export function HomeLeftPanel() {
  const {
    currentRoom,
    username,
    canManageRooms,
    renameRoom,
    deleteRoom,
    socket,
    blockedUsers,
    roomOrganization,
    createCategory,
    renameCategory,
    deleteCategory,
    reorderCategory,
    reorderCategoryRoom,
    roomList,
    leftRooms,
    roomNotifications,
    newRoomName,
    setCurrentRoom,
    setNewRoomName,
    hideRoom,
    showRoom,
    makeNewRoom,
  } = useHomeRooms();

  const [newRoomCategoryId, setNewRoomCategoryId] = useState<string | null>(
    null,
  );
  const [showCategory, setShowCategory] = useState(false);
  const [creatingCategory, setCreatingCategory] = useState(false);
  const categoryButton = useRef<HTMLButtonElement>(null);
  const newRoomButton = useRef<HTMLButtonElement | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const [moveError, setMoveError] = useState('');
  const [orderPending, setOrderPending] = useState(false);
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null);
  const dragPreviewRef = useRef<DragPreview | null>(null);
  const [shownHiddenCategories, setShownHiddenCategories] = useState<
    Set<string>
  >(new Set());
  const orderPendingRef = useRef(false);
  const restoreOrderFocus = useRef<{
    id: string;
    label: string;
    categoryId?: string;
  } | null>(null);
  const canManageCategories = !!username && !!roomOrganization;
  const {
    preferences,
    hydrated,
    error: preferenceError,
    update,
  } = useCategoryPreferences(
    roomOrganization?.categories.map((category) => category.id),
  );

  const visibleRooms = useMemo(
    () => roomList.filter((room) => !leftRooms.has(room)),
    [roomList, leftRooms],
  );

  const visibleNonDmRooms = useMemo(
    () => visibleRooms.filter((room) => !isDmRoom(room)),
    [visibleRooms],
  );

  const visibleDmRooms = useMemo(
    () => visibleRooms.filter((room) => isDmRoom(room)),
    [visibleRooms],
  );

  const hiddenUnassignedRooms = useMemo(() => {
    const assigned = new Set(
      roomOrganization?.categories.flatMap((category) =>
        category.roomIds.map((id) => getRoomNameByRoomId(id) || id),
      ) || [],
    );
    return roomList.filter(
      (room) => leftRooms.has(room) && !isDmRoom(room) && !assigned.has(room),
    );
  }, [roomList, leftRooms, roomOrganization]);

  const unsortedSections = useMemo<RoomTreeSection[]>(() => {
    const toNode = (room: string): RoomTreeNode => ({
      id: room,
      label: getRoomDisplayLabel(room, username),
      roomId: room,
      children: [],
    });

    const assigned = new Set<string>();
    const sections =
      roomOrganization?.categories.map((category) => {
        const rooms = category.roomIds
          .map((id) => getRoomNameByRoomId(id) || id)
          .filter((room) => visibleNonDmRooms.includes(room));
        rooms.forEach((room) => assigned.add(room));
        return {
          id: `category:${category.id}`,
          label: category.label || 'Category label unavailable',
          nodes: rooms.map(toNode),
        };
      }) || [];
    const unassigned = visibleNonDmRooms.filter((room) => !assigned.has(room));
    if (unassigned.length || hiddenUnassignedRooms.length) {
      sections.push({
        id: 'unassigned',
        label: 'Rooms',
        nodes: unassigned.map(toNode),
      });
    }
    return [
      ...sections,
      {
        id: 'dms',
        label: 'Direct Messages',
        nodes: visibleDmRooms.map(toNode),
      },
    ];
  }, [
    visibleNonDmRooms,
    visibleDmRooms,
    hiddenUnassignedRooms,
    username,
    roomOrganization,
  ]);

  const activityRooms = useMemo(
    () =>
      visibleRooms.flatMap((name) => {
        const roomId = isDmRoom(name) ? name : getRoomIdByName(name);
        return roomId ? [{ roomId, name }] : [];
      }),
    [visibleRooms],
  );
  const activityEnabled =
    preferences.categorySort === 'activity' ||
    Object.values(preferences.roomSort).includes('activity');
  const { activity, error: activityError } = useRoomActivity(
    socket,
    activityRooms,
    blockedUsers,
    activityEnabled,
  );
  const treeSections = sortCategorySections(
    unsortedSections,
    preferences.categorySort,
    preferences.roomSort,
    roomNotifications,
    currentRoom,
    activity,
  );

  const toggleSection = (sectionId: string) => {
    update((prev) => ({
      ...prev,
      collapsed: { ...prev.collapsed, [sectionId]: !prev.collapsed[sectionId] },
    }));
  };

  useEffect(() => {
    const restore = restoreOrderFocus.current;
    if (orderPending || !restore) return;
    if (document.activeElement !== document.body) {
      restoreOrderFocus.current = null;
      return;
    }
    const handle = Array.from(
      treeRef.current?.querySelectorAll<HTMLButtonElement>(
        '.app-order-handle',
      ) || [],
    ).find(
      (button) =>
        button.getAttribute('aria-label') === restore.label &&
        (!restore.categoryId ||
          button.closest<HTMLElement>('[data-category-section]')?.dataset
            .categorySection === restore.categoryId),
    );
    if (handle) {
      handle.focus();
      restoreOrderFocus.current = null;
    } else if (
      restore.categoryId &&
      roomOrganization?.categories
        .find((category) => category.id === restore.categoryId)
        ?.roomIds.includes(restore.id) &&
      (preferences.roomSort[`category:${restore.categoryId}`] || 'server') !==
        'server'
    ) {
      const section = Array.from(
        treeRef.current?.querySelectorAll<HTMLElement>(
          '[data-category-section]',
        ) || [],
      ).find((item) => item.dataset.categorySection === restore.categoryId);
      section
        ?.querySelector<HTMLButtonElement>('.app-category-toggle')
        ?.focus();
      restoreOrderFocus.current = null;
    }
  }, [orderPending, roomOrganization, preferences.roomSort]);

  const changeSharedOrder = async (
    operation: () => Promise<void>,
    focusCategoryId?: string,
  ) => {
    if (orderPendingRef.current) return;
    const active = document.activeElement;
    if (
      active instanceof HTMLButtonElement &&
      active.classList.contains('app-order-handle')
    ) {
      const label = active.getAttribute('aria-label');
      const id = active.dataset.orderId;
      if (label && id)
        restoreOrderFocus.current = { id, label, categoryId: focusCategoryId };
    }
    orderPendingRef.current = true;
    setOrderPending(true);
    setMoveError('');
    try {
      await operation();
    } catch (error) {
      if (restoreOrderFocus.current)
        restoreOrderFocus.current.categoryId = undefined;
      setMoveError(
        error instanceof Error
          ? error.message
          : 'Unable to update shared order.',
      );
    } finally {
      orderPendingRef.current = false;
      setOrderPending(false);
    }
  };

  const setPreview = (preview: DragPreview | null) => {
    const previous = dragPreviewRef.current;
    if (
      previous?.kind === preview?.kind &&
      previous?.id === preview?.id &&
      previous?.categoryId === preview?.categoryId &&
      previous?.beforeId === preview?.beforeId
    )
      return;
    dragPreviewRef.current = preview;
    setDragPreview(preview);
  };

  const previewAt = (
    drag: Pick<DragPreview, 'kind' | 'id' | 'label'>,
    y: number,
  ): DragPreview | null => {
    const tree = treeRef.current;
    if (!tree || !roomOrganization) return null;
    const ghost = tree.querySelector<HTMLElement>('[data-drag-preview]');
    if (
      ghost &&
      dragPreviewRef.current &&
      containsDragPoint(y, ghost.getBoundingClientRect())
    ) {
      return dragPreviewRef.current;
    }
    const sections = Array.from(
      tree.querySelectorAll<HTMLElement>('[data-category-section]'),
    ).flatMap((element) => {
      const id = element.dataset.categorySection;
      const header = element.querySelector<HTMLElement>(
        '[data-category-target]',
      );
      if (!id || !header) return [];
      const headerRect = header.getBoundingClientRect();
      const sectionRect = element.getBoundingClientRect();
      return [{ id, top: headerRect.top, bottom: sectionRect.bottom, element }];
    });
    if (drag.kind === 'category') {
      return {
        ...drag,
        beforeId: categoryDropBefore(
          y,
          sections.filter((section) => section.id !== drag.id),
        ),
      };
    }
    const categoryId = roomDropCategory(y, sections);
    const category = roomOrganization.categories.find(
      (item) => item.id === categoryId,
    );
    if (!category) return null;
    if (
      (preferences.roomSort[`category:${category.id}`] || 'server') !== 'server'
    ) {
      return { ...drag, categoryId: category.id };
    }
    const section = sections.find((item) => item.id === category.id);
    const rows = Array.from(
      section?.element.querySelectorAll<HTMLElement>('[data-room-target]') ||
        [],
    ).flatMap((row) => {
      const id = row.dataset.roomTarget;
      if (!id || id === drag.id || !category.roomIds.includes(id)) return [];
      const rect = row.getBoundingClientRect();
      return [{ id, top: rect.top, bottom: rect.bottom }];
    });
    return {
      ...drag,
      categoryId: category.id,
      beforeId: roomDropBefore(y, rows, category.roomIds, drag.id),
    };
  };

  const dragHandlers = (drag: Pick<DragPreview, 'kind' | 'id' | 'label'>) => ({
    onPreview: (_x: number, y: number) => setPreview(previewAt(drag, y)),
    onDrop: (_x: number, y: number) => {
      const preview = previewAt(drag, y);
      setPreview(null);
      if (!preview || !roomOrganization) return;
      if (preview.kind === 'category') {
        const ids = roomOrganization.categories.map((category) => category.id);
        const index = ids.indexOf(preview.id);
        if (
          index < 0 ||
          preview.beforeId === preview.id ||
          preview.beforeId === ids[index + 1]
        )
          return;
        void changeSharedOrder(() =>
          reorderCategory(preview.id, preview.beforeId),
        );
      } else if (preview.categoryId) {
        const source = roomOrganization.categories.find((category) =>
          category.roomIds.includes(preview.id),
        );
        const index = source?.roomIds.indexOf(preview.id) ?? -1;
        if (
          source?.id === preview.categoryId &&
          (preview.beforeId === preview.id ||
            preview.beforeId === source.roomIds[index + 1])
        )
          return;
        const destinationId = preview.categoryId;
        void changeSharedOrder(
          () =>
            reorderCategoryRoom(destinationId, preview.id, preview.beforeId),
          destinationId,
        );
      }
    },
    onCancel: () => setPreview(null),
  });

  const renderPreview = (preview: DragPreview) => (
    <div
      className={`app-drag-preview app-drag-preview-${preview.kind}`}
      data-drag-preview
      aria-hidden="true"
    >
      <GripVertical size={16} />
      <span>{preview.label}</span>
    </div>
  );

  const renderTreeNode = (
    node: RoomTreeNode,
    sectionId: string,
    depth = 0,
    hidden = false,
  ) => {
    const room = node.roomId;
    const categoryId = sectionId.startsWith('category:')
      ? sectionId.slice('category:'.length)
      : '';
    const category = roomOrganization?.categories.find(
      (item) => item.id === categoryId,
    );
    const roomId = category
      ? node.canonicalId || getRoomIdByName(room)
      : undefined;
    const isActive = room === currentRoom;
    const unreadCount = !isActive ? roomNotifications[room] || 0 : 0;

    return (
      <div
        key={node.id}
        className={
          dragPreview?.kind === 'room' && dragPreview.id === roomId
            ? 'app-drag-source'
            : undefined
        }
      >
        <div
          data-room-target={roomId}
          data-category-id={categoryId || undefined}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: '1px solid var(--app-border)',
            background: isActive
              ? 'color-mix(in srgb, var(--brand-blue) 26%, var(--app-surface) 74%)'
              : 'var(--app-surface)',
            color: 'var(--app-fg)',
            fontWeight: isActive ? 700 : 500,
            padding: '3px 6px 3px 10px',
            paddingLeft: `${10 + depth * 16}px`,
            gap: '6px',
          }}
        >
          {category &&
            roomId &&
            canManageCategories &&
            hydrated &&
            !orderPending &&
            (preferences.roomSort[sectionId] || 'server') === 'server' && (
              <SharedOrderHandle
                id={roomId}
                label={`room ${node.label}`}
                ids={category.roomIds}
                container={treeRef}
                onMove={(beforeId) =>
                  void changeSharedOrder(() =>
                    reorderCategoryRoom(category.id, roomId, beforeId),
                  )
                }
                onMoveCategory={(direction) => {
                  const categories = treeSections.filter((item) =>
                    item.id.startsWith('category:'),
                  );
                  const destination =
                    categories[
                      categories.findIndex((item) => item.id === sectionId) +
                        direction
                    ];
                  if (destination) {
                    const destinationId = destination.id.slice(
                      'category:'.length,
                    );
                    void changeSharedOrder(
                      () => reorderCategoryRoom(destinationId, roomId),
                      destinationId,
                    );
                  }
                }}
                {...dragHandlers({
                  kind: 'room',
                  id: roomId,
                  label: node.label,
                })}
              />
            )}
          {hidden ? (
            <span className="app-hidden-room">{node.label} (hidden)</span>
          ) : (
            <button
              type="button"
              style={{
                all: 'unset',
                flex: 1,
                cursor: 'pointer',
                minWidth: 0,
                fontSize: '12px',
                overflowWrap: 'anywhere',
              }}
              onClick={() => {
                if (room !== currentRoom) {
                  setCurrentRoom(room);
                }
              }}
              title={room}
            >
              {node.label}
              {unreadCount > 0 ? ` (${unreadCount})` : ''}
            </button>
          )}
          {hidden && (
            <button
              type="button"
              className="app-secondary-button app-hidden-room-show"
              onClick={() => showRoom(room)}
              aria-label={`Show ${node.label}`}
            >
              Show
            </button>
          )}
          {!isDmRoom(room) && (
            <RoomActions
              room={room}
              roomId={getRoomIdByName(room) || ''}
              socket={socket}
              label={node.label}
              rooms={roomList}
              canManage={canManageRooms}
              renameRoom={renameRoom}
              deleteRoom={deleteRoom}
            />
          )}
          {!hidden && (
            <button
              type="button"
              onClick={() => hideRoom(room)}
              title="Hide room"
              aria-label={`Hide ${node.label}`}
              style={{
                display: 'inline-flex',
                width: '20px',
                height: '20px',
                flex: '0 0 20px',
                alignItems: 'center',
                justifyContent: 'center',
                border: 'none',
                background: 'transparent',
                color: 'var(--app-muted)',
                cursor: 'pointer',
                lineHeight: 1,
                padding: 0,
              }}
            >
              <X size={14} strokeWidth={2.5} aria-hidden="true" />
            </button>
          )}
        </div>
        {(node.children || []).map((child) =>
          renderTreeNode(child, sectionId, depth + 1),
        )}
      </div>
    );
  };

  const renderSection = (section: RoomTreeSection) => {
    if (section.nodes.length === 0 && section.id === 'dms') return null;
    const categoryId = section.id.startsWith('category:')
      ? section.id.slice('category:'.length)
      : '';
    const category = roomOrganization?.categories.find(
      (item) => item.id === categoryId,
    );
    const isCollapsed = !!preferences.collapsed[section.id];
    const hiddenNodes: RoomTreeNode[] = category
      ? category.roomIds.flatMap((roomId) => {
          const room = getRoomNameByRoomId(roomId) || roomId;
          return leftRooms.has(room) &&
            roomList.includes(room) &&
            !isDmRoom(room)
            ? [
                {
                  id: room,
                  roomId: room,
                  canonicalId: roomId,
                  label: getRoomDisplayLabel(room, username),
                },
              ]
            : [];
        })
      : section.id === 'unassigned'
        ? hiddenUnassignedRooms.map((room) => ({
            id: room,
            roomId: room,
            label: getRoomDisplayLabel(room, username),
          }))
        : [];
    const hiddenKey = categoryId || section.id;
    const showHidden = shownHiddenCategories.has(hiddenKey);
    const toggleHidden = () =>
      setShownHiddenCategories((previous) => {
        const next = new Set(previous);
        if (next.has(hiddenKey)) next.delete(hiddenKey);
        else next.add(hiddenKey);
        return next;
      });
    const orderedNodes =
      showHidden &&
      category &&
      (preferences.roomSort[section.id] || 'server') === 'server'
        ? category.roomIds.flatMap((roomId) => {
            const node =
              section.nodes.find(
                (item) => getRoomIdByName(item.roomId) === roomId,
              ) || hiddenNodes.find((item) => item.canonicalId === roomId);
            return node ? [node] : [];
          })
        : [...section.nodes, ...(showHidden ? hiddenNodes : [])];
    const roomPreview =
      dragPreview?.kind === 'room' && dragPreview.categoryId === categoryId
        ? dragPreview
        : null;
    let previewIndex = -1;
    if (roomPreview && category) {
      if ((preferences.roomSort[section.id] || 'server') !== 'server') {
        const previewNode = {
          id: roomPreview.id,
          roomId: getRoomNameByRoomId(roomPreview.id) || roomPreview.id,
          label: roomPreview.label,
        };
        const sorted = sortCategorySections(
          [{ ...section, nodes: [...section.nodes, previewNode] }],
          'server',
          preferences.roomSort,
          roomNotifications,
          currentRoom,
          activity,
        )[0].nodes;
        const sortedIndex = sorted.findIndex((node) => node === previewNode);
        if (sortedIndex < orderedNodes.length) previewIndex = sortedIndex;
      } else if (roomPreview.beforeId) {
        const beforeIndex = category.roomIds.indexOf(roomPreview.beforeId);
        previewIndex = orderedNodes.findIndex((node) => {
          const index = category.roomIds.indexOf(
            node.canonicalId || getRoomIdByName(node.roomId) || '',
          );
          return index >= 0 && index >= beforeIndex;
        });
      }
    }
    return (
      <div
        key={section.id}
        data-category-section={categoryId || undefined}
        className={
          dragPreview?.kind === 'category' && dragPreview.id === categoryId
            ? 'app-drag-source'
            : undefined
        }
      >
        {dragPreview?.kind === 'category' &&
          dragPreview.beforeId === categoryId &&
          renderPreview(dragPreview)}
        <div
          className="app-category-header"
          data-category-target={categoryId || undefined}
        >
          {category &&
            canManageCategories &&
            roomOrganization &&
            hydrated &&
            !orderPending &&
            preferences.categorySort === 'server' && (
              <SharedOrderHandle
                id={category.id}
                label={`category ${section.label}`}
                ids={roomOrganization.categories.map((item) => item.id)}
                container={treeRef}
                onMove={(beforeId) =>
                  void changeSharedOrder(() =>
                    reorderCategory(category.id, beforeId),
                  )
                }
                {...dragHandlers({
                  kind: 'category',
                  id: category.id,
                  label: section.label,
                })}
              />
            )}
          <button
            type="button"
            className="app-category-toggle"
            onClick={() => toggleSection(section.id)}
            aria-expanded={!isCollapsed}
          >
            <span>{section.label}</span>
          </button>
          {!category &&
            section.id === 'unassigned' &&
            hiddenNodes.length > 0 && (
              <button
                type="button"
                className="app-secondary-button app-hidden-room-show"
                onClick={toggleHidden}
              >
                {showHidden ? 'Hide hidden rooms' : 'Show hidden rooms'}
              </button>
            )}
          {category && username && (
            <button
              type="button"
              className="app-category-new-room"
              aria-label={`Create room in ${section.label}`}
              title={`Create room in ${section.label}`}
              onClick={(event) => {
                newRoomButton.current = event.currentTarget;
                setNewRoomName('');
                setNewRoomCategoryId(category.id);
              }}
            >
              <Plus size={17} aria-hidden="true" />
            </button>
          )}
          <CategoryActions
            category={category}
            label={
              section.id === 'unassigned' ? 'Unassigned rooms' : section.label
            }
            categories={roomOrganization?.categories || []}
            canManage={canManageCategories}
            renameCategory={renameCategory}
            deleteCategory={deleteCategory}
            hiddenCount={hiddenNodes.length}
            showHidden={showHidden}
            onToggleHidden={toggleHidden}
            roomSort={preferences.roomSort[section.id] || 'server'}
            sortDisabled={!hydrated}
            onRoomSortChange={(mode) =>
              update((prev) => ({
                ...prev,
                roomSort: { ...prev.roomSort, [section.id]: mode },
              }))
            }
          />
          <button
            type="button"
            className="app-category-collapse"
            aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${section.label}`}
            aria-expanded={!isCollapsed}
            onClick={() => toggleSection(section.id)}
          >
            <span className="app-category-count" aria-hidden="true">
              {isCollapsed ? '▸' : '▾'} {section.nodes.length}
            </span>
          </button>
        </div>
        {isCollapsed && roomPreview && renderPreview(roomPreview)}
        {!isCollapsed && (
          <div>
            {orderedNodes.map((node, index) => (
              <div key={node.id}>
                {roomPreview &&
                  previewIndex === index &&
                  renderPreview(roomPreview)}
                {renderTreeNode(
                  node,
                  section.id,
                  0,
                  leftRooms.has(node.roomId),
                )}
              </div>
            ))}
            {roomPreview && previewIndex < 0 && renderPreview(roomPreview)}
          </div>
        )}
      </div>
    );
  };

  return (
    <SidePanel aria-label="Rooms panel">
      <MobilePanelHeader title="Categories" nextSlide={1} />
      <div className="flex min-h-0 flex-1 flex-col">
        <div>
          <div className="app-categories-heading">
            <h2>Categories</h2>
            {canManageCategories && (
              <button
                ref={categoryButton}
                type="button"
                className="app-category-new-room"
                aria-label="Add category"
                title="Add category"
                onClick={() => setShowCategory(true)}
              >
                <Plus size={17} aria-hidden="true" />
              </button>
            )}
          </div>
          <fieldset
            className="app-category-sort"
            aria-label="Order"
            disabled={!hydrated}
          >
            <legend>Order</legend>
            <div className="app-sort-pill">
              <span
                className="app-sort-pill-indicator"
                aria-hidden="true"
                style={{
                  transform: `translateX(${CATEGORY_SORT_OPTIONS.findIndex((option) => option.value === preferences.categorySort) * 100}%)`,
                }}
              />
              {CATEGORY_SORT_OPTIONS.map((option) => (
                <label key={option.value} title={option.label}>
                  <input
                    type="radio"
                    name="category-order"
                    value={option.value}
                    aria-label={option.label}
                    checked={preferences.categorySort === option.value}
                    onChange={() =>
                      update((prev) => ({
                        ...prev,
                        categorySort: option.value,
                      }))
                    }
                  />
                  <span>{option.shortLabel}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {orderPending && <p role="status">Saving shared order...</p>}
          {(moveError || preferenceError || activityError) && (
            <p role="alert">{moveError || preferenceError || activityError}</p>
          )}
          {username && !roomOrganization && (
            <p role="status">
              Waiting for room categories from the server. Category controls are
              unavailable.
            </p>
          )}
        </div>
        <div id="roomSelection" className="flex-1 min-h-0">
          <div
            ref={treeRef}
            style={{
              height: '100%',
              overflowY: 'auto',
              border: '1px solid var(--app-border)',
            }}
          >
            {treeSections
              .filter((section) => section.id.startsWith('category:'))
              .map(renderSection)}
            {dragPreview?.kind === 'category' &&
              !dragPreview.beforeId &&
              renderPreview(dragPreview)}
            {treeSections
              .filter((section) => section.id === 'unassigned')
              .map(renderSection)}
            {treeSections
              .filter((section) => section.id === 'dms')
              .map(renderSection)}
          </div>
        </div>
      </div>
      <NewRoomDialog
        categoryId={newRoomCategoryId}
        roomName={newRoomName}
        setRoomName={setNewRoomName}
        roomList={roomList}
        onClose={() => {
          setNewRoomName('');
          setNewRoomCategoryId(null);
          newRoomButton.current?.focus();
        }}
        onCreate={makeNewRoom}
        roomOrganization={roomOrganization}
      />
      <AppModal
        open={showCategory}
        title="Create category"
        closeDisabled={creatingCategory}
        onClose={() => {
          setShowCategory(false);
          categoryButton.current?.focus();
        }}
        showCloseButton
      >
        <CategoryCreateForm
          createCategory={createCategory}
          onPendingChange={setCreatingCategory}
          onCreated={() => {
            setShowCategory(false);
            categoryButton.current?.focus();
          }}
        />
      </AppModal>
    </SidePanel>
  );
}
