<?php

declare(strict_types=1);

namespace CloudMedia;

use CloudMedia\Exception\ConfigurationException;

/**
 * Immutable client configuration.
 *
 * SECURITY: `apiSecret` is for server-side code only. Never ship it to browsers, mobile apps or
 * desktop apps: they must ask your backend for an upload token (CloudMedia::createUploadToken())
 * or for pre-signed upload fields (CloudMedia::signUploadParams()). var_dump()/print_r() of this
 * object mask the secret.
 *
 * Durations (timeout, connectTimeout, maxRetryDelay) are in SECONDS (floats allowed).
 */
final class Config
{
    public const DEFAULT_TIMEOUT = 60.0;
    public const DEFAULT_CONNECT_TIMEOUT = 10.0;
    public const DEFAULT_MAX_RETRIES = 2;
    public const DEFAULT_MAX_RETRY_DELAY = 60.0;
    public const DEFAULT_CHUNK_THRESHOLD = 33554432; // 32 MiB

    /** Keys accepted by fromArray() (camelCase). */
    public const KEYS = [
        'apiUrl',
        'mediaUrl',
        'cloudName',
        'apiKey',
        'apiSecret',
        'accessToken',
        'uploadToken',
        'timeout',
        'connectTimeout',
        'maxRetries',
        'maxRetryDelay',
        'chunkThreshold',
        'partSize',
        'headers',
        'sleeper',
        'clock',
    ];

    /** snake_case aliases accepted by fromArray(). */
    public const ALIASES = [
        'api_url' => 'apiUrl',
        'media_url' => 'mediaUrl',
        'cloud_name' => 'cloudName',
        'api_key' => 'apiKey',
        'api_secret' => 'apiSecret',
        'access_token' => 'accessToken',
        'upload_token' => 'uploadToken',
        'connect_timeout' => 'connectTimeout',
        'max_retries' => 'maxRetries',
        'max_retry_delay' => 'maxRetryDelay',
        'chunk_threshold' => 'chunkThreshold',
        'part_size' => 'partSize',
    ];

    /** Environment variables read by fromEnv(). */
    public const ENV = [
        'apiUrl' => 'CLOUDMEDIA_API_URL',
        'mediaUrl' => 'CLOUDMEDIA_MEDIA_URL',
        'cloudName' => 'CLOUDMEDIA_CLOUD_NAME',
        'apiKey' => 'CLOUDMEDIA_API_KEY',
        'apiSecret' => 'CLOUDMEDIA_API_SECRET',
    ];

