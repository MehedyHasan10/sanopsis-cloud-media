<?php

declare(strict_types=1);

namespace CloudMedia\Exception;

/** 400 Bad Request or 422 Unprocessable Entity: the request was rejected by validation (see getDetails()). */
final class ValidationException extends ApiException
{
}
