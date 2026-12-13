import { beforeEach, describe, expect, it, vi } from 'vitest';
import { categoryPreferencesKey, defaultCategoryPreferences, loadCategoryPreferences, saveCategoryPreferences } from './categoryPreferences';

const mocks = vi.hoisted(() => ({
  encrypt: vi.fn(),
  decrypt: vi.fn(),
  loadKeys: vi.fn(),
  current: vi.fn(),
}));
vi.mock('./gpg', () => ({
  encryptJsonForCurrentUser: mocks.encrypt,
  decryptJsonForCurrentUser: mocks.decrypt,
  loadKeysAsync: mocks.loadKeys,
}));
vi.mock('./identityMap', () => ({ isIdentityScopeCurrent: mocks.current }));
vi.mock('./serverRegistry', () => ({
  loadServerMemberships: () => [{ serverId: 'server-1', userId: 'user-1' }],
}));

describe('encrypted category preferences', () => {
  const scope = { serverId: 'server-1', accountUserId: 'user-1' };
  beforeEach(() => {
    localStorage.clear();
    vi.resetAllMocks();
    mocks.current.mockReturnValue(true);
    mocks.loadKeys.mockResolvedValue({ userId: scope.accountUserId });
    mocks.encrypt.mockImplementation(async value => JSON.stringify(value));
    mocks.decrypt.mockImplementation(async value => JSON.parse(value));
  });

  it('encrypts and isolates preferences by server and account', async () => {
    const prefs = { ...defaultCategoryPreferences(), categorySort: 'unread' as const, collapsed: { 'category:a': true } };
    await saveCategoryPreferences(scope, prefs);
    expect(await loadCategoryPreferences(scope)).toEqual(prefs);
    expect(localStorage.getItem(categoryPreferencesKey({ ...scope, serverId: 'server-2' }))).toBeNull();
    expect(localStorage.getItem(categoryPreferencesKey({ ...scope, accountUserId: 'user-2' }))).toBeNull();
    expect(mocks.encrypt).toHaveBeenCalledOnce();
  });

  it('rejects invalid stored values without overwriting them', async () => {
    localStorage.setItem(categoryPreferencesKey(scope), JSON.stringify({
      version: 1, scope: ['server-1', 'user-1'], categorySort: 'other', roomSort: {}, collapsed: {},
    }));
    await expect(loadCategoryPreferences(scope)).rejects.toThrow('Invalid encrypted category preferences');
    expect(mocks.encrypt).not.toHaveBeenCalled();
  });

  it('does not save after an account or server switch during encryption', async () => {
    mocks.encrypt.mockImplementation(async () => {
      mocks.current.mockReturnValue(false);
      return 'ciphertext';
    });
    await expect(saveCategoryPreferences(scope, defaultCategoryPreferences())).rejects.toThrow('account or server changed');
    expect(localStorage.getItem(categoryPreferencesKey(scope))).toBeNull();
  });
});
