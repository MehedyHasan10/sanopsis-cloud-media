import { Skeleton } from '@/components/ui/skeleton';

/** Suspense fallback for the library pages (server-renderable, no hooks). */
export function MediaLibraryFallback() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading media library">
      <div className="space-y-2">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <Skeleton className="h-9 w-full max-w-md" />
      <div className="flex gap-6">
        <Skeleton className="hidden h-96 w-60 shrink-0 lg:block" />
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: 10 }, (_, i) => (
            <Skeleton key={i} className="aspect-square w-full" />
          ))}
        </div>
      </div>
    </div>
  );
}
