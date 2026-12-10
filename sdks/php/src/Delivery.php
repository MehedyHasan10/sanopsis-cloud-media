<?php

declare(strict_types=1);

namespace CloudMedia;

use CloudMedia\Exception\ConfigurationException;
use CloudMedia\Exception\TransformationException;

/**
 * Delivery URL building and signing (no network).
 *
 *   {mediaUrl}/{cloudName?}/{type?}/{transformation?}/{v<version>?}/{publicId}{.ext?}
 *
 * URL options (camelCase; snake_case aliases accepted):
 *   - transformation: string, options array or list of steps
 *   - format:         delivery format = file extension (jpg, webp, mp4, m3u8, ...). Does NOT add f_.
 *   - version:        int or "v12"
 *   - category / resourceType: image|images|IMAGE, video, audio, document, archive|file|files
 *   - signed:         bool (needs apiKey + apiSecret: server-side only)
 *   - expiresIn:      signature lifetime in seconds (default 3600)
 *   - expiresAt:      absolute expiry (unix seconds or DateTimeInterface), wins over expiresIn
 *   - download:       bool, adds dl=1
 * Every other key is an inline transformation option (width, crop, ...) appended as the LAST step.
 *
 * Signed URLs: sig = base64url(HMAC-SHA256(apiSecret, "<apiKey>\n<path>\n<exp>")) without padding,
 * where <path> is the URL path including any path prefix of mediaUrl; appended as
 * ?exp=<exp>&sig=<sig>&key=<apiKey>[&dl=1].
 */
final class Delivery
{
    public const CATEGORY_SEGMENTS = [
        'IMAGE' => 'images',
        'VIDEO' => 'videos',
        'AUDIO' => 'audio',
        'DOCUMENT' => 'documents',
        'ARCHIVE' => 'files',
    ];

    public const URL_ONLY_KEYS = ['transformation', 'format', 'version', 'category', 'resourceType', 'signed', 'expiresIn', 'expiresAt', 'download'];

    public const DEFAULT_SRCSET_WIDTHS = [320, 480, 640, 768, 1024, 1280, 1600, 1920];

    public const DEFAULT_EXPIRES_IN = 3600;

    /** snake_case aliases for URL-level keys plus every transformation option alias. */
    public const ALIASES = [
        'resource_type' => 'resourceType',
        'expires_in' => 'expiresIn',
        'expires_at' => 'expiresAt',
        'aspect_ratio' => 'aspectRatio',
        'start_offset' => 'startOffset',
        'end_offset' => 'endOffset',
        'video_codec' => 'videoCodec',
        'audio_codec' => 'audioCodec',
        'streaming_profile' => 'streamingProfile',
    ];

    private const TYPE_ALIASES = [
        'image' => 'IMAGE',
        'images' => 'IMAGE',
        'video' => 'VIDEO',
        'videos' => 'VIDEO',
        'audio' => 'AUDIO',
        'document' => 'DOCUMENT',
        'documents' => 'DOCUMENT',
        'archive' => 'ARCHIVE',
        'archives' => 'ARCHIVE',
        'file' => 'ARCHIVE',
        'files' => 'ARCHIVE',
    ];

    public function __construct(private readonly Config $config)
    {
    }

    /**
     * Builds a delivery URL. With `'signed' => true` the URL is signed with the API secret.
     *
     * @param array<string, mixed> $options
     *
     * @throws ConfigurationException|TransformationException
     */
    public function url(string $publicId, array $options = []): string
    {
        return $this->build($publicId, Util::normalizeKeys($options, self::ALIASES, TransformationException::class), $this->now());
    }

    /**
     * Signed delivery URL (`?exp=&sig=&key=`). Server-side only: needs apiKey and apiSecret.
     *
     * @param array<string, mixed> $options Same as url(); `signed` is forced to true
     */
    public function signedUrl(string $publicId, array $options = []): string
    {
        $options = Util::normalizeKeys($options, self::ALIASES, TransformationException::class);
        $options['signed'] = true;

        return $this->build($publicId, $options, $this->now());
    }

    /**
     * `srcset` attribute value: "<url> 320w, <url> 480w, ...".
     *
     * Option `widths` (default DEFAULT_SRCSET_WIDTHS) is rounded, de-duplicated and sorted. For each
     * width the last options step (inline options, else a `transformation` array, else the last
     * array of a `transformation` list) gets that width (a pixel height is scaled proportionally);
     * without such a step a `w_<width>,c_limit` step is appended.
     *
     * @param array<string, mixed> $options url() options plus `widths`
     */
    public function srcset(string $publicId, array $options = []): string
    {
        $options = Util::normalizeKeys($options, self::ALIASES, TransformationException::class);
        $widths = $options['widths'] ?? self::DEFAULT_SRCSET_WIDTHS;
        unset($options['widths']);
        if (!\is_array($widths)) {
            throw new TransformationException('widths must be a list of numbers');
        }
        $unique = [];
        foreach ($widths as $width) {
            $rounded = (int) floor(Transformation::toNumber('widths', $width) + 0.5);
            if ($rounded > 0) {
                $unique[$rounded] = true;
            }
        }
        $list = array_keys($unique);
        sort($list, \SORT_NUMERIC);
        $now = $this->now();
        $entries = [];
        foreach ($list as $width) {
            $entries[] = $this->build($publicId, self::withWidth($options, $width), $now) . ' ' . $width . 'w';
        }

        return implode(', ', $entries);
    }

