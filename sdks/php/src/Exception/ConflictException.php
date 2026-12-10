<?php

declare(strict_types=1);

namespace CloudMedia\Exception;

/** 409 Conflict, e.g. a public id that already exists without overwrite. */
final class ConflictException extends ApiException
{
}
