'use client';

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, CircleAlert, CircleCheck } from 'lucide-react';
import { canonicalTransformation } from '@cloudmedia/shared';
import { useConfig } from '@/lib/config';
import { cn } from '@/lib/utils';

/**
 * Hero demo: toggle options and watch the delivery URL change. The transformation string is
 * validated with the same parser the delivery service uses; the preview itself is drawn in the
 * browser (CSS on an SVG scene), which the caption states plainly.
 */

const SOURCE = { width: 1600, height: 1200 };

const SIZES = [
  { id: 'original', label: 'Original', width: null, scale: 1 },
  { id: 'w800', label: '800 px', width: 800, scale: 0.8 },
  { id: 'w400', label: '400 px', width: 400, scale: 0.56 },
] as const;

const SHAPES = [
  {
    id: 'source',
    label: '4:3',
    ratio: null as string | null,
    value: SOURCE.width / SOURCE.height,
  },
  { id: 'square', label: '1:1', ratio: '1:1', value: 1 },
  { id: 'wide', label: '16:9', ratio: '16:9', value: 16 / 9 },
] as const;

const EFFECTS = [
  {
    id: 'grayscale',
    label: 'Grayscale',
    param: 'e_grayscale',
    css: 'grayscale(1)',
  },
  { id: 'sepia', label: 'Sepia', param: 'e_sepia:80', css: 'sepia(0.8)' },
  { id: 'blur', label: 'Blur', param: 'e_blur:200', css: 'blur(4px)' },
] as const;

const FORMAT_OPTIONS = [
  {
    id: 'auto',
    label: 'Auto',
    description: 'AVIF, WebP or JPEG, negotiated per browser',
  },
  { id: 'webp', label: 'WebP', description: 'WebP' },
  { id: 'avif', label: 'AVIF', description: 'AVIF' },
  { id: 'png', label: 'PNG', description: 'PNG' },
] as const;

type SizeId = (typeof SIZES)[number]['id'];
type ShapeId = (typeof SHAPES)[number]['id'];
type EffectId = (typeof EFFECTS)[number]['id'];
type FormatId = (typeof FORMAT_OPTIONS)[number]['id'];

interface LabState {
  size: SizeId;
  shape: ShapeId;
  effects: EffectId[];
  round: boolean;
  format: FormatId;
}

const PRESETS: LabState[] = [
  {
    size: 'original',
    shape: 'wide',
    effects: [],
    round: false,
    format: 'auto',
  },
  { size: 'w400', shape: 'square', effects: [], round: true, format: 'png' },
  {
    size: 'w800',
    shape: 'source',
    effects: ['grayscale'],
    round: false,
    format: 'webp',
  },
  {
    size: 'w800',
    shape: 'wide',
    effects: ['sepia'],
    round: false,
    format: 'avif',
  },
  {
    size: 'w400',
    shape: 'source',
    effects: ['blur'],
    round: false,
    format: 'auto',
  },
];

const CYCLE_MS = 3800;
// The preview stage is 16:10; the output box is fitted inside it and scaled by the chosen size.
const STAGE_RATIO = 16 / 10;

function fitBox(ratio: number, scale: number): { width: number; height: number } {
  return ratio >= STAGE_RATIO
    ? { width: scale * 100, height: ((scale * STAGE_RATIO) / ratio) * 100 }
    : { width: ((scale * ratio) / STAGE_RATIO) * 100, height: scale * 100 };
}

function buildTransformation(state: LabState): string {
  const size = SIZES.find((s) => s.id === state.size)!;
  const shape = SHAPES.find((s) => s.id === state.shape)!;
  const geometry: string[] = [];
  if (size.width) geometry.push(`w_${size.width}`);
  if (shape.ratio) geometry.push(`ar_${shape.ratio}`, 'c_fill', 'g_auto');
  else if (size.width) geometry.push('c_limit');
  if (state.round) geometry.push('r_max');
  const steps = [geometry.join(',')];
  for (const effect of EFFECTS) if (state.effects.includes(effect.id)) steps.push(effect.param);
  steps.push(state.format === 'auto' ? 'f_auto,q_auto' : `f_${state.format}`);
  return steps.filter(Boolean).join('/');
}

function outputSize(state: LabState): { width: number; height: number } {
  const size = SIZES.find((s) => s.id === state.size)!;
  const shape = SHAPES.find((s) => s.id === state.shape)!;
  if (!shape.ratio) {
    const width = size.width ?? SOURCE.width;
    return { width, height: Math.round(width / shape.value) };
  }
  if (size.width) return { width: size.width, height: Math.round(size.width / shape.value) };
  // Fill to the ratio at the largest size the source allows.
  return shape.value >= SOURCE.width / SOURCE.height
    ? { width: SOURCE.width, height: Math.round(SOURCE.width / shape.value) }
    : { width: Math.round(SOURCE.height * shape.value), height: SOURCE.height };
}

