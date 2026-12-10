<?php

declare(strict_types=1);

namespace CloudMedia;

use CloudMedia\Exception\TransformationException;

/**
 * Transformation building (no network).
 *
 *   transformation := step ("/" step)*
 *   step           := param ("," param)*
 *   param          := key "_" value
 *
 * Options arrays (`['width' => 500, 'crop' => 'fill']`) are serialised in the canonical parameter
 * order used by the delivery service as its derivative cache key, so the same options always
 * produce the same URL in every SDK. Raw strings are passed through unchanged.
 *
 *   Transformation::build(['width' => 500, 'height' => 300, 'crop' => 'fill', 'quality' => 'auto']);
 *   // "w_500,h_300,c_fill,q_auto"
 *   Transformation::build([['width' => 800], 'e_grayscale']);
 *   // "w_800/e_grayscale"
 */
final class Transformation
{
    public const GRAVITIES = ['auto', 'entropy', 'center', 'north', 'south', 'east', 'west', 'north_east', 'north_west', 'south_east', 'south_west'];

    public const CROP_MODES = ['fill', 'fit', 'limit', 'pad', 'scale', 'crop', 'thumb'];

    public const FLAGS = ['attachment', 'keep_metadata', 'progressive', 'lossless', 'animated', 'no_enlarge'];

    public const VIDEO_CODECS = ['h264', 'h265', 'vp9', 'av1'];

    public const AUDIO_CODECS = ['aac', 'opus', 'mp3', 'none'];

    /** Effect name => [max value (0 = takes no value), default value or null]. */
    public const EFFECTS = [
        'grayscale' => ['max' => 0, 'default' => null],
        'sepia' => ['max' => 100, 'default' => 80],
        'blur' => ['max' => 2000, 'default' => 100],
        'sharpen' => ['max' => 2000, 'default' => 100],
        'brightness' => ['max' => 100, 'default' => 20],
        'contrast' => ['max' => 100, 'default' => 20],
        'saturation' => ['max' => 100, 'default' => 20],
        'hue' => ['max' => 360, 'default' => 90],
        'negate' => ['max' => 0, 'default' => null],
        'pixelate' => ['max' => 200, 'default' => 10],
        'trim' => ['max' => 100, 'default' => 10],
    ];

    /** Accepted option keys (camelCase). */
    public const OPTION_KEYS = [
        'width', 'height', 'crop', 'gravity', 'x', 'y', 'aspectRatio', 'quality', 'format', 'radius', 'angle',
        'effect', 'effects', 'background', 'border', 'watermark', 'overlay', 'text', 'dpr', 'named', 'flags',
        'page', 'startOffset', 'endOffset', 'duration', 'videoCodec', 'audioCodec', 'bitrate', 'fps', 'streamingProfile',
    ];

    /** snake_case aliases of option keys. */
    public const ALIASES = [
        'aspect_ratio' => 'aspectRatio',
        'start_offset' => 'startOffset',
        'end_offset' => 'endOffset',
        'video_codec' => 'videoCodec',
        'audio_codec' => 'audioCodec',
        'streaming_profile' => 'streamingProfile',
    ];

    private const LAYER_ALIASES = ['public_id' => 'publicId'];

    private const NAMED_COLORS = [
        'white' => '#ffffff',
        'black' => '#000000',
        'transparent' => '#00000000',
        'red' => '#ff0000',
        'green' => '#008000',
        'blue' => '#0000ff',
        'gray' => '#808080',
        'grey' => '#808080',
        'yellow' => '#ffff00',
        'orange' => '#ffa500',
        'purple' => '#800080',
        'pink' => '#ffc0cb',
        'indigo' => '#4f46e5',
    ];

    private function __construct()
    {
    }

    /**
     * Builds a transformation string from a raw string (leading/trailing "/" trimmed), one options
     * array, or a list mixing strings and options arrays (joined with "/").
     *
     * @param string|array<array-key, mixed>|null $input
     *
     * @throws TransformationException on invalid options
     */
    public static function build(mixed $input): string
    {
        if ($input === null) {
            return '';
        }
        if (\is_string($input)) {
            return trim($input, '/');
        }
        if (!\is_array($input)) {
            throw new TransformationException('A transformation must be a string, an options array or a list of steps');
        }
        $steps = array_is_list($input) ? $input : [$input];
        $parts = [];
        foreach ($steps as $step) {
            if (\is_string($step)) {
                $part = trim($step, '/');
            } elseif (\is_array($step)) {
                $part = self::serializeStep(self::toStep($step));
            } else {
                throw new TransformationException('Each transformation step must be a string or an options array');
            }
            if ($part !== '') {
                $parts[] = $part;
            }
        }

        return implode('/', $parts);
    }