    /**
     * @param string|null           $apiUrl         API origin, e.g. https://api.cloud.example.com ("/api/v1" is appended when missing)
     * @param string|null           $mediaUrl       Media delivery origin, e.g. https://media.example.com (may include a path prefix)
     * @param string|null           $cloudName      Project cloud name; omit when mediaUrl is a verified custom domain
     * @param string|null           $apiKey         Project API key
     * @param string|null           $apiSecret      Project API secret: SERVER-SIDE ONLY
     * @param string|null           $accessToken    Dashboard access token (Bearer), alternative to API credentials
     * @param string|null           $uploadToken    Upload token from POST /upload/presigned (uploads without the secret)
     * @param float                 $timeout        Per-attempt request timeout in seconds (default 60)
     * @param float                 $connectTimeout Connection timeout in seconds (default 10)
     * @param int                   $maxRetries     Retries for 429 / 5xx / network errors (default 2)
     * @param float                 $maxRetryDelay  Longest wait for one retry in seconds; a longer Retry-After fails fast (default 60)
     * @param int                   $chunkThreshold Files larger than this many bytes use resumable sessions (default 32 MiB)
     * @param int|null              $partSize       Preferred resumable part size in bytes (the server may adjust it)
     * @param array<string, string> $headers        Extra headers on every API request
     * @param \Closure|null         $sleeper        fn(float $seconds): void used between retries / job polls (tests)
     * @param \Closure|null         $clock          fn(): float returning the current unix time in seconds (tests)
     */
    public function __construct(
        public readonly ?string $apiUrl = null,
        public readonly ?string $mediaUrl = null,
        public readonly ?string $cloudName = null,
        public readonly ?string $apiKey = null,
        public readonly ?string $apiSecret = null,
        public readonly ?string $accessToken = null,
        public readonly ?string $uploadToken = null,
        public readonly float $timeout = self::DEFAULT_TIMEOUT,
        public readonly float $connectTimeout = self::DEFAULT_CONNECT_TIMEOUT,
        public readonly int $maxRetries = self::DEFAULT_MAX_RETRIES,
        public readonly float $maxRetryDelay = self::DEFAULT_MAX_RETRY_DELAY,
        public readonly int $chunkThreshold = self::DEFAULT_CHUNK_THRESHOLD,
        public readonly ?int $partSize = null,
        public readonly array $headers = [],
        public readonly ?\Closure $sleeper = null,
        public readonly ?\Closure $clock = null,
    ) {
        if ($timeout < 0) {
            throw new ConfigurationException('timeout must be >= 0 seconds (0 disables it)');
        }
        if ($connectTimeout < 0) {
            throw new ConfigurationException('connectTimeout must be >= 0 seconds');
        }
        if ($maxRetries < 0) {
            throw new ConfigurationException('maxRetries must be >= 0');
        }
        if ($maxRetryDelay < 0) {
            throw new ConfigurationException('maxRetryDelay must be >= 0 seconds');
        }
        if ($chunkThreshold < 1) {
            throw new ConfigurationException('chunkThreshold must be a positive number of bytes');
        }
        if ($partSize !== null && $partSize < 1) {
            throw new ConfigurationException('partSize must be a positive number of bytes');
        }
        foreach ($headers as $name => $value) {
            if (!\is_string($name) || !\is_string($value) || preg_match('/[\r\n]/', $name . $value) === 1) {
                throw new ConfigurationException('headers must map header names to single-line string values');
            }
        }
    }

    /**
     * Builds a config from an array with camelCase keys (snake_case aliases accepted).
     * Unknown keys throw ConfigurationException.
     *
     * @param array<string, mixed> $config
     */
    public static function fromArray(array $config): self
    {
        $c = Util::normalizeKeys($config, self::ALIASES, ConfigurationException::class);
        Util::assertKnownKeys($c, self::KEYS, 'config', ConfigurationException::class);

        return new self(
            apiUrl: self::str($c, 'apiUrl'),
            mediaUrl: self::str($c, 'mediaUrl'),
            cloudName: self::str($c, 'cloudName'),
            apiKey: self::str($c, 'apiKey'),
            apiSecret: self::str($c, 'apiSecret'),
            accessToken: self::str($c, 'accessToken'),
            uploadToken: self::str($c, 'uploadToken'),
            timeout: self::float($c, 'timeout', self::DEFAULT_TIMEOUT),
            connectTimeout: self::float($c, 'connectTimeout', self::DEFAULT_CONNECT_TIMEOUT),
            maxRetries: self::int($c, 'maxRetries') ?? self::DEFAULT_MAX_RETRIES,
            maxRetryDelay: self::float($c, 'maxRetryDelay', self::DEFAULT_MAX_RETRY_DELAY),
            chunkThreshold: self::int($c, 'chunkThreshold') ?? self::DEFAULT_CHUNK_THRESHOLD,
            partSize: self::int($c, 'partSize'),
            headers: self::headers($c),
            sleeper: self::closure($c, 'sleeper'),
            clock: self::closure($c, 'clock'),
        );
    }

    /**
     * Reads CLOUDMEDIA_API_URL, CLOUDMEDIA_MEDIA_URL, CLOUDMEDIA_CLOUD_NAME, CLOUDMEDIA_API_KEY and
     * CLOUDMEDIA_API_SECRET ($_ENV, then $_SERVER, then getenv()). $overrides win.
     *
     * @param array<string, mixed> $overrides
     */
    public static function fromEnv(array $overrides = []): self
    {
        $values = [];
        foreach (self::ENV as $key => $name) {
            $values[$key] = self::env($name);
        }
        $overrides = Util::normalizeKeys($overrides, self::ALIASES, ConfigurationException::class);

        return self::fromArray(array_replace($values, $overrides));
    }

