<?php

declare(strict_types=1);

namespace CloudMedia\Exception;

/**
 * No HTTP response was received: DNS, TCP or TLS failure, connection reset, ...
 * Retried automatically up to maxRetries. getStatusCode() is 0.
 */
class ConnectionException extends CloudMediaException
{
}
