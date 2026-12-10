'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, ImageOff, ImagePlus, RotateCcw, SlidersHorizontal, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { buildDeliveryUrl, serializeTransformation, type AssetDto, type NamedTransformationDto, type ProjectDto } from '@cloudmedia/shared';
import { AccessBadge, AssetStatusBadge } from '@/components/common/badges';
import { AssetThumb } from '@/components/common/asset-thumb';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { RequireProject } from '@/components/common/require-project';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { api } from '@/lib/api/client';
import type { SignedUrlResult, TransformResult } from '@/lib/api-contract-extensions';
import { useConfig } from '@/lib/config';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatBytes, storageGet, storageSet } from '@/lib/utils';
import { ImageAssetPicker } from './image-asset-picker';
import { PresetsPanel } from './presets-panel';
import { StudioControls } from './studio-controls';
import {
  initialStudioState,
  loadTransformation,
  stateToSteps,
  validateTransformation,
  type StudioState,
} from './studio-state';
import { TransformPreview } from './transform-preview';
import { TransformationPanel, type LoadNotes } from './transformation-panel';

const LIVE_KEY = 'cloudmedia.studio.live';

export function StudioView() {
  return (
    <>
      <PageHeader
        title="Transformation Studio"
        description="Resize, crop, adjust and watermark images visually, compare the result and copy the delivery URL."
      />
      <RequireProject permission="transform">{({ projectId, project }) => <Studio key={projectId} projectId={projectId} project={project} />}</RequireProject>
    </>
  );
}

/** Keeps watermark display info (file name, thumbnail) when a string re-selects the same public id. */
function keepWatermarkInfo(next: StudioState, prev: StudioState): StudioState {
  if (next.watermark && prev.watermark && next.watermark.publicId === prev.watermark.publicId) {
    return { ...next, watermark: { ...next.watermark, filename: prev.watermark.filename, thumbnailUrl: prev.watermark.thumbnailUrl } };
  }
  return next;
}

/**
 * `deliveryBaseUrl` already contains the cloud-name segment (or is the verified custom-domain
 * origin, which omits it), so `cloudName` is only passed for the MEDIA_URL fallback.
 */
function deliveryBase(project: ProjectDto, mediaUrl: string): { baseUrl: string; cloudName?: string } {
  if (project.deliveryBaseUrl) return { baseUrl: project.deliveryBaseUrl };
  return { baseUrl: mediaUrl, cloudName: project.cloudName };
}

