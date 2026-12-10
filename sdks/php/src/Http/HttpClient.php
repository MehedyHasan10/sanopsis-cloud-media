<?php

declare(strict_types=1);

namespace CloudMedia\Http;

use CloudMedia\CloudMedia;
use CloudMedia\Config;
use CloudMedia\Exception\ApiException;
use CloudMedia\Exception\CloudMediaException;
use CloudMedia\Exception\ConfigurationException;
use CloudMedia\Exception\ConnectionException;
use CloudMedia\Util;

/**
 * API transport: base URL, authentication, query / JSON encoding, retries and error mapping.
 *
 * - Base URL: apiUrl without trailing "/" plus "/api/v1" unless already present.
 * - Headers: Authorization: Basic base64(apiKey:apiSecret) (or Bearer accessToken),
 *   Accept: application/json, User-Agent: cloudmedia-php/<version>.
 * - Retries (maxRetries, default 2) on 429, 5xx and connection errors / timeouts. The delay is the
 *   Retry-After header, else details.retryAfterSeconds, else 0.5 s * 2^attempt with +-25 % jitter
 *   (capped at maxRetryDelay). A server-requested delay above maxRetryDelay is not retried.
 */
final class HttpClient
{
    private readonly TransportInterface $transport;

    private readonly \Closure $sleeper;

    public function __construct(private readonly Config $config, ?TransportInterface $transport = null)
    {
        $this->transport = $transport ?? new CurlTransport($config->connectTimeout);
        $this->sleeper = $config->sleeper ?? static function (float $seconds): void {
            if ($seconds > 0) {
                usleep((int) round($seconds * 1_000_000));
            }
        };
    }

    public function getConfig(): Config
    {
        return $this->config;
    }

    public function getTransport(): TransportInterface
    {
        return $this->transport;
    }

    /** "https://api.example.com/" -> "https://api.example.com/api/v1" (kept when it already ends with /api/v1). */
    public static function apiBase(string $apiUrl): string
    {
        $trimmed = rtrim($apiUrl, '/');

        return preg_match('#/api/v1$#D', $trimmed) === 1 ? $trimmed : $trimmed . '/api/v1';
    }

    /**
     * Absolute API URL for a path relative to /api/v1.
     *
     * @param array<string, mixed> $query
     */
    public function url(string $path, array $query = []): string
    {
        $apiUrl = $this->config->apiUrl;
        if ($apiUrl === null || $apiUrl === '') {
            throw new ConfigurationException('apiUrl is required for API calls');
        }

        return self::apiBase($apiUrl) . ($path === '' || $path[0] === '/' ? $path : '/' . $path) . self::encodeQuery($query);
    }

    /**
     * Query string ("?a=1&b=x,y" or ""): null / empty values skipped, lists comma-joined, booleans
     * "true"/"false", dates as ISO-8601 UTC, keys and values encoded like encodeURIComponent.
     *
     * @param array<string, mixed> $query
     */
    public static function encodeQuery(array $query): string
    {
        $parts = [];
        foreach ($query as $key => $value) {
            if ($value === null || $value === '') {
                continue;
            }
            if (\is_array($value)) {
                $string = implode(',', array_map(Util::stringify(...), array_values($value)));
            } else {
                $string = Util::stringify($value);
            }
            if ($string === '') {
                continue;
            }
            $parts[] = Util::encodeURIComponent((string) $key) . '=' . Util::encodeURIComponent($string);
        }

        return $parts === [] ? '' : '?' . implode('&', $parts);
    }

    /** @return array<string, string> The Authorization header for the configured credentials (or none). */
    public function authHeaders(): array
    {
        $c = $this->config;
        if ($c->apiKey !== null && $c->apiKey !== '' && $c->apiSecret !== null && $c->apiSecret !== '') {
            return ['Authorization' => 'Basic ' . base64_encode($c->apiKey . ':' . $c->apiSecret)];
        }
        if ($c->accessToken !== null && $c->accessToken !== '') {
            return ['Authorization' => 'Bearer ' . $c->accessToken];
        }

        return [];
    }

    /**
     * Sends a request and decodes the response: JSON -> array / scalar, 204 or empty body -> null,
     * anything else -> string.
     *
     * Options:
     *   - query:      array (see encodeQuery())
     *   - json:       body serialised as JSON (Content-Type: application/json)
     *   - body:       raw string or BodyStreamInterface (e.g. Multipart)
     *   - headers:    extra headers (win over defaults)
     *   - auth:       false to omit the Authorization header (upload tokens, signed uploads)
     *   - raw:        true to return the body bytes undecoded
     *   - sink:       resource to stream a 2xx body into (returns null)
     *   - timeout:    seconds for this request
     *   - maxRetries: retries for this request
     *
     * @param array<string, mixed> $options
     *
     * @throws CloudMediaException
     */
    public function request(string $method, string $path, array $options = []): mixed
    {
        $response = $this->send($method, $path, $options);
        if (!empty($options['raw'])) {
            return $response->getBody();
        }
        if (isset($options['sink'])) {
            return null;
        }

        return self::decode($response);
    }

    /**
     * Like request() but always returns an array (an empty body becomes []).
     *
     * @param array<string, mixed> $options
     *
     * @return array<array-key, mixed>
     */
    public function requestArray(string $method, string $path, array $options = []): array
    {
        $result = $this->request($method, $path, $options);
        if ($result === null) {
            return [];
        }
        if (!\is_array($result)) {
            throw new CloudMediaException(sprintf('Unexpected non-JSON response from %s %s', $method, $path));
        }

        return $result;
    }

