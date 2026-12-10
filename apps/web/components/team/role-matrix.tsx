'use client';

import { Fragment, useState } from 'react';
import { Check, ChevronDown, Minus, ShieldCheck } from 'lucide-react';
import { ORG_ROLES, ROLE_LABELS, ROLE_PERMISSIONS, type OrgRole } from '@cloudmedia/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { PERMISSION_GROUPS, PERMISSION_LABELS, ROLE_DESCRIPTIONS } from './roles';

/** Collapsible explanation of what every organization role can do, generated from ROLE_PERMISSIONS. */
export function RoleMatrix({ currentRole }: { currentRole: OrgRole | null }) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <Card className="gap-0 py-0">
        <CollapsibleTrigger asChild>
          <Button
            variant="ghost"
            className="h-auto w-full justify-between gap-3 rounded-xl px-4 py-3 text-left whitespace-normal sm:px-6"
          >
            <span className="flex min-w-0 items-start gap-3">
              <ShieldCheck className="mt-0.5 size-4 text-primary" aria-hidden />
              <span className="min-w-0">
                <span className="block text-sm font-medium">Roles and permissions</span>
                <span className="block text-xs font-normal text-muted-foreground">
                  What each role can do. Owners and administrators see every project; other roles can be overridden per project.
                </span>
              </span>
            </span>
            <ChevronDown className={cn('size-4 shrink-0 transition-transform', open && 'rotate-180')} aria-hidden />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="border-t">
            <div className="grid gap-3 p-4 sm:grid-cols-2 sm:px-6 lg:grid-cols-3">
              {ORG_ROLES.map((role) => (
                <div key={role} className={cn('rounded-lg border p-3', role === currentRole && 'border-primary/40 bg-primary/5')}>
                  <p className="text-sm font-medium">
                    {ROLE_LABELS[role]}
                    {role === currentRole ? <span className="ml-2 text-xs font-normal text-primary">Your role</span> : null}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">{ROLE_DESCRIPTIONS[role]}</p>
                </div>
              ))}
            </div>
            <Table className="border-t">
              <TableHeader className="bg-muted/40">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="sticky left-0 z-10 min-w-56 bg-muted pl-4 sm:pl-6">Permission</TableHead>
                  {ORG_ROLES.map((role) => (
                    <TableHead key={role} className={cn('text-center', role === currentRole && 'text-primary')}>
                      {ROLE_LABELS[role]}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {PERMISSION_GROUPS.map((group) => (
                  <Fragment key={group.label}>
                    <TableRow className="bg-muted/20 hover:bg-muted/20">
                      <TableCell colSpan={ORG_ROLES.length + 1} className="pl-4 text-xs font-semibold tracking-wide text-muted-foreground uppercase sm:pl-6">
                        {group.label}
                      </TableCell>
                    </TableRow>
                    {group.permissions.map((permission) => (
                      <TableRow key={permission}>
                        <TableCell className="sticky left-0 z-10 bg-card pl-4 sm:pl-6">
                          <span className="block">{PERMISSION_LABELS[permission]}</span>
                          <span className="block font-mono text-[11px] text-muted-foreground">{permission}</span>
                        </TableCell>
                        {ORG_ROLES.map((role) => {
                          const allowed = ROLE_PERMISSIONS[role].has(permission);
                          return (
                            <TableCell key={role} className={cn('text-center', role === currentRole && 'bg-primary/5')}>
                              {allowed ? (
                                <Check className="mx-auto size-4 text-success" aria-label="Allowed" />
                              ) : (
                                <Minus className="mx-auto size-4 text-muted-foreground/40" aria-label="Not allowed" />
                              )}
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    ))}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          </div>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}
