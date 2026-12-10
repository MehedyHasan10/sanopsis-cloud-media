'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ApiKeyDto, ApiKeyWithSecretDto } from '@cloudmedia/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';

const PRESETS = [0, 1, 24, 72, 168] as const;

export function RotateKeyDialog({
  apiKey,
  projectId,
  onOpenChange,
  onRotated,
}: {
  apiKey: ApiKeyDto | null;
  projectId: string;
  onOpenChange: (open: boolean) => void;
  onRotated: (key: ApiKeyWithSecretDto, graceHours: number) => void;
}) {
  return (
    <Dialog open={apiKey !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {apiKey ? <RotateForm key={apiKey.id} apiKey={apiKey} projectId={projectId} onOpenChange={onOpenChange} onRotated={onRotated} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function RotateForm({
  apiKey,
  projectId,
  onOpenChange,
  onRotated,
}: {
  apiKey: ApiKeyDto;
  projectId: string;
  onOpenChange: (open: boolean) => void;
  onRotated: (key: ApiKeyWithSecretDto, graceHours: number) => void;
}) {
  const queryClient = useQueryClient();
  const [grace, setGrace] = useState('24');
  const hours = Number(grace);
  const valid = grace.trim() !== '' && Number.isInteger(hours) && hours >= 0 && hours <= 168;

  const rotate = useMutation({
    mutationFn: () => api.post<ApiKeyWithSecretDto>(`/keys/${apiKey.id}/rotate`, { graceHours: hours }, { projectId }),
    onSuccess: async (key) => {
      await queryClient.invalidateQueries({ queryKey: qk.keys.all(projectId) });
      onOpenChange(false);
      onRotated(key, hours);
    },
    onError: (err) => toastError(err),
  });

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) rotate.mutate();
      }}
    >
      <DialogHeader>
        <DialogTitle>Rotate secret of “{apiKey.name}”</DialogTitle>
        <DialogDescription>
          A new API secret is generated for <span className="font-mono">{apiKey.apiKey}</span>. The API key itself does not change.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-2">
        <Label htmlFor="rotate-grace">Grace period (hours)</Label>
        <Input
          id="rotate-grace"
          type="number"
          inputMode="numeric"
          min={0}
          max={168}
          value={grace}
          onChange={(e) => setGrace(e.target.value)}
          className="tabular-nums"
          aria-invalid={!valid || undefined}
        />
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((h) => (
            <Button key={h} type="button" size="sm" variant={grace === String(h) ? 'default' : 'outline'} className="h-7 px-2 text-xs" onClick={() => setGrace(String(h))}>
              {h === 0 ? 'None' : h < 24 ? `${h} h` : `${h / 24} d`}
            </Button>
          ))}
        </div>
        {!valid ? (
          <p className="text-sm text-destructive">Enter a whole number of hours between 0 and 168.</p>
        ) : (
          <p className="text-xs text-muted-foreground">
            {hours === 0
              ? 'The current secret stops working immediately.'
              : `The current secret keeps working for ${hours} hour${hours === 1 ? '' : 's'} so you can roll the new one out without downtime.`}
          </p>
        )}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={rotate.isPending}>
          Cancel
        </Button>
        <Button type="submit" variant={hours === 0 ? 'destructive' : 'default'} disabled={!valid} loading={rotate.isPending}>
          Rotate secret
        </Button>
      </DialogFooter>
    </form>
  );
}
