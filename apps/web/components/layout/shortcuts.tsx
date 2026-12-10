'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { useUploads } from '@/components/uploads/upload-provider';
import { toast } from 'sonner';
import { useWorkspace } from '@/lib/workspace';
import { DASHBOARD_NAV_ITEMS } from './nav';
import { useShell } from './shell-context';

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type;
    return !['checkbox', 'radio', 'button', 'submit', 'range', 'color', 'file'].includes(type);
  }
  return !!target.closest('[role="combobox"],[role="listbox"],[role="menu"],[contenteditable="true"]');
}

const GOTO = DASHBOARD_NAV_ITEMS.filter((i) => i.shortcut);

/** Global keyboard shortcuts for the dashboard shell. */
export function useGlobalShortcuts() {
  const router = useRouter();
  const { setPaletteOpen, setShortcutsOpen } = useShell();
  const uploads = useUploads();
  const ws = useWorkspace();
  const pendingG = useRef<number>(0);
  const latest = useRef({ uploads, ws });
  useEffect(() => {
    latest.current = { uploads, ws };
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(true);
        return;
      }
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
      // Ignore while a modal dialog is open (it handles its own keys).
      if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) return;

      const now = Date.now();
      if (pendingG.current && now - pendingG.current < 1200) {
        pendingG.current = 0;
        const target = GOTO.find((i) => i.shortcut === e.key.toLowerCase());
        if (target) {
          e.preventDefault();
          router.push(target.href);
        }
        return;
      }
      switch (e.key) {
        case 'g':
          pendingG.current = now;
          return;
        case '?':
          e.preventDefault();
          setShortcutsOpen(true);
          return;
        case '/': {
          e.preventDefault();
          const input = document.querySelector<HTMLInputElement>(
            'main input[type="search"], main input[data-search-input], main input[aria-label^="Search" i], main input[placeholder^="Search" i]',
          );
          if (input) input.focus();
          else setPaletteOpen(true);
          return;
        }
        case 'u':
          e.preventDefault();
          if (latest.current.ws.can('upload')) latest.current.uploads.openFilePicker();
          else toast.error('You do not have permission to upload to this project');
          return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [router, setPaletteOpen, setShortcutsOpen]);
}

const SHORTCUTS: Array<{ keys: string[]; label: string }> = [
  { keys: ['Ctrl', 'K'], label: 'Open the command palette (⌘K on macOS)' },
  { keys: ['/'], label: 'Focus the search field on this page' },
  { keys: ['U'], label: 'Upload files to the current project' },
  { keys: ['?'], label: 'Show keyboard shortcuts' },
  ...GOTO.map((i) => ({ keys: ['G', i.shortcut!.toUpperCase()], label: `Go to ${i.title}` })),
  { keys: ['Esc'], label: 'Close dialogs, clear selection' },
];

export function ShortcutsDialog() {
  const { shortcutsOpen, setShortcutsOpen } = useShell();
  return (
    <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>Shortcuts work anywhere in the dashboard except while typing in a field.</DialogDescription>
        </DialogHeader>
        <ul className="divide-y text-sm">
          {SHORTCUTS.map((s) => (
            <li key={s.label} className="flex items-center justify-between gap-4 py-2">
              <span className="text-muted-foreground">{s.label}</span>
              <KbdGroup>
                {s.keys.map((k, i) => (
                  <Kbd key={`${k}-${i}`}>{k}</Kbd>
                ))}
              </KbdGroup>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