    /**
     * Sends with retries and returns the successful (2xx) response. Throws typed exceptions otherwise.
     *
     * @param array<string, mixed> $options See request()
     *
     * @throws CloudMediaException
     */
    public function send(string $method, string $path, array $options = []): Response
    {
        $url = $this->url($path, \is_array($options['query'] ?? null) ? $options['query'] : []);
        $maxRetries = isset($options['maxRetries']) ? (int) $options['maxRetries'] : $this->config->maxRetries;
        $timeout = isset($options['timeout']) ? (float) $options['timeout'] : $this->config->timeout;

        $headers = ['Accept' => 'application/json'];
        foreach ($this->config->headers as $name => $value) {
            self::setHeader($headers, $name, $value);
        }
        self::setHeader($headers, 'User-Agent', 'cloudmedia-php/' . CloudMedia::VERSION);
        if (($options['auth'] ?? true) !== false) {
            foreach ($this->authHeaders() as $name => $value) {
                self::setHeader($headers, $name, $value);
            }
        }
        $body = $options['body'] ?? null;
        if (\array_key_exists('json', $options)) {
            self::setHeader($headers, 'Content-Type', 'application/json');
            $body = self::encodeJson($options['json']);
        }
        if ($body !== null && !\is_string($body) && !$body instanceof BodyStreamInterface) {
            throw new CloudMediaException('Request body must be a string or a BodyStreamInterface');
        }
        foreach ((array) ($options['headers'] ?? []) as $name => $value) {
            self::setHeader($headers, (string) $name, Util::stringify($value));
        }

        $sink = $options['sink'] ?? null;
        if ($sink !== null && !\is_resource($sink)) {
            throw new CloudMediaException('sink must be a writable stream resource');
        }
        $sinkStart = $sink !== null ? ftell($sink) : false;

        for ($attempt = 0; ; ++$attempt) {
            if ($attempt > 0 && $body instanceof BodyStreamInterface && !$body->rewind()) {
                throw new CloudMediaException(sprintf('Cannot retry %s %s: the request body cannot be rewound', $method, $path));
            }
            $request = new Request($method, $url, $headers, $body, $timeout, $sink);
            try {
                $response = $this->transport->send($request);
            } catch (ConnectionException $e) {
                if ($attempt < $maxRetries && self::resetSink($sink, $sinkStart)) {
                    ($this->sleeper)($this->backoffDelay($attempt));
                    continue;
                }
                throw $e;
            }
            if ($response->isSuccessful()) {
                return $response;
            }
            $error = ApiException::fromResponse($response);
            $status = $response->getStatusCode();
            if (($status === 429 || $status >= 500) && $attempt < $maxRetries) {
                $after = ApiException::retryAfterSeconds($response->getHeaders(), $error->getDetails(), $this->now());
                $delay = $after ?? $this->backoffDelay($attempt);
                if ($delay <= $this->config->maxRetryDelay) {
                    ($this->sleeper)($delay);
                    continue;
                }
            }
            throw $error;
        }
    }

    /** Exponential back-off with jitter: ~0.5 s, 1 s, 2 s, ... capped at maxRetryDelay. */
    public function backoffDelay(int $attempt): float
    {
        $max = $this->config->maxRetryDelay;
        $base = min($max, 0.5 * (2 ** min($attempt, 30)));
        $jitter = 0.75 + (mt_rand() / mt_getrandmax()) * 0.5;

        return min($max, $base * $jitter);
    }

    /** Decodes a response body (JSON when the content type says so or it looks like JSON). */
    public static function decode(Response $response): mixed
    {
        if ($response->getStatusCode() === 204) {
            return null;
        }
        $text = $response->getBody();
        if ($text === '') {
            return null;
        }
        $contentType = $response->getHeader('content-type') ?? '';
        if (str_contains($contentType, 'json') || preg_match('/^\s*[\[{"]/', $text) === 1) {
            try {
                return json_decode($text, true, 512, \JSON_THROW_ON_ERROR | \JSON_BIGINT_AS_STRING);
            } catch (\JsonException) {
                // Not JSON after all: fall through.
            }
        }

        return $text;
    }

    /** JSON encoding: an empty top-level array becomes "{}", dates become ISO-8601 strings. */
    public static function encodeJson(mixed $data): string
    {
        if ($data === []) {
            return '{}';
        }
        try {
            return json_encode(self::prepareJson($data), \JSON_THROW_ON_ERROR | \JSON_UNESCAPED_SLASHES | \JSON_UNESCAPED_UNICODE);
        } catch (\JsonException $e) {
            throw new CloudMediaException('Could not encode the request body as JSON: ' . $e->getMessage(), previous: $e);
        }
    }

    private static function prepareJson(mixed $data): mixed
    {
        if ($data instanceof \DateTimeInterface) {
            return Util::isoDate($data);
        }
        if (\is_array($data)) {
            foreach ($data as $key => $value) {
                $data[$key] = self::prepareJson($value);
            }
        }

        return $data;
    }

    /**
     * Sets a header, replacing any existing header with the same name (case-insensitive).
     *
     * @param array<string, string> $headers
     */
    private static function setHeader(array &$headers, string $name, string $value): void
    {
        foreach (array_keys($headers) as $key) {
            if (strcasecmp((string) $key, $name) === 0) {
                unset($headers[$key]);
            }
        }
        $headers[$name] = $value;
    }

    /**
     * Before retrying a download, drop what a failed attempt wrote into the sink.
     *
     * @param resource|null $sink
     */
    private static function resetSink($sink, int|false $start): bool
    {
        if ($sink === null) {
            return true;
        }
        $position = ftell($sink);
        if ($start === false || $position === false) {
            return false;
        }
        if ($position === $start) {
            return true;
        }

        return fseek($sink, $start) === 0 && ftruncate($sink, $start);
    }

    private function now(): float
    {
        $clock = $this->config->clock;

        return $clock !== null ? (float) $clock() : microtime(true);
    }
}
