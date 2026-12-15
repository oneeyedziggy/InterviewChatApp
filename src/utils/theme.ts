export type ThemeMode = 'system' | 'dark' | 'light';
export type ResolvedTheme = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'chat_theme';

export const resolveSystemTheme = (): ResolvedTheme => {
  if (typeof window === 'undefined') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
};

export const resolveThemeMode = (
  mode: ThemeMode,
): { resolved: ResolvedTheme; error: string } => {
  let resolved: ResolvedTheme = mode === 'system' ? resolveSystemTheme() : mode;
  try {
    document.documentElement.setAttribute('data-theme', resolved);
    document.documentElement.setAttribute('data-theme-mode', mode);
  } catch (error) {
    console.error('[Theme] Failed to apply theme preference', error);
    return { resolved: 'light', error: 'Theme preference could not be applied.' };
  }
  try {
    localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch (error) {
    console.error('[Theme] Failed to save theme preference', error);
    return { resolved, error: 'Theme preference could not be saved.' };
  }
  return { resolved, error: '' };
};

export const initializeTheme = (): {
  mode: ThemeMode;
  resolved: ResolvedTheme;
  error: string;
} => {
  let stored: string | null = null;
  let readError = '';
  try {
    stored = localStorage.getItem(THEME_STORAGE_KEY);
  } catch (error) {
    console.error('[Theme] Failed to read theme preference', error);
    readError = 'Theme preference could not be loaded.';
  }
  const mode: ThemeMode =
    stored === 'light' || stored === 'dark' || stored === 'system'
      ? stored
      : 'system';
  const applied = resolveThemeMode(mode);
  return {
    mode,
    resolved: applied.resolved,
    error: applied.error || readError,
  };
};
