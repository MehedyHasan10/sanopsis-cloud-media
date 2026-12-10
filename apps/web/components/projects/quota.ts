/** Percentage of a quota in use (0 when the quota is unlimited / unknown). */
export function quotaPercent(used: number, quota: number): number {
  if (!quota || quota <= 0) return 0;
  return Math.min(100, (used / quota) * 100);
}

/** Progress indicator colour for a usage percentage (warning from 80 %, destructive from 95 %). */
export function quotaTone(percent: number): string | undefined {
  if (percent >= 95) return 'bg-destructive';
  if (percent >= 80) return 'bg-warning';
  return undefined;
}
