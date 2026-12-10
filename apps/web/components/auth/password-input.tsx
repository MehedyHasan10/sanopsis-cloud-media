'use client';

import { useState, type ComponentProps } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/** Password field with a show/hide toggle. */
export function PasswordInput({ className, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Input {...props} type={visible ? 'text' : 'password'} className={cn('pr-10', className)} />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
      >
        {visible ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
      </button>
    </div>
  );
}

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 256;

interface Strength {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  hint: string;
}

/**
 * Lightweight client-side estimate (length + character variety). The server only enforces the
 * 12-256 character length; this hint nudges users towards longer passphrases.
 */
export function passwordStrength(password: string): Strength {
  if (!password) return { score: 0, label: '', hint: `Use at least ${PASSWORD_MIN_LENGTH} characters. A passphrase of a few random words works well.` };
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length;
  const unique = new Set(password).size;
  if (password.length < PASSWORD_MIN_LENGTH) {
    return { score: 1, label: 'Too short', hint: `${PASSWORD_MIN_LENGTH - password.length} more character${PASSWORD_MIN_LENGTH - password.length === 1 ? '' : 's'} needed.` };
  }
  if (unique <= 3) return { score: 1, label: 'Weak', hint: 'Avoid repeating the same few characters.' };
  if (password.length >= 20 || (password.length >= 16 && classes >= 3)) return { score: 4, label: 'Strong', hint: 'Great — this password is hard to guess.' };
  if (password.length >= 16 || classes >= 3) return { score: 3, label: 'Good', hint: 'Longer passwords are even harder to guess.' };
  return { score: 2, label: 'Fair', hint: 'Add more words or mix in numbers and symbols.' };
}

const BAR_COLORS = ['bg-muted', 'bg-destructive', 'bg-warning', 'bg-info', 'bg-success'] as const;
const LABEL_COLORS = ['text-muted-foreground', 'text-destructive', 'text-warning', 'text-info', 'text-success'] as const;

export function PasswordStrength({ password, id }: { password: string; id?: string }) {
  const { score, label, hint } = passwordStrength(password);
  return (
    <div id={id} className="space-y-1.5" aria-live="polite">
      <div className="flex gap-1" aria-hidden>
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className={cn('h-1 flex-1 rounded-full transition-colors', i <= score ? BAR_COLORS[score] : 'bg-muted')} />
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {label ? <span className={cn('font-medium', LABEL_COLORS[score])}>{label}. </span> : null}
        {hint}
      </p>
    </div>
  );
}
