import { isIdentityScopeCurrent, type IdentityScope } from './identityMap';
import { loadServerMemberships } from './serverRegistry';

export type CategorySortMode = 'server' | 'alphabetical' | 'activity' | 'unread';

export const CATEGORY_SORT_OPTIONS: ReadonlyArray<{ value: CategorySortMode; label: string; shortLabel: string }> = [
  { value: 'server', label: 'Default', shortLabel: 'Default' },
  { value: 'alphabetical', label: 'Alphabetical', shortLabel: 'A-Z' },
  { value: 'activity', label: 'Activity', shortLabel: 'Activity' },
  { value: 'unread', label: 'Unread', shortLabel: 'Unread' },
];

export type CategoryPreferences = {
  categorySort: CategorySortMode;
  roomSort: Record<string, CategorySortMode>;
  collapsed: Record<string, boolean>;
};

export const defaultCategoryPreferences = (): CategoryPreferences => ({
  categorySort: 'server',
  roomSort: {},
  collapsed: {},
});

export const isCategorySortMode = (value: unknown): value is CategorySortMode =>
  value === 'server' || value === 'alphabetical' || value === 'activity' || value === 'unread';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export const categoryPreferencesKey = (scope: IdentityScope): string =>
  `category-prefs:v1:${JSON.stringify([scope.serverId, scope.accountUserId])}`;

const assertCurrentScope = async (scope: IdentityScope): Promise<void> => {
  const { loadKeysAsync } = await import('./gpg');
  const keys = await loadKeysAsync();
  if (!scope.serverId || !scope.accountUserId || keys?.userId !== scope.accountUserId ||
      !isIdentityScopeCurrent(scope) ||
      !loadServerMemberships().some(entry => entry.serverId === scope.serverId && entry.userId === scope.accountUserId)) {
    throw new Error('Category preferences account or server changed.');
  }
};

export const loadCategoryPreferences = async (scope: IdentityScope): Promise<CategoryPreferences> => {
  await assertCurrentScope(scope);
  const ciphertext = localStorage.getItem(categoryPreferencesKey(scope));
  if (!ciphertext) return defaultCategoryPreferences();
  const { decryptJsonForCurrentUser } = await import('./gpg');
  const payload = await decryptJsonForCurrentUser<unknown>(ciphertext);
  await assertCurrentScope(scope);
  if (!isRecord(payload) || payload.version !== 1 ||
      JSON.stringify(payload.scope) !== JSON.stringify([scope.serverId, scope.accountUserId]) ||
      !isCategorySortMode(payload.categorySort) || !isRecord(payload.roomSort) || !isRecord(payload.collapsed) ||
      Object.values(payload.roomSort).some(value => !isCategorySortMode(value)) ||
      Object.values(payload.collapsed).some(value => typeof value !== 'boolean')) {
    throw new Error('Invalid encrypted category preferences.');
  }
  return {
    categorySort: payload.categorySort,
    roomSort: Object.fromEntries(Object.entries(payload.roomSort).filter((entry): entry is [string, CategorySortMode] => isCategorySortMode(entry[1]))),
    collapsed: Object.fromEntries(Object.entries(payload.collapsed).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean')),
  };
};

export const saveCategoryPreferences = async (scope: IdentityScope, preferences: CategoryPreferences): Promise<void> => {
  await assertCurrentScope(scope);
  const { encryptJsonForCurrentUser } = await import('./gpg');
  const ciphertext = await encryptJsonForCurrentUser({
    version: 1,
    scope: [scope.serverId, scope.accountUserId],
    ...preferences,
  });
  await assertCurrentScope(scope);
  localStorage.setItem(categoryPreferencesKey(scope), ciphertext);
};
