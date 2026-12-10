<?php

declare(strict_types=1);

namespace CloudMedia\Exception;

/** Webhook signature header missing, malformed, expired or not matching, or the body is not valid JSON. */
final class WebhookSignatureException extends CloudMediaException
{
}
