'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { storageGet, storageSet } from '@/lib/utils';

interface ShellState {
  paletteOpen: boolean;
  setPaletteOpen(open: boolean): void;
  shortcutsOpen: boolean;
  setShortcutsOpen(open: boolean): void;
  mobileNavOpen: boolean;
  setMobileNavOpen(open: boolean): void;
  collapsed: boolean;
  toggleCollapsed(): void;
}

const ShellContext = createContext<ShellState | null>(null);
const COLLAPSED_KEY = 'cloudmedia.sidebarCollapsed';

export function ShellProvider({ children }: { children: ReactNode }) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => typeof window !== 'undefined' && storageGet(COLLAPSED_KEY) === '1');

  const toggleCollapsed = useCallback(() => {
    setCollapsed((prev) => {
      storageSet(COLLAPSED_KEY, prev ? '0' : '1');
      return !prev;
    });
  }, []);

  const value = useMemo(
    () => ({ paletteOpen, setPaletteOpen, shortcutsOpen, setShortcutsOpen, mobileNavOpen, setMobileNavOpen, collapsed, toggleCollapsed }),
    [paletteOpen, shortcutsOpen, mobileNavOpen, collapsed, toggleCollapsed],
  );
  return <ShellContext.Provider value={value}>{children}</ShellContext.Provider>;
}

export function useShell(): ShellState {
  const value = useContext(ShellContext);
  if (!value) throw new Error('useShell must be used inside <ShellProvider>');
  return value;
}
