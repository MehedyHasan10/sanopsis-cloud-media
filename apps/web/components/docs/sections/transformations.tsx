'use client';

import { useMemo } from 'react';
import { ArrowRight, CircleAlert } from 'lucide-react';
import { DEFAULT_LIMITS } from '@cloudmedia/shared';
import { CopyButton } from '@/components/common/copy-button';
import { Badge } from '@/components/ui/badge';
import { Code } from '../code-tabs';
import { useDocs } from '../docs-context';
import { C, Callout, DocSection, DocSubsection, P, RefTable, UL } from '../doc-primitives';
import { canonicalOrNull, effectReference, evaluateExample, groupedParams, TRANSFORM_EXAMPLES } from '../transform-reference';

function Example({ title, description, input, canonical, url, error, category }: ReturnType<typeof evaluateExample>) {
  return (
    <div className="rounded-lg border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <p className="text-sm font-semibold">{title}</p>
        <Badge variant="outline" className="font-normal">
          {category.toLowerCase()}
        </Badge>
      </div>
      <div className="space-y-3 px-4 py-3">
        <p className="text-sm text-muted-foreground">{description}</p>
        {error ? (
          <p className="flex items-center gap-2 text-sm text-destructive">
            <CircleAlert className="size-4" aria-hidden />
            {error}
          </p>
        ) : (
          <dl className="grid gap-2 text-[13px]">
            <div className="grid gap-1 sm:grid-cols-[6.5rem_1fr] sm:items-baseline">
              <dt className="text-xs text-muted-foreground">You write</dt>
              <dd className="min-w-0 font-mono break-all">{input}</dd>
            </div>
            <div className="grid gap-1 sm:grid-cols-[6.5rem_1fr] sm:items-baseline">
              <dt className="flex items-center gap-1 text-xs text-muted-foreground">
                Canonical <ArrowRight className="size-3" aria-hidden />
              </dt>
              <dd className="min-w-0 font-mono break-all text-primary">{canonical}</dd>
            </div>
            {url ? (
              <div className="grid gap-1 sm:grid-cols-[6.5rem_1fr] sm:items-baseline">
                <dt className="text-xs text-muted-foreground">URL</dt>
                <dd className="flex min-w-0 items-start gap-1">
                  <span className="min-w-0 flex-1 font-mono break-all">{url}</span>
                  <CopyButton value={url} variant="ghost" size="icon-xs" className="-mt-1 shrink-0" />
                </dd>
              </div>
            ) : null}
          </dl>
        )}
      </div>
    </div>
  );
}

export function TransformationsSection() {
  const v = useDocs();
  const groups = useMemo(() => groupedParams(), []);
  const effects = useMemo(() => effectReference(), []);
  const examples = useMemo(() => TRANSFORM_EXAMPLES.map((example) => evaluateExample(example, v)), [v]);

  return (
    <DocSection
      id="transformations"
      title="Transformations"
      lead="Resize, crop, convert, retouch, overlay and transcode on the fly by putting parameters in the delivery URL. Each derivative is rendered once, cached, and served from the cache afterwards."
    >
      <DocSubsection id="transform-syntax" title="Syntax">
        <Code lang="text" label="Grammar" code={'transformation = step ( "/" step )*\nstep           = param ( "," param )*\nparam          = key "_" value'} />
        <UL>
          <li>
            Parameters of one step are separated by <C>,</C>; steps are chained with <C>/</C> and applied left to right. At most{' '}
            <strong>{DEFAULT_LIMITS.maxSteps}</strong> steps and <strong>{DEFAULT_LIMITS.maxLength}</strong> characters; output dimensions up to{' '}
            <strong>{DEFAULT_LIMITS.maxDimension}</strong> px.
          </li>
          <li>
            Parameter order does not matter: every transformation is normalised to a canonical form (fixed key order, normalised values), so
            equivalent URLs share one cached derivative.
          </li>
          <li>
            For images the file extension sets the output format (<C>.webp</C> implies <C>f_webp</C>); <C>f_auto</C> negotiates WebP/AVIF from the{' '}
            <C>Accept</C> header.
          </li>
          <li>
            Saved transformations are referenced as <C>t_&lt;name&gt;</C> and must be alone in their step. With <em>strict transformations</em> enabled on
            a project, only named transformations and signed URLs may create new derivatives.
          </li>
          <li>
            Public ids used in overlays (<C>wm_</C>, <C>l_</C>) write folders with <C>:</C> instead of <C>/</C> — <C>wm_brand:logo</C> is the asset{' '}
            <C>brand/logo</C>.
          </li>
        </UL>
        <Callout tone="tip">
          <p>
            Build transformations visually in the{' '}
            <a href={v.links.studio} className="font-medium underline underline-offset-4">
              Transformation Studio
            </a>{' '}
            and copy the URL, or render one through the API with <C>POST /assets/:id/transform</C> <C>{'{ "transformation": "…" }'}</C>.
          </p>
        </Callout>
      </DocSubsection>

      <DocSubsection id="transform-reference" title="Parameter reference">
        <P className="text-muted-foreground">Generated from the parser used by the delivery service, so the allowed values below are exactly what it accepts.</P>
        <div className="space-y-6">
          {groups.map((group) => (
            <div key={group.group} className="space-y-2">
              <h4 className="text-sm font-semibold">{group.label}</h4>
              <RefTable
                caption={group.label}
                head={['Key', 'Meaning', 'Allowed values', 'Example']}
                rows={group.params.map((param) => {
                  const canonical = param.example ? canonicalOrNull(param.example) : null;
                  return [
                    <C key="k">{param.key}</C>,
                    <span key="n" className="font-medium">
                      {param.name}
                    </span>,
                    <span key="v" className="text-muted-foreground">
                      {param.values}
                    </span>,
                    canonical ? (
                      <code key="e" className="font-mono text-xs break-all">
                        {canonical}
                      </code>
                    ) : (
                      <span key="e" className="text-muted-foreground">
                        —
                      </span>
                    ),
                  ];
                })}
              />
            </div>
          ))}
        </div>
      </DocSubsection>

      <DocSubsection id="transform-effects" title="Effects">
        <P>
          Apply one or more effects with <C>e_</C>, joined with <C>.</C> (<C>e_grayscale.sharpen:80</C>). Effects with a range take an optional{' '}
          <C>:value</C>; without it the default applies.
        </P>
        <RefTable
          caption="Effects"
          head={['Effect', 'Value range', 'Default', 'Example']}
          rows={effects.map((effect) => [
            <C key="n">{effect.name}</C>,
            <span key="r" className="tabular-nums text-muted-foreground">
              {effect.range}
            </span>,
            <span key="d" className="tabular-nums">
              {effect.defaultValue ?? '—'}
            </span>,
            <code key="e" className="font-mono text-xs">
              {effect.example}
            </code>,
          ])}
        />
      </DocSubsection>

      <DocSubsection id="transform-examples" title="Examples">
        <P className="text-muted-foreground">
          Each example is validated with the platform parser and shown in canonical form, with the delivery URL it produces{v.live ? ` for ${v.cloudName}` : ''}.
        </P>
        <div className="grid gap-4 xl:grid-cols-2">
          {examples.map((example) => (
            <Example key={example.title} {...example} />
          ))}
        </div>
      </DocSubsection>
    </DocSection>
  );
}
