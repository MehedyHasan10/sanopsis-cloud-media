'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { copyToClipboard, cn } from '@/lib/utils';

export function CopyButton({
  value,
  label,
  variant = 'outline',
  size,
  className,
  toastMessage = 'Copied to clipboard',
}: {
  value: string;
  /** Visible text; icon-only when omitted. */
  label?: string;
  variant?: 'default' | 'outline' | 'ghost' | 'secondary';
  size?: 'default' | 'sm' | 'icon' | 'icon-sm' | 'icon-xs';
  className?: string;
  toastMessage?: string;
}) {
  const [copied, setCopied] = useState(false);
  const onCopy = async () => {
    const ok = await copyToClipboard(value);
    if (ok) {
      setCopied(true);
      toast.success(toastMessage);
      setTimeout(() => setCopied(false), 1500);
    } else {
      toast.error('Copy failed — select the text and copy it manually');
    }
  };
  const Icon = copied ? Check : Copy;
  return (
    <Button
      type="button"
      variant={variant}
      size={size ?? (label ? 'sm' : 'icon-sm')}
      className={cn(className)}
      onClick={onCopy}
      aria-label={label ? undefined : 'Copy to clipboard'}
    >
      <Icon className="size-4" />
      {label}
    </Button>
  );
}
