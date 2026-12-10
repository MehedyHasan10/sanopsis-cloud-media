<?php

declare(strict_types=1);

namespace CloudMedia;

use CloudMedia\Exception\CloudMediaException;
use CloudMedia\Http\HttpClient;
use CloudMedia\Http\TransportInterface;
use CloudMedia\Resources\Assets;
use CloudMedia\Resources\Folders;
use CloudMedia\Resources\Jobs;
use CloudMedia\Resources\Usage;

/**
 * The CloudMedia client.
 *
 *   $cm = CloudMedia::fromEnv();   // CLOUDMEDIA_API_URL, _MEDIA_URL, _CLOUD_NAME, _API_KEY, _API_SECRET
 *   $asset = $cm->upload('/path/photo.jpg', ['folder' => 'products', 'tags' => ['shoes']]);
 *   echo $cm->url($asset['publicId'], ['width' => 600, 'crop' => 'fill', 'format' => 'webp']);
 *
 * SECURITY: the API secret is for servers only. Browsers and mobile apps get an upload token from
 * your backend (createUploadToken()) or pre-signed form fields (signUploadParams()).
 *
 * Responses are decoded JSON as associative arrays (AssetDto, JobDto, ... from docs/API.md).
 * Every error is a CloudMediaException (see the Exception namespace for the typed subclasses).
 */
final class CloudMedia
{
    public const VERSION = '1.0.0';

    public const DEFAULT_CHUNK_THRESHOLD = Config::DEFAULT_CHUNK_THRESHOLD;

    /** Upload field names, in the order they are sent (before the file part). */
    public const UPLOAD_FIELDS = [
        'projectId', 'folder', 'publicId', 'access', 'tags', 'title', 'description', 'altText',
        'uploadPreset', 'overwrite', 'useFilename', 'uniqueFilename', 'eager', 'wait',
    ];

    /** Options accepted by upload() besides the UPLOAD_FIELDS. */
    public const UPLOAD_OPTIONS = [
        'filename', 'contentType', 'resumable', 'chunkThreshold', 'partSize', 'sessionId', 'onSession',
        'onProgress', 'uploadToken', 'signedParams', 'timeout',
    ];

    private const UPLOAD_ALIASES = [
        'project_id' => 'projectId',
        'public_id' => 'publicId',
        'alt_text' => 'altText',
        'upload_preset' => 'uploadPreset',
        'use_filename' => 'useFilename',
        'unique_filename' => 'uniqueFilename',
        'content_type' => 'contentType',
        'chunk_threshold' => 'chunkThreshold',
        'part_size' => 'partSize',
        'session_id' => 'sessionId',
        'on_session' => 'onSession',
        'on_progress' => 'onProgress',
        'upload_token' => 'uploadToken',
        'signed_params' => 'signedParams',
    ];

    private const TOKEN_ALIASES = [
        'project_id' => 'projectId',
        'public_id' => 'publicId',
        'max_bytes' => 'maxBytes',
        'allowed_formats' => 'allowedFormats',
        'upload_preset' => 'uploadPreset',
        'expires_in' => 'expiresIn',
    ];

    private readonly Config $config;

    private readonly HttpClient $http;

    private readonly Delivery $delivery;

    private ?Assets $assets = null;

    private ?Folders $folders = null;

    private ?Jobs $jobs = null;

    private ?Usage $usage = null;

    /**
     * @param Config|array<string, mixed> $config    Config object or array (camelCase keys, snake_case accepted)
     * @param TransportInterface|null     $transport HTTP transport (default: CurlTransport)
     */
    public function __construct(Config|array $config = [], ?TransportInterface $transport = null)
    {
        $this->config = $config instanceof Config ? $config : Config::fromArray($config);
        $this->http = new HttpClient($this->config, $transport);
        $this->delivery = new Delivery($this->config);
    }

