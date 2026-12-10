'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { EnvironmentKind } from '@cloudmedia/shared';
import { useWorkspace } from '@/lib/workspace';

/**
 * Switches the active project (and optionally its environment). `setEnvironment` acts on the
 * currently selected root, so an environment chosen for another root is applied right after the
 * root switch has rendered.
 */
export function useSwitchProject(): (rootId: string, environment?: EnvironmentKind) => void {
  const { project, setProjectId, setEnvironment } = useWorkspace();
  const pending = useRef<{ rootId: string; environment: EnvironmentKind } | null>(null);
  const currentRootId = project?.id ?? null;

  useEffect(() => {
    const next = pending.current;
    if (next && next.rootId === currentRootId) {
      pending.current = null;
      setEnvironment(next.environment);
    }
  }, [currentRootId, setEnvironment]);

  return useCallback(
    (rootId: string, environment?: EnvironmentKind) => {
      if (rootId === currentRootId) {
        pending.current = null;
        if (environment) setEnvironment(environment);
        return;
      }
      pending.current = environment ? { rootId, environment } : null;
      setProjectId(rootId);
    },
    [currentRootId, setEnvironment, setProjectId],
  );
}