    /**
     * Returns a copy with some options replaced.
     *
     * @param array<string, mixed> $overrides
     */
    public function with(array $overrides): self
    {
        $overrides = Util::normalizeKeys($overrides, self::ALIASES, ConfigurationException::class);

        return self::fromArray(array_replace($this->toArray(), $overrides));
    }

    /**
     * All options as an array (INCLUDING the secret: do not log it).
     *
     * @return array<string, mixed>
     */
    public function toArray(): array
    {
        return [
            'apiUrl' => $this->apiUrl,
            'mediaUrl' => $this->mediaUrl,
            'cloudName' => $this->cloudName,
            'apiKey' => $this->apiKey,
            'apiSecret' => $this->apiSecret,
            'accessToken' => $this->accessToken,
            'uploadToken' => $this->uploadToken,
            'timeout' => $this->timeout,
            'connectTimeout' => $this->connectTimeout,
            'maxRetries' => $this->maxRetries,
            'maxRetryDelay' => $this->maxRetryDelay,
            'chunkThreshold' => $this->chunkThreshold,
            'partSize' => $this->partSize,
            'headers' => $this->headers,
            'sleeper' => $this->sleeper,
            'clock' => $this->clock,
        ];
    }

    /** True when both apiKey and apiSecret are set (Basic auth and local signing are possible). */
    public function hasCredentials(): bool
    {
        return $this->apiKey !== null && $this->apiKey !== '' && $this->apiSecret !== null && $this->apiSecret !== '';
    }

    /** @return array<string, mixed> Debug view with secrets masked. */
    public function __debugInfo(): array
    {
        $info = $this->toArray();
        foreach (['apiSecret', 'accessToken', 'uploadToken'] as $secret) {
            if ($info[$secret] !== null) {
                $info[$secret] = '********';
            }
        }

        return $info;
    }

    private static function env(string $name): ?string
    {
        $value = $_ENV[$name] ?? $_SERVER[$name] ?? getenv($name);

        return \is_string($value) && $value !== '' ? $value : null;
    }

    /** @param array<string, mixed> $c */
    private static function str(array $c, string $key): ?string
    {
        $value = $c[$key] ?? null;
        if ($value === null || $value === '') {
            return null;
        }
        if (!\is_string($value)) {
            throw new ConfigurationException(sprintf('%s must be a string', $key));
        }

        return $value;
    }

    /** @param array<string, mixed> $c */
    private static function float(array $c, string $key, float $default): float
    {
        $value = $c[$key] ?? null;
        if ($value === null) {
            return $default;
        }
        if (\is_int($value) || \is_float($value) || (\is_string($value) && is_numeric($value))) {
            return (float) $value;
        }
        throw new ConfigurationException(sprintf('%s must be a number of seconds', $key));
    }

    /** @param array<string, mixed> $c */
    private static function int(array $c, string $key): ?int
    {
        $value = $c[$key] ?? null;
        if ($value === null) {
            return null;
        }
        if (\is_int($value)) {
            return $value;
        }
        if ((\is_float($value) || (\is_string($value) && is_numeric($value))) && floor((float) $value) === (float) $value) {
            return (int) $value;
        }
        throw new ConfigurationException(sprintf('%s must be an integer', $key));
    }

    /**
     * @param array<string, mixed> $c
     *
     * @return array<string, string>
     */
    private static function headers(array $c): array
    {
        $value = $c['headers'] ?? [];
        if (!\is_array($value)) {
            throw new ConfigurationException('headers must be an array of name => value');
        }
        $out = [];
        foreach ($value as $name => $v) {
            $out[(string) $name] = Util::stringify($v);
        }

        return $out;
    }

    /** @param array<string, mixed> $c */
    private static function closure(array $c, string $key): ?\Closure
    {
        $value = $c[$key] ?? null;
        if ($value === null) {
            return null;
        }
        if (!\is_callable($value)) {
            throw new ConfigurationException(sprintf('%s must be callable', $key));
        }

        return \Closure::fromCallable($value);
    }
}
