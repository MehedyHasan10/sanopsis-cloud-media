<?php

declare(strict_types=1);

namespace CloudMedia\Exception;

/** 401 Unauthorized: missing, wrong, expired or revoked credentials / upload token. */
final class AuthenticationException extends ApiException
{
}
