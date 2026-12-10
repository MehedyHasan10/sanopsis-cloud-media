<?php

declare(strict_types=1);

namespace CloudMedia\Exception;

/**
 * Base class of every exception thrown by the SDK.
 *
 * Catch this class to handle every SDK failure; catch a subclass (NotFoundException,
 * RateLimitException, ConnectionException, ...) for specific handling.
 */
class CloudMediaException extends \RuntimeException
{
    private readonly int $statusCode;

    private readonly ?string $requestId;

    private readonly mixed $details;

    private readonly ?string $errorName;

    /**
     * @param int         $statusCode HTTP status code, 0 when no response was received
     * @param string|null $requestId  Request id from the error envelope or the X-Request-Id header
     * @param mixed       $details    Machine-readable details from the error envelope
     * @param string|null $errorName  Reason phrase from the envelope ("Not Found", ...)
     */
    public function __construct(
        string $message = '',
        int $statusCode = 0,
        ?string $requestId = null,
        mixed $details = null,
        ?string $errorName = null,
        ?\Throwable $previous = null,
    ) {
        parent::__construct($message, $statusCode, $previous);
        $this->statusCode = $statusCode;
        $this->requestId = $requestId;
        $this->details = $details;
        $this->errorName = $errorName;
    }

    /** HTTP status code, or 0 when no response was received (network error, timeout, local validation). */
    public function getStatusCode(): int
    {
        return $this->statusCode;
    }

    /** Request id (quote it when contacting support), when known. */
    public function getRequestId(): ?string
    {
        return $this->requestId;
    }

    /** Machine-readable details from the error envelope (validation messages, retryAfterSeconds, ...). */
    public function getDetails(): mixed
    {
        return $this->details;
    }

    /** Reason phrase from the error envelope, e.g. "Not Found". */
    public function getErrorName(): ?string
    {
        return $this->errorName;
    }
}
