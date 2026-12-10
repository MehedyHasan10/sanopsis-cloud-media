'use client';

import Link from 'next/link';
import { ArrowRight, Cog, History, ImageUp, KeyRound } from 'lucide-react';
import type { AssetDto, AuditLogDto } from '@cloudmedia/shared';
import { AssetThumb } from '@/components/common/asset-thumb';
import { AUDIT_CATEGORY_LABELS, AUDIT_CATEGORY_VARIANTS, actorLabel, humanizeAction, targetLabel } from '@/components/activity/audit-format';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatBytes, formatDateTime, formatRelative, initials } from '@/lib/utils';

export function RecentActivity({ items, className }: { items: AuditLogDto[]; className?: string }) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>
          <h2 className="text-base font-semibold">Recent activity</h2>
        </CardTitle>
        <CardDescription>Latest audit events in this scope</CardDescription>
        <CardAction>
          <Button asChild variant="ghost" size="sm">
            <Link href="/activity">
              View all <ArrowRight className="size-4" />
            </Link>
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">
            <History className="size-5" aria-hidden />
            No activity recorded yet.
          </div>
        ) : (
          <ul className="divide-y">
            {items.map((log) => {
              const actor = actorLabel(log);
              const target = targetLabel(log);
              return (
                <li key={log.id} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
                  <Avatar className="size-8" aria-hidden>
                    <AvatarFallback className="text-[11px]">
                      {log.actor.email ? (
                        initials(log.actor.email)
                      ) : log.actor.apiKeyId ? (
                        <KeyRound className="size-3.5" />
                      ) : (
                        <Cog className="size-3.5" />
                      )}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm">
                      <span className="font-medium break-all">{actor}</span>{' '}
                      <span className="text-muted-foreground" title={log.action}>
                        {humanizeAction(log.action).toLowerCase()}
                      </span>
                      {target ? <span className="text-muted-foreground"> · {target}</span> : null}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      <time dateTime={log.createdAt} title={formatDateTime(log.createdAt)}>
                        {formatRelative(log.createdAt)}
                      </time>
                    </p>
                  </div>
                  <Badge variant={AUDIT_CATEGORY_VARIANTS[log.category] ?? 'outline'} className="shrink-0">
                    {AUDIT_CATEGORY_LABELS[log.category] ?? log.category}
                  </Badge>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function RecentUploads({ items, className }: { items: AssetDto[]; className?: string }) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>
          <h2 className="text-base font-semibold">Recent uploads</h2>
        </CardTitle>
        <CardDescription>Newest assets in this scope</CardDescription>
        <CardAction>
          <Button asChild variant="ghost" size="sm">
            <Link href="/media">
              Library <ArrowRight className="size-4" />
            </Link>
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">
            <ImageUp className="size-5" aria-hidden />
            No uploads yet.
          </div>
        ) : (
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-3">
            {items.map((asset) => (
              <li key={asset.id}>
                <Link
                  href={`/media/${asset.id}`}
                  className="group block rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  title={`${asset.filename} · ${formatBytes(asset.size)} · ${formatRelative(asset.createdAt)}`}
                >
                  <AssetThumb asset={asset} className="aspect-square w-full rounded-md border transition group-hover:opacity-90" />
                  <span className="mt-1 block truncate text-xs text-muted-foreground group-hover:text-foreground">{asset.filename}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
