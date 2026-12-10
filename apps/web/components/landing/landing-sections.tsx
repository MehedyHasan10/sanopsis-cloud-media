'use client';

import { useMemo, type ReactNode } from 'react';
import {
  ArrowRight,
  BarChart3,
  Boxes,
  Braces,
  CloudUpload,
  FileText,
  Film,
  ImageIcon,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  Wand2,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { CATEGORY_LABELS, DEFAULT_LIMITS, FORMATS, type AssetCategory } from '@cloudmedia/shared';
import { siteUrl } from '@/components/auth/site-links';
import { CodeTabs } from '@/components/docs/code-tabs';
import { buildDocsValues } from '@/components/docs/docs-values';
import { firstUploadSnippets } from '@/components/docs/snippets/quick-start';
import { effectReference, paramReference, TRANSFORM_EXAMPLES } from '@/components/docs/transform-reference';
import { COMPONENT } from '@/components/status/status-meta';
import type { SystemStatus } from '@/lib/api-contract-extensions';
import { useConfig } from '@/lib/config';
import { cn } from '@/lib/utils';

type Status = SystemStatus | undefined;

export function SectionHeading({ eyebrow, title, description, className }: { eyebrow: string; title: ReactNode; description?: ReactNode; className?: string }) {
  return (
    <div className={cn('mx-auto max-w-2xl text-center', className)}>
      <p className="text-sm font-semibold uppercase tracking-[0.18em] text-primary">{eyebrow}</p>
      <h2 className="mt-3 text-3xl font-semibold tracking-tight text-balance sm:text-4xl">{title}</h2>
      {description ? <p className="mt-4 text-base text-pretty text-muted-foreground sm:text-lg">{description}</p> : null}
    </div>
  );
}

/** Small live indicator for one component of /system/status. */
function LiveDot({ status, componentId }: { status: Status; componentId: string }) {
  const component = status?.components.find((c) => c.id === componentId);
  if (!component) return null;
  const meta = COMPONENT[component.status];
  const color = {
    success: 'bg-success',
    warning: 'bg-warning',
    destructive: 'bg-destructive',
    info: 'bg-info',
    muted: 'bg-muted-foreground',
  }[meta.tone];
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border bg-background/80 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
      <span className="relative flex size-2">
        {meta.tone === 'success' ? (
          <span className={cn('absolute inline-flex size-full animate-ping rounded-full opacity-60 motion-reduce:animate-none', color)} />
        ) : null}
        <span className={cn('relative inline-flex size-2 rounded-full', color)} />
      </span>
      {component.name}: {meta.label.toLowerCase()}
    </span>
  );
}

const PIPELINE: Array<{
  icon: LucideIcon;
  title: string;
  body: string;
  tags: string[];
  componentId: string;
}> = [
  {
    icon: CloudUpload,
    title: 'Upload',
    body: 'Dashboard, REST API, SDKs or short-lived browser tokens. Large files resume where they stopped.',
    tags: ['Resumable', 'Bulk', 'Presets'],
    componentId: 'api',
  },
  {
    icon: ScanSearch,
    title: 'Scan',
    body: 'Every file is checked by magic bytes and ClamAV before anyone can download it. Nothing is served until it is clean.',
    tags: ['ClamAV', 'Fail-closed', 'Quarantine'],
    componentId: 'scanner',
  },
  {
    icon: Wand2,
    title: 'Transform',
    body: 'Images, video, audio and PDFs are processed on demand or in background jobs, then cached.',
    tags: ['Sharp', 'FFmpeg', 'Poppler'],
    componentId: 'workers',
  },
  {
    icon: Zap,
    title: 'Deliver',
    body: 'A separate media origin serves permanent URLs with ETags, byte ranges, HLS and signed links.',
    tags: ['CDN-ready', 'HLS', 'Signed URLs'],
    componentId: 'delivery',
  },
];

