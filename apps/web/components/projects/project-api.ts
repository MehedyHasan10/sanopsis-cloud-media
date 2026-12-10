'use client';

import { useCallback } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { ProjectDto } from '@cloudmedia/shared';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';

/** Body accepted by PATCH /projects/:id (ProjectSettingsDto in projects.controller.ts). */
export interface ProjectSettingsPatch {
  name?: string;
  description?: string | null;
  visibility?: ProjectDto['visibility'];
  storageQuotaBytes?: number;
  bandwidthQuotaBytes?: number;
  maxFileSizeBytes?: number;
  allowedFormats?: string[];
  defaultAccess?: ProjectDto['defaultAccess'];
  duplicatePolicy?: ProjectDto['duplicatePolicy'];
  strictTransformations?: boolean;
  corsOrigins?: string[];
  cacheMaxAge?: number | null;
  trashRetentionDays?: number;
  derivativeRetentionDays?: number;
}

/** Stores a fresh ProjectDto from a mutation and refreshes every project list (workspace switcher). */
export function useApplyProject(): (project: ProjectDto) => Promise<void> {
  const queryClient = useQueryClient();
  return useCallback(
    async (project: ProjectDto) => {
      queryClient.setQueryData(qk.projects.detail(project.id), project);
      await queryClient.invalidateQueries({ queryKey: qk.projects.all });
    },
    [queryClient],
  );
}

export function useProjectPatch(projectId: string, successMessage = 'Settings saved') {
  const apply = useApplyProject();
  return useMutation({
    mutationFn: (body: ProjectSettingsPatch) => api.patch<ProjectDto>(`/projects/${projectId}`, body),
    onSuccess: async (project) => {
      await apply(project);
      toast.success(successMessage);
    },
    onError: (err) => toastError(err),
  });
}

function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  return Object.is(a, b);
}

/** Keeps only the fields of `next` that differ from the current project. */
export function changedFields(project: ProjectDto, next: ProjectSettingsPatch): ProjectSettingsPatch {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(next)) {
    if (value === undefined) continue;
    if (!sameValue((project as unknown as Record<string, unknown>)[key], value)) out[key] = value;
  }
  return out as ProjectSettingsPatch;
}