    /**
     * Client from CLOUDMEDIA_API_URL, CLOUDMEDIA_MEDIA_URL, CLOUDMEDIA_CLOUD_NAME,
     * CLOUDMEDIA_API_KEY and CLOUDMEDIA_API_SECRET (server-side). $overrides win.
     *
     * @param array<string, mixed> $overrides
     */
    public static function fromEnv(array $overrides = [], ?TransportInterface $transport = null): self
    {
        return new self(Config::fromEnv($overrides), $transport);
    }

    public function getConfig(): Config
    {
        return $this->config;
    }

    public function getHttpClient(): HttpClient
    {
        return $this->http;
    }

    public function getDelivery(): Delivery
    {
        return $this->delivery;
    }

    /**
     * Escape hatch for endpoints without a dedicated method. $path is relative to /api/v1.
     *
     * @param array<string, mixed> $query
     * @param mixed                $body  Sent as JSON when not null
     *
     * @return mixed Decoded JSON (array), string, or null for empty responses
     */
    public function request(string $method, string $path, array $query = [], mixed $body = null): mixed
    {
        $options = ['query' => $query];
        if ($body !== null) {
            $options['json'] = $body;
        }

        return $this->http->request(strtoupper($method), str_starts_with($path, '/') ? $path : '/' . $path, $options);
    }

    // ---------------------------------------------------------------------------------------------
    // URL helpers (no network)
    // ---------------------------------------------------------------------------------------------

    /**
     * Delivery URL. Options: transformation, format (extension), version, category/resourceType,
     * signed, expiresIn, expiresAt, download, plus any inline transformation option (width, crop, ...).
     *
     * @param array<string, mixed> $options
     */
    public function url(string $publicId, array $options = []): string
    {
        return $this->delivery->url($publicId, $options);
    }

    /**
     * Signed delivery URL (?exp=&sig=&key=): same as url() with signed => true. Server-side only.
     *
     * @param array<string, mixed> $options
     */
    public function signedUrl(string $publicId, array $options = []): string
    {
        return $this->delivery->signedUrl($publicId, $options);
    }

    /**
     * Responsive srcset value. Options: widths (default 320..1920) plus url() options.
     *
     * @param array<string, mixed> $options
     */
    public function srcset(string $publicId, array $options = []): string
    {
        return $this->delivery->srcset($publicId, $options);
    }

    /**
     * Builds a canonical transformation string from a string, an options array or a list of steps.
     *
     * @param string|array<array-key, mixed> $input
     */
    public function transformation(string|array $input): string
    {
        return Transformation::build($input);
    }

    // ---------------------------------------------------------------------------------------------
    // Uploads
    // ---------------------------------------------------------------------------------------------

    /**
     * Uploads a file (POST /upload multipart). Files larger than chunkThreshold (32 MiB) use a
     * resumable session automatically.
     *
     * $file: a local path, an SplFileInfo, a stream resource or an UploadFile
     * (UploadFile::fromString($bytes, 'name.jpg') for bytes in memory).
     *
     * Options (camelCase; snake_case accepted):
     *   projectId, folder, publicId, access (PUBLIC|SIGNED|PRIVATE), tags (list or comma string),
     *   title, description, altText, uploadPreset, overwrite, useFilename, uniqueFilename,
     *   eager (list of transformations or a ";"-separated string), wait,
     *   filename, contentType, resumable (force true/false), chunkThreshold, partSize,
     *   sessionId (resume), onSession fn(array $session), onProgress fn(int $loaded, int $total),
     *   uploadToken (X-Upload-Token instead of credentials), signedParams (from signUploadParams()),
     *   timeout (seconds per request).
     *
     * @param string|resource|\SplFileInfo|UploadFile $file
     * @param array<string, mixed>                     $options
     *
     * @return array<string, mixed> AssetDto
     */
    public function upload(mixed $file, array $options = []): array
    {
        $o = self::uploadOptions($options);
        $upload = UploadFile::from($file, $o['filename'] ?? null, $o['contentType'] ?? null);
        $threshold = isset($o['chunkThreshold']) ? (int) $o['chunkThreshold'] : $this->config->chunkThreshold;
        $resumable = isset($o['sessionId']) ? true : (isset($o['resumable']) ? (bool) $o['resumable'] : $upload->getSize() > $threshold);
        if ($resumable) {
            return $this->runResumable($upload, $o);
        }

        $form = new Multipart();
        if (isset($o['signedParams'])) {
            if (!\is_array($o['signedParams'])) {
                throw new CloudMediaException('signedParams must be the array returned by signUploadParams()');
            }
            foreach ($o['signedParams'] as $key => $value) {
                $string = Util::formValue($value);
                if ($string !== null) {
                    $form->addField((string) $key, $string);
                }
            }
        } else {
            foreach (self::uploadFields($o) as [$key, $value]) {
                $form->addField($key, $value);
            }
        }
        $form->addFile('file', $upload);

        $progress = self::progressCallback($o);
        $size = $upload->getSize();
        if ($progress !== null) {
            $progress(0, $size);
        }
        [$auth, $headers] = $this->uploadAuth($o);
        $asset = $this->http->requestArray('POST', '/upload', [
            'body' => $form,
            'headers' => ['Content-Type' => $form->getContentType()] + $headers,
            'auth' => $auth,
            'timeout' => $o['timeout'] ?? null,
        ]);
        if ($progress !== null) {
            $progress($size, $size);
        }

        return $asset;
    }