export function PipelineSection({ status }: { status: Status }) {
  return (
    <section id="pipeline" className="scroll-mt-20 py-20 sm:py-28">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <SectionHeading
          eyebrow="How it works"
          title="From upload to every screen"
          description="One pipeline for every file. The dots show this server’s live status, read from its status endpoint."
        />
        <div className="relative mt-14">
          {/* Connector with a travelling pulse (desktop) */}
          <div
            aria-hidden
            className="absolute left-[12.5%] right-[12.5%] top-9 hidden h-px bg-gradient-to-r from-primary/10 via-primary/50 to-primary/10 lg:block"
          >
            <div className="absolute inset-0 animate-travel motion-reduce:hidden">
              <span className="absolute left-0 top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary shadow-[0_0_16px_4px] shadow-primary/60" />
            </div>
          </div>
          <ol className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {PIPELINE.map((step, i) => (
              <li key={step.title} className="relative flex flex-col items-center text-center">
                <div className="relative grid size-[4.5rem] place-items-center rounded-2xl border bg-card shadow-sm">
                  <step.icon className="size-7 text-primary" aria-hidden />
                  <span className="absolute -right-2 -top-2 grid size-6 place-items-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
                    {i + 1}
                  </span>
                </div>
                <h3 className="mt-5 text-lg font-semibold">{step.title}</h3>
                <p className="mt-2 max-w-xs text-sm text-muted-foreground">{step.body}</p>
                <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                  {step.tags.map((tag) => (
                    <span key={tag} className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                      {tag}
                    </span>
                  ))}
                </div>
                <div className="mt-3 min-h-6">
                  <LiveDot status={status} componentId={step.componentId} />
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

/** "Live on this server" badge driven by /system/status capabilities. */
function CapabilityBadge({ status, enabled, off = 'Optional' }: { status: Status; enabled: (s: SystemStatus) => boolean; off?: string }) {
  if (!status) return null;
  const on = enabled(status);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium',
        on ? 'border-success/30 bg-success/10 text-success' : 'border-border bg-muted text-muted-foreground',
      )}
    >
      <span className={cn('size-1.5 rounded-full', on ? 'bg-success' : 'bg-muted-foreground')} />
      {on ? 'Live on this server' : off}
    </span>
  );
}

function Tile({
  icon: Icon,
  title,
  body,
  badge,
  className,
  children,
}: {
  icon: LucideIcon;
  title: string;
  body: string;
  badge?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        'group relative flex flex-col overflow-hidden rounded-2xl border bg-card p-6 transition-all duration-300 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-xl hover:shadow-primary/5 motion-reduce:transition-none motion-reduce:hover:translate-y-0',
        className,
      )}
    >
      <div
        aria-hidden
        className="absolute -right-16 -top-16 size-40 rounded-full bg-primary/10 opacity-0 blur-2xl transition-opacity duration-500 group-hover:opacity-100"
      />
      <div className="flex items-start justify-between gap-3">
        <div className="grid size-10 place-items-center rounded-xl bg-accent text-accent-foreground">
          <Icon className="size-5" aria-hidden />
        </div>
        {badge}
      </div>
      <h3 className="mt-4 text-lg font-semibold">{title}</h3>
      <p className="mt-1.5 text-sm text-muted-foreground">{body}</p>
      {children}
    </div>
  );
}

function highlight(input: string): ReactNode[] {
  return input.split('/').flatMap((step, i) => [
    i > 0 ? (
      <span key={`s${i}`} className="text-muted-foreground">
        /
      </span>
    ) : null,
    ...step.split(',').flatMap((param, j) => {
      const [key, ...rest] = param.split('_');
      return [
        j > 0 ? (
          <span key={`c${i}-${j}`} className="text-muted-foreground">
            ,
          </span>
        ) : null,
        <span key={`p${i}-${j}`}>
          <span className="text-primary">{key}_</span>
          <span className="text-foreground">{rest.join('_')}</span>
        </span>,
      ];
    }),
  ]);
}

