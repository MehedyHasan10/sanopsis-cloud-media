<?php

declare(strict_types=1);

namespace CloudMedia\Http;

use CloudMedia\Exception\CloudMediaException;

/** An outgoing HTTP request, as handed to a TransportInterface. */
final class Request
{
    /** @var array<string, string> */
    private readonly array $headers;

    /** @var resource|null */
    private $sink;

    /**
     * @param array<string, string>                 $headers Header name => value
     * @param string|BodyStreamInterface|null       $body    Raw body, streamed body, or none
     * @param float                                 $timeout Seconds for the whole exchange (0 = none)
     * @param resource|null                         $sink    When set, a 2xx response body is written here instead of being buffered
     */
    public function __construct(
        private readonly string $method,
        private readonly string $url,
        array $headers = [],
        private readonly string|BodyStreamInterface|null $body = null,
        private readonly float $timeout = 60.0,
        $sink = null,
    ) {
        foreach ($headers as $name => $value) {
            if (preg_match('/[\r\n]/', $name . $value) === 1) {
                throw new CloudMediaException(sprintf('Header "%s" contains a line break', $name));
            }
        }
        if ($sink !== null && !\is_resource($sink)) {
            throw new CloudMediaException('The response sink must be a stream resource');
        }
        $this->headers = $headers;
        $this->sink = $sink;
    }

    public function getMethod(): string
    {
        return $this->method;
    }

    public function getUrl(): string
    {
        return $this->url;
    }

    /** @return array<string, string> */
    public function getHeaders(): array
    {
        return $this->headers;
    }

    /** Header value by case-insensitive name. */
    public function getHeader(string $name): ?string
    {
        foreach ($this->headers as $key => $value) {
            if (strcasecmp((string) $key, $name) === 0) {
                return $value;
            }
        }

        return null;
    }

    public function getBody(): string|BodyStreamInterface|null
    {
        return $this->body;
    }

    /** The whole body as a string (reads a streamed body completely, then rewinds it). */
    public function getBodyAsString(): string
    {
        if ($this->body === null) {
            return '';
        }
        if (\is_string($this->body)) {
            return $this->body;
        }
        $this->body->rewind();
        $out = '';
        while (($chunk = $this->body->read(1048576)) !== '') {
            $out .= $chunk;
        }
        $this->body->rewind();

        return $out;
    }

    public function getTimeout(): float
    {
        return $this->timeout;
    }

    /** @return resource|null */
    public function getSink()
    {
        return $this->sink;
    }
}
