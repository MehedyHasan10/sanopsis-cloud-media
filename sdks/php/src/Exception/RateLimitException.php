<?php

declare(strict_types=1);

namespace CloudMedia\Exception;

/**
 * 429 Too Many Requests. Retried automatically (up to maxRetries) unless the server asks to
 * wait longer than maxRetryDelay; then this exception is thrown immediately.
 */
final class RateLimitException extends ApiException
{
    /** Seconds the server asked us to wait (Retry-After header or details.retryAfterSeconds), when known. */
    public function getRetryAfter(): ?float
    {
        return self::retryAfterSeconds($this->getHeaders(), $this->getDetails());
    }
}
