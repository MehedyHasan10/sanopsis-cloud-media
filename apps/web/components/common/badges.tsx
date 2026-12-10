import type { AssetAccess, AssetStatus, EnvironmentKind, JobStatus } from '@cloudmedia/shared';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

type Variant = 'default' | 'secondary' | 'destructive' | 'outline' | 'success' | 'warning' | 'info' | 'muted';

const JOB: Record<JobStatus, Variant> = {
  QUEUED: 'muted',
  ACTIVE: 'info',
  COMPLETED: 'success',
  FAILED: 'destructive',
  CANCELLED: 'secondary',
};

function titleCase(value: string): string {
  return value.charAt(0) + value.slice(1).toLowerCase();
}

export function JobStatusBadge({ status, className }: { status: JobStatus; className?: string }) {
  return (
    <Badge variant={JOB[status] ?? 'outline'} className={className}>
      {titleCase(status)}
    </Badge>
  );
}

const ASSET: Record<AssetStatus, Variant> = {
  UPLOADING: 'info',
  SCANNING: 'info',
  READY: 'success',
  QUARANTINED: 'destructive',
  FAILED: 'destructive',
};

export function AssetStatusBadge({ status, className }: { status: AssetStatus; className?: string }) {
  return (
    <Badge variant={ASSET[status] ?? 'outline'} className={className}>
      {titleCase(status)}
    </Badge>
  );
}

const ACCESS: Record<AssetAccess, Variant> = { PUBLIC: 'success', SIGNED: 'warning', PRIVATE: 'secondary' };

export function AccessBadge({ access, className }: { access: AssetAccess; className?: string }) {
  return (
    <Badge variant={ACCESS[access] ?? 'outline'} className={className}>
      {titleCase(access)}
    </Badge>
  );
}

export const ENVIRONMENT_LABELS: Record<EnvironmentKind, string> = {
  PRODUCTION: 'Production',
  STAGING: 'Staging',
  DEVELOPMENT: 'Development',
};

const ENV_CLASS: Record<EnvironmentKind, string> = {
  PRODUCTION: 'border-success/40 bg-success/10 text-success',
  STAGING: 'border-warning/40 bg-warning/10 text-warning',
  DEVELOPMENT: 'border-info/40 bg-info/10 text-info',
};

export function EnvironmentBadge({ environment, className, short }: { environment: EnvironmentKind; className?: string; short?: boolean }) {
  const label = ENVIRONMENT_LABELS[environment];
  return (
    <Badge variant="outline" className={cn(ENV_CLASS[environment], className)}>
      {short ? label.slice(0, 3).toUpperCase() : label}
    </Badge>
  );
}

/** HTTP status code badge (2xx success, 3xx info, 4xx warning, 5xx destructive). */
export function HttpStatusBadge({ status, className }: { status: number | null | undefined; className?: string }) {
  if (status === null || status === undefined) {
    return (
      <Badge variant="muted" className={className}>
        —
      </Badge>
    );
  }
  const variant: Variant = status >= 500 ? 'destructive' : status >= 400 ? 'warning' : status >= 300 ? 'info' : 'success';
  return (
    <Badge variant={variant} className={cn('font-mono', className)}>
      {status}
    </Badge>
  );
}
