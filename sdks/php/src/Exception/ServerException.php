<?php

declare(strict_types=1);

namespace CloudMedia\Exception;

/** 5xx: the server failed (retried automatically up to maxRetries). */
final class ServerException extends ApiException
{
}
