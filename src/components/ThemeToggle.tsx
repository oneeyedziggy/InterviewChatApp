import { useEffect, useState } from 'react';
import {
  initializeTheme,
  resolveThemeMode,
  type ThemeMode,
} from '../utils/theme';

const useThemeMode = () => {
  const [themeMode, setThemeMode] = useState<ThemeMode>('system');
  const [storageError, setStorageError] = useState('');

  useEffect(() => {
    const initial = initializeTheme();
    setThemeMode(initial.mode);
    setStorageError(initial.error);
  }, []);

  useEffect(() => {
    if (themeMode !== 'system') return;

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => {
      setStorageError(resolveThemeMode('system').error);
    };
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, [themeMode]);

  const setTheme = (mode: ThemeMode) => {
    setThemeMode(mode);
    setStorageError(resolveThemeMode(mode).error);
  };

  return { themeMode, storageError, setTheme };
};

export const ThemeToggle = ({ compact = false }: { compact?: boolean }) => {
  const { themeMode, storageError, setTheme } = useThemeMode();

  return (
    <>
      <div
        className={`app-theme-toggle-group ${compact ? 'app-theme-toggle-group--compact' : ''}`.trim()}
        role="group"
        aria-label="Theme mode"
      >
        <button
          type="button"
          className="app-theme-toggle-option"
          data-active={themeMode === 'system'}
          onClick={() => setTheme('system')}
          aria-label="Use system theme"
          title="Use system theme"
        >
          System
        </button>
        <button
          type="button"
          className="app-theme-toggle-option"
          data-active={themeMode === 'light'}
          onClick={() => setTheme('light')}
          aria-label="Use light theme"
          title="Use light theme"
        >
          Light
        </button>
        <button
          type="button"
          className="app-theme-toggle-option"
          data-active={themeMode === 'dark'}
          onClick={() => setTheme('dark')}
          aria-label="Use dark theme"
          title="Use dark theme"
        >
          Dark
        </button>
      </div>
      {storageError && (
        <span className="app-theme-storage-error" role="alert">
          {storageError}
        </span>
      )}
    </>
  );
};

export const ThemeToggleStretch = ({ compact = false }: { compact?: boolean }) => {
  const { themeMode, storageError, setTheme } = useThemeMode();

  return (
    <>
      <div
        className={`app-theme-toggle-group app-theme-toggle-group--stretch ${compact ? 'app-theme-toggle-group--compact' : ''}`.trim()}
        role="group"
        aria-label="Theme mode"
      >
        <button
          type="button"
          className="app-theme-toggle-option"
          data-active={themeMode === 'system'}
          onClick={() => setTheme('system')}
          aria-label="Use system theme"
          title="Use system theme"
        >
          System
        </button>
        <button
          type="button"
          className="app-theme-toggle-option"
          data-active={themeMode === 'light'}
          onClick={() => setTheme('light')}
          aria-label="Use light theme"
          title="Use light theme"
        >
          Light
        </button>
        <button
          type="button"
          className="app-theme-toggle-option"
          data-active={themeMode === 'dark'}
          onClick={() => setTheme('dark')}
          aria-label="Use dark theme"
          title="Use dark theme"
        >
          Dark
        </button>
      </div>
      {storageError && (
        <span className="app-theme-storage-error" role="alert">
          {storageError}
        </span>
      )}
    </>
  );
};
