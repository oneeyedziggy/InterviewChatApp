import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCategoryPreferences } from './useCategoryPreferences';
import { defaultCategoryPreferences, type CategoryPreferences } from '../../utils/categoryPreferences';

const mocks = vi.hoisted(() => ({
  scope: { serverId: 'server-1', accountUserId: 'user-1' },
  load: vi.fn(),
  save: vi.fn(),
}));
vi.mock('../../utils/identityMap', () => ({
  captureIdentityScope: () => ({ ...mocks.scope }),
  isIdentityScopeCurrent: () => true,
}));
vi.mock('../../utils/serverRegistry', () => ({
  serverMembershipsChangedEvent: 'memberships-changed',
  loadServerMemberships: () => [],
}));
vi.mock('../../utils/categoryPreferences', async importOriginal => {
  const actual = await importOriginal<typeof import('../../utils/categoryPreferences')>();
  return { ...actual, loadCategoryPreferences: mocks.load, saveCategoryPreferences: mocks.save };
});

describe('category preference hydration', () => {
  beforeEach(() => {
    mocks.scope = { serverId: 'server-1', accountUserId: 'user-1' };
    mocks.load.mockReset();
    mocks.save.mockReset().mockResolvedValue(undefined);
  });

  it('does not write before hydration and prunes deleted categories afterwards', async () => {
    let resolve!: (value: CategoryPreferences) => void;
    mocks.load.mockImplementation(() => new Promise<CategoryPreferences>(done => { resolve = done; }));
    const { result } = renderHook(() => useCategoryPreferences(['kept']));
    act(() => result.current.update(previous => ({ ...previous, categorySort: 'unread' })));
    expect(mocks.save).not.toHaveBeenCalled();
    await act(async () => resolve({
      ...defaultCategoryPreferences(), roomSort: { 'category:removed': 'activity', 'category:kept': 'unread' },
      collapsed: { 'category:removed': true, dms: true },
    }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    expect(result.current.preferences).toEqual({
      categorySort: 'server', roomSort: { 'category:kept': 'unread' }, collapsed: { dms: true },
    });
  });

  it('does not display preferences from the previous server while hydrating', async () => {
    mocks.load.mockImplementation(async (scope: { serverId: string }) =>
      scope.serverId === 'server-1' ? { ...defaultCategoryPreferences(), categorySort: 'unread' } : new Promise(() => {}));
    const { result, rerender } = renderHook(() => useCategoryPreferences(undefined));
    await waitFor(() => expect(result.current.preferences.categorySort).toBe('unread'));
    mocks.scope.serverId = 'server-2';
    rerender();
    expect(result.current.hydrated).toBe(false);
    expect(result.current.preferences.categorySort).toBe('server');
  });
});