    /**
     * Converts friendly options into a normalised step (the shape serializeStep() expects).
     *
     * @param array<array-key, mixed> $options
     *
     * @return array<string, mixed>
     *
     * @throws TransformationException
     */
    public static function toStep(array $options): array
    {
        if ($options !== [] && array_is_list($options)) {
            throw new TransformationException('Transformation options must be an associative array (use a list only for a chain of steps)');
        }
        $o = Util::normalizeKeys($options, self::ALIASES, TransformationException::class);
        $keys = [];
        foreach ($o as $key => $value) {
            if ($value !== null) {
                $keys[] = (string) $key;
            }
        }
        foreach ($keys as $key) {
            if (!\in_array($key, self::OPTION_KEYS, true)) {
                throw new TransformationException(sprintf('Unknown transformation option "%s"', $key));
            }
        }

        if (isset($o['named'])) {
            if (\count($keys) > 1) {
                throw new TransformationException('named (t_) must be the only option in its step');
            }

            return ['named' => self::scalar('named', $o['named'])];
        }

        $step = [];
        $step['width'] = self::optNumber('width', $o['width'] ?? null);
        $step['height'] = self::optNumber('height', $o['height'] ?? null);
        if (isset($o['aspectRatio'])) {
            $step['aspectRatio'] = self::parseAspectRatio($o['aspectRatio']);
        }
        $step['crop'] = self::optScalar('crop', $o['crop'] ?? null);
        $step['gravity'] = self::optScalar('gravity', $o['gravity'] ?? null);
        $step['x'] = self::optNumber('x', $o['x'] ?? null);
        $step['y'] = self::optNumber('y', $o['y'] ?? null);
        $step['page'] = self::optNumber('page', $o['page'] ?? null);
        $step['startOffset'] = self::optNumber('startOffset', $o['startOffset'] ?? null);
        $step['endOffset'] = self::optNumber('endOffset', $o['endOffset'] ?? null);
        $step['duration'] = self::optNumber('duration', $o['duration'] ?? null);
        if (isset($o['angle'])) {
            $step['angle'] = \in_array($o['angle'], ['auto', 'hflip', 'vflip'], true) ? $o['angle'] : self::toNumber('angle', $o['angle']);
        }
        if (isset($o['radius'])) {
            $step['radius'] = $o['radius'] === 'max' ? 'max' : self::toNumber('radius', $o['radius']);
        }

        $effects = [];
        if (isset($o['effect'])) {
            $effects[] = $o['effect'];
        }
        if (isset($o['effects'])) {
            if (\is_array($o['effects']) && array_is_list($o['effects'])) {
                foreach ($o['effects'] as $effect) {
                    $effects[] = $effect;
                }
            } else {
                $effects[] = $o['effects'];
            }
        }
        if ($effects !== []) {
            $parsed = array_map(self::parseEffect(...), $effects);
            $names = array_column($parsed, 'name');
            if (\count(array_unique($names)) !== \count($names)) {
                throw new TransformationException('Duplicate effect in one step');
            }
            $step['effects'] = $parsed;
        }

        if (Util::truthy($o['background'] ?? null)) {
            $step['background'] = self::parseColor('background', $o['background']);
        }

        $border = $o['border'] ?? null;
        if (Util::truthy($border)) {
            if (\is_string($border)) {
                $i = strpos($border, '_');
                if ($i === false || $i === 0) {
                    throw new TransformationException("border must look like '4_rgb:000000' or ['width' => 4, 'color' => 'black']");
                }
                $step['border'] = [
                    'width' => self::toNumber('border', substr($border, 0, $i)),
                    'color' => self::parseColor('border', substr($border, $i + 1)),
                ];
            } elseif (\is_array($border)) {
                $step['border'] = [
                    'width' => self::toNumber('border.width', $border['width'] ?? null),
                    'color' => self::parseColor('border', $border['color'] ?? null),
                ];
            } else {
                throw new TransformationException("border must look like '4_rgb:000000' or ['width' => 4, 'color' => 'black']");
            }
        }

        $watermark = $o['watermark'] ?? null;
        if (Util::truthy($watermark)) {
            $w = self::layer('watermark', $watermark);
            $step['watermark'] = self::compact([
                'publicId' => self::scalar('watermark.publicId', $w['publicId']),
                'gravity' => self::optScalar('watermark.gravity', $w['gravity'] ?? null),
                'opacity' => self::optNumber('watermark.opacity', $w['opacity'] ?? null),
                'scale' => self::optNumber('watermark.scale', $w['scale'] ?? null),
            ]);
        }

        $overlay = $o['overlay'] ?? null;
        if (Util::truthy($overlay)) {
            $l = self::layer('overlay', $overlay);
            $step['overlay'] = self::compact([
                'publicId' => self::scalar('overlay.publicId', $l['publicId']),
                'width' => self::optNumber('overlay.width', $l['width'] ?? null),
                'gravity' => self::optScalar('overlay.gravity', $l['gravity'] ?? null),
                'x' => self::optNumber('overlay.x', $l['x'] ?? null),
                'y' => self::optNumber('overlay.y', $l['y'] ?? null),
                'opacity' => self::optNumber('overlay.opacity', $l['opacity'] ?? null),
            ]);
        }

        if (isset($o['text'])) {
            $t = \is_array($o['text']) ? $o['text'] : ['text' => $o['text']];
            if (!Util::truthy($t['text'] ?? null)) {
                throw new TransformationException('text.text is required');
            }
            $color = $t['color'] ?? null;
            $step['text'] = self::compact([
                'text' => self::scalar('text.text', $t['text']),
                'size' => self::optNumber('text.size', $t['size'] ?? null),
                'color' => Util::truthy($color) ? self::parseColor('text.color', $color) : null,
                'gravity' => self::optScalar('text.gravity', $t['gravity'] ?? null),
                'font' => self::optScalar('text.font', $t['font'] ?? null),
                'x' => self::optNumber('text.x', $t['x'] ?? null),
                'y' => self::optNumber('text.y', $t['y'] ?? null),
            ]);
        }

        $step['videoCodec'] = self::optScalar('videoCodec', $o['videoCodec'] ?? null);
        $step['audioCodec'] = self::optScalar('audioCodec', $o['audioCodec'] ?? null);
        if (isset($o['bitrate'])) {
            $step['bitrate'] = self::parseBitrate($o['bitrate']);
        }
        $step['fps'] = self::optNumber('fps', $o['fps'] ?? null);
        $step['streamingProfile'] = self::optScalar('streamingProfile', $o['streamingProfile'] ?? null);
        if (isset($o['dpr'])) {
            $step['dpr'] = $o['dpr'] === 'auto' ? 'auto' : self::toNumber('dpr', $o['dpr']);
        }
        if (isset($o['quality'])) {
            $step['quality'] = $o['quality'] === 'auto' ? 'auto' : self::toNumber('quality', $o['quality']);
        }
        if (Util::truthy($o['format'] ?? null)) {
            $format = strtolower(self::scalar('format', $o['format']));
            $step['format'] = $format === 'jpeg' ? 'jpg' : $format;
        }
        if (isset($o['flags'])) {
            $list = \is_array($o['flags'])
                ? array_map(Util::stringify(...), array_values($o['flags']))
                : explode('.', Util::stringify($o['flags']));
            $list = array_values(array_unique(array_filter($list, static fn (string $f): bool => $f !== '')));
            sort($list, \SORT_STRING);
            $step['flags'] = $list;
        }

        return self::compact($step);
    }