    /**
     * Uploads through a resumable session (POST /upload/sessions, PUT .../parts/:n, POST .../complete),
     * whatever the file size. Parts are read from disk one at a time. Pass onSession to persist the
     * session id and resume after a crash with resumeUpload().
     *
     * @param string|resource|\SplFileInfo|UploadFile $file
     * @param array<string, mixed>                     $options Same as upload()
     *
     * @return array<string, mixed> AssetDto
     */
    public function uploadResumable(mixed $file, array $options = []): array
    {
        $o = self::uploadOptions($options);

        return $this->runResumable(UploadFile::from($file, $o['filename'] ?? null, $o['contentType'] ?? null), $o);
    }

    /**
     * Resumes an interrupted resumable upload: fetches the session, checks size and status, and
     * uploads only the missing parts.
     *
     * @param string|resource|\SplFileInfo|UploadFile $file    The same file as the original upload
     * @param array<string, mixed>                     $options Same as upload()
     *
     * @return array<string, mixed> AssetDto
     */
    public function resumeUpload(string $sessionId, mixed $file, array $options = []): array
    {
        $o = self::uploadOptions($options);
        $o['sessionId'] = $sessionId;

        return $this->runResumable(UploadFile::from($file, $o['filename'] ?? null, $o['contentType'] ?? null), $o);
    }

    /**
     * POST /upload/sessions. Input: filename, size, partSize? plus upload fields.
     *
     * @param array<string, mixed> $input
     *
     * @return array<string, mixed> UploadSessionDto
     */
    public function createUploadSession(array $input): array
    {
        $o = Util::normalizeKeys($input, self::UPLOAD_ALIASES);
        if (!isset($o['filename'], $o['size'])) {
            throw new CloudMediaException('createUploadSession needs filename and size');
        }

        return $this->http->requestArray('POST', '/upload/sessions', [
            'json' => self::sessionBody((string) $o['filename'], (int) $o['size'], $o, isset($o['partSize']) ? (int) $o['partSize'] : null),
        ]);
    }

    /** @return array<string, mixed> UploadSessionDto (uploadedParts = resume point) */
    public function getUploadSession(string $sessionId): array
    {
        return $this->http->requestArray('GET', '/upload/sessions/' . Util::encodeURIComponent($sessionId));
    }

    /**
     * PUT /upload/sessions/:id/parts/:n with the raw bytes and X-Part-Sha256.
     *
     * @return array{partNumber: int, etag: string, size: int}
     */
    public function uploadPart(string $sessionId, int $partNumber, string $bytes): array
    {
        /** @var array{partNumber: int, etag: string, size: int} */
        return $this->sendPart($sessionId, $partNumber, $bytes, true, [], null);
    }

