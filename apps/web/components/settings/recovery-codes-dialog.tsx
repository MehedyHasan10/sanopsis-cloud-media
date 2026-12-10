'use client';

import { useState } from 'react';
import { AlertTriangle, Download } from 'lucide-react';
import { CopyButton } from '@/components/common/copy-button';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { useConfig } from '@/lib/config';
import { formatDateTime, saveBlob } from '@/lib/utils';

/**
 * Shows freshly generated recovery codes exactly once. The dialog cannot be dismissed until the
 * user confirms they stored the codes.
 */
export function RecoveryCodesDialog({
  codes,
  email,
  onClose,
  title = 'Save your recovery codes',
}: {
  codes: string[] | null;
  email: string;
  onClose: () => void;
  title?: string;
}) {
  const { appName } = useConfig();
  const [acknowledged, setAcknowledged] = useState(false);
  const open = !!codes && codes.length > 0;

  const close = (next: boolean) => {
    if (next || !acknowledged) return;
    setAcknowledged(false);
    onClose();
  };

  const download = () => {
    if (!codes) return;
    const text = [
      `${appName} recovery codes`,
      `Account: ${email}`,
      `Generated: ${formatDateTime(new Date())}`,
      '',
      'Each code can be used once to sign in if you lose access to your authenticator app.',
      'Generating new codes invalidates these.',
      '',
      ...codes,
      '',
    ].join('\n');
    const slug = appName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'account';
    saveBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${slug}-recovery-codes.txt`);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        showCloseButton={false}
        className="sm:max-w-lg"
        onEscapeKeyDown={(e) => {
          if (!acknowledged) e.preventDefault();
        }}
        onPointerDownOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Use a recovery code to sign in if you lose your authenticator device. Each code works once.
          </DialogDescription>
        </DialogHeader>
        <div className="flex gap-3 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <p>
            Store these codes somewhere safe, such as a password manager. They will <strong>not be shown again</strong>.
          </p>
        </div>
        <ol className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/40 p-4 font-mono text-sm tabular-nums" aria-label="Recovery codes">
          {(codes ?? []).map((code, i) => (
            <li key={code} className="flex items-center gap-2">
              <span className="w-5 text-right text-xs text-muted-foreground select-none">{i + 1}.</span>
              <span className="select-all">{code}</span>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          <CopyButton value={(codes ?? []).join('\n')} label="Copy all" toastMessage="Recovery codes copied" />
          <Button type="button" variant="outline" size="sm" onClick={download}>
            <Download /> Download .txt
          </Button>
        </div>
        <div className="flex items-center gap-2">
          <Checkbox id="recovery-ack" checked={acknowledged} onCheckedChange={(v) => setAcknowledged(v === true)} />
          <Label htmlFor="recovery-ack" className="font-normal">
            I have saved these recovery codes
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
