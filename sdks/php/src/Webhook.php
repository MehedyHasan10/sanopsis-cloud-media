<?php

declare(strict_types=1);

namespace CloudMedia;

use CloudMedia\Exception\ConfigurationException;
use CloudMedia\Exception\WebhookSignatureException;

/**
 * Webhook signature verification.
 *
 * Deliveries are POST JSON `{ id, event, createdAt, projectId, data }` with the header
 *
 *   X-CloudMedia-Signature: t=<unix>,v1=<hex>[,v1=<hex>...]
 *
 * where v1 = hex(HMAC-SHA256(secret, "<t>." . rawBody)). Several v1 values are sent while a secret
 * is being rotated. ALWAYS pass the raw request body (file_get_contents('php://input'),
 * $request->getContent()), never re-encoded JSON.
 *
 *   $event = Webhook::constructEvent(file_get_contents('php://input'), Webhook::headerFromGlobals(), $secret);
 */
final class Webhook
{
    public const SIGNATURE_HEADER = 'X-CloudMedia-Signature';

    public const DEFAULT_TOLERANCE = 300;

    private function __construct()
    {
    }

    /**
     * Parses `t=<unix>,v1=<hex>[,v1=<hex>...]`. Returns null when malformed (no valid t or no valid v1).
     *
     * @return array{timestamp: int, signatures: list<string>}|null
     */
    public static function parseHeader(?string $header): ?array
    {
        if ($header === null || $header === '') {
            return null;
        }
        $timestamp = null;
        $signatures = [];
        foreach (explode(',', $header) as $part) {
            $i = strpos($part, '=');
            if ($i === false || $i === 0) {
                continue;
            }
            $key = trim(substr($part, 0, $i));
            $value = trim(substr($part, $i + 1));
            if ($key === 't' && preg_match('/^\d{1,12}$/D', $value) === 1) {
                $timestamp = (int) $value;
            } elseif ($key === 'v1' && preg_match('/^[0-9a-fA-F]{64}$/D', $value) === 1) {
                $signatures[] = strtolower($value);
            }
        }
        if ($timestamp === null || $signatures === []) {
            return null;
        }

        return ['timestamp' => $timestamp, 'signatures' => $signatures];
    }

    /**
     * True when the signature header is well-formed, fresh (|now - t| <= tolerance) and one of its
     * v1 values matches (constant-time comparison).
     *
     * @param string      $rawBody   Raw request body bytes
     * @param string|null $header    X-CloudMedia-Signature header value
     * @param string      $secret    Webhook signing secret
     * @param int         $tolerance Maximum age / clock skew in seconds (default 300)
     * @param int|null    $now       Current unix time (tests)
     *
     * @throws ConfigurationException when the secret is empty
     */
    public static function verify(string $rawBody, ?string $header, string $secret, int $tolerance = self::DEFAULT_TOLERANCE, ?int $now = null): bool
    {
        try {
            self::assertValid($rawBody, $header, $secret, $tolerance, $now);

            return true;
        } catch (WebhookSignatureException) {
            return false;
        }
    }

    /**
     * Like verify() but throws WebhookSignatureException with the reason.
     *
     * @throws WebhookSignatureException|ConfigurationException
     */
    public static function assertValid(string $rawBody, ?string $header, string $secret, int $tolerance = self::DEFAULT_TOLERANCE, ?int $now = null): void
    {
        if ($secret === '') {
            throw new ConfigurationException('Webhook secret is required');
        }
        $parsed = self::parseHeader($header);
        if ($parsed === null) {
            throw new WebhookSignatureException(sprintf('Missing or malformed %s header', self::SIGNATURE_HEADER));
        }
        $now ??= time();
        if (abs($now - $parsed['timestamp']) > $tolerance) {
            throw new WebhookSignatureException('Webhook timestamp is outside the tolerance window');
        }
        $expected = self::computeSignature($rawBody, $secret, $parsed['timestamp']);
        $matched = false;
        foreach ($parsed['signatures'] as $signature) {
            // Compare against every candidate (no early exit) in constant time.
            $matched = hash_equals($expected, $signature) || $matched;
        }
        if (!$matched) {
            throw new WebhookSignatureException('Webhook signature does not match');
        }
    }

    /**
     * Verifies the signature and returns the decoded JSON event as an associative array.
     *
     * @return array<string, mixed>
     *
     * @throws WebhookSignatureException when the signature is invalid or the body is not a JSON object
     */
    public static function constructEvent(string $rawBody, ?string $header, string $secret, int $tolerance = self::DEFAULT_TOLERANCE, ?int $now = null): array
    {
        self::assertValid($rawBody, $header, $secret, $tolerance, $now);
        try {
            $event = json_decode($rawBody, true, 512, \JSON_THROW_ON_ERROR);
        } catch (\JsonException $e) {
            throw new WebhookSignatureException('Webhook body is not valid JSON', previous: $e);
        }
        if (!\is_array($event)) {
            throw new WebhookSignatureException('Webhook body is not a JSON object');
        }

        return $event;
    }

    /** hex(HMAC-SHA256(secret, "<timestamp>." . rawBody)). */
    public static function computeSignature(string $rawBody, string $secret, int $timestamp): string
    {
        return hash_hmac('sha256', $timestamp . '.' . $rawBody, $secret);
    }

    /** Builds a signature header value, e.g. to test your webhook endpoint. */
    public static function sign(string $rawBody, string $secret, ?int $timestamp = null): string
    {
        $timestamp ??= time();

        return 't=' . $timestamp . ',v1=' . self::computeSignature($rawBody, $secret, $timestamp);
    }

    /**
     * Reads the signature header in plain PHP (from $_SERVER['HTTP_X_CLOUDMEDIA_SIGNATURE'] or
     * getallheaders()).
     *
     * @param array<string, mixed>|null $server Defaults to $_SERVER
     */
    public static function headerFromGlobals(?array $server = null): ?string
    {
        $useGlobals = $server === null;
        $server ??= $_SERVER;
        $value = $server['HTTP_X_CLOUDMEDIA_SIGNATURE'] ?? null;
        if (\is_string($value)) {
            return $value;
        }
        if ($useGlobals && \function_exists('getallheaders')) {
            $headers = getallheaders();
            if (\is_array($headers)) {
                foreach ($headers as $name => $headerValue) {
                    if (strcasecmp((string) $name, self::SIGNATURE_HEADER) === 0 && \is_string($headerValue)) {
                        return $headerValue;
                    }
                }
            }
        }

        return null;
    }
}
