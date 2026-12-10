<?php

declare(strict_types=1);

namespace CloudMedia\Exception;

/** The request did not complete within the configured timeout (retried like other connection errors). */
final class TimeoutException extends ConnectionException
{
}
