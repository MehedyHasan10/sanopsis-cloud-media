<?php

declare(strict_types=1);

namespace CloudMedia\Exception;

use CloudMedia\Http\Response;

/**
 * The API answered with a non-2xx status code.
 *
 * The error envelope is `{ statusCode, error, message, requestId, details? }`; the request id
 * falls back to the `X-Request-Id` response header.
 */
class ApiException extends CloudMediaException
{
    /** @var array<string, string> */
    private readonly array $headers;

    private readonly mixed $body;

    /**
     * @param array<string, string> $headers Response headers (lower-cased names)
     * @param mixed                 $body    Parsed response body (envelope array or raw text)
     */
    public function __construct(
        string $message,
        int $statusCode,
        ?string $requestId = null,
        mixed $details = null,
        ?string $errorName = null,
        array $headers = [],
        mixed $body = null,
        ?\Throwable $previous = null,
    ) {
        parent::__construct($message, $statusCode, $requestId, $details, $errorName, $previous);
        $this->headers = $headers;
        $this->body = $body;
    }

    /** @return array<string, string> Response headers with lower-cased names. */
    public function getHeaders(): array
    {
        return $this->headers;
    }

    public function getHeader(string $name): ?string
    {
        return $this->headers[strtolower($name)] ?? null;
    }

    /** Parsed response body: the decoded envelope array, the raw text, or null. */
    public function getBody(): mixed
    {
        return $this->body;
    }

    /** Builds the typed exception for an error response. */
    public static function fromResponse(Response $response): self
    {
        $status = $response->getStatusCode();
        $headers = $response->getHeaders();
        $text = $response->getBody();
        $body = null;
        if ($text !== '') {
            try {
                $body = json_decode($text, true, 512, \JSON_THROW_ON_ERROR);
            } catch (\JsonException) {
                $body = $text;
            }
        }
        $envelope = \is_array($body) ? $body : [];

        if (isset($envelope['message']) && \is_string($envelope['message']) && $envelope['message'] !== '') {
            $message = $envelope['message'];
        } elseif (\is_string($body) && $body !== '') {
            $message = preg_match('/\A.{0,500}/su', $body, $m) === 1 ? $m[0] : substr($body, 0, 500);
        } else {
            $message = 'HTTP ' . $status;
        }

        $errorName = isset($envelope['error']) && \is_string($envelope['error']) ? $envelope['error'] : $response->getReasonPhrase();
        $requestId = isset($envelope['requestId']) && \is_string($envelope['requestId']) ? $envelope['requestId'] : ($headers['x-request-id'] ?? null);

        return self::create($status, $message, $requestId, $envelope['details'] ?? null, $errorName, $headers, $body);
    }

    /**
     * Maps a status code to its exception class:
     * 400/422 Validation, 401 Authentication, 403 PermissionDenied, 404 NotFound, 409 Conflict,
     * 413 PayloadTooLarge, 429 RateLimit, 5xx Server, anything else ApiException.
     *
     * @param array<string, string> $headers
     */
    public static function create(
        int $statusCode,
        string $message,
        ?string $requestId = null,
        mixed $details = null,
        ?string $errorName = null,
        array $headers = [],
        mixed $body = null,
    ): self {
        $args = [$message, $statusCode, $requestId, $details, $errorName, $headers, $body];

        return match (true) {
            $statusCode === 400, $statusCode === 422 => new ValidationException(...$args),
            $statusCode === 401 => new AuthenticationException(...$args),
            $statusCode === 403 => new PermissionDeniedException(...$args),
            $statusCode === 404 => new NotFoundException(...$args),
            $statusCode === 409 => new ConflictException(...$args),
            $statusCode === 413 => new PayloadTooLargeException(...$args),
            $statusCode === 429 => new RateLimitException(...$args),
            $statusCode >= 500 => new ServerException(...$args),
            default => new self(...$args),
        };
    }

    /**
     * Seconds the server asked us to wait: the `Retry-After` header (delta seconds or HTTP date),
     * else `details.retryAfterSeconds`, else null.
     *
     * @param array<string, string> $headers Lower-cased header names
     * @param float|null            $now     Current unix time (for tests)
     */
    public static function retryAfterSeconds(array $headers, mixed $details, ?float $now = null): ?float
    {
        $raw = $headers['retry-after'] ?? null;
        if (\is_string($raw) && trim($raw) !== '') {
            $value = trim($raw);
            if (preg_match('/^\d+(\.\d+)?$/D', $value) === 1) {
                return (float) $value;
            }
            $timestamp = strtotime($value);
            if ($timestamp !== false) {
                return max(0.0, $timestamp - ($now ?? microtime(true)));
            }
        }
        if (\is_array($details) && \array_key_exists('retryAfterSeconds', $details)) {
            $n = $details['retryAfterSeconds'];
            if (\is_int($n) || \is_float($n) || (\is_string($n) && is_numeric($n))) {
                $seconds = (float) $n;
                if (is_finite($seconds) && $seconds >= 0) {
                    return $seconds;
                }
            }
        }

        return null;
    }
}