    /** @return array<string, mixed> AssetDto */
    public function completeUploadSession(string $sessionId): array
    {
        return $this->http->requestArray('POST', '/upload/sessions/' . Util::encodeURIComponent($sessionId) . '/complete');
    }

    /** Aborts a session and releases the reserved quota. */
    public function abortUploadSession(string $sessionId): void
    {
        $this->http->request('DELETE', '/upload/sessions/' . Util::encodeURIComponent($sessionId));
    }

    /**
     * Uploads several files one after the other (each with upload(), so large files are resumable).
     * Never throws for an individual file: inspect 'error' on each result.
     *
     * Items: a file (path, SplFileInfo, resource, UploadFile) or ['file' => ..., 'options' => [...]].
     *
     * @param list<mixed>          $files
     * @param array<string, mixed> $options Shared upload() options (per-item options win)
     *
     * @return list<array{filename: string, asset?: array<string, mixed>, error?: array{statusCode: int, message: string, requestId: ?string}}>
     */
    public function uploadMany(array $files, array $options = []): array
    {
        $shared = self::uploadOptions($options);
        $results = [];
        foreach (array_values($files) as $index => $item) {
            $file = $item;
            $own = [];
            if (\is_array($item)) {
                $file = $item['file'] ?? null;
                $own = \is_array($item['options'] ?? null) ? $item['options'] : [];
            }
            $filename = null;
            try {
                $merged = array_replace($shared, self::uploadOptions($own));
                $filename = isset($merged['filename']) ? (string) $merged['filename'] : self::nameOf($file);
                $results[] = ['filename' => $filename ?? 'file-' . ($index + 1), 'asset' => $this->upload($file, $merged)];
            } catch (\Exception $e) {
                $results[] = [
                    'filename' => $filename ?? self::nameOf($file) ?? 'file-' . ($index + 1),
                    'error' => [
                        'statusCode' => $e instanceof CloudMediaException ? $e->getStatusCode() : 0,
                        'message' => $e->getMessage(),
                        'requestId' => $e instanceof CloudMediaException ? $e->getRequestId() : null,
                    ],
                ];
            }
        }

        return $results;
    }

    /**
     * POST /upload/bulk: one request with many `files` parts (<= 50 files, each below the
     * single-request limit). Options: the upload fields plus uploadToken, timeout.
     *
     * @param list<mixed>          $files
     * @param array<string, mixed> $options
     *
     * @return array{results: list<array<string, mixed>>}
     */
    public function uploadBulk(array $files, array $options = []): array
    {
        $o = self::uploadOptions($options);
        $form = new Multipart();
        foreach (self::uploadFields($o) as [$key, $value]) {
            $form->addField($key, $value);
        }
        foreach ($files as $file) {
            $form->addFile('files', UploadFile::from($file));
        }
        [$auth, $headers] = $this->uploadAuth($o);

        /** @var array{results: list<array<string, mixed>>} */
        return $this->http->requestArray('POST', '/upload/bulk', [
            'body' => $form,
            'headers' => ['Content-Type' => $form->getContentType()] + $headers,
            'auth' => $auth,
            'timeout' => $o['timeout'] ?? null,
        ]);
    }

    /**
     * POST /upload/presigned: short-lived upload token for a browser / mobile app (call it from your
     * server, after authorising the user). Options: projectId, folder, publicId, access, tags,
     * maxBytes, allowedFormats, uploadPreset, expiresIn (seconds, 30-3600).
     *
     * @param array<string, mixed> $options
     *
     * @return array{token: string, expiresAt: string, uploadUrl: string, header: string}
     */
    public function createUploadToken(array $options = []): array
    {
        $body = [];
        foreach (Util::normalizeKeys($options, self::TOKEN_ALIASES) as $key => $value) {
            if ($value === null) {
                continue;
            }
            if (($key === 'tags' || $key === 'allowedFormats') && \is_string($value)) {
                $value = array_values(array_filter(array_map('trim', explode(',', $value)), static fn (string $v): bool => $v !== ''));
            }
            $body[$key] = $value;
        }
        $result = $this->http->requestArray('POST', '/upload/presigned', ['json' => $body]);
        $result['header'] ??= 'X-Upload-Token';
        $result['uploadUrl'] ??= $this->http->url('/upload');

        /** @var array{token: string, expiresAt: string, uploadUrl: string, header: string} */
        return $result;
    }