    /**
     * Applies a target width to url options, identically in every SDK (see srcset()).
     *
     * @param array<string, mixed> $options Normalised (camelCase) url options
     *
     * @return array<string, mixed>
     */
    public static function withWidth(array $options, int $width): array
    {
        $inline = [];
        foreach ($options as $key => $value) {
            if ($value !== null && !\in_array((string) $key, self::URL_ONLY_KEYS, true)) {
                $inline[(string) $key] = $value;
            }
        }
        if ($inline !== []) {
            return array_replace($options, self::scaleStep($inline, $width));
        }
        $t = $options['transformation'] ?? null;
        if (\is_array($t) && $t !== [] && !array_is_list($t)) {
            $options['transformation'] = self::scaleStep($t, $width);

            return $options;
        }
        if (\is_array($t) && $t !== [] && \is_array($t[\count($t) - 1])) {
            $t[\count($t) - 1] = self::scaleStep($t[\count($t) - 1], $width);
            $options['transformation'] = $t;

            return $options;
        }
        $chain = ($t === null || $t === '') ? [] : (\is_array($t) ? array_values($t) : [$t]);
        $chain[] = ['width' => $width, 'crop' => 'limit'];
        $options['transformation'] = $chain;

        return $options;
    }

    /**
     * Splits url options into the transformation string: `transformation` first, then the inline
     * options as one more step.
     *
     * @param array<string, mixed> $options Normalised (camelCase) url options
     */
    public static function resolveTransformation(array $options): string
    {
        $inline = [];
        foreach ($options as $key => $value) {
            $key = (string) $key;
            if ($value === null || \in_array($key, self::URL_ONLY_KEYS, true)) {
                continue;
            }
            if (!\in_array($key, Transformation::OPTION_KEYS, true)) {
                throw new TransformationException(sprintf('Unknown url option "%s"', $key));
            }
            $inline[$key] = $value;
        }
        $parts = [];
        $base = Transformation::build($options['transformation'] ?? null);
        if ($base !== '') {
            $parts[] = $base;
        }
        if ($inline !== []) {
            $step = Transformation::serializeStep(Transformation::toStep($inline));
            if ($step !== '') {
                $parts[] = $step;
            }
        }

        return implode('/', $parts);
    }

    /**
     * Delivery path (starts with "/"): /{cloudName?}/{type?}/{transformation?}/{v<version>?}/{publicId}{.ext?}.
     * Public id segments are encoded like encodeURIComponent; "/" separators are kept.
     */
    public static function buildPath(?string $cloudName, ?string $category, string $publicId, ?string $extension = null, string $transformation = '', ?int $version = null): string
    {
        $parts = [];
        if ($cloudName !== null && $cloudName !== '') {
            $parts[] = $cloudName;
        }
        if ($category !== null) {
            $parts[] = self::CATEGORY_SEGMENTS[$category] ?? throw new TransformationException(sprintf('Unknown category "%s"', $category));
        }
        if ($transformation !== '') {
            $parts[] = $transformation;
        }
        if ($version !== null && $version !== 0) {
            $parts[] = 'v' . $version;
        }
        $encoded = implode('/', array_map(Util::encodeURIComponent(...), explode('/', $publicId)));
        $parts[] = $extension !== null && $extension !== '' ? $encoded . '.' . $extension : $encoded;

        return '/' . implode('/', $parts);
    }

    /**
     * Normalises a resource type to IMAGE / VIDEO / AUDIO / DOCUMENT / ARCHIVE (null when empty).
     *
     * @throws TransformationException for unknown types
     */
    public static function normalizeCategory(mixed $type): ?string
    {
        if ($type === null || $type === '' || $type === false) {
            return null;
        }
        if ($type instanceof \BackedEnum) {
            $type = $type->value;
        }
        if (!\is_string($type)) {
            throw new TransformationException('category must be a string');
        }
        $upper = strtoupper($type);
        if (isset(self::CATEGORY_SEGMENTS[$upper])) {
            return $upper;
        }
        $alias = self::TYPE_ALIASES[strtolower($type)] ?? null;
        if ($alias === null) {
            throw new TransformationException(sprintf('Unknown resource type "%s" (use image, video, audio, document or archive)', $type));
        }

        return $alias;
    }

    /** The exact string covered by a delivery signature: "<apiKey>\n<path>\n<exp>". */
    public static function signaturePayload(string $path, int $expiresAt, ?string $apiKey): string
    {
        return ($apiKey ?? '') . "\n" . $path . "\n" . $expiresAt;
    }