export function UrlLab({ className }: { className?: string }) {
  const { mediaUrl } = useConfig();
  const [state, setState] = useState<LabState>(PRESETS[0]!);
  const [touched, setTouched] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  // Cycle through presets until the visitor takes over: only while the demo is on screen and the
  // tab is visible, and never with reduced motion.
  useEffect(() => {
    const el = root.current;
    if (touched || !el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let i = 0;
    let onScreen = false;
    const id = window.setInterval(() => {
      if (!onScreen || document.hidden) return;
      i = (i + 1) % PRESETS.length;
      setState(PRESETS[i]!);
    }, CYCLE_MS);
    const observer = new IntersectionObserver(([entry]) => {
      onScreen = !!entry?.isIntersecting;
    });
    observer.observe(el);
    return () => {
      window.clearInterval(id);
      observer.disconnect();
    };
  }, [touched]);

  const update = (patch: Partial<LabState>) => {
    setTouched(true);
    setState((prev) => ({ ...prev, ...patch }));
  };

  const transformation = buildTransformation(state);
  const valid = useMemo(() => {
    try {
      canonicalTransformation(transformation);
      return true;
    } catch {
      return false;
    }
  }, [transformation]);

  const size = SIZES.find((s) => s.id === state.size)!;
  const out = outputSize(state);
  const box = fitBox(out.width / out.height, size.scale);
  const extension = state.format === 'auto' ? 'jpg' : state.format;
  const origin = (mediaUrl || 'https://media.example.com').replace(/\/+$/, '');
  const filter = EFFECTS.filter((e) => state.effects.includes(e.id))
    .map((e) => e.css)
    .join(' ');
  const formatInfo = FORMAT_OPTIONS.find((f) => f.id === state.format)!;

  return (
    <div ref={root} className={cn('relative', className)}>
      <div aria-hidden className="absolute -inset-2 -z-10 rounded-[2rem] sm:-inset-6 bg-gradient-to-br from-primary/30 via-chart-6/20 to-chart-2/25 blur-2xl" />
      <div className="overflow-hidden rounded-2xl border bg-card shadow-2xl shadow-primary/10">
        {/* Browser chrome with the live URL */}
        <div className="flex items-center gap-3 border-b bg-muted/40 px-4 py-2.5">
          <div aria-hidden className="flex gap-1.5">
            <span className="size-2.5 rounded-full bg-destructive/70" />
            <span className="size-2.5 rounded-full bg-warning/70" />
            <span className="size-2.5 rounded-full bg-success/70" />
          </div>
          <p className="min-w-0 flex-1 truncate rounded-md border bg-background px-2.5 py-1 font-mono text-[11px] leading-5 sm:text-xs" aria-live="polite">
            <span className="text-muted-foreground">{origin}/</span>
            <span className="text-chart-2">your-cloud</span>
            <span className="text-muted-foreground">/</span>
            <span className="font-semibold text-primary">{transformation}</span>
            <span className="text-muted-foreground">/</span>
            <span>samples/aurora</span>
            <span className="text-chart-4">.{extension}</span>
          </p>
        </div>

        {/* Preview */}
        <div className="bg-checkerboard relative p-5 sm:p-6">
          <div className="relative mx-auto aspect-[16/10] w-full">
            <div
              role="img"
              aria-label={`Preview: ${out.width} by ${out.height} pixels${state.effects.length ? `, ${state.effects.join(' and ')}` : ''}${state.round ? ', rounded' : ''}`}
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden shadow-lg ring-1 ring-black/5 transition-all duration-700 ease-out motion-reduce:transition-none"
              style={{
                width: `${box.width}%`,
                height: `${box.height}%`,
                borderRadius: state.round ? '50%' : '0.5rem',
                filter: filter || undefined,
              }}
            >
              <AuroraScene className="absolute inset-0 size-full" />
            </div>
          </div>
          <span className="absolute bottom-2 right-2 rounded-md bg-background/85 px-2 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground shadow-sm backdrop-blur">
            {out.width} × {out.height} · {formatInfo.id === 'auto' ? 'auto format' : formatInfo.label}
          </span>
        </div>

        {/* Controls */}
        <div className="grid gap-3 border-t p-4 sm:grid-cols-2">
          <ChoiceGroup label="Size" options={SIZES} value={state.size} onChange={(size) => update({ size })} />
          <ChoiceGroup label="Shape" options={SHAPES} value={state.shape} onChange={(shape) => update({ shape })} />
          <div>
            <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Effects</p>
            <div className="flex flex-wrap gap-1.5">
              {EFFECTS.map((effect) => {
                const on = state.effects.includes(effect.id);
                return (
                  <Chip
                    key={effect.id}
                    pressed={on}
                    onClick={() =>
                      update({
                        effects: on ? state.effects.filter((e) => e !== effect.id) : [...state.effects, effect.id],
                      })
                    }
                  >
                    {effect.label}
                  </Chip>
                );
              })}
              <Chip pressed={state.round} onClick={() => update({ round: !state.round })}>
                Round
              </Chip>
            </div>
          </div>
          <ChoiceGroup label="Format" options={FORMAT_OPTIONS} value={state.format} onChange={(format) => update({ format })} />
        </div>

        <div className="flex flex-col gap-2 border-t bg-muted/30 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
          <p className={cn('flex items-center gap-1.5', valid ? 'text-success' : 'text-destructive')}>
            {valid ? <CircleCheck className="size-3.5 shrink-0" aria-hidden /> : <CircleAlert className="size-3.5 shrink-0" aria-hidden />}
            {valid ? 'Valid URL, checked by the delivery engine’s own parser' : 'This combination is not a valid transformation'}
          </p>
          <Link href="/studio" className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline">
            Try it on your own files <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </div>
      </div>
      <p className="mt-3 text-center text-xs text-muted-foreground">
        Preview drawn in your browser. On a real asset, the server renders the URL and caches the result.
      </p>
    </div>
  );
}

function ChoiceGroup<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id}>
      <p id={id} className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
        {label}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <Chip key={option.id} pressed={value === option.id} onClick={() => onChange(option.id)}>
            {option.label}
          </Chip>
        ))}
      </div>
    </div>
  );
}

