'use client';

import type { ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { RotateCcw } from 'lucide-react';
import type { SystemSettingDto, SystemSettingKey } from '@/lib/api-contract-extensions';
import { ErrorState } from '@/components/common/error-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatDateTime, formatRelative } from '@/lib/utils';
import { useUnsavedChangesWarning } from '../admin-shared';

export function settingQueryKey(key: SystemSettingKey) {
  return qk.admin.section('settings', key);
}

/** GET /admin/settings/:key */
export function useSetting<T>(key: SystemSettingKey) {
  return useQuery({
    queryKey: settingQueryKey(key),
    queryFn: ({ signal }) => api.get<SystemSettingDto<T>>(`/admin/settings/${key}`, { signal }),
  });
}

/** PUT /admin/settings/:key { value } — updates the cache with the server's response. */
export function useSaveSetting<T, V = T>(key: SystemSettingKey, successMessage = 'Settings saved') {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (value: V) => api.put<SystemSettingDto<T>>(`/admin/settings/${key}`, { value }),
    onSuccess: (data) => {
      queryClient.setQueryData(settingQueryKey(key), data);
      void queryClient.invalidateQueries({ queryKey: qk.system.status });
      toast.success(successMessage);
    },
    onError: (err) => toastError(err),
  });
}

export function SettingMeta<T>({ setting }: { setting: SystemSettingDto<T> }) {
  if (!setting.updatedAt) return <span className="text-xs text-muted-foreground">Using built-in defaults (never changed)</span>;
  return (
    <span className="text-xs text-muted-foreground" title={formatDateTime(setting.updatedAt)}>
      Last changed {formatRelative(setting.updatedAt)}
      {setting.updatedBy ? ` by ${setting.updatedBy.email}` : ''}
    </span>
  );
}

/**
 * Card wrapper for one setting form: title, last-change metadata, body and a sticky footer with
 * the unsaved-changes indicator, reset and save buttons. Render inside a `<form>`.
 */
export function SettingCard<T>({
  title,
  description,
  setting,
  dirty,
  saving,
  onReset,
  children,
  saveLabel = 'Save changes',
  footerExtra,
}: {
  title: ReactNode;
  description?: ReactNode;
  setting: SystemSettingDto<T>;
  dirty: boolean;
  saving: boolean;
  onReset: () => void;
  children: ReactNode;
  saveLabel?: string;
  footerExtra?: ReactNode;
}) {
  useUnsavedChangesWarning(dirty);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
        <SettingMeta setting={setting} />
      </CardHeader>
      <CardContent className="space-y-6">{children}</CardContent>
      <CardFooter className="flex flex-col-reverse gap-2 border-t sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          {dirty ? (
            <Badge variant="warning" aria-live="polite">
              Unsaved changes
            </Badge>
          ) : (
            <span className="text-xs text-muted-foreground">All changes saved</span>
          )}
          {footerExtra}
        </div>
        <div className="flex w-full gap-2 sm:w-auto">
          <Button type="button" variant="outline" className="flex-1 sm:flex-none" disabled={!dirty || saving} onClick={onReset}>
            <RotateCcw className="size-4" /> Reset
          </Button>
          <Button type="submit" className="flex-1 sm:flex-none" disabled={!dirty} loading={saving}>
            {saveLabel}
          </Button>
        </div>
      </CardFooter>
    </Card>
  );
}

/** Loading / error wrapper for a setting query. */
export function SettingLoader<T>({
  query,
  children,
}: {
  query: { data: SystemSettingDto<T> | undefined; isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  children: (setting: SystemSettingDto<T>) => ReactNode;
}) {
  if (query.isError && !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (!query.data) {
    return (
      <Card>
        <CardHeader>
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-4 w-72" />
        </CardHeader>
        <CardContent className="space-y-4">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-2/3" />
        </CardContent>
      </Card>
    );
  }
  return <>{children(query.data)}</>;
}

/** Row with a label/description on the left and a control (switch) on the right. */
export function SwitchRow({ id, label, description, children }: { id: string; label: ReactNode; description?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-1">
        <label htmlFor={id} className="text-sm font-medium leading-none">
          {label}
        </label>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </div>
  );
}