export function FeaturesSection({ status }: { status: Status }) {
  const paramCount = useMemo(() => paramReference().length, []);
  const effectCount = useMemo(() => effectReference().length, []);
  const examples = TRANSFORM_EXAMPLES.filter((e) => e.category === 'IMAGE').slice(0, 5);
  return (
    <section id="features" className="scroll-mt-20 border-y bg-muted/30 py-20 sm:py-28">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <SectionHeading
          eyebrow="Features"
          title={
            <>
              Everything between <span className="text-primary">the upload</span> and <span className="text-primary">the pixel</span>
            </>
          }
          description="Media library, processing, delivery, security and analytics in one platform that runs on your own servers."
        />
        <div className="mt-14 grid grid-cols-1 gap-4 md:grid-cols-6">
          <Tile
            icon={ImageIcon}
            title="Transformations in the URL"
            body={`Resize, crop, convert, watermark and add text by editing the URL: ${paramCount} parameters and ${effectCount} effects, chained in up to ${DEFAULT_LIMITS.maxSteps} steps.`}
            className="md:col-span-4 md:row-span-2"
          >
            <ul className="mt-5 space-y-2.5">
              {examples.map((example) => (
                <li key={example.title} className="rounded-xl border bg-background/70 p-3">
                  <p className="text-xs font-medium text-muted-foreground">{example.title}</p>
                  <p className="mt-1 overflow-x-auto font-mono text-[12px] leading-5 whitespace-nowrap scrollbar-thin">{highlight(example.input)}</p>
                </li>
              ))}
            </ul>
          </Tile>
          <Tile
            icon={Film}
            title="Video & audio"
            body="Adaptive HLS streaming, MP4/WebM transcoding, trims, poster frames and audio extraction."
            badge={<CapabilityBadge status={status} enabled={(s) => s.capabilities.videoProcessing} />}
            className="md:col-span-2"
          />
          <Tile
            icon={FileText}
            title="Documents"
            body="PDF page counts, thumbnails, page-to-image and compression. Office files convert to PDF when the converter is enabled."
            badge={<CapabilityBadge status={status} enabled={(s) => s.capabilities.documentProcessing} />}
            className="md:col-span-2"
          />
          <Tile
            icon={ShieldCheck}
            title="Secure by default"
            body="Private buckets, signed and expiring URLs, scoped API keys with IP allowlists, 2FA and seven roles."
            badge={<CapabilityBadge status={status} enabled={(s) => s.capabilities.malwareScanning} off="Scanner off" />}
            className="md:col-span-2"
          />
          <Tile
            icon={Sparkles}
            title="AI tools"
            body="Auto-tagging, captions, OCR, moderation and background removal with a self-hosted model service."
            badge={<CapabilityBadge status={status} enabled={(s) => s.capabilities.ai} />}
            className="md:col-span-2"
          />
          <Tile
            icon={BarChart3}
            title="Analytics"
            body="Bandwidth, requests, top assets, cache hit ratio and processing time. Export CSV, Excel or PDF."
            className="md:col-span-2"
          />
          <Tile
            icon={Boxes}
            title="Organizations & projects"
            body="Separate teams and projects, with development, staging and production environments."
            className="md:col-span-3"
          />
          <Tile
            icon={Braces}
            title="Built for developers"
            body="REST API with OpenAPI docs, webhooks with signatures, and SDKs checked against one shared set of test vectors."
            className="md:col-span-3"
          >
            <div className="mt-4 flex flex-wrap gap-1.5">
              {SDKS.map((sdk) => (
                <span key={sdk} className="rounded-md border bg-background px-2 py-0.5 text-xs font-medium">
                  {sdk}
                </span>
              ))}
            </div>
          </Tile>
        </div>
      </div>
    </section>
  );
}

const SDKS = ['JavaScript', 'TypeScript', 'React', 'Next.js', 'Python', 'Django', 'PHP', 'Dart', 'Flutter'];

const CATEGORY_DOT: Record<AssetCategory, string> = {
  IMAGE: 'bg-chart-1',
  VIDEO: 'bg-chart-4',
  AUDIO: 'bg-chart-3',
  DOCUMENT: 'bg-chart-2',
  ARCHIVE: 'bg-chart-5',
};