    /**
     * Emits a normalised step with keys in the fixed canonical order (identical to the server's
     * serializer): w, h, ar, c, g, x, y, pg, so, eo, du, a, r, e, bg, bo, wm, wmg, wmo, wms, l, lw,
     * lg, lx, ly, lo, tx, txs, txc, txg, txf, txx, txy, vc, ac, br, fps, sp, dpr, q, f, fl.
     *
     * @param array<string, mixed> $step Output of toStep()
     */
    public static function serializeStep(array $step): string
    {
        if (isset($step['named']) && $step['named'] !== '') {
            return 't_' . Util::stringify($step['named']);
        }
        $out = [];
        $push = static function (string $key, mixed $value) use (&$out): void {
            if ($value === null || $value === '') {
                return;
            }
            $out[] = $key . '_' . (\is_int($value) || \is_float($value) ? self::formatNumber($value) : Util::stringify($value));
        };

        $push('w', $step['width'] ?? null);
        $push('h', $step['height'] ?? null);
        $push('ar', $step['aspectRatio'] ?? null);
        $push('c', $step['crop'] ?? null);
        $push('g', $step['gravity'] ?? null);
        $push('x', $step['x'] ?? null);
        $push('y', $step['y'] ?? null);
        $push('pg', $step['page'] ?? null);
        $push('so', $step['startOffset'] ?? null);
        $push('eo', $step['endOffset'] ?? null);
        $push('du', $step['duration'] ?? null);
        $push('a', $step['angle'] ?? null);
        $push('r', $step['radius'] ?? null);
        if (isset($step['effects']) && \is_array($step['effects']) && $step['effects'] !== []) {
            $effects = [];
            foreach ($step['effects'] as $effect) {
                $value = $effect['value'] ?? null;
                $effects[] = $value === null ? $effect['name'] : $effect['name'] . ':' . self::formatNumber($value);
            }
            $push('e', implode('.', $effects));
        }
        if (isset($step['background']) && $step['background'] !== '') {
            $push('bg', self::serializeColor($step['background']));
        }
        if (isset($step['border'])) {
            $push('bo', self::formatNumber($step['border']['width']) . '_' . self::serializeColor($step['border']['color']));
        }
        if (isset($step['watermark'])) {
            $wm = $step['watermark'];
            $push('wm', str_replace('/', ':', Util::stringify($wm['publicId'])));
            $push('wmg', $wm['gravity'] ?? null);
            $push('wmo', $wm['opacity'] ?? null);
            $push('wms', $wm['scale'] ?? null);
        }
        if (isset($step['overlay'])) {
            $l = $step['overlay'];
            $push('l', str_replace('/', ':', Util::stringify($l['publicId'])));
            $push('lw', $l['width'] ?? null);
            $push('lg', $l['gravity'] ?? null);
            $push('lx', $l['x'] ?? null);
            $push('ly', $l['y'] ?? null);
            $push('lo', $l['opacity'] ?? null);
        }
        if (isset($step['text'])) {
            $t = $step['text'];
            $push('tx', Util::encodeURIComponent(Util::stringify($t['text'])));
            $push('txs', $t['size'] ?? null);
            if (isset($t['color']) && $t['color'] !== '') {
                $push('txc', self::serializeColor($t['color']));
            }
            $push('txg', $t['gravity'] ?? null);
            if (isset($t['font']) && $t['font'] !== '') {
                $push('txf', Util::encodeURIComponent(Util::stringify($t['font'])));
            }
            $push('txx', $t['x'] ?? null);
            $push('txy', $t['y'] ?? null);
        }
        $push('vc', $step['videoCodec'] ?? null);
        $push('ac', $step['audioCodec'] ?? null);
        if (isset($step['bitrate'])) {
            $push('br', self::serializeBitrate($step['bitrate']));
        }
        $push('fps', $step['fps'] ?? null);
        $push('sp', $step['streamingProfile'] ?? null);
        $push('dpr', $step['dpr'] ?? null);
        $push('q', $step['quality'] ?? null);
        $push('f', $step['format'] ?? null);
        if (isset($step['flags']) && \is_array($step['flags']) && $step['flags'] !== []) {
            $flags = array_map(Util::stringify(...), array_values($step['flags']));
            sort($flags, \SORT_STRING);
            $push('fl', implode('.', $flags));
        }

        return implode(',', $out);
    }