    /**
     * Signs upload form fields (Cloudinary-style). Server-side only. Returns the fields plus
     * api_key, timestamp and signature; the client sends them with the file to POST /upload
     * (upload(..., ['signedParams' => $fields]) does exactly that).
     *
     * @param array<string, mixed> $params
     *
     * @return array<string, string>
     */
    public function signUploadParams(array $params = [], ?int $timestamp = null): array
    {
        return Signature::sign($this->config->apiKey, $this->config->apiSecret, $params, $timestamp, $this->config->clock);
    }

    // ---------------------------------------------------------------------------------------------
    // Resources & shortcuts
    // ---------------------------------------------------------------------------------------------

    public function assets(): Assets
    {
        return $this->assets ??= new Assets($this->http);
    }

    public function folders(): Folders
    {
        return $this->folders ??= new Folders($this->http);
    }

    public function jobs(): Jobs
    {
        return $this->jobs ??= new Jobs($this->http);
    }

    public function usage(): Usage
    {
        return $this->usage ??= new Usage($this->http);
    }

    /** @return array<string, mixed> JobDto */
    public function getJob(string $jobId): array
    {
        return $this->jobs()->get($jobId);
    }

    /**
     * Polls a job until COMPLETED / FAILED / CANCELLED. Options: interval (s, default 1),
     * timeout (s, default 300), onProgress fn(array $job).
     *
     * @param array<string, mixed> $options
     *
     * @return array<string, mixed> JobDto
     */
    public function waitForJob(string $jobId, array $options = []): array
    {
        return $this->jobs()->wait($jobId, $options);
    }

    /**
     * @param array<string, mixed> $params projectId
     *
     * @return array<string, mixed>
     */
    public function getUsage(array $params = []): array
    {
        return $this->usage()->get($params);
    }

    /** @return array<string, mixed> Debug view without secrets. */
    public function __debugInfo(): array
    {
        return ['config' => $this->config->__debugInfo()];
    }

    // ---------------------------------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------------------------------

    /**
     * Multipart field values (strings) in the documented order; unset / empty values are omitted.
     *
     * @param array<string, mixed> $options Normalised upload options
     *
     * @return list<array{0: string, 1: string}>
     */
    public static function uploadFields(array $options): array
    {
        $out = [];
        foreach (self::UPLOAD_FIELDS as $key) {
            $value = $key === 'eager' ? self::eagerValue($options['eager'] ?? null) : Util::formValue($options[$key] ?? null);
            if ($value !== null && $value !== '') {
                $out[] = [$key, $value];
            }
        }

        return $out;
    }

    /**
     * @param array<string, mixed> $options
     *
     * @return array<string, mixed>
     */
    private static function uploadOptions(array $options): array
    {
        $o = Util::normalizeKeys($options, self::UPLOAD_ALIASES);
        Util::assertKnownKeys($o, array_merge(self::UPLOAD_FIELDS, self::UPLOAD_OPTIONS), 'upload');

        return $o;
    }

    private static function eagerValue(mixed $eager): ?string
    {
        if ($eager === null) {
            return null;
        }
        if (\is_string($eager)) {
            return $eager;
        }
        if (!\is_array($eager)) {
            throw new CloudMediaException('eager must be a list of transformations or a ";"-separated string');
        }
        $steps = array_is_list($eager) ? $eager : [$eager];
        $built = array_filter(array_map(Transformation::build(...), $steps), static fn (string $t): bool => $t !== '');

        return implode(';', $built);
    }

