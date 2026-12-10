'use client';

import { useId, useState, type ReactNode } from 'react';
import {
  FlipHorizontal2,
  FlipVertical2,
  Flag as FlagIcon,
  Gauge,
  ImagePlus,
  Layers2,
  Palette,
  RotateCw,
  Scaling,
  SquareRoundCorner,
  Stamp,
  Type,
  WandSparkles,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  CROP_MODES,
  DEFAULT_LIMITS,
  EFFECTS,
  FLAGS,
  IMAGE_OUTPUT_FORMATS,
  TEXT_FONTS,
  type AssetDto,
  type CropMode,
  type EffectName,
  type Flag,
} from '@cloudmedia/shared';
import { AssetThumb } from '@/components/common/asset-thumb';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { Toggle } from '@/components/ui/toggle';
import { cn } from '@/lib/utils';
import { GravityPicker } from './gravity-picker';
import { ImageAssetPicker } from './image-asset-picker';
import {
  ASPECT_LABELS,
  ASPECT_PRESETS,
  EFFECT_NAMES,
  activeSections,
  colorInputValue,
  effectDefault,
  effectHasValue,
  initialStudioState,
  type AspectPreset,
  type StudioFormat,
  type StudioState,
} from './studio-state';

export const CROP_INFO: Record<CropMode, string> = {
  fill: 'Fill the box exactly, cropping the overflow around the gravity.',
  fit: 'Fit inside the box and keep the aspect ratio (no cropping).',
  limit: 'Like fit, but never enlarges smaller images.',
  pad: 'Fit inside the box and pad the rest with the background color.',
  scale: 'Stretch to the exact size; the aspect ratio may change.',
  crop: 'Cut out a region of the given size at the gravity or x/y offset, without resizing.',
  thumb: 'Thumbnail crop focused on the most interesting area.',
};

const CROP_SHORT: Record<CropMode, string> = {
  fill: 'crop to exact size',
  fit: 'fit inside the box',
  limit: 'fit, never upscale',
  pad: 'fit and pad',
  scale: 'stretch',
  crop: 'extract a region',
  thumb: 'smart thumbnail',
};

const EFFECT_INFO: Record<EffectName, { label: string; hint: string }> = {
  grayscale: { label: 'Grayscale', hint: 'Remove all color' },
  sepia: { label: 'Sepia', hint: 'Warm vintage tone' },
  blur: { label: 'Blur', hint: 'Gaussian blur strength' },
  sharpen: { label: 'Sharpen', hint: 'Edge sharpening strength' },
  brightness: { label: 'Brightness', hint: 'Negative darkens, positive brightens' },
  contrast: { label: 'Contrast', hint: 'Negative flattens, positive punches' },
  saturation: { label: 'Saturation', hint: 'Negative mutes, positive boosts color' },
  hue: { label: 'Hue rotation', hint: 'Degrees around the color wheel' },
  negate: { label: 'Negate', hint: 'Invert all colors' },
  pixelate: { label: 'Pixelate', hint: 'Block size in pixels' },
  trim: { label: 'Trim', hint: 'Remove uniform borders (tolerance)' },
};

export const FLAG_INFO: Record<Flag, string> = {
  progressive: 'Progressive / interlaced encoding',
  lossless: 'Lossless encoding (WebP, AVIF, PNG)',
  keep_metadata: 'Keep EXIF / ICC metadata (stripped by default)',
  no_enlarge: 'Never upscale beyond the original size',
  attachment: 'Deliver as a download (Content-Disposition: attachment)',
  animated: 'Keep animation for GIF / WebP output',
};

const NONE = '__none__';
const MAX_DIM = DEFAULT_LIMITS.maxDimension;

type Patch = Partial<StudioState>;