    /**
     * Serialises a list of normalised steps.
     *
     * @param list<array<string, mixed>> $steps
     */
    public static function serialize(array $steps): string
    {
        $parts = [];
        foreach ($steps as $step) {
            $part = self::serializeStep($step);
            if ($part !== '') {
                $parts[] = $part;
            }
        }

        return implode('/', $parts);
    }

    /**
     * Canonical number formatting: integers print as integers ("2.0" -> "2"); other values are
     * rounded half-up to 4 decimals with r = floor(n * 10000 + 0.5) and printed without trailing
     * zeros ("5.12345" -> "5.1235", 16/9 -> "1.7778", -0.0005 -> "-0.0005").
     * Uses integer arithmetic on r: never round() and never (string) $float.
     */
    public static function formatNumber(int|float $n): string
    {
        if (\is_int($n)) {
            return (string) $n;
        }
        if (!is_finite($n)) {
            throw new TransformationException('Numbers in transformations must be finite');
        }
        if (floor($n) === $n) {
            if ($n == 0.0) {
                return '0';
            }

            return abs($n) < 9.0e18 ? (string) (int) $n : sprintf('%.0f', $n);
        }
        if (abs($n) >= 1.0e14) {
            // Beyond int64 range once scaled; such floats carry no meaningful 4th decimal anyway.
            $s = rtrim(rtrim(sprintf('%.4f', $n), '0'), '.');

            return $s === '-0' ? '0' : $s;
        }
        $r = (int) floor($n * 10000 + 0.5);
        if ($r === 0) {
            return '0';
        }
        $negative = $r < 0;
        $abs = $negative ? -$r : $r;
        $integer = intdiv($abs, 10000);
        $fraction = $abs % 10000;
        $s = (string) $integer;
        if ($fraction !== 0) {
            $s .= '.' . rtrim(str_pad((string) $fraction, 4, '0', \STR_PAD_LEFT), '0');
        }

        return $negative ? '-' . $s : $s;
    }

