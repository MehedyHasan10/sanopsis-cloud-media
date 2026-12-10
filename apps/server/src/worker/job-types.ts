import type { Job } from 'bullmq';

export interface JobContext {
  job: Job;
  /** ProcessingJob id when the job is tracked (user-visible). */
  trackingId?: string;
  /** Reports 0-100 progress (persisted, throttled). */
  progress(percent: number): Promise<void>;
  /** Aborted when the job is cancelled from the dashboard/admin. */
  signal: AbortSignal;
}

export type JobHandler = (data: Record<string, unknown>, ctx: JobContext) => Promise<Record<string, unknown> | void>;

/** Errors that must not be retried (bad input, missing asset). */
export class PermanentJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentJobError';
  }
}