function Studio({ projectId, project }: { projectId: string; project: ProjectDto }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const assetId = searchParams.get('asset');
  const queryClient = useQueryClient();
  const { mediaUrl } = useConfig();

  const [pickerOpen, setPickerOpen] = useState(false);
  const [state, setState] = useState<StudioState>(initialStudioState);
  const [notes, setNotes] = useState<LoadNotes | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [live, setLive] = useState(() => storageGet(LIVE_KEY) !== '0');
  const [manualTarget, setManualTarget] = useState<string | null>(null);

  // Source asset ---------------------------------------------------------------------------------
  const assetQuery = useQuery({
    queryKey: qk.assets.detail(assetId ?? ''),
    queryFn: ({ signal }) => api.get<AssetDto>(`/assets/${assetId}`, { projectId, signal }),
    enabled: !!assetId,
  });
  const asset = assetQuery.data?.category === 'IMAGE' ? assetQuery.data : null;

  const signedOriginal = useQuery({
    queryKey: qk.assets.sub(asset?.id ?? '', 'signed-url', 'original'),
    queryFn: () => api.post<SignedUrlResult>(`/assets/${asset!.id}/signed-url`, { expiresIn: 3600 }, { projectId }),
    enabled: !!asset && !asset.url,
    staleTime: 50 * 60_000,
    retry: false,
  });
  const originalSrc = asset ? (asset.url ?? signedOriginal.data?.url ?? asset.thumbnailUrl) : null;

  const selectAsset = (picked: AssetDto) => {
    queryClient.setQueryData(qk.assets.detail(picked.id), picked);
    setManualTarget(null);
    const params = new URLSearchParams(searchParams.toString());
    params.set('asset', picked.id);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  // Transformation -------------------------------------------------------------------------------
  const steps = useMemo(() => stateToSteps(state), [state]);
  const transformation = useMemo(() => serializeTransformation(steps), [steps]);
  const validation = useMemo(() => validateTransformation(transformation), [transformation]);
  const debounced = useDebouncedValue(transformation, 600);
  const liveTarget = validation.ok && transformation !== '' && debounced === transformation ? transformation : null;
  const target = asset ? (live ? liveTarget : manualTarget) : null;

  const transformQuery = useQuery({
    queryKey: qk.assets.sub(asset?.id ?? '', 'transform', target),
    queryFn: async ({ signal }) => {
      try {
        return await api.post<TransformResult>(`/assets/${asset!.id}/transform`, { transformation: target }, { projectId, signal });
      } catch (err) {
        toastError(err);
        throw err;
      }
    },
    enabled: !!asset && !!target,
    placeholderData: (previous, previousQuery) => (previousQuery && previousQuery.queryKey[1] === asset?.id ? previous : undefined),
    staleTime: 10 * 60_000,
    retry: false,
  });
  const result = transformation !== '' ? (transformQuery.data ?? null) : null;
  const resultOutdated = transformQuery.isPlaceholderData || target !== transformation;
  // Live mode waiting for the debounce counts as rendering (avoids flashing "out of date").
  const livePending = live && !!asset && validation.ok && transformation !== '' && debounced !== transformation;
  const isRendering = transformQuery.isFetching || livePending;

  const deliveryUrl = useMemo(() => {
    if (!asset) return '';
    const extension = state.format && state.format !== 'auto' ? state.format : asset.format;
    return buildDeliveryUrl({
      ...deliveryBase(project, mediaUrl),
      category: 'IMAGE',
      publicId: asset.publicId,
      extension,
      transformation: validation.ok ? transformation : undefined,
    });
  }, [asset, project, mediaUrl, state.format, transformation, validation.ok]);

  // Actions --------------------------------------------------------------------------------------
  const update = (patch: Partial<StudioState>) => {
    setState((prev) => ({ ...prev, ...patch }));
    setNotes(null);
    setDraft(null);
    setDraftError(null);
  };

  const reset = () => {
    setState(initialStudioState());
    setNotes(null);
    setDraft(null);
    setDraftError(null);
    setManualTarget(null);
  };

  const onDraftChange = (value: string) => {
    setDraft(value);
    const loaded = loadTransformation(value);
    if (!loaded.ok) {
      setDraftError(loaded.message);
      return;
    }
    setDraftError(null);
    setState((prev) => keepWatermarkInfo(loaded.state, prev));
    setNotes(loaded.ignored.length || loaded.normalized ? { source: 'the string', ignored: loaded.ignored, normalized: loaded.normalized } : null);
  };

  const loadPreset = (preset: NamedTransformationDto) => {
    const loaded = loadTransformation(preset.transformation);
    if (!loaded.ok) {
      toast.error(`Preset t_${preset.name} could not be loaded`, { description: loaded.message });
      return;
    }
    setState((prev) => keepWatermarkInfo(loaded.state, prev));
    setDraft(null);
    setDraftError(null);
    setNotes(
      loaded.ignored.length || loaded.normalized
        ? { source: `preset t_${preset.name}`, ignored: loaded.ignored, normalized: loaded.normalized }
        : null,
    );
    toast.success(`Loaded preset t_${preset.name} into the controls`);
  };

  const setLiveMode = (on: boolean) => {
    setLive(on);
    storageSet(LIVE_KEY, on ? '1' : '0');
    if (!on && liveTarget) setManualTarget(liveTarget);
  };

  const apply = () => {
    if (!validation.ok || !transformation) return;
    if (manualTarget === transformation) void transformQuery.refetch();
    else setManualTarget(transformation);
  };

  // Render ---------------------------------------------------------------------------------------
  const picker = <ImageAssetPicker open={pickerOpen} onOpenChange={setPickerOpen} projectId={projectId} onSelect={selectAsset} title="Choose an image to transform" />;

  if (!assetId) {
    return (
      <>
        <EmptyState
          icon={Wand2}
          title="Choose an image to start"
          description="Pick a ready image from this project. Your adjustments generate a canonical transformation string and delivery URL you can copy or save as a preset."
          action={
            <Button onClick={() => setPickerOpen(true)}>
              <ImagePlus /> Choose image
            </Button>
          }
        />
        {picker}
      </>
    );
  }

  if (assetQuery.isPending) {
    return (
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-6">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-[420px] w-full" />
        </div>
        <Skeleton className="h-[520px] w-full" />
      </div>
    );
  }

  if (assetQuery.isError) {
    return (
      <>
        <ErrorState error={assetQuery.error} title="The image could not be loaded" onRetry={() => void assetQuery.refetch()} />
        <div className="mt-4 flex justify-center">
          <Button variant="outline" onClick={() => setPickerOpen(true)}>
            <ImagePlus /> Choose another image
          </Button>
        </div>
        {picker}
      </>
    );
  }

  if (!asset) {
    return (
      <>
        <EmptyState
          icon={ImageOff}
          title="Only images can be transformed here"
          description={`“${assetQuery.data?.filename ?? 'This asset'}” is a ${assetQuery.data?.category.toLowerCase() ?? 'non-image'} asset. Choose an image instead.`}
          action={
            <Button onClick={() => setPickerOpen(true)}>
              <ImagePlus /> Choose image
            </Button>
          }
        />
        {picker}
      </>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="min-w-0 space-y-6">
        <SourceCard asset={asset} onChange={() => setPickerOpen(true)} />
        <TransformPreview
          key={asset.id}
          asset={asset}
          originalSrc={originalSrc}
          hasTransformation={transformation !== ''}
          result={result}
          isRendering={isRendering}
          isOutdated={resultOutdated}
          error={transformQuery.isError && !transformQuery.isPlaceholderData ? transformQuery.error : null}
          onRetry={() => void transformQuery.refetch()}
          live={live}
          onLiveChange={setLiveMode}
          onApply={apply}
          canApply={validation.ok && transformation !== ''}
        />
        <TransformationPanel
          key={`panel-${asset.id}`}
          asset={asset}
          project={project}
          transformation={transformation}
          validationError={validation.ok ? null : validation.message}
          stepCount={steps.length}
          draft={draft}
          draftError={draftError}
          notes={notes}
          onDraftChange={onDraftChange}
          onDraftCommit={() => {
            if (!draftError) setDraft(null);
          }}
          onDraftCancel={() => {
            setDraft(null);
            setDraftError(null);
          }}
          deliveryUrl={deliveryUrl}
        />
      </div>

      <div className="min-w-0 space-y-6">
        <Card className="gap-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <SlidersHorizontal className="size-4 text-muted-foreground" aria-hidden />
              Adjustments
            </CardTitle>
            <CardDescription>Every control maps to a URL parameter.</CardDescription>
            <CardAction>
              <Button size="sm" variant="ghost" onClick={reset} disabled={transformation === '' && !notes && draft === null}>
                <RotateCcw /> Reset
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            <StudioControls state={state} onChange={update} onClearNamed={() => update({ named: null })} projectId={projectId} asset={asset} />
          </CardContent>
        </Card>
        <PresetsPanel
          projectId={projectId}
          transformation={transformation}
          transformationValid={validation.ok}
          onLoad={loadPreset}
          onUseNamed={(name) => {
            update({ named: name });
            toast.success(`The transformation now starts with t_${name}`);
          }}
        />
      </div>
      {picker}
    </div>
  );
}

function SourceCard({ asset, onChange }: { asset: AssetDto; onChange: () => void }) {
  return (
    <Card className="gap-0 py-4">
      <CardContent className="flex flex-col gap-4 px-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-4">
          <AssetThumb asset={asset} className="size-16 shrink-0 rounded-md border" fit="contain" />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="truncate font-medium" title={asset.filename}>
                {asset.filename}
              </p>
              <AccessBadge access={asset.access} />
              {asset.status !== 'READY' ? <AssetStatusBadge status={asset.status} /> : null}
            </div>
            <p className="truncate font-mono text-xs text-muted-foreground" title={asset.publicId}>
              {asset.publicId}
            </p>
            <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
              <div className="flex gap-1">
                <dt>Dimensions</dt>
                <dd className="font-medium text-foreground">{asset.width && asset.height ? `${asset.width}×${asset.height}` : '—'}</dd>
              </div>
              <div className="flex gap-1">
                <dt>Size</dt>
                <dd className="font-medium text-foreground">{formatBytes(asset.size)}</dd>
              </div>
              <div className="flex gap-1">
                <dt>Format</dt>
                <dd className="font-medium text-foreground uppercase">{asset.format}</dd>
              </div>
            </dl>
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={onChange}>
            <ImagePlus /> Change image
          </Button>
          <Button variant="ghost" size="sm" asChild>
            <Link href={`/media/${asset.id}`}>
              <ExternalLink /> Details
            </Link>
          </Button>
        </div>
      </CardContent>
      {asset.status !== 'READY' ? (
        <div className="px-4 pt-4">
          <Alert variant="warning">
            <ImageOff />
            <AlertTitle>This image is not ready</AlertTitle>
            <AlertDescription>Transformations are only rendered for assets that finished processing.</AlertDescription>
          </Alert>
        </div>
      ) : null}
    </Card>
  );
}
