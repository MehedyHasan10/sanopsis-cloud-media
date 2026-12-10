<?php

declare(strict_types=1);

namespace CloudMedia\Http;

use CloudMedia\Exception\ConnectionException;
use CloudMedia\Exception\TimeoutException;

/**
 * Sends one HTTP request. Implementations must NOT throw for HTTP error statuses (the client maps
 * them to typed exceptions and decides about retries); they throw ConnectionException /
 * TimeoutException when no response was received.
 *
 * When the request has a sink and the response is 2xx, the body must be written to the sink and
 * the returned Response body left empty. Non-2xx bodies are always returned in the Response.
 *
 * Plug your own implementation (e.g. one backed by a PSR-18 client) into the CloudMedia constructor.
 */
interface TransportInterface
{
    /**
     * @throws ConnectionException when the request could not be completed
     * @throws TimeoutException    when the request timed out
     */
    public function send(Request $request): Response;
}
