'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, CircleCheck, CircleMinus, Gauge, LayoutDashboard, RefreshCw, Wrench } from 'lucide-react';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PublicSiteHeader } from '@/components/docs/site-header';
import { siteUrl } from '@/components/auth/site-links';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import type { HealthReport, SystemStatus } from '@/lib/api-contract-extensions';
import { api, ApiRequestError } from '@/lib/api/client';
import { useConfig } from '@/lib/config';
import { errorMessage, errorRequestId } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { cn, formatDateTime, formatMs, formatRelative } from '@/lib/utils';
import {
  AI_OPERATION_LABELS,
  CAPABILITY_LABELS,
  CHECK,
  COMPONENT,
  OVERALL,
  StatusPill,
  TONE_SURFACE,
  TONE_TEXT,
  checkLabel,
  formatUptime,
  type OverallStatus,
} from './status-meta';

const REFRESH_MS = 30_000;

// CONTRACT-EXTENSION: GET /health — besides `HealthReport` the server returns `maintenance` (only
// while maintenance mode is on) and a per-check `error` string, and it answers HTTP 503 with the same
// body when a critical dependency is down (so the body is parsed regardless of the status code).
interface HealthResponse extends HealthReport {
  maintenance?: { enabled: boolean; message: string | null };
  checks: Record<string, HealthReport['checks'][string] & { error?: string | null }>;
}

function isHealthBody(value: unknown): value is HealthResponse {
  return !!value && typeof value === 'object' && 'status' in value && 'checks' in value && typeof (value as { checks: unknown }).checks === 'object';
}

async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const res = await api.raw('GET', '/health', { auth: false, signal });
  const text = await res.text().catch(() => '');
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (isHealthBody(body)) return body;
  const payload = (body && typeof body === 'object' ? body : {}) as { message?: unknown; error?: unknown; requestId?: unknown };
  throw new ApiRequestError({
    status: res.status,
    error: typeof payload.error === 'string' ? payload.error : res.statusText,
    message: typeof payload.message === 'string' ? payload.message : `Health check failed with HTTP ${res.status}`,
    requestId: typeof payload.requestId === 'string' ? payload.requestId : (res.headers.get('x-request-id') ?? undefined),
  });
}

function overallFromHealth(health: HealthResponse): OverallStatus {
  if (health.maintenance?.enabled) return 'maintenance';
  if (health.status === 'ok') return 'operational';
  if (health.status === 'degraded') return 'degraded';
  return 'major_outage';
}

/** Re-renders periodically so relative timestamps ("2 minutes ago") stay current. */
function useTick(ms: number) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((n) => n + 1), ms);
    return () => window.clearInterval(id);
  }, [ms]);
}

function Section({ title, description, children, action }: { title: string; description?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold tracking-tight">{title}</h2>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function Row({ name, description, message, messageTone, latencyMs, pill }: { name: string; description?: string | null; message?: string | null; messageTone?: 'warning' | 'muted'; latencyMs?: number | null; pill: ReactNode }) {
  return (
    <li className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:gap-4">
      <div className="min-w-0 flex-1">
        <p className="font-medium">{name}</p>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        {message ? <p className={cn('mt-1 text-sm', messageTone === 'warning' ? 'text-warning' : 'text-muted-foreground')}>{message}</p> : null}
      </div>
      <div className="flex items-center gap-3 sm:justify-end">
        {latencyMs !== null && latencyMs !== undefined ? (
          <span className="text-xs tabular-nums text-muted-foreground" title="Latency of the last check">
            {formatMs(latencyMs)}
          </span>
        ) : null}
        {pill}
      </div>
    </li>
  );
}

function ListSkeleton({ rows }: { rows: number }) {
  return (
    <ul className="divide-y rounded-xl border bg-card" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center gap-4 px-4 py-4">
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-3 w-56 max-w-full" />
          </div>
          <Skeleton className="h-5 w-24 rounded-full" />
        </li>
      ))}
    </ul>
  );
}