    /**
     * JSON body of POST /upload/sessions (tags and eager stay arrays).
     *
     * @param array<string, mixed> $o
     *
     * @return array<string, mixed>
     */
    private static function sessionBody(string $filename, int $size, array $o, ?int $partSize): array
    {
        $body = ['filename' => $filename, 'size' => $size];
        if ($partSize !== null && $partSize > 0) {
            $body['partSize'] = $partSize;
        }
        $tags = $o['tags'] ?? null;
        if (\is_string($tags)) {
            $tags = array_values(array_filter(array_map('trim', explode(',', $tags)), static fn (string $t): bool => $t !== ''));
        } elseif (\is_array($tags)) {
            $tags = array_map(Util::stringify(...), array_values($tags));
        }
        $eager = $o['eager'] ?? null;
        if (\is_string($eager)) {
            $eager = array_values(array_filter(explode(';', $eager), static fn (string $t): bool => $t !== ''));
        } elseif (\is_array($eager)) {
            $steps = array_is_list($eager) ? $eager : [$eager];
            $eager = array_values(array_filter(array_map(Transformation::build(...), $steps), static fn (string $t): bool => $t !== ''));
        }
        $fields = [
            'projectId' => $o['projectId'] ?? null,
            'folder' => $o['folder'] ?? null,
            'publicId' => $o['publicId'] ?? null,
            'access' => $o['access'] ?? null,
            'tags' => $tags,
            'title' => $o['title'] ?? null,
            'description' => $o['description'] ?? null,
            'altText' => $o['altText'] ?? null,
            'uploadPreset' => $o['uploadPreset'] ?? null,
            'overwrite' => $o['overwrite'] ?? null,
            'useFilename' => $o['useFilename'] ?? null,
            'uniqueFilename' => $o['uniqueFilename'] ?? null,
            'eager' => $eager,
            'wait' => $o['wait'] ?? null,
        ];
        foreach ($fields as $key => $value) {
            if ($value !== null) {
                $body[$key] = $value;
            }
        }

        return $body;
    }

    /**
     * The resumable flow (also used to resume with $o['sessionId']).
     *
     * @param array<string, mixed> $o Normalised upload options
     *
     * @return array<string, mixed> AssetDto
     */
    private function runResumable(UploadFile $file, array $o): array
    {
        [$auth, $headers] = $this->uploadAuth($o);
        $timeout = isset($o['timeout']) ? (float) $o['timeout'] : null;
        $size = $file->getSize();

        if (isset($o['sessionId']) && $o['sessionId'] !== '') {
            $session = $this->http->requestArray('GET', '/upload/sessions/' . Util::encodeURIComponent((string) $o['sessionId']), [
                'auth' => $auth,
                'headers' => $headers,
                'timeout' => $timeout,
            ]);
            $id = (string) ($session['id'] ?? $o['sessionId']);
            if ((int) ($session['size'] ?? -1) !== $size) {
                throw new CloudMediaException(sprintf('Upload session %s expects %d bytes but the file has %d', $id, (int) ($session['size'] ?? -1), $size));
            }
            if (($session['status'] ?? null) !== 'ACTIVE') {
                throw new CloudMediaException(sprintf('Upload session %s is %s', $id, \is_string($session['status'] ?? null) ? $session['status'] : 'not active'));
            }
        } else {
            $partSize = isset($o['partSize']) ? (int) $o['partSize'] : $this->config->partSize;
            $session = $this->http->requestArray('POST', '/upload/sessions', [
                'json' => self::sessionBody($file->getFilename(), $size, $o, $partSize),
                'auth' => $auth,
                'headers' => $headers,
                'timeout' => $timeout,
            ]);
        }

        $sessionId = (string) ($session['id'] ?? '');
        $partSize = (int) ($session['partSize'] ?? 0);
        if ($sessionId === '' || $partSize < 1) {
            throw new CloudMediaException('Invalid upload session response (missing id or partSize)');
        }
        $totalParts = isset($session['totalParts']) ? (int) $session['totalParts'] : (int) ceil($size / $partSize);

        $onSession = $o['onSession'] ?? null;
        if ($onSession !== null) {
            if (!\is_callable($onSession)) {
                throw new CloudMediaException('onSession must be callable');
            }
            $onSession($session);
        }

        $done = [];
        foreach ((array) ($session['uploadedParts'] ?? []) as $partNumber) {
            $done[(int) $partNumber] = true;
        }
        $sizeOf = static fn (int $n): int => max(0, min($size, $n * $partSize) - ($n - 1) * $partSize);
        $loaded = 0;
        foreach (array_keys($done) as $partNumber) {
            if ($partNumber >= 1 && $partNumber <= $totalParts) {
                $loaded += $sizeOf($partNumber);
            }
        }
        $progress = self::progressCallback($o);
        if ($progress !== null) {
            $progress($loaded, $size);
        }

        for ($partNumber = 1; $partNumber <= $totalParts; ++$partNumber) {
            if (isset($done[$partNumber])) {
                continue;
            }
            $length = $sizeOf($partNumber);
            $bytes = $file->readRange(($partNumber - 1) * $partSize, $length);
            if (\strlen($bytes) !== $length) {
                throw new CloudMediaException(sprintf('Could not read part %d of "%s" (expected %d bytes, got %d)', $partNumber, $file->getFilename(), $length, \strlen($bytes)));
            }
            $this->sendPart($sessionId, $partNumber, $bytes, $auth, $headers, $timeout);
            $loaded += $length;
            unset($bytes);
            if ($progress !== null) {
                $progress($loaded, $size);
            }
        }

        return $this->http->requestArray('POST', '/upload/sessions/' . Util::encodeURIComponent($sessionId) . '/complete', [
            'auth' => $auth,
            'headers' => $headers,
            'timeout' => $timeout,
        ]);
    }

