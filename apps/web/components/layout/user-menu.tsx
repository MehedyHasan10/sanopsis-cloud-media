'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Activity, BookOpen, Keyboard, LayoutDashboard, LogOut, Settings, ShieldCheck } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAuth } from '@/lib/auth';
import { toastError } from '@/lib/errors';
import { initials } from '@/lib/utils';

export function UserMenu({ onShowShortcuts, admin = false }: { onShowShortcuts?: () => void; admin?: boolean }) {
  const { user, logout } = useAuth();
  const router = useRouter();
  if (!user) return null;
  const signOut = async () => {
    try {
      await logout();
    } catch (err) {
      toastError(err);
    } finally {
      router.replace('/login');
    }
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="rounded-full" aria-label="Account menu">
          <Avatar className="size-7">
            {user.avatarUrl ? <AvatarImage src={user.avatarUrl} alt="" /> : null}
            <AvatarFallback className="bg-primary/10 text-[11px] font-semibold text-primary">{initials(user.name ?? user.email)}</AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <p className="truncate text-sm font-medium">{user.name ?? user.email}</p>
          <p className="truncate text-xs text-muted-foreground">{user.email}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          {admin ? (
            <DropdownMenuItem asChild>
              <Link href="/overview">
                <LayoutDashboard className="size-4" /> Dashboard
              </Link>
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem asChild>
            <Link href="/settings">
              <Settings className="size-4" /> Account settings
            </Link>
          </DropdownMenuItem>
          {user.platformRole === 'SUPER_ADMIN' && !admin ? (
            <DropdownMenuItem asChild>
              <Link href="/admin">
                <ShieldCheck className="size-4" /> Admin panel
              </Link>
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem asChild>
            <Link href="/developers">
              <BookOpen className="size-4" /> Developer docs
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/status" target="_blank" rel="noopener">
              <Activity className="size-4" /> System status
            </Link>
          </DropdownMenuItem>
          {onShowShortcuts ? (
            <DropdownMenuItem onSelect={onShowShortcuts}>
              <Keyboard className="size-4" /> Keyboard shortcuts
              <DropdownMenuShortcut>?</DropdownMenuShortcut>
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={signOut}>
          <LogOut className="size-4" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
