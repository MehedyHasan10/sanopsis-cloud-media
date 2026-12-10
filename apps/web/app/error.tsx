'use client';

import { useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div role="alert" className="flex min-h-[60vh] flex-col items-center justify-center gap-3 px-6 text-center">
      <AlertTriangle className="size-8 text-destructive" aria-hidden />
      <h1 className="text-xl font-semibold">This page crashed</h1>
      <p className="max-w-md text-sm text-muted-foreground">{error.message || 'An unexpected error occurred while rendering this page.'}</p>
      {error.digest ? <p className="font-mono text-xs text-muted-foreground">Digest {error.digest}</p> : null}
      <Button variant="outline" onClick={reset}>
        Try again
      </Button>
    </div>
  );
}