    /**
     * Normalises a color (`white`, `#fff`, `rgb:ff0000`, `ff000080`) to `#rrggbb[aa]`.
     *
     * @throws TransformationException
     */
    public static function parseColor(string $key, mixed $raw): string
    {
        if (!\is_string($raw)) {
            throw new TransformationException(sprintf('%s must be a hex color (rgb:rrggbb) or a color name', $key));
        }
        $named = self::NAMED_COLORS[strtolower($raw)] ?? null;
        if ($named !== null) {
            return $named;
        }
        $hex = strtolower((string) preg_replace(['/^rgb:/i', '/^#/'], '', $raw));
        if (preg_match('/^[0-9a-f]{3}$/D', $hex) === 1) {
            return '#' . $hex[0] . $hex[0] . $hex[1] . $hex[1] . $hex[2] . $hex[2];
        }
        if (preg_match('/^[0-9a-f]{6}([0-9a-f]{2})?$/D', $hex) === 1) {
            return '#' . $hex;
        }
        throw new TransformationException(sprintf('%s must be a hex color (rgb:rrggbb) or a color name', $key));
    }

    /**
     * Parses an effect given as `'blur'`, `'blur:300'` or `['name' => 'blur', 'value' => 300]`.
     * Missing values take the effect's default (sepia 80, blur 100, ...).
     *
     * @return array{name: string, value: int|float|null}
     *
     * @throws TransformationException
     */
    public static function parseEffect(mixed $input): array
    {
        if (\is_string($input)) {
            $i = strpos($input, ':');
            $name = $i === false ? $input : substr($input, 0, $i);
            $raw = $i === false ? '' : substr($input, $i + 1);
            $value = $raw === '' ? null : self::toNumber('effect ' . $name, $raw);
        } elseif (\is_array($input) && !array_is_list($input)) {
            $name = isset($input['name']) ? Util::stringify($input['name']) : '';
            $value = self::optNumber('effect ' . $name, $input['value'] ?? null);
        } else {
            throw new TransformationException("effect must be a string ('blur:300') or ['name' => 'blur', 'value' => 300]");
        }
        $spec = self::EFFECTS[$name] ?? null;
        if ($spec === null) {
            throw new TransformationException(sprintf('Unknown effect "%s". Supported: %s', $name, implode(', ', array_keys(self::EFFECTS))));
        }
        if ($value === null) {
            return ['name' => $name, 'value' => $spec['default']];
        }
        if ($spec['max'] === 0) {
            throw new TransformationException(sprintf('Effect "%s" takes no value', $name));
        }

        return ['name' => $name, 'value' => $value];
    }

