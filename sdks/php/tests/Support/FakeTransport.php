<?php

declare(strict_types=1);

namespace CloudMedia\Tests\Support;

use CloudMedia\Http\Request;
use CloudMedia\Http\Response;
use CloudMedia\Http\TransportInterface;

/**
 * Recording test double: returns queued responses (or calls a handler) and keeps every request
 * together with its fully-read body.
 */
final class FakeTransport implements TransportInterface
{
    /** @var list<Request> */
    public array $requests = [];

    /** @var list<string> */
    public array $bodies = [];

    /** @var list<Response|\Throwable> */
    private array $queue = [];

    /** @var (\Closure(Request, string): Response)|null */
    private ?\Closure $handler = null;

    /** @param (\Closure(Request, string): Response)|null $handler */
    public function __construct(?\Closure $handler = null)
    {
        $this->handler = $handler;
    }

    public function queue(Response|\Throwable ...$responses): self
    {
        foreach ($responses as $response) {
            $this->queue[] = $response;
        }

        return $this;
    }

    public function send(Request $request): Response
    {
        $body = $request->getBodyAsString();
        $this->requests[] = $request;
        $this->bodies[] = $body;

        if ($this->handler !== null) {
            $response = ($this->handler)($request, $body);
        } else {
            $next = array_shift($this->queue);
            if ($next === null) {
                throw new \LogicException(sprintf('No response queued for %s %s', $request->getMethod(), $request->getUrl()));
            }
            if ($next instanceof \Throwable) {
                throw $next;
            }
            $response = $next;
        }

        $sink = $request->getSink();
        if ($sink !== null && $response->isSuccessful()) {
            fwrite($sink, $response->getBody());

            return new Response($response->getStatusCode(), $response->getHeaders(), '', $response->getReasonPhrase());
        }

        return $response;
    }

    public function reset(): void
    {
        $this->requests = [];
        $this->bodies = [];
    }

    /** "METHOD /path?query" of every request (scheme and host stripped). */
    public function summary(): array
    {
        return array_map(static function (Request $request): string {
            $url = $request->getUrl();
            $path = (string) parse_url($url, \PHP_URL_PATH);
            $query = parse_url($url, \PHP_URL_QUERY);

            return $request->getMethod() . ' ' . $path . ($query !== null && $query !== false ? '?' . $query : '');
        }, $this->requests);
    }

    /**
     * Decoded query string of a request.
     *
     * @return array<string, string>
     */
    public static function query(Request $request): array
    {
        $query = parse_url($request->getUrl(), \PHP_URL_QUERY);
        if (!\is_string($query) || $query === '') {
            return [];
        }
        $out = [];
        foreach (explode('&', $query) as $pair) {
            [$key, $value] = array_pad(explode('=', $pair, 2), 2, '');
            $out[rawurldecode($key)] = rawurldecode($value);
        }

        return $out;
    }

    public static function asset(array $overrides = []): array
    {
        return $overrides + [
            'id' => 'a1',
            'projectId' => 'p1',
            'publicId' => 'products/shoe',
            'filename' => 'shoe.jpg',
            'format' => 'jpg',
            'category' => 'IMAGE',
            'size' => 3,
            'status' => 'READY',
            'access' => 'PUBLIC',
            'version' => 1,
            'tags' => [],
        ];
    }
}
