<?php

declare(strict_types=1);

namespace CloudMedia;

use CloudMedia\Exception\CloudMediaException;
use CloudMedia\Exception\ConfigurationException;

/**
 * Cloudinary-style signed upload parameters (server-side only).
 *
 *   signature = lowercase hex HMAC-SHA256(apiSecret, "k1=v1&k2=v2...")
 *
 * over every form field except `file`, `api_key` and `signature` (and null / empty values), sorted
 * by key in byte order. Your backend signs; the browser posts the returned fields plus the file to
 * POST /upload without any Authorization header.
 */
final class Signature
{
    /** Fields never covered by the signature. */
    public const EXCLUDED_FIELDS = ['file', 'api_key', 'signature'];

    private function __construct()
    {
    }

    /**
     * The canonical string covered by an upload signature.
     *
     * Values become strings (bool -> "true"/"false", lists -> comma-joined, numbers as decimal).
     *
     * @param array<array-key, mixed> $params
     */
    public static function payload(array $params): string
    {
        $pairs = [];
        foreach (self::fields($params) as $key => $value) {
            $pairs[] = $key . '=' . $value;
        }

        return implode('&', $pairs);
    }

    /** Lowercase hex HMAC-SHA256 of a payload. */
    public static function compute(string $payload, string $apiSecret): string
    {
        return hash_hmac('sha256', $payload, $apiSecret);
    }

    /**
     * Returns the form fields for a signed upload: the given fields (as strings) plus `api_key`,
     * `timestamp` and `signature`.
     *
     * @param array<array-key, mixed> $params    Upload fields (folder, publicId, tags, ...); may contain `timestamp`
     * @param int|null                $timestamp Unix seconds (default: $params['timestamp'] or now)
     * @param \Closure|null           $clock     fn(): float current unix time (tests)
     *
     * @return array<string, string>
     *
     * @throws ConfigurationException when apiKey / apiSecret are missing
     */
    public static function sign(?string $apiKey, ?string $apiSecret, array $params = [], ?int $timestamp = null, ?\Closure $clock = null): array
    {
        if ($apiKey === null || $apiKey === '' || $apiSecret === null || $apiSecret === '') {
            throw new ConfigurationException('signUploadParams needs apiKey and apiSecret (server-side only)');
        }
        $fields = [];
        foreach ($params as $key => $value) {
            $key = (string) $key;
            if (\in_array($key, self::EXCLUDED_FIELDS, true)) {
                continue;
            }
            $string = Util::formValue($value);
            if ($string !== null && $string !== '') {
                $fields[$key] = $string;
            }
        }
        if ($timestamp === null) {
            if (isset($fields['timestamp'])) {
                $raw = trim($fields['timestamp']);
                if (!is_numeric($raw)) {
                    throw new CloudMediaException('timestamp must be a unix timestamp in seconds');
                }
                $timestamp = (int) floor((float) $raw);
            } else {
                $timestamp = (int) floor($clock !== null ? (float) $clock() : microtime(true));
            }
        }
        $fields['timestamp'] = (string) $timestamp;

        $signed = [];
        foreach ($fields as $key => $value) {
            $signed[(string) $key] = $value;
        }
        $signed['api_key'] = $apiKey;
        $signed['signature'] = self::compute(self::payload($fields), $apiSecret);

        return $signed;
    }

    /**
     * Filtered, stringified and byte-order sorted fields.
     *
     * @param array<array-key, mixed> $params
     *
     * @return array<array-key, string>
     */
    private static function fields(array $params): array
    {
        $flat = [];
        foreach ($params as $key => $value) {
            if (\in_array((string) $key, self::EXCLUDED_FIELDS, true)) {
                continue;
            }
            $string = Util::formValue($value);
            if ($string !== null && $string !== '') {
                $flat[$key] = $string;
            }
        }
        ksort($flat, \SORT_STRING);

        return $flat;
    }
}