    /**
     * Converts an int, float or numeric string to a number (like JavaScript's Number()).
     *
     * @throws TransformationException
     */
    public static function toNumber(string $key, mixed $value): int|float
    {
        if (\is_int($value)) {
            return $value;
        }
        if (\is_float($value)) {
            if (!is_finite($value)) {
                throw new TransformationException(sprintf('%s must be a number', $key));
            }

            return $value;
        }
        if (\is_string($value)) {
            $trimmed = trim($value);
            if ($trimmed !== '' && is_numeric($trimmed)) {
                $n = $trimmed + 0;
                if (\is_float($n) && !is_finite($n)) {
                    throw new TransformationException(sprintf('%s must be a number', $key));
                }

                return $n;
            }
        }
        throw new TransformationException(sprintf('%s must be a number', $key));
    }

    private static function optNumber(string $key, mixed $value): int|float|null
    {
        return $value === null ? null : self::toNumber($key, $value);
    }

    private static function scalar(string $key, mixed $value): string
    {
        if (\is_string($value) || \is_int($value) || \is_float($value) || \is_bool($value) || $value instanceof \Stringable || $value instanceof \BackedEnum) {
            return Util::stringify($value);
        }
        throw new TransformationException(sprintf('%s must be a string', $key));
    }

    /** Keyword-like option (crop, gravity, codec, ...): strings pass through, numbers stay numbers. */
    private static function optScalar(string $key, mixed $value): string|int|float|null
    {
        if ($value === null || \is_string($value) || \is_int($value) || \is_float($value)) {
            return $value;
        }

        return self::scalar($key, $value);
    }

    private static function parseAspectRatio(mixed $value): int|float
    {
        if (\is_string($value) && preg_match('/^(\d{1,4}):(\d{1,4})$/D', trim($value), $m) === 1) {
            $w = (int) $m[1];
            $h = (int) $m[2];
            if ($w === 0 || $h === 0) {
                throw new TransformationException('aspectRatio is out of range');
            }

            return $w / $h;
        }
        $n = self::toNumber('aspectRatio', $value);
        if ($n <= 0) {
            throw new TransformationException('aspectRatio must be positive');
        }

        return $n;
    }

    private static function parseBitrate(mixed $value): int|float
    {
        if (\is_int($value) || \is_float($value)) {
            return self::toNumber('bitrate', $value);
        }
        if (\is_string($value) && preg_match('/^(\d{1,9})([km]?)$/Di', trim($value), $m) === 1) {
            $unit = strtolower($m[2]);

            return (int) $m[1] * ($unit === 'm' ? 1_000_000 : ($unit === 'k' ? 1_000 : 1));
        }
        throw new TransformationException('bitrate must be a number or look like 800k / 2m');
    }

    private static function serializeBitrate(mixed $value): string
    {
        if (\is_float($value) && floor($value) !== $value) {
            return self::formatNumber($value);
        }
        if (!\is_int($value) && !\is_float($value)) {
            return Util::stringify($value);
        }
        $v = (int) $value;
        if ($v % 1_000_000 === 0) {
            return intdiv($v, 1_000_000) . 'm';
        }
        if ($v % 1_000 === 0) {
            return intdiv($v, 1_000) . 'k';
        }

        return (string) $v;
    }

    private static function serializeColor(mixed $color): string
    {
        return 'rgb:' . ltrim(Util::stringify($color), '#');
    }

    /**
     * Watermark / overlay given as a public id string or an options array.
     *
     * @return array<string, mixed>
     */
    private static function layer(string $key, mixed $value): array
    {
        if (\is_string($value)) {
            $layer = ['publicId' => $value];
        } elseif (\is_array($value) && !array_is_list($value)) {
            $layer = Util::normalizeKeys($value, self::LAYER_ALIASES, TransformationException::class);
        } else {
            throw new TransformationException(sprintf("%s must be a public id or ['publicId' => ...]", $key));
        }
        if (!Util::truthy($layer['publicId'] ?? null)) {
            throw new TransformationException(sprintf('%s.publicId is required', $key));
        }

        return $layer;
    }

    /**
     * Drops null entries.
     *
     * @param array<string, mixed> $values
     *
     * @return array<string, mixed>
     */
    private static function compact(array $values): array
    {
        return array_filter($values, static fn (mixed $v): bool => $v !== null);
    }
}
