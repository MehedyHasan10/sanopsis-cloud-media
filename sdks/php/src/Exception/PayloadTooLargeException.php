<?php

declare(strict_types=1);

namespace CloudMedia\Exception;

/** 413 Payload Too Large: the file exceeds the single-request or plan limit (use a resumable upload). */
final class PayloadTooLargeException extends ApiException
{
}
