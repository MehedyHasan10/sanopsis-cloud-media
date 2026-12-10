<?php

declare(strict_types=1);

namespace CloudMedia\Http;

/** An HTTP response returned by a TransportInterface. */
final class Response
{
    /** @var array<string, string> */
    private readonly array $headers;

    /**
     * @param array<string, string> $headers Header name => value (names are lower-cased here;
     *                                        repeated headers joined with ", ")
     * @param string                $body    Response body ('' when it was written to a sink)
     */
    public function __construct(
        private readonly int $statusCode,
        array $headers = [],
        private readonly string $body = '',
        private readonly string $reasonPhrase = '',
    ) {
        $normalized = [];
        foreach ($headers as $name => $value) {
            $key = strtolower((string) $name);
            $normalized[$key] = isset($normalized[$key]) ? $normalized[$key] . ', ' . $value : $value;
        }
        $this->headers = $normalized;
    }

    /**
     * Convenience constructor for JSON responses (tests, custom transports).
     *
     * @param array<string, string> $headers
     */
    public static function json(int $statusCode, mixed $data, array $headers = []): self
    {
        $normalized = [];
        foreach ($headers as $name => $value) {
            $normalized[strtolower((string) $name)] = $value;
        }
        $normalized['content-type'] ??= 'application/json';

        return new self($statusCode, $normalized, json_encode($data, \JSON_THROW_ON_ERROR | \JSON_UNESCAPED_SLASHES | \JSON_UNESCAPED_UNICODE));
    }

    public function getStatusCode(): int
    {
        return $this->statusCode;
    }

    public function isSuccessful(): bool
    {
        return $this->statusCode >= 200 && $this->statusCode < 300;
    }

    /** @return array<string, string> Lower-cased header names. */
    public function getHeaders(): array
    {
        return $this->headers;
    }

    public function getHeader(string $name): ?string
    {
        return $this->headers[strtolower($name)] ?? null;
    }

    public function getBody(): string
    {
        return $this->body;
    }

    public function getReasonPhrase(): string
    {
        return $this->reasonPhrase;
    }
}
