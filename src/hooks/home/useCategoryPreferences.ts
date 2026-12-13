import { useCallback, useEffect, useRef, useState } from 'react';
import {
  categoryPreferencesKey,
  defaultCategoryPreferences,
  loadCategoryPreferences,
  saveCategoryPreferences,
  type CategoryPreferences,
} from '../../utils/categoryPreferences';
import { captureIdentityScope } from '../../utils/identityMap';
import { serverMembershipsChangedEvent } from '../../utils/serverRegistry';

type Snapshot = {
  key: string;
  preferences: CategoryPreferences;
  hydrated: boolean;
  dirty: boolean;
  error: string;
};

export function useCategoryPreferences(categoryIds: string[] | undefined) {
  const [, refreshScope] = useState(0);
  const scope = captureIdentityScope();
  const hasScope = !!scope.serverId && !!scope.accountUserId;
  const key = hasScope ? categoryPreferencesKey(scope) : '';
  const [snapshot, setSnapshot] = useState<Snapshot>(() => ({
    key, preferences: defaultCategoryPreferences(), hydrated: !key, dirty: false, error: '',
  }));
  const writes = useRef<Promise<void>>(Promise.resolve());
  const categoriesKey = categoryIds?.join('\u0000');

  useEffect(() => {
    const changed = () => refreshScope(value => value + 1);
    window.addEventListener(serverMembershipsChangedEvent, changed);
    return () => window.removeEventListener(serverMembershipsChangedEvent, changed);
  }, []);

  useEffect(() => {
    let active = true;
    if (!key) {
      setSnapshot({ key, preferences: defaultCategoryPreferences(), hydrated: true, dirty: false, error: '' });
      return () => { active = false; };
    }
    const captured = { serverId: scope.serverId, accountUserId: scope.accountUserId };
    setSnapshot({ key, preferences: defaultCategoryPreferences(), hydrated: false, dirty: false, error: '' });
    void loadCategoryPreferences(captured).then(preferences => {
      if (active) setSnapshot({ key, preferences, hydrated: true, dirty: false, error: '' });
    }).catch(error => {
      console.error('[category preferences] Failed to load preferences:', error);
      if (active) setSnapshot({ key, preferences: defaultCategoryPreferences(), hydrated: false, dirty: false, error: 'Unable to load category preferences.' });
    });
    return () => { active = false; };
  }, [key, scope.serverId, scope.accountUserId]);

  useEffect(() => {
    if (!key || snapshot.key !== key || !snapshot.hydrated || !snapshot.dirty) return;
    const captured = { serverId: scope.serverId, accountUserId: scope.accountUserId };
    const write = () => saveCategoryPreferences(captured, snapshot.preferences);
    writes.current = writes.current.then(write, write).then(() => {
      setSnapshot(current => current.key === key ? { ...current, error: '' } : current);
    }, error => {
      console.error('[category preferences] Failed to save preferences:', error);
      setSnapshot(current => current.key === key ? { ...current, error: 'Unable to save category preferences.' } : current);
    });
  }, [key, scope.serverId, scope.accountUserId, snapshot.key, snapshot.hydrated, snapshot.dirty, snapshot.preferences]);

  useEffect(() => {
    if (categoriesKey === undefined || snapshot.key !== key || !snapshot.hydrated) return;
    const valid = new Set(categoriesKey ? categoriesKey.split('\u0000').map(id => `category:${id}`) : []);
    valid.add('dms');
    valid.add('unassigned');
    setSnapshot(current => {
      if (current.key !== key || !current.hydrated) return current;
      const roomSort = Object.fromEntries(Object.entries(current.preferences.roomSort).filter(([id]) => valid.has(id)));
      const collapsed = Object.fromEntries(Object.entries(current.preferences.collapsed).filter(([id]) => valid.has(id)));
      if (Object.keys(roomSort).length === Object.keys(current.preferences.roomSort).length &&
          Object.keys(collapsed).length === Object.keys(current.preferences.collapsed).length) return current;
      return { ...current, dirty: !!key, preferences: { ...current.preferences, roomSort, collapsed } };
    });
  }, [categoriesKey, key, snapshot.key, snapshot.hydrated]);

  const update = useCallback((change: (previous: CategoryPreferences) => CategoryPreferences) => {
    setSnapshot(current => {
      if (current.key !== key || !current.hydrated) return current;
      return { ...current, dirty: !!key, preferences: change(current.preferences) };
    });
  }, [key]);

  return snapshot.key === key
    ? { preferences: snapshot.preferences, hydrated: snapshot.hydrated, error: snapshot.error, update }
    : { preferences: defaultCategoryPreferences(), hydrated: false, error: '', update };
}