export function StudioControls({
  state,
  onChange,
  onClearNamed,
  projectId,
  asset,
}: {
  state: StudioState;
  onChange: (patch: Patch) => void;
  onClearNamed: () => void;
  projectId: string;
  asset: AssetDto | null;
}) {
  const active = activeSections(state);
  const defaults = initialStudioState();
  const [watermarkPickerOpen, setWatermarkPickerOpen] = useState(false);
  const showXY = state.crop === 'crop' || state.x !== '' || state.y !== '';

  return (
    <div className="space-y-3">
      {state.named ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
          <p className="min-w-0">
            Starts with named transformation <code className="font-mono font-medium">t_{state.named}</code>
          </p>
          <Button variant="ghost" size="icon-xs" aria-label={`Remove t_${state.named}`} onClick={onClearNamed}>
            <X />
          </Button>
        </div>
      ) : null}

      <Accordion type="multiple" defaultValue={['resize']} className="w-full">
        {/* Resize ------------------------------------------------------------------------------ */}
        <Section value="resize" icon={Scaling} title="Resize & crop" active={active.resize}>
          <div className="grid grid-cols-2 gap-3">
            <NumberField
              label="Width"
              value={state.width}
              min={1}
              max={MAX_DIM}
              placeholder={asset?.width ? String(asset.width) : 'auto'}
              suffix="px"
              onChange={(width) => onChange({ width })}
            />
            <NumberField
              label="Height"
              value={state.height}
              min={1}
              max={MAX_DIM}
              placeholder={asset?.height ? String(asset.height) : 'auto'}
              suffix="px"
              onChange={(height) => onChange({ height })}
            />
          </div>
          <p className="text-xs text-muted-foreground">1–{MAX_DIM} px. Leave one empty to keep the aspect ratio.</p>

          <div className="space-y-2">
            <Label htmlFor="studio-aspect">Aspect ratio</Label>
            <Select value={state.aspect} onValueChange={(v) => onChange({ aspect: v as AspectPreset })}>
              <SelectTrigger id="studio-aspect" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ASPECT_PRESETS.map((preset) => (
                  <SelectItem key={preset} value={preset}>
                    {ASPECT_LABELS[preset]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {state.aspect === 'custom' ? (
              <Input
                aria-label="Custom aspect ratio"
                value={state.customAspect}
                onChange={(e) => onChange({ customAspect: e.target.value })}
                placeholder="e.g. 5:4 or 1.25"
                className="font-mono"
              />
            ) : null}
          </div>

          <div className="space-y-2">
            <Label htmlFor="studio-crop">Crop mode</Label>
            <Select value={state.crop ?? NONE} onValueChange={(v) => onChange({ crop: v === NONE ? null : (v as CropMode) })}>
              <SelectTrigger id="studio-crop" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Default (fill when both sizes are set)</SelectItem>
                {CROP_MODES.map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    <span className="font-mono">{mode}</span>
                    <span className="text-xs text-muted-foreground">{CROP_SHORT[mode]}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{state.crop ? CROP_INFO[state.crop] : 'Choose how the image fits the target size.'}</p>
          </div>

          <div className="space-y-2">
            <p className="text-sm leading-none font-medium">Gravity</p>
            <GravityPicker label="Crop gravity" value={state.gravity} onChange={(gravity) => onChange({ gravity })} />
          </div>

          {showXY ? (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-3">
                <NumberField label="X offset" value={state.x} min={-MAX_DIM} max={MAX_DIM} suffix="px" onChange={(x) => onChange({ x })} />
                <NumberField label="Y offset" value={state.y} min={-MAX_DIM} max={MAX_DIM} suffix="px" onChange={(y) => onChange({ y })} />
              </div>
              <p className="text-xs text-muted-foreground">Top-left corner of the region (only valid with the crop mode “crop”).</p>
            </div>
          ) : null}
          <SectionReset
            show={active.resize}
            onReset={() =>
              onChange({
                width: '',
                height: '',
                aspect: 'free',
                customAspect: '',
                crop: null,
                gravity: null,
                x: '',
                y: '',
              })
            }
          />
        </Section>

        {/* Quality ----------------------------------------------------------------------------- */}
        <Section value="quality" icon={Gauge} title="Quality" active={active.quality}>
          <SwitchRow
            id="studio-q-auto"
            label="Automatic quality"
            description="q_auto picks the best size/quality trade-off for the format."
            checked={state.quality === 'auto'}
            onCheckedChange={(on) => onChange({ quality: on ? 'auto' : null })}
          />
          <SliderField
            label="Quality"
            value={typeof state.quality === 'number' ? state.quality : null}
            fallback={80}
            min={1}
            max={100}
            disabled={state.quality === 'auto'}
            onChange={(quality) => onChange({ quality })}
          />
        </Section>

        {/* Format & DPR ------------------------------------------------------------------------ */}
        <Section value="format" icon={Layers2} title="Format & DPR" active={active.format}>
          <div className="space-y-2">
            <Label htmlFor="studio-format">Output format</Label>
            <Select value={state.format ?? NONE} onValueChange={(v) => onChange({ format: v === NONE ? null : (v as StudioFormat) })}>
              <SelectTrigger id="studio-format" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Original{asset ? ` (${asset.format.toUpperCase()})` : ''}</SelectItem>
                <SelectItem value="auto">Auto (best for the browser)</SelectItem>
                {IMAGE_OUTPUT_FORMATS.map((f) => (
                  <SelectItem key={f} value={f}>
                    {f.toUpperCase()}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="studio-dpr">Device pixel ratio</Label>
            <Select
              value={state.dpr === null ? NONE : String(state.dpr)}
              onValueChange={(v) => onChange({ dpr: v === NONE ? null : v === 'auto' ? 'auto' : Number(v) })}
            >
              <SelectTrigger id="studio-dpr" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Not set (1×)</SelectItem>
                <SelectItem value="auto">Auto (client hints)</SelectItem>
                {[1, 2, 3, ...(typeof state.dpr === 'number' && ![1, 2, 3].includes(state.dpr) ? [state.dpr] : [])].map((d) => (
                  <SelectItem key={d} value={String(d)}>
                    {d}×
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Multiplies the requested width and height for high-density screens.</p>
          </div>
        </Section>

        {/* Rotation & flip ----------------------------------------------------------------------- */}
        <Section value="rotation" icon={RotateCw} title="Rotation & flip" active={active.rotation}>
          <SwitchRow
            id="studio-a-auto"
            label="Auto-orient"
            description="a_auto rotates according to the EXIF orientation."
            checked={state.rotation === 'auto'}
            onCheckedChange={(on) => onChange({ rotation: on ? 'auto' : null })}
          />
          <SliderField
            label="Angle"
            value={typeof state.rotation === 'number' ? state.rotation : null}
            fallback={0}
            min={-360}
            max={360}
            unit="°"
            disabled={state.rotation === 'auto'}
            onChange={(rotation) => onChange({ rotation: rotation === 0 ? null : rotation })}
          />
          <div className="flex flex-wrap gap-2">
            {[90, 180, 270].map((deg) => (
              <Button
                key={deg}
                type="button"
                size="sm"
                variant={state.rotation === deg ? 'secondary' : 'outline'}
                disabled={state.rotation === 'auto'}
                onClick={() => onChange({ rotation: state.rotation === deg ? null : deg })}
                aria-pressed={state.rotation === deg}
              >
                {deg}°
              </Button>
            ))}
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">Flip</p>
            <div className="flex flex-wrap gap-2">
              <Toggle variant="outline" size="sm" pressed={state.hflip} onPressedChange={(hflip) => onChange({ hflip })} aria-label="Flip horizontally">
                <FlipHorizontal2 /> Horizontal
              </Toggle>
              <Toggle variant="outline" size="sm" pressed={state.vflip} onPressedChange={(vflip) => onChange({ vflip })} aria-label="Flip vertically">
                <FlipVertical2 /> Vertical
              </Toggle>
            </div>
            {(state.hflip && state.vflip) || ((state.hflip || state.vflip) && state.rotation !== null) ? (
              <p className="text-xs text-muted-foreground">A step holds one angle, so the extra flip is added as a chained step.</p>
            ) : null}
          </div>
          <SectionReset show={active.rotation} onReset={() => onChange({ rotation: null, hflip: false, vflip: false })} />
        </Section>

        {/* Radius ------------------------------------------------------------------------------ */}
        <Section value="radius" icon={SquareRoundCorner} title="Rounded corners" active={active.radius}>
          <SwitchRow
            id="studio-r-max"
            label="Circle / ellipse"
            description="r_max rounds the image into a circle (square images) or an ellipse."
            checked={state.radius === 'max'}
            onCheckedChange={(on) => onChange({ radius: on ? 'max' : null })}
          />
          <SliderField
            label="Radius"
            value={typeof state.radius === 'number' ? state.radius : null}
            fallback={0}
            min={0}
            max={500}
            unit=" px"
            disabled={state.radius === 'max'}
            onChange={(radius) => onChange({ radius })}
          />
        </Section>

        {/* Effects ----------------------------------------------------------------------------- */}
        <Section value="effects" icon={WandSparkles} title="Effects" active={active.effects}>
          <ul className="space-y-4">
            {EFFECT_NAMES.map((name) => (
              <EffectRow
                key={name}
                name={name}
                enabled={state.effects[name].enabled}
                value={state.effects[name].value}
                onChange={(next) => onChange({ effects: { ...state.effects, [name]: next } })}
              />
            ))}
          </ul>
          <SectionReset show={active.effects} onReset={() => onChange({ effects: defaults.effects })} />
        </Section>

        {/* Background & border --------------------------------------------------------------- */}
        <Section value="background" icon={Palette} title="Background & border" active={active.background}>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="studio-bg">Background color</Label>
              <ValueLabel value={state.background} onClear={() => onChange({ background: null })} clearLabel="Clear background color" />
            </div>
            <div className="flex items-center gap-2">
              <ColorInput id="studio-bg" value={state.background} fallback="#ffffff" onChange={(background) => onChange({ background })} />
              <Button type="button" size="sm" variant="outline" onClick={() => onChange({ background: '#00000000' })}>
                Transparent
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">Used by the “pad” crop mode, rotation corners and rounded corners.</p>
          </div>
          <SwitchRow
            id="studio-border"
            label="Border"
            description="Solid border around the image (bo_)."
            checked={state.border !== null}
            onCheckedChange={(on) => onChange({ border: on ? { width: '4', color: '#000000' } : null })}
          />
          {state.border ? (
            <div className="grid grid-cols-[1fr_auto] items-end gap-3">
              <NumberField
                label="Border width"
                value={state.border.width}
                min={1}
                max={500}
                suffix="px"
                onChange={(width) => onChange({ border: { width, color: state.border!.color } })}
              />
              <div className="space-y-2">
                <Label htmlFor="studio-border-color">Color</Label>
                <ColorInput
                  id="studio-border-color"
                  value={state.border.color}
                  fallback="#000000"
                  onChange={(color) => onChange({ border: { width: state.border!.width, color } })}
                />
              </div>
            </div>
          ) : null}
        </Section>

        {/* Watermark ----------------------------------------------------------------------------- */}
        <Section value="watermark" icon={Stamp} title="Watermark" active={active.watermark}>
          {state.watermark ? (
            <div className="flex items-center gap-3 rounded-lg border p-2">
              {state.watermark.thumbnailUrl ? (
                <AssetThumb
                  asset={{ thumbnailUrl: state.watermark.thumbnailUrl, category: 'IMAGE', filename: state.watermark.filename ?? state.watermark.publicId }}
                  className="size-12 shrink-0 rounded"
                  fit="contain"
                />
              ) : (
                <div className="flex size-12 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground">
                  <Stamp className="size-5" aria-hidden />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{state.watermark.filename ?? 'Watermark image'}</p>
                <p className="truncate font-mono text-xs text-muted-foreground" title={state.watermark.publicId}>
                  {state.watermark.publicId}
                </p>
              </div>
              <Button variant="ghost" size="icon-sm" aria-label="Remove watermark" onClick={() => onChange({ watermark: null })}>
                <X />
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Overlay another image from this project, such as a logo.</p>
          )}
          <Button type="button" variant="outline" size="sm" onClick={() => setWatermarkPickerOpen(true)}>
            <ImagePlus /> {state.watermark ? 'Change watermark image' : 'Choose watermark image'}
          </Button>
          {state.watermark ? (
            <>
              <div className="space-y-2">
                <p className="text-sm leading-none font-medium">Position</p>
                <GravityPicker
                  label="Watermark position"
                  allowSmart={false}
                  value={state.watermark.gravity}
                  onChange={(gravity) => onChange({ watermark: { ...state.watermark!, gravity } })}
                />
              </div>
              <SliderField
                label="Opacity"
                value={state.watermark.opacity}
                fallback={60}
                min={1}
                max={100}
                unit="%"
                onChange={(opacity) => onChange({ watermark: { ...state.watermark!, opacity } })}
              />
              <SliderField
                label="Scale"
                description="Width relative to the image"
                value={state.watermark.scale}
                fallback={20}
                min={1}
                max={100}
                unit="%"
                onChange={(scale) => onChange({ watermark: { ...state.watermark!, scale } })}
              />
            </>
          ) : null}
          <ImageAssetPicker
            open={watermarkPickerOpen}
            onOpenChange={setWatermarkPickerOpen}
            projectId={projectId}
            title="Choose a watermark image"
            description="PNG images with transparency work best."
            onSelect={(picked) =>
              onChange({
                watermark: {
                  publicId: picked.publicId,
                  filename: picked.filename,
                  thumbnailUrl: picked.thumbnailUrl,
                  gravity: state.watermark?.gravity ?? 'south_east',
                  opacity: state.watermark?.opacity ?? 60,
                  scale: state.watermark?.scale ?? 20,
                },
              })
            }
          />
        </Section>

        {/* Text overlay -------------------------------------------------------------------------- */}
        <Section value="text" icon={Type} title="Text overlay" active={active.text}>
          <TextOverlayFields state={state} onChange={onChange} />
        </Section>

        {/* Flags ------------------------------------------------------------------------------- */}
        <Section value="flags" icon={FlagIcon} title="Flags" active={active.flags}>
          <ul className="space-y-3">
            {FLAGS.map((flag) => {
              const id = `studio-flag-${flag}`;
              const checked = state.flags.includes(flag);
              return (
                <li key={flag} className="flex items-start gap-3">
                  <Checkbox
                    id={id}
                    checked={checked}
                    onCheckedChange={(v) =>
                      onChange({ flags: v === true ? [...state.flags, flag].sort() : state.flags.filter((f) => f !== flag) })
                    }
                    className="mt-0.5"
                  />
                  <div className="min-w-0">
                    <Label htmlFor={id} className="font-mono text-sm">
                      fl_{flag}
                    </Label>
                    <p className="text-xs text-muted-foreground">{FLAG_INFO[flag]}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </Section>
      </Accordion>
    </div>
  );
}

// -------------------------------------------------------------------------------------------------

function TextOverlayFields({ state, onChange }: { state: StudioState; onChange: (patch: Patch) => void }) {
  const text = state.text;
  const base = text ?? { text: '', size: null, color: null, font: null, gravity: null, x: '', y: '' };
  const set = (patch: Partial<NonNullable<StudioState['text']>>) => onChange({ text: { ...base, ...patch } });
  const disabled = !text?.text.trim();
  return (
    <>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="studio-text">Text</Label>
          <span className="text-xs text-muted-foreground tabular-nums">{base.text.length}/200</span>
        </div>
        <Input
          id="studio-text"
          value={base.text}
          maxLength={200}
          placeholder="e.g. © Acme 2026"
          onChange={(e) => set({ text: e.target.value })}
        />
      </div>
      <SliderField label="Font size" value={base.size} fallback={36} min={6} max={400} unit=" px" disabled={disabled} onChange={(size) => set({ size })} />
      <div className="grid grid-cols-[1fr_auto] items-end gap-3">
        <div className="space-y-2">
          <Label htmlFor="studio-text-font">Font</Label>
          <Select value={base.font ?? NONE} onValueChange={(v) => set({ font: v === NONE ? null : v })} disabled={disabled}>
            <SelectTrigger id="studio-text-font" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Default</SelectItem>
              {TEXT_FONTS.map((font) => (
                <SelectItem key={font} value={font}>
                  <span style={{ fontFamily: font }}>{font}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="studio-text-color">Color</Label>
          <ColorInput id="studio-text-color" value={base.color} fallback="#ffffff" disabled={disabled} onChange={(color) => set({ color })} />
        </div>
      </div>
      <div className="space-y-2">
        <p className="text-sm leading-none font-medium">Position</p>
        <GravityPicker label="Text position" allowSmart={false} value={base.gravity} disabled={disabled} onChange={(gravity) => set({ gravity })} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <NumberField label="X offset" value={base.x} min={-MAX_DIM} max={MAX_DIM} suffix="px" disabled={disabled} onChange={(x) => set({ x })} />
        <NumberField label="Y offset" value={base.y} min={-MAX_DIM} max={MAX_DIM} suffix="px" disabled={disabled} onChange={(y) => set({ y })} />
      </div>
      {text ? (
        <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" onClick={() => onChange({ text: null })}>
          Remove text overlay
        </Button>
      ) : null}
    </>
  );
}

function EffectRow({
  name,
  enabled,
  value,
  onChange,
}: {
  name: EffectName;
  enabled: boolean;
  value: number;
  onChange: (next: { enabled: boolean; value: number }) => void;
}) {
  const id = useId();
  const spec = EFFECTS[name];
  const info = EFFECT_INFO[name];
  const withValue = effectHasValue(name);
  return (
    <li className="space-y-2">
      <div className="flex items-center gap-3">
        <Switch id={id} checked={enabled} onCheckedChange={(on) => onChange({ enabled: on, value })} />
        <div className="min-w-0 flex-1">
          <Label htmlFor={id}>{info.label}</Label>
          <p className="text-xs text-muted-foreground">{info.hint}</p>
        </div>
        {withValue ? <span className="text-xs text-muted-foreground tabular-nums">{value}</span> : null}
      </div>
      {withValue ? (
        <div role="group" aria-label={`${info.label} amount`} className="pl-11">
          <Slider
            min={spec.min}
            max={spec.max}
            step={1}
            value={[value]}
            disabled={!enabled}
            onValueChange={([v]) => onChange({ enabled, value: v ?? effectDefault(name) })}
          />
        </div>
      ) : null}
    </li>
  );
}

function Section({
  value,
  icon: Icon,
  title,
  active,
  children,
}: {
  value: string;
  icon: LucideIcon;
  title: string;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <AccordionItem value={value}>
      <AccordionTrigger className="py-3 hover:no-underline">
        <span className="flex items-center gap-2">
          <Icon className="size-4 text-muted-foreground" aria-hidden />
          {title}
          {active ? (
            <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
              On
            </Badge>
          ) : null}
        </span>
      </AccordionTrigger>
      <AccordionContent className="space-y-4 px-0.5">{children}</AccordionContent>
    </AccordionItem>
  );
}

function SectionReset({ show, onReset }: { show: boolean; onReset: () => void }) {
  if (!show) return null;
  return (
    <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" onClick={onReset}>
      Reset section
    </Button>
  );
}

function SwitchRow({
  id,
  label,
  description,
  checked,
  onCheckedChange,
}: {
  id: string;
  label: string;
  description?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <Label htmlFor={id}>{label}</Label>
        {description ? <p className="mt-0.5 text-xs text-muted-foreground">{description}</p> : null}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}

function ValueLabel({ value, onClear, clearLabel }: { value: string | null; onClear: () => void; clearLabel: string }) {
  return (
    <span className="flex items-center gap-1">
      <span className="font-mono text-xs text-muted-foreground">{value ?? 'Not set'}</span>
      {value ? (
        <Button type="button" variant="ghost" size="icon-xs" aria-label={clearLabel} onClick={onClear}>
          <X />
        </Button>
      ) : null}
    </span>
  );
}

function SliderField({
  label,
  description,
  value,
  fallback,
  min,
  max,
  step = 1,
  unit = '',
  disabled,
  onChange,
}: {
  label: string;
  description?: string;
  value: number | null;
  /** Thumb position while the value is not set. */
  fallback: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  disabled?: boolean;
  onChange: (value: number | null) => void;
}) {
  const labelId = useId();
  return (
    <div className="space-y-2" role="group" aria-labelledby={labelId}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p id={labelId} className={cn('text-sm leading-none font-medium', disabled && 'opacity-50')}>
            {label}
          </p>
          {description ? <p className="mt-1 text-xs text-muted-foreground">{description}</p> : null}
        </div>
        <span className="flex items-center gap-1">
          <span className="text-xs text-muted-foreground tabular-nums">{value === null ? 'Not set' : `${value}${unit}`}</span>
          {value !== null && !disabled ? (
            <Button type="button" variant="ghost" size="icon-xs" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => onChange(null)}>
              <X />
            </Button>
          ) : null}
        </span>
      </div>
      <Slider
        min={min}
        max={max}
        step={step}
        value={[value ?? fallback]}
        disabled={disabled}
        onValueChange={([v]) => onChange(v ?? null)}
        className={cn(value === null && 'opacity-60')}
      />
    </div>
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  placeholder,
  suffix,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  min: number;
  max: number;
  placeholder?: string;
  suffix?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const n = value.trim() === '' ? null : Number(value);
  const invalid = n !== null && (!Number.isFinite(n) || n < min || n > max);
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={1}
          value={value}
          placeholder={placeholder}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          onChange={(e) => onChange(e.target.value)}
          className={cn('tabular-nums', suffix && 'pr-9')}
        />
        {suffix ? <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-muted-foreground">{suffix}</span> : null}
      </div>
    </div>
  );
}

function ColorInput({
  id,
  value,
  fallback,
  disabled,
  onChange,
}: {
  id: string;
  value: string | null;
  fallback: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <input
      id={id}
      type="color"
      value={colorInputValue(value, fallback)}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value.toLowerCase())}
      className={cn(
        'h-9 w-14 cursor-pointer rounded-md border bg-background p-1 outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50',
        value === null && 'opacity-60',
      )}
    />
  );
}