    /** base64url(HMAC-SHA256(secret, payload)) without "=" padding. */
    public static function sign(string $payload, string $apiSecret): string
    {
        return rtrim(strtr(base64_encode(hash_hmac('sha256', $payload, $apiSecret, true)), '+/', '-_'), '=');
    }

    /** @param array<string, mixed> $options Normalised options */
    private function build(string $publicId, array $options, float $now): string
    {
        $mediaUrl = $this->config->mediaUrl;
        if ($mediaUrl === null || $mediaUrl === '') {
            throw new ConfigurationException('mediaUrl is required to build delivery URLs');
        }
        if ($publicId === '') {
            throw new TransformationException('publicId is required');
        }
        $base = rtrim($mediaUrl, '/');
        $parsed = parse_url($base);
        if ($parsed === false || !isset($parsed['scheme'], $parsed['host'])) {
            throw new ConfigurationException(sprintf('mediaUrl "%s" is not an absolute URL', $mediaUrl));
        }
        $basePath = rtrim($parsed['path'] ?? '', '/');

        $format = null;
        if (Util::truthy($options['format'] ?? null)) {
            $format = strtolower(Util::stringify($options['format']));
            if ($format === 'jpeg') {
                $format = 'jpg';
            }
        }
        $path = self::buildPath(
            $this->config->cloudName,
            self::normalizeCategory($options['category'] ?? $options['resourceType'] ?? null),
            ltrim($publicId, '/'),
            $format,
            self::resolveTransformation($options),
            self::parseVersion($options['version'] ?? null),
        );

        $query = [];
        if (Util::truthy($options['signed'] ?? null)) {
            $apiKey = $this->config->apiKey;
            $apiSecret = $this->config->apiSecret;
            if ($apiKey === null || $apiKey === '' || $apiSecret === null || $apiSecret === '') {
                throw new ConfigurationException('Signed URLs need apiKey and apiSecret (server-side only). Browsers and mobile apps must ask your backend for a signed URL.');
            }
            $exp = self::expiry($options, $now);
            $query[] = ['exp', (string) $exp];
            $query[] = ['sig', self::sign(self::signaturePayload($basePath . $path, $exp, $apiKey), $apiSecret)];
            $query[] = ['key', $apiKey];
        }
        if (Util::truthy($options['download'] ?? null)) {
            $query[] = ['dl', '1'];
        }
        $pairs = [];
        foreach ($query as [$key, $value]) {
            $pairs[] = Util::encodeURIComponent($key) . '=' . Util::encodeURIComponent($value);
        }

        return $base . $path . ($pairs === [] ? '' : '?' . implode('&', $pairs));
    }

    /** @param array<string, mixed> $options */
    private static function expiry(array $options, float $now): int
    {
        $expiresAt = $options['expiresAt'] ?? null;
        if ($expiresAt !== null) {
            if ($expiresAt instanceof \DateTimeInterface) {
                return $expiresAt->getTimestamp();
            }

            return (int) floor(Transformation::toNumber('expiresAt', $expiresAt));
        }
        $expiresIn = $options['expiresIn'] ?? self::DEFAULT_EXPIRES_IN;

        return (int) floor($now) + (int) floor(Transformation::toNumber('expiresIn', $expiresIn));
    }

    private static function parseVersion(mixed $version): ?int
    {
        if ($version === null || $version === '' || $version === false) {
            return null;
        }
        $n = null;
        if (\is_int($version) || \is_float($version)) {
            $n = $version;
        } elseif (\is_string($version)) {
            $s = trim((string) preg_replace('/^v/i', '', $version));
            if ($s === '') {
                $n = 0;
            } elseif (is_numeric($s)) {
                $n = $s + 0;
            }
        }
        if ($n === null || (\is_float($n) && (!is_finite($n) || floor($n) !== $n)) || $n < 0) {
            throw new TransformationException('version must be a positive integer');
        }
        $n = (int) $n;

        return $n === 0 ? null : $n;
    }

    /**
     * @param array<array-key, mixed> $step
     *
     * @return array<string, mixed>
     */
    private static function scaleStep(array $step, int $width): array
    {
        $step = Util::normalizeKeys($step, Transformation::ALIASES, TransformationException::class);
        $w0 = self::numeric($step['width'] ?? null);
        $h0 = self::numeric($step['height'] ?? null);
        $step['width'] = $width;
        if ($w0 !== null && $h0 !== null && $w0 > 1 && $h0 > 1) {
            $step['height'] = (int) floor($h0 * $width / $w0 + 0.5);
        }

        return $step;
    }

    private static function numeric(mixed $value): int|float|null
    {
        if (\is_int($value) || (\is_float($value) && is_finite($value))) {
            return $value;
        }
        if (\is_string($value) && is_numeric(trim($value))) {
            return trim($value) + 0;
        }

        return null;
    }

    private function now(): float
    {
        $clock = $this->config->clock;

        return $clock !== null ? (float) $clock() : (float) time();
    }
}
