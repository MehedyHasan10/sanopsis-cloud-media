<?php

declare(strict_types=1);

namespace CloudMedia\Exception;

/** 403 Forbidden: the credentials are valid but lack the required scope or role. */
final class PermissionDeniedException extends ApiException
{
}