    /**
     * @param array<string, string> $headers
     *
     * @return array<string, mixed>
     */
    private function sendPart(string $sessionId, int $partNumber, string $bytes, bool $auth, array $headers, ?float $timeout): array
    {
        return $this->http->requestArray('PUT', '/upload/sessions/' . Util::encodeURIComponent($sessionId) . '/parts/' . $partNumber, [
            'body' => $bytes,
            'auth' => $auth,
            'headers' => $headers + [
                'Content-Type' => 'application/octet-stream',
                'X-Part-Sha256' => hash('sha256', $bytes),
            ],
            'timeout' => $timeout,
        ]);
    }

    /**
     * Authorization mode for uploads: signedParams -> none; uploadToken option -> X-Upload-Token;
     * config uploadToken without credentials -> X-Upload-Token; otherwise the configured credentials.
     *
     * @param array<string, mixed> $o
     *
     * @return array{0: bool, 1: array<string, string>}
     */
    private function uploadAuth(array $o): array
    {
        if (isset($o['signedParams'])) {
            return [false, []];
        }
        if (isset($o['uploadToken']) && $o['uploadToken'] !== '') {
            return [false, ['X-Upload-Token' => Util::stringify($o['uploadToken'])]];
        }
        $hasCredentials = $this->config->hasCredentials() || ($this->config->accessToken !== null && $this->config->accessToken !== '');
        if ($this->config->uploadToken !== null && $this->config->uploadToken !== '' && !$hasCredentials) {
            return [false, ['X-Upload-Token' => $this->config->uploadToken]];
        }

        return [true, []];
    }

    /** @param array<string, mixed> $o */
    private static function progressCallback(array $o): ?\Closure
    {
        $callback = $o['onProgress'] ?? null;
        if ($callback === null) {
            return null;
        }
        if (!\is_callable($callback)) {
            throw new CloudMediaException('onProgress must be callable');
        }

        return \Closure::fromCallable($callback);
    }

    private static function nameOf(mixed $file): ?string
    {
        if ($file instanceof UploadFile) {
            return $file->getFilename();
        }
        if ($file instanceof \SplFileInfo) {
            return $file->getFilename();
        }
        if (\is_string($file) && $file !== '') {
            return Util::basename($file);
        }
        if (\is_resource($file) && get_resource_type($file) === 'stream') {
            $meta = stream_get_meta_data($file);
            if (($meta['wrapper_type'] ?? '') === 'plainfile' && isset($meta['uri'])) {
                return Util::basename((string) $meta['uri']);
            }
        }

        return null;
    }
}