export function StatusView() {
  const config = useConfig();
  useTick(15_000);

  const statusQuery = useQuery({
    queryKey: qk.system.status,
    queryFn: ({ signal }) => api.get<SystemStatus>('/system/status', { auth: false, signal }),
    refetchInterval: REFRESH_MS,
  });
  const healthQuery = useQuery({
    queryKey: [...qk.system.health, 'public'],
    queryFn: ({ signal }) => fetchHealth(signal),
    refetchInterval: REFRESH_MS,
  });

  const status = statusQuery.data;
  const health = healthQuery.data;
  const overall: OverallStatus | null = status?.status ?? (health ? overallFromHealth(health) : null);
  const derived = !status && !!health;
  const maintenance = status?.maintenance.enabled ? status.maintenance : health?.maintenance?.enabled ? health.maintenance : null;
  const version = status?.version ?? health?.version ?? null;
  const lastUpdated = status?.updatedAt ?? (healthQuery.dataUpdatedAt ? healthQuery.dataUpdatedAt : null);
  const refreshing = statusQuery.isFetching || healthQuery.isFetching;
  const bothFailed = statusQuery.isError && healthQuery.isError && !status && !health;
  const loading = (statusQuery.isPending || healthQuery.isPending) && !status && !health;

  const refresh = () => {
    void statusQuery.refetch();
    void healthQuery.refetch();
  };

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <PublicSiteHeader
        section="Status"
        homeHref={siteUrl(config, 'status')}
        links={[
          { label: 'Docs', href: siteUrl(config, 'docs'), icon: <BookOpen className="size-4" aria-hidden /> },
          { label: 'Dashboard', href: siteUrl(config, 'dashboard'), icon: <LayoutDashboard className="size-4" aria-hidden /> },
        ]}
      />

      <main className="mx-auto w-full max-w-3xl flex-1 space-y-8 px-4 py-8 sm:px-6 sm:py-12">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">System status</h1>
            <p className="text-sm text-muted-foreground">Live health of the {config.appName} API, delivery network and processing services.</p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={refresh} disabled={refreshing} aria-busy={refreshing || undefined} className="self-start sm:self-auto">
            <RefreshCw className={cn(refreshing && 'animate-spin')} aria-hidden />
            Refresh
          </Button>
        </div>

        {bothFailed ? (
          <div className="space-y-3">
            <ErrorState title="Status unavailable" error={healthQuery.error} onRetry={refresh} />
            {statusQuery.error && errorMessage(statusQuery.error) !== errorMessage(healthQuery.error) ? (
              <p className="text-center text-xs text-muted-foreground">
                Component status: {errorMessage(statusQuery.error)}
                {errorRequestId(statusQuery.error) ? <span className="font-mono"> · Request ID {errorRequestId(statusQuery.error)}</span> : null}
              </p>
            ) : null}
          </div>
        ) : (
          <>
            {loading || !overall ? (
              <Skeleton className="h-[104px] w-full rounded-xl" />
            ) : (
              <OverallBanner status={overall} derived={derived} />
            )}

            {maintenance ? (
              <Alert variant="info">
                <Wrench aria-hidden />
                <AlertTitle>Maintenance in progress</AlertTitle>
                <AlertDescription>
                  <p>{maintenance.message || 'Some features may be temporarily unavailable while we perform maintenance.'}</p>
                </AlertDescription>
              </Alert>
            ) : null}

            <Section title="Components" description="Each service that makes up the platform.">
              {statusQuery.isPending ? (
                <ListSkeleton rows={5} />
              ) : statusQuery.isError ? (
                <ErrorState compact title="Component status is unavailable" error={statusQuery.error} onRetry={() => void statusQuery.refetch()} />
              ) : status && status.components.length === 0 ? (
                <EmptyState icon={Gauge} title="No components reported" description="The status service did not report any components." />
              ) : status ? (
                <ul className="divide-y rounded-xl border bg-card">
                  {status.components.map((component) => {
                    const meta = COMPONENT[component.status] ?? COMPONENT.degraded;
                    return (
                      <Row
                        key={component.id}
                        name={component.name}
                        description={component.description}
                        message={component.message}
                        messageTone={component.status === 'operational' || component.status === 'disabled' ? 'muted' : 'warning'}
                        latencyMs={component.latencyMs}
                        pill={<StatusPill label={meta.label} tone={meta.tone} />}
                      />
                    );
                  })}
                </ul>
              ) : null}
            </Section>

            <Section title="Core checks" description="Dependencies probed by the API health endpoint.">
              {healthQuery.isPending ? (
                <ListSkeleton rows={4} />
              ) : healthQuery.isError ? (
                <ErrorState compact title="Health checks are unavailable" error={healthQuery.error} onRetry={() => void healthQuery.refetch()} />
              ) : health ? (
                Object.keys(health.checks).length === 0 ? (
                  <EmptyState icon={Gauge} title="No checks reported" />
                ) : (
                  <ul className="divide-y rounded-xl border bg-card">
                    {Object.entries(health.checks).map(([key, check]) => {
                      const meta = CHECK[check.status] ?? CHECK.down;
                      const label = checkLabel(key);
                      const detail = check.status === 'down' ? (check.error ?? check.message ?? null) : (check.message ?? null);
                      return (
                        <Row
                          key={key}
                          name={label.name}
                          description={label.description}
                          message={detail}
                          messageTone={check.status === 'down' ? 'warning' : 'muted'}
                          latencyMs={check.status === 'disabled' ? null : (check.latencyMs ?? null)}
                          pill={<StatusPill label={meta.label} tone={meta.tone} />}
                        />
                      );
                    })}
                  </ul>
                )
              ) : null}
            </Section>

            <Section title="Capabilities" description="Features currently available on this deployment.">
              {statusQuery.isPending ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  {Array.from({ length: 6 }, (_, i) => (
                    <Skeleton key={i} className="h-[68px] rounded-xl" />
                  ))}
                </div>
              ) : status ? (
                <Capabilities capabilities={status.capabilities} />
              ) : (
                <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
                  Capabilities are published by the component status service, which is not responding right now.
                </p>
              )}
            </Section>
          </>
        )}

        <footer className="flex flex-col gap-1 border-t pt-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p>
            {lastUpdated ? (
              <>
                Last updated <time dateTime={new Date(lastUpdated).toISOString()} title={formatDateTime(lastUpdated)}>{formatRelative(lastUpdated)}</time>
                {' · '}
              </>
            ) : null}
            Refreshes automatically every {REFRESH_MS / 1000} s
          </p>
          <p className="tabular-nums">
            {version ? <>Version {version}</> : null}
            {version && health ? ' · ' : null}
            {health ? <>API uptime {formatUptime(health.uptimeSeconds)}</> : null}
          </p>
        </footer>
      </main>
    </div>
  );
}