function Chip({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'h-7 rounded-full border px-3 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
        pressed
          ? 'border-primary bg-primary text-primary-foreground shadow-sm'
          : 'bg-background text-muted-foreground hover:border-primary/40 hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}

/** The sample "photo": a generated aurora landscape, so the demo needs no external image. */
export function AuroraScene({ className }: { className?: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const sky = `sky-${uid}`;
  const sun = `sun-${uid}`;
  const lake = `lake-${uid}`;
  const aurora = `aurora-${uid}`;
  return (
    <svg viewBox="0 0 1600 1200" preserveAspectRatio="xMidYMid slice" aria-hidden className={className}>
      <defs>
        <linearGradient id={sky} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0b1033" />
          <stop offset="0.38" stopColor="#3730a3" />
          <stop offset="0.66" stopColor="#c026d3" />
          <stop offset="0.82" stopColor="#fb7185" />
          <stop offset="1" stopColor="#fbbf24" />
        </linearGradient>
        <radialGradient id={sun} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#fff7d6" />
          <stop offset="0.55" stopColor="#fde68a" />
          <stop offset="1" stopColor="#f59e0b" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={lake} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f472b6" stopOpacity="0.55" />
          <stop offset="1" stopColor="#1e1b4b" />
        </linearGradient>
        <linearGradient id={aurora} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#22d3ee" stopOpacity="0" />
          <stop offset="0.5" stopColor="#34d399" stopOpacity="0.55" />
          <stop offset="1" stopColor="#818cf8" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="1600" height="1200" fill={`url(#${sky})`} />
      {[
        [140, 90, 3],
        [320, 170, 2],
        [520, 60, 2.5],
        [760, 140, 2],
        [980, 70, 3],
        [1180, 180, 2],
        [1390, 100, 2.5],
        [1520, 220, 2],
        [240, 280, 1.5],
        [1080, 260, 1.5],
      ].map(([x, y, r]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r={r} fill="#fff" opacity="0.8" />
      ))}
      <path
        d="M-50 330 C 300 180, 600 420, 900 260 S 1450 150, 1700 300 L 1700 380 C 1400 260, 1100 470, 820 360 S 260 300, -50 420 Z"
        fill={`url(#${aurora})`}
      />
      <circle cx="1060" cy="700" r="260" fill={`url(#${sun})`} />
      <circle cx="1060" cy="700" r="120" fill="#fff4cc" />
      <path
        d="M0 760 L 220 560 L 380 690 L 560 470 L 760 700 L 900 600 L 1100 760 L 1300 590 L 1600 760 L 1600 1200 L 0 1200 Z"
        fill="#6366f1"
        opacity="0.55"
      />
      <path d="M0 820 L 160 700 L 330 800 L 520 640 L 700 820 L 860 720 L 1040 840 L 1240 700 L 1420 800 L 1600 720 L 1600 1200 L 0 1200 Z" fill="#4338ca" />
      <path d="M0 880 L 200 800 L 420 900 L 640 820 L 880 910 L 1120 830 L 1360 900 L 1600 840 L 1600 1200 L 0 1200 Z" fill="#1e1b4b" />
      <rect y="900" width="1600" height="300" fill={`url(#${lake})`} />
      {[960, 1000, 1045, 1095].map((y, i) => (
        <rect key={y} x={880 - i * 40} y={y} width={360 + i * 80} height="6" rx="3" fill="#fde68a" opacity={0.5 - i * 0.1} />
      ))}
    </svg>
  );
}
