'use client';

import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { CopyButton } from '@/components/common/copy-button';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';

/**
 * Shows secrets the API returns exactly once (API secret, webhook secret, recovery codes).
 * The dialog can only be dismissed after the user confirms they stored the values.
 */
export function SecretDialog({
  open,
  onOpenChange,
  title,
  description,
  secrets,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  secrets: Array<{ label: string; value: string }>;
}) {
  const [acknowledged, setAcknowledged] = useState(false);
  const close = (next: boolean) => {
    if (!next && !acknowledged) return;
    if (!next) setAcknowledged(false);
    onOpenChange(next);
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        showCloseButton={false}
        className="sm:max-w-xl"
        onEscapeKeyDown={(e) => {
          if (!acknowledged) e.preventDefault();
        }}
        onPointerDownOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <div className="flex gap-3 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <p>
            Copy and store this now in a secure place. For your security it will <strong>not be shown again</strong>.
          </p>
        </div>
        <div className="space-y-3">
          {secrets.map((s) => (
            <div key={s.label} className="space-y-1.5">
              <Label>{s.label}</Label>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 whitespace-pre-wrap break-all rounded-md border bg-muted px-3 py-2 font-mono text-xs">{s.value}</code>
                <CopyButton value={s.value} />
              </div>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Checkbox id="secret-ack" checked={acknowledged} onCheckedChange={(v) => setAcknowledged(v === true)} />
          <Label htmlFor="secret-ack" className="font-normal">
            I have stored this securely
          </Label>
        </div>
        <DialogFooter>
          <Button disabled={!acknowledged} onClick={() => close(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