function OverallBanner({ status, derived }: { status: OverallStatus; derived: boolean }) {
  const meta = OVERALL[status] ?? OVERALL.degraded;
  const Icon = meta.icon;
  return (
    <section aria-live="polite" className={cn('flex items-start gap-4 rounded-xl border p-5 sm:p-6', TONE_SURFACE[meta.tone])}>
      <div className={cn('flex size-11 shrink-0 items-center justify-center rounded-full bg-background/80 shadow-xs', TONE_TEXT[meta.tone])}>
        <Icon className="size-6" aria-hidden />
      </div>
      <div className="min-w-0 space-y-1">
        <h2 className="text-lg font-semibold tracking-tight">{meta.label}</h2>
        <p className="text-sm text-muted-foreground">{meta.description}</p>
        {derived ? <p className="text-xs text-muted-foreground">Based on the core health checks — detailed component status is not available.</p> : null}
      </div>
    </section>
  );
}

function Capabilities({ capabilities }: { capabilities: SystemStatus['capabilities'] }) {
  const entries = Object.entries(CAPABILITY_LABELS) as Array<[keyof typeof CAPABILITY_LABELS, (typeof CAPABILITY_LABELS)[keyof typeof CAPABILITY_LABELS]]>;
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {entries.map(([key, label]) => {
        const available = capabilities[key] === true;
        const Icon = available ? CircleCheck : CircleMinus;
        return (
          <li key={key} className={cn('flex items-start gap-3 rounded-xl border bg-card p-4', !available && 'bg-muted/40')}>
            <Icon className={cn('mt-0.5 size-5 shrink-0', available ? 'text-success' : 'text-muted-foreground')} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {label.name}
                <span className="sr-only">{available ? '(available)' : '(unavailable)'}</span>
                {!available ? (
                  <Badge variant="muted" className="font-normal">
                    Unavailable
                  </Badge>
                ) : null}
              </p>
              <p className="text-sm text-muted-foreground">{label.description}</p>
              {key === 'ai' && available && capabilities.aiOperations.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {capabilities.aiOperations.map((op) => (
                    <Badge key={op} variant="outline" className="font-normal">
                      {AI_OPERATION_LABELS[op] ?? op}
                    </Badge>
                  ))}
                </div>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