function FormatRow({ items, reverse }: { items: Array<{ ext: string; category: AssetCategory }>; reverse?: boolean }) {
  const chip = (item: { ext: string; category: AssetCategory }, key: string, hidden?: boolean) => (
    <span
      key={key}
      aria-hidden={hidden || undefined}
      className={cn(
        'inline-flex shrink-0 items-center gap-2 rounded-full border bg-card px-3.5 py-1.5 font-mono text-sm shadow-xs',
        hidden && 'motion-reduce:hidden',
      )}
    >
      <span className={cn('size-2 rounded-full', CATEGORY_DOT[item.category])} />.{item.ext}
    </span>
  );
  return (
    <div className="overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_8%,black_92%,transparent)] motion-reduce:[mask-image:none]">
      <div
        className={cn(
          'flex w-max gap-3 motion-reduce:w-full motion-reduce:flex-wrap motion-reduce:justify-center',
          reverse ? 'animate-marquee-reverse' : 'animate-marquee',
          'motion-reduce:animate-none',
        )}
      >
        {items.map((item) => chip(item, item.ext))}
        {items.map((item) => chip(item, `${item.ext}-copy`, true))}
      </div>
    </div>
  );
}

export function FormatsSection() {
  const { rows, extensionCount, categories } = useMemo(() => {
    const all = FORMATS.flatMap((f) => f.extensions.map((ext) => ({ ext, category: f.category })));
    const unique = [...new Map(all.map((item) => [item.ext, item])).values()];
    const half = Math.ceil(unique.length / 2);
    return {
      rows: [unique.slice(0, half), unique.slice(half)],
      extensionCount: unique.length,
      categories: [...new Set(FORMATS.map((f) => f.category))],
    };
  }, []);
  return (
    <section id="formats" className="scroll-mt-20 py-20 sm:py-28">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <SectionHeading
          eyebrow="Every format"
          title={`${extensionCount} file types, recognised by their bytes`}
          description="Files are identified by their content, not just their extension. Anything else can still be stored and delivered as a raw file."
        />
        <div className="mt-6 flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm text-muted-foreground">
          {categories.map((category) => (
            <span key={category} className="inline-flex items-center gap-2">
              <span className={cn('size-2.5 rounded-full', CATEGORY_DOT[category])} />
              {CATEGORY_LABELS[category]}
            </span>
          ))}
        </div>
      </div>
      <div className="mt-10 space-y-3">
        <FormatRow items={rows[0]!} />
        <FormatRow items={rows[1]!} reverse />
      </div>
    </section>
  );
}

export function DevelopersSection() {
  const config = useConfig();
  const values = useMemo(() => buildDocsValues(config, { project: null, inApp: false }), [config]);
  const snippets = useMemo(() => firstUploadSnippets(values).filter((s) => s.lang !== 'javascript'), [values]);
  return (
    <section id="developers" className="scroll-mt-20 border-t bg-muted/30 py-20 sm:py-28">
      <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-12 px-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.18em] text-primary">Developers</p>
          <h2 className="mt-3 text-3xl font-semibold tracking-tight text-balance sm:text-4xl">Your first upload takes a few lines</h2>
          <p className="mt-4 text-base text-muted-foreground sm:text-lg">
            Create an API key for a project, upload with plain HTTP or an SDK, and use the returned URL anywhere. The API secret stays on your server. Browsers
            and mobile apps upload with short-lived tokens.
          </p>
          <ul className="mt-6 space-y-2.5 text-sm">
            {[
              'Permanent public URLs, or signed URLs that expire',
              'Webhooks for uploads, processing and deletions',
              'Interactive API reference generated from the server',
            ].map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" />
                {item}
              </li>
            ))}
          </ul>
          <div className="mt-8 flex flex-wrap gap-3">
            <a
              href={siteUrl(config, 'docs')}
              className="inline-flex h-10 items-center gap-2 rounded-md bg-foreground px-5 text-sm font-medium text-background transition-opacity hover:opacity-90"
            >
              Read the docs <ArrowRight className="size-4" aria-hidden />
            </a>
            {config.apiUrl ? (
              <a
                href={`${config.apiUrl.replace(/\/+$/, '')}/api/docs`}
                className="inline-flex h-10 items-center gap-2 rounded-md border bg-background px-5 text-sm font-medium transition-colors hover:bg-accent"
              >
                API reference
              </a>
            ) : null}
          </div>
        </div>
        <div className="min-w-0 rounded-2xl border bg-card p-2 shadow-xl shadow-primary/5">
          <CodeTabs snippets={snippets} />
        </div>
      </div>
    </section>
  );
}
