<?php

declare(strict_types=1);

namespace CloudMedia\Tests;

use CloudMedia\CloudMedia;
use CloudMedia\Config;
use CloudMedia\Exception\ApiException;
use CloudMedia\Exception\AuthenticationException;
use CloudMedia\Exception\CloudMediaException;
use CloudMedia\Exception\ConfigurationException;
use CloudMedia\Exception\ConflictException;
use CloudMedia\Exception\ConnectionException;
use CloudMedia\Exception\NotFoundException;
use CloudMedia\Exception\PayloadTooLargeException;
use CloudMedia\Exception\PermissionDeniedException;
use CloudMedia\Exception\RateLimitException;
use CloudMedia\Exception\ServerException;
use CloudMedia\Exception\TimeoutException;
use CloudMedia\Exception\ValidationException;
use CloudMedia\Http\HttpClient;
use CloudMedia\Http\Request;
use CloudMedia\Http\Response;
use CloudMedia\Multipart;
use CloudMedia\Tests\Support\FakeTransport;
use CloudMedia\Tests\Support\MultipartParser;
use CloudMedia\UploadFile;
use PHPUnit\Framework\TestCase;

/** Request shapes, retries, error mapping and flows against a recording fake transport. */
final class ClientTest extends TestCase
{
    private const API = 'https://api.example.com/api/v1';

    /** @var list<float> */
    private array $sleeps = [];

    private float $now = 1767225600.0;

    /** @var list<string> */
    private array $tempFiles = [];

    protected function tearDown(): void
    {
        foreach ($this->tempFiles as $file) {
            if (is_file($file)) {
                unlink($file);
            }
        }
    }

    /** @param array<string, mixed> $config */
    private function client(FakeTransport $transport, array $config = []): CloudMedia
    {
        return new CloudMedia($config + [
            'apiUrl' => 'https://api.example.com',
            'mediaUrl' => 'https://media.example.com',
            'cloudName' => 'demo',
            'apiKey' => 'key_123',
            'apiSecret' => 'secret_456',
            'sleeper' => function (float $seconds): void {
                $this->sleeps[] = $seconds;
                $this->now += $seconds;
            },
            'clock' => fn (): float => $this->now,
        ], $transport);
    }

    private function tempFile(string $contents, string $extension): string
    {
        $path = sys_get_temp_dir() . \DIRECTORY_SEPARATOR . 'cm-sdk-' . bin2hex(random_bytes(6)) . '.' . $extension;
        file_put_contents($path, $contents);
        $this->tempFiles[] = $path;

        return $path;
    }

    private static function basic(): string
    {
        return 'Basic ' . base64_encode('key_123:secret_456');
    }

    private static function path(Request $request): string
    {
        return (string) parse_url($request->getUrl(), \PHP_URL_PATH);
    }

    /** @return array<string, mixed> */
    private static function envelope(int $status, string $error, string $message, array $extra = []): array
    {
        return ['statusCode' => $status, 'error' => $error, 'message' => $message] + $extra;
    }

    // ---------------------------------------------------------------------------------------------
    // Uploads
    // ---------------------------------------------------------------------------------------------

    public function testUploadSendsBasicAuthAndFieldsBeforeTheFile(): void
    {
        $t = (new FakeTransport())->queue(Response::json(201, FakeTransport::asset()));
        $result = $this->client($t)->upload(UploadFile::fromString('abc', 'shoe.jpg'), [
            'projectId' => 'p1',
            'folder' => 'products/shoes',
            'publicId' => 'shoe-1',
            'access' => 'PRIVATE',
            'tags' => ['red', 'sale'],
            'title' => 'Red shoe',
            'description' => 'A shoe',
            'alt_text' => 'Red shoe on white',
            'uploadPreset' => 'catalog',
            'overwrite' => true,
            'useFilename' => false,
            'uniqueFilename' => true,
            'eager' => [['width' => 300, 'crop' => 'fill'], 'w_600'],
            'wait' => false,
        ]);

        self::assertSame('a1', $result['id']);
        self::assertCount(1, $t->requests);
        $request = $t->requests[0];
        self::assertSame('POST', $request->getMethod());
        self::assertSame(self::API . '/upload', $request->getUrl());
        self::assertSame(self::basic(), $request->getHeader('Authorization'));
        self::assertSame('cloudmedia-php/' . CloudMedia::VERSION, $request->getHeader('User-Agent'));
        self::assertSame('cloudmedia-php/1.0.0', $request->getHeader('user-agent'));
        self::assertSame('application/json', $request->getHeader('Accept'));
        $contentType = (string) $request->getHeader('Content-Type');
        self::assertStringStartsWith('multipart/form-data; boundary=', $contentType);

        $parts = MultipartParser::parse($t->bodies[0], $contentType);
        self::assertSame(
            ['projectId', 'folder', 'publicId', 'access', 'tags', 'title', 'description', 'altText', 'uploadPreset', 'overwrite', 'useFilename', 'uniqueFilename', 'eager', 'wait', 'file'],
            array_column($parts, 'name'),
        );
        $fields = MultipartParser::fields($parts);
        self::assertSame('red,sale', $fields['tags']);
        self::assertSame('Red shoe on white', $fields['altText']);
        self::assertSame('true', $fields['overwrite']);
        self::assertSame('false', $fields['useFilename']);
        self::assertSame('w_300,c_fill;w_600', $fields['eager']);
        self::assertSame('false', $fields['wait']);
        $file = $parts[\count($parts) - 1];
        self::assertSame('shoe.jpg', $file['filename']);
        self::assertSame('image/jpeg', $file['contentType']);
        self::assertSame('abc', $file['content']);
    }

    public function testUploadFromPathUsesBasenameAndDoesNotDoubleApiV1(): void
    {
        $path = $this->tempFile("\x01\x02\x03\x04", 'png');
        $t = (new FakeTransport())->queue(Response::json(201, FakeTransport::asset()));
        $this->client($t, ['apiUrl' => 'https://api.example.com/api/v1/'])->upload($path);

        $request = $t->requests[0];
        self::assertSame(self::API . '/upload', $request->getUrl());
        $parts = MultipartParser::parse($t->bodies[0], (string) $request->getHeader('Content-Type'));
        self::assertCount(1, $parts);
        self::assertSame('file', $parts[0]['name']);
        self::assertSame(basename($path), $parts[0]['filename']);
        self::assertSame('image/png', $parts[0]['contentType']);
        self::assertSame("\x01\x02\x03\x04", $parts[0]['content']);
    }

    public function testUploadFromStreamResource(): void
    {
        $stream = fopen('php://memory', 'w+b');
        self::assertIsResource($stream);
        fwrite($stream, 'xyz');
        rewind($stream);
        $t = (new FakeTransport())->queue(Response::json(201, FakeTransport::asset()));
        $this->client($t)->upload($stream, ['filename' => 'notes.txt']);

        $parts = MultipartParser::parse($t->bodies[0], (string) $t->requests[0]->getHeader('Content-Type'));
        self::assertSame('notes.txt', $parts[0]['filename']);
        self::assertSame('text/plain', $parts[0]['contentType']);
        self::assertSame('xyz', $parts[0]['content']);
    }

    public function testUploadTokenModeSendsTokenAndNoAuthorization(): void
    {
        $t = (new FakeTransport())->queue(Response::json(201, FakeTransport::asset()), Response::json(201, FakeTransport::asset()));
        $browser = new CloudMedia(['apiUrl' => 'https://api.example.com', 'uploadToken' => 'tok_abc'], $t);
        $browser->upload(UploadFile::fromString('x', 'a.txt'));
        self::assertSame('tok_abc', $t->requests[0]->getHeader('X-Upload-Token'));
        self::assertNull($t->requests[0]->getHeader('Authorization'));

        // A per-call token wins over the configured credentials.
        $this->client($t)->upload(UploadFile::fromString('x', 'a.txt'), ['uploadToken' => 'tok_call']);
        self::assertSame('tok_call', $t->requests[1]->getHeader('X-Upload-Token'));
        self::assertNull($t->requests[1]->getHeader('Authorization'));
    }

    public function testSignedParamsAreSentAsIsWithoutAuthorization(): void
    {
        $signer = new CloudMedia(['apiKey' => 'key_123', 'apiSecret' => 'secret_456']);
        $signed = $signer->signUploadParams(['folder' => 'user-42', 'publicId' => 'avatar', 'tags' => ['a', 'b']], 1700000000);
        self::assertSame('1700000000', $signed['timestamp']);
        self::assertSame('key_123', $signed['api_key']);
        self::assertSame(hash_hmac('sha256', 'folder=user-42&publicId=avatar&tags=a,b&timestamp=1700000000', 'secret_456'), $signed['signature']);

        $t = (new FakeTransport())->queue(Response::json(201, FakeTransport::asset()));
        $browser = new CloudMedia(['apiUrl' => 'https://api.example.com'], $t);
        $browser->upload(UploadFile::fromString('x', 'a.png'), ['signedParams' => $signed]);

        $request = $t->requests[0];
        self::assertNull($request->getHeader('Authorization'));
        $parts = MultipartParser::parse($t->bodies[0], (string) $request->getHeader('Content-Type'));
        $fields = MultipartParser::fields($parts);
        ksort($fields);
        ksort($signed);
        self::assertSame($signed, $fields);
        self::assertSame('file', $parts[\count($parts) - 1]['name']);
    }

    public function testUnknownUploadOptionFailsBeforeAnyRequest(): void
    {
        $t = new FakeTransport();
        try {
            $this->client($t)->upload(UploadFile::fromString('x', 'a.txt'), ['folderr' => 'oops']);
            self::fail('Expected an exception');
        } catch (CloudMediaException $e) {
            self::assertStringContainsString('folderr', $e->getMessage());
        }
        self::assertCount(0, $t->requests);
    }

    public function testMissingFileFailsWithAHelpfulMessage(): void
    {
        $this->expectException(CloudMediaException::class);
        $this->expectExceptionMessage('UploadFile::fromString()');
        $this->client(new FakeTransport())->upload('/definitely/not/here.jpg');
    }

    // ---------------------------------------------------------------------------------------------
    // Resumable uploads
    // ---------------------------------------------------------------------------------------------

    public function testResumableUploadFlowAndResume(): void
    {
        $data = '';
        for ($i = 0; $i < 25; ++$i) {
            $data .= \chr($i);
        }
        $path = $this->tempFile($data, 'mp4');
        $session = [
            'id' => 's1', 'assetId' => 'a9', 'filename' => 'big.mp4', 'size' => 25, 'partSize' => 10,
            'totalParts' => 3, 'uploadedParts' => [], 'status' => 'ACTIVE', 'expiresAt' => '2030-01-01T00:00:00Z',
        ];
        $t = new FakeTransport(static function (Request $request, string $body) use ($session): Response {
            $path = self::path($request);
            $method = $request->getMethod();
            if ($method === 'POST' && $path === '/api/v1/upload/sessions') {
                return Response::json(201, $session);
            }
            if ($method === 'GET' && $path === '/api/v1/upload/sessions/s1') {
                return Response::json(200, ['uploadedParts' => [1]] + $session);
            }
            if ($method === 'PUT' && preg_match('#^/api/v1/upload/sessions/s1/parts/(\d+)$#', $path, $m) === 1) {
                return Response::json(200, ['partNumber' => (int) $m[1], 'etag' => 'e', 'size' => \strlen($body)]);
            }
            if ($method === 'POST' && $path === '/api/v1/upload/sessions/s1/complete') {
                return Response::json(200, FakeTransport::asset(['id' => 'a9']));
            }

            return Response::json(404, self::envelope(404, 'Not Found', $path));
        });
        $client = $this->client($t, ['chunkThreshold' => 16]);

        $seenSession = null;
        $progress = [];
        $result = $client->upload($path, [
            'filename' => 'big.mp4',
            'folder' => 'videos',
            'tags' => ['a', 'b'],
            'eager' => ['w_300'],
            'onSession' => static function (array $s) use (&$seenSession): void {
                $seenSession = $s['id'];
            },
            'onProgress' => static function (int $loaded, int $total) use (&$progress): void {
                $progress[] = [$loaded, $total];
            },
        ]);

        self::assertSame('a9', $result['id']);
        self::assertSame('s1', $seenSession);
        self::assertSame([
            'POST /api/v1/upload/sessions',
            'PUT /api/v1/upload/sessions/s1/parts/1',
            'PUT /api/v1/upload/sessions/s1/parts/2',
            'PUT /api/v1/upload/sessions/s1/parts/3',
            'POST /api/v1/upload/sessions/s1/complete',
        ], $t->summary());

        // Session JSON: tags and eager are arrays; no partSize unless configured.
        self::assertSame('application/json', $t->requests[0]->getHeader('Content-Type'));
        self::assertSame(
            ['filename' => 'big.mp4', 'size' => 25, 'folder' => 'videos', 'tags' => ['a', 'b'], 'eager' => ['w_300']],
            json_decode($t->bodies[0], true, 512, \JSON_THROW_ON_ERROR),
        );

        $putBodies = [];
        foreach ($t->requests as $index => $request) {
            if ($request->getMethod() !== 'PUT') {
                continue;
            }
            $body = $t->bodies[$index];
            $putBodies[] = $body;
            self::assertSame('application/octet-stream', $request->getHeader('Content-Type'));
            self::assertSame(hash('sha256', $body), $request->getHeader('X-Part-Sha256'));
            self::assertSame(self::basic(), $request->getHeader('Authorization'));
        }
        self::assertSame([10, 10, 5], array_map('strlen', $putBodies));
        self::assertSame($data, implode('', $putBodies));
        self::assertSame([0, 25], $progress[0]);
        self::assertSame([25, 25], $progress[\count($progress) - 1]);

        // Resume: the server already has part 1.
        $t->reset();
        $client->resumeUpload('s1', UploadFile::fromString($data, 'big.mp4'));
        self::assertSame([
            'GET /api/v1/upload/sessions/s1',
            'PUT /api/v1/upload/sessions/s1/parts/2',
            'PUT /api/v1/upload/sessions/s1/parts/3',
            'POST /api/v1/upload/sessions/s1/complete',
        ], $t->summary());
        self::assertSame(substr($data, 10, 10), $t->bodies[1]);
        self::assertSame(substr($data, 20), $t->bodies[2]);

        // Resuming with a different file is refused.
        $this->expectException(CloudMediaException::class);
        $this->expectExceptionMessage('expects 25 bytes');
        $client->resumeUpload('s1', UploadFile::fromString('abc', 'x.bin'));
    }

    public function testForcedResumableSendsConfiguredPartSizeAndSplitsStrings(): void
    {
        $t = (new FakeTransport())->queue(
            Response::json(201, ['id' => 's2', 'size' => 5, 'partSize' => 5, 'totalParts' => 1, 'uploadedParts' => [], 'status' => 'ACTIVE']),
            Response::json(200, ['partNumber' => 1, 'etag' => 'e', 'size' => 5]),
            Response::json(200, FakeTransport::asset(['id' => 'a2'])),
        );
        $result = $this->client($t, ['partSize' => 5242880])->upload(UploadFile::fromString('hello', 'h.txt'), [
            'resumable' => true,
            'tags' => 'x, y,,z',
            'eager' => 'w_1;w_2',
            'overwrite' => false,
        ]);

        self::assertSame('a2', $result['id']);
        self::assertSame(
            ['filename' => 'h.txt', 'size' => 5, 'partSize' => 5242880, 'tags' => ['x', 'y', 'z'], 'overwrite' => false, 'eager' => ['w_1', 'w_2']],
            json_decode($t->bodies[0], true, 512, \JSON_THROW_ON_ERROR),
        );
        self::assertSame('hello', $t->bodies[1]);
    }

    public function testResumeRefusesInactiveSessions(): void
    {
        $t = (new FakeTransport())->queue(Response::json(200, ['id' => 's3', 'size' => 1, 'partSize' => 1, 'totalParts' => 1, 'uploadedParts' => [], 'status' => 'EXPIRED']));
        $this->expectException(CloudMediaException::class);
        $this->expectExceptionMessage('Upload session s3 is EXPIRED');
        $this->client($t)->resumeUpload('s3', UploadFile::fromString('x', 'x.bin'));
    }

    // ---------------------------------------------------------------------------------------------
    // Many / bulk / tokens
    // ---------------------------------------------------------------------------------------------

    public function testUploadManyReportsPerFileResultsAndUploadBulkSendsFilesParts(): void
    {
        $t = new FakeTransport(static function (Request $request, string $body): Response {
            if (self::path($request) === '/api/v1/upload/bulk') {
                return Response::json(200, ['results' => [['filename' => 'a.txt', 'asset' => FakeTransport::asset()]]]);
            }
            if (str_contains($body, 'filename="bad.txt"')) {
                return Response::json(415, self::envelope(415, 'Unsupported Media Type', 'nope'));
            }

            return Response::json(201, FakeTransport::asset());
        });
        $client = $this->client($t, ['maxRetries' => 0]);

        $results = $client->uploadMany([
            UploadFile::fromString('1', 'good.txt'),
            ['file' => UploadFile::fromString('2'), 'options' => ['filename' => 'bad.txt']],
            '/definitely/missing/photo.jpg',
        ]);
        self::assertCount(3, $results);
        self::assertSame('good.txt', $results[0]['filename']);
        self::assertSame('a1', $results[0]['asset']['id']);
        self::assertSame('bad.txt', $results[1]['filename']);
        self::assertSame(415, $results[1]['error']['statusCode']);
        self::assertSame('nope', $results[1]['error']['message']);
        self::assertSame('photo.jpg', $results[2]['filename']);
        self::assertSame(0, $results[2]['error']['statusCode']);

        $t->reset();
        $client->uploadBulk([UploadFile::fromString('a', 'a.txt'), UploadFile::fromString('b', 'b.txt')], ['folder' => 'f']);
        self::assertSame(self::API . '/upload/bulk', $t->requests[0]->getUrl());
        $parts = MultipartParser::parse($t->bodies[0], (string) $t->requests[0]->getHeader('Content-Type'));
        self::assertSame(['folder', 'files', 'files'], array_column($parts, 'name'));
        self::assertSame(['a.txt', 'b.txt'], [$parts[1]['filename'], $parts[2]['filename']]);
    }

    public function testCreateUploadTokenPostsConstraintsAndFillsDefaults(): void
    {
        $t = (new FakeTransport())->queue(
            Response::json(201, ['token' => 'tok', 'expiresAt' => '2030-01-01T00:00:00Z']),
            Response::json(201, ['token' => 'tok2', 'expiresAt' => '2030-01-01T00:00:00Z', 'uploadUrl' => 'https://up.example.com/u', 'header' => 'X-Custom']),
        );
        $client = $this->client($t);

        $token = $client->createUploadToken(['folder' => 'user-1', 'max_bytes' => 1000, 'allowedFormats' => ['jpg', 'png'], 'expiresIn' => 600]);
        self::assertSame(self::API . '/upload/presigned', $t->requests[0]->getUrl());
        self::assertSame('POST', $t->requests[0]->getMethod());
        self::assertSame(self::basic(), $t->requests[0]->getHeader('Authorization'));
        self::assertSame(
            ['folder' => 'user-1', 'maxBytes' => 1000, 'allowedFormats' => ['jpg', 'png'], 'expiresIn' => 600],
            json_decode($t->bodies[0], true, 512, \JSON_THROW_ON_ERROR),
        );
        self::assertSame('tok', $token['token']);
        self::assertSame('X-Upload-Token', $token['header']);
        self::assertSame(self::API . '/upload', $token['uploadUrl']);

        $second = $client->createUploadToken();
        self::assertSame('{}', $t->bodies[1]);
        self::assertSame('X-Custom', $second['header']);
        self::assertSame('https://up.example.com/u', $second['uploadUrl']);
    }

    // ---------------------------------------------------------------------------------------------
    // Retries & errors
    // ---------------------------------------------------------------------------------------------

    public function testRetriesA429WithRetryAfterZeroThenSucceeds(): void
    {
        $t = (new FakeTransport())->queue(
            Response::json(429, self::envelope(429, 'Too Many Requests', 'slow down'), ['Retry-After' => '0']),
            Response::json(200, FakeTransport::asset()),
        );
        $asset = $this->client($t, ['maxRetries' => 2])->assets()->get('a1');

        self::assertSame('a1', $asset['id']);
        self::assertCount(2, $t->requests);
        self::assertSame([0.0], $this->sleeps);
    }

    public function testUsesDetailsRetryAfterSecondsWhenNoHeader(): void
    {
        $t = (new FakeTransport())->queue(
            Response::json(503, self::envelope(503, 'Service Unavailable', 'busy', ['details' => ['retryAfterSeconds' => 2]])),
            Response::json(200, FakeTransport::asset()),
        );
        $this->client($t)->assets()->get('a1');
        self::assertSame([2.0], $this->sleeps);
    }

    public function testDoesNotRetryWhenRetryAfterExceedsMaxRetryDelay(): void
    {
        $t = (new FakeTransport())->queue(Response::json(
            429,
            self::envelope(429, 'Too Many Requests', 'API key rate limit exceeded', ['requestId' => 'req-1', 'details' => ['retryAfterSeconds' => 120]]),
            ['Retry-After' => '120'],
        ));
        try {
            $this->client($t, ['maxRetries' => 3, 'maxRetryDelay' => 1])->assets()->list();
            self::fail('Expected a RateLimitException');
        } catch (RateLimitException $e) {
            self::assertSame(429, $e->getStatusCode());
            self::assertSame(120.0, $e->getRetryAfter());
            self::assertSame('req-1', $e->getRequestId());
            self::assertSame('API key rate limit exceeded', $e->getMessage());
        }
        self::assertCount(1, $t->requests);
        self::assertSame([], $this->sleeps);
    }

    public function testServerErrorsAreRetriedWithBackoffThenThrown(): void
    {
        $t = (new FakeTransport())->queue(
            Response::json(503, self::envelope(503, 'Service Unavailable', 'busy')),
            Response::json(500, self::envelope(500, 'Internal Server Error', 'boom')),
            Response::json(502, self::envelope(502, 'Bad Gateway', 'still down', ['requestId' => 'req-9'])),
        );
        try {
            $this->client($t)->assets()->get('a1');
            self::fail('Expected a ServerException');
        } catch (ServerException $e) {
            self::assertSame(502, $e->getStatusCode());
            self::assertSame('req-9', $e->getRequestId());
        }
        self::assertCount(3, $t->requests);
        self::assertCount(2, $this->sleeps);
        self::assertGreaterThanOrEqual(0.375, $this->sleeps[0]);
        self::assertLessThanOrEqual(0.625, $this->sleeps[0]);
        self::assertGreaterThanOrEqual(0.75, $this->sleeps[1]);
        self::assertLessThanOrEqual(1.25, $this->sleeps[1]);
    }

    public function testConnectionErrorsAndTimeoutsAreRetried(): void
    {
        $t = (new FakeTransport())->queue(
            new ConnectionException('connection refused'),
            new TimeoutException('timed out'),
            Response::json(200, FakeTransport::asset()),
        );
        self::assertSame('a1', $this->client($t)->assets()->get('a1')['id']);
        self::assertCount(3, $t->requests);

        $t2 = (new FakeTransport())->queue(new TimeoutException('timed out'));
        $this->expectException(TimeoutException::class);
        $this->client($t2, ['maxRetries' => 0])->assets()->get('a1');
    }

    public function testErrorEnvelopeMapsToTypedExceptions(): void
    {
        $t = (new FakeTransport())->queue(
            Response::json(404, self::envelope(404, 'Not Found', 'Asset not found'), ['X-Request-Id' => 'hdr-id']),
            Response::json(400, self::envelope(400, 'Bad Request', 'Validation failed', ['requestId' => 'body-id', 'details' => ['tags must be an array']]), ['X-Request-Id' => 'hdr-ignored']),
        );
        $client = $this->client($t, ['maxRetries' => 0]);

        try {
            $client->assets()->get('missing');
            self::fail('Expected a NotFoundException');
        } catch (NotFoundException $e) {
            self::assertInstanceOf(ApiException::class, $e);
            self::assertInstanceOf(CloudMediaException::class, $e);
            self::assertSame(404, $e->getStatusCode());
            self::assertSame('Asset not found', $e->getMessage());
            self::assertSame('hdr-id', $e->getRequestId());
            self::assertSame('Not Found', $e->getErrorName());
            self::assertNull($e->getDetails());
            self::assertSame('hdr-id', $e->getHeader('x-request-id'));
        }

        try {
            $client->assets()->update('a1', ['tags' => 'x']);
            self::fail('Expected a ValidationException');
        } catch (ValidationException $e) {
            self::assertSame(400, $e->getStatusCode());
            self::assertSame('body-id', $e->getRequestId());
            self::assertSame(['tags must be an array'], $e->getDetails());
        }
    }

    public function testStatusCodesMapToExceptionClasses(): void
    {
        $cases = [
            401 => AuthenticationException::class,
            403 => PermissionDeniedException::class,
            409 => ConflictException::class,
            413 => PayloadTooLargeException::class,
            422 => ValidationException::class,
            418 => ApiException::class,
        ];
        foreach ($cases as $status => $class) {
            $t = (new FakeTransport())->queue(Response::json($status, self::envelope($status, 'Error', 'failed ' . $status)));
            try {
                $this->client($t)->assets()->get('a1');
                self::fail('Expected ' . $class);
            } catch (ApiException $e) {
                self::assertSame($class, $e::class);
                self::assertSame($status, $e->getStatusCode());
                self::assertSame('failed ' . $status, $e->getMessage());
            }
        }

        $t = (new FakeTransport())->queue(new Response(502, ['Content-Type' => 'text/html'], 'Bad gateway', 'Bad Gateway'));
        try {
            $this->client($t, ['maxRetries' => 0])->assets()->get('a1');
            self::fail('Expected a ServerException');
        } catch (ServerException $e) {
            self::assertSame('Bad gateway', $e->getMessage());
            self::assertSame('Bad Gateway', $e->getErrorName());
        }
    }

    public function testApiUrlIsRequiredForApiCalls(): void
    {
        $this->expectException(ConfigurationException::class);
        (new CloudMedia(['apiKey' => 'k', 'apiSecret' => 's'], new FakeTransport()))->assets()->get('a1');
    }

    // ---------------------------------------------------------------------------------------------
    // Assets, folders, jobs, usage
    // ---------------------------------------------------------------------------------------------

    public function testListQueryEncodingAndPaginationIterator(): void
    {
        $t = new FakeTransport(static function (Request $request): Response {
            $page = (int) (FakeTransport::query($request)['page'] ?? 1);

            return Response::json(200, ['items' => [FakeTransport::asset(['id' => 'a' . $page])], 'total' => 2, 'page' => $page, 'pageSize' => 1, 'totalPages' => 2]);
        });
        $assets = $this->client($t)->assets();

        $assets->list(['q' => 'shoe', 'tags' => ['a', 'b'], 'favorite' => true, 'from' => new \DateTimeImmutable('2026-01-01T00:00:00Z'), 'category' => 'IMAGE', 'pageSize' => 50, 'folder' => null]);
        self::assertSame(
            self::API . '/assets?q=shoe&tags=a%2Cb&favorite=true&from=2026-01-01T00%3A00%3A00.000Z&category=IMAGE&pageSize=50',
            $t->requests[0]->getUrl(),
        );

        $t->reset();
        $ids = [];
        foreach ($assets->iterate(['folder' => 'products']) as $asset) {
            $ids[] = $asset['id'];
        }
        self::assertSame(['a1', 'a2'], $ids);
        self::assertSame(['1', '2'], array_map(static fn (Request $r): string => FakeTransport::query($r)['page'], $t->requests));
        self::assertSame('100', FakeTransport::query($t->requests[0])['pageSize']);
        self::assertSame('products', FakeTransport::query($t->requests[0])['folder']);

        $t->reset();
        self::assertCount(2, $assets->listAll());
    }

    public function testDeleteAndPurge(): void
    {
        $t = (new FakeTransport())->queue(new Response(204), new Response(204));
        $assets = $this->client($t)->assets();
        $assets->delete('a1');
        $assets->purge('a1');
        self::assertSame(['DELETE /api/v1/assets/a1', 'DELETE /api/v1/assets/a1?permanent=true'], $t->summary());
    }

    public function testJsonBodies(): void
    {
        $t = new FakeTransport(static fn (Request $r): Response => Response::json(200, ['ok' => true]));
        $assets = $this->client($t)->assets();

        $assets->bulk('move', ['a1', 'a2'], ['folderId' => 'f1']);
        $assets->transform('a1', ['width' => 300, 'crop' => 'fill', 'format' => 'webp']);
        $assets->signedUrl('a1', ['expiresIn' => 600, 'transformation' => ['width' => 100]]);
        $assets->update('a1', ['filename' => 'new.jpg', 'folderId' => null, 'tags' => ['x'], 'access' => 'SIGNED']);
        $assets->share('a1', ['expiresIn' => 3600, 'password' => null]);
        $assets->restoreVersion('a/1', 3);

        $decode = static fn (string $json): mixed => json_decode($json, true, 512, \JSON_THROW_ON_ERROR);
        self::assertSame(['action' => 'move', 'ids' => ['a1', 'a2'], 'folderId' => 'f1'], $decode($t->bodies[0]));
        self::assertSame(['transformation' => 'w_300,c_fill,f_webp'], $decode($t->bodies[1]));
        self::assertSame(['expiresIn' => 600, 'transformation' => 'w_100'], $decode($t->bodies[2]));
        self::assertSame('PATCH', $t->requests[3]->getMethod());
        self::assertSame('{"filename":"new.jpg","folderId":null,"tags":["x"],"access":"SIGNED"}', $t->bodies[3]);
        self::assertSame('application/json', $t->requests[3]->getHeader('Content-Type'));
        self::assertSame('{"expiresIn":3600}', $t->bodies[4]);
        self::assertSame('POST /api/v1/assets/a%2F1/versions/3/restore', $t->summary()[5]);
    }

    public function testReplaceFileAndDownloads(): void
    {
        $t = (new FakeTransport())->queue(
            Response::json(200, FakeTransport::asset(['version' => 2])),
            new Response(200, ['Content-Type' => 'image/jpeg'], "\x09\x08\x07"),
            new Response(200, ['Content-Type' => 'image/jpeg'], "\x09\x08\x07"),
            Response::json(404, self::envelope(404, 'Not Found', 'gone')),
        );
        $assets = $this->client($t)->assets();

        $assets->replaceFile('a1', UploadFile::fromString('new', 'v2.jpg'), ['comment' => 'retouched']);
        self::assertSame('PUT', $t->requests[0]->getMethod());
        self::assertSame(self::API . '/assets/a1/file', $t->requests[0]->getUrl());
        $parts = MultipartParser::parse($t->bodies[0], (string) $t->requests[0]->getHeader('Content-Type'));
        self::assertSame(['comment', 'file'], array_column($parts, 'name'));
        self::assertSame('retouched', $parts[0]['content']);

        self::assertSame("\x09\x08\x07", $assets->download('a1'));
        self::assertSame('*/*', $t->requests[1]->getHeader('Accept'));

        $sink = fopen('php://memory', 'w+b');
        self::assertIsResource($sink);
        self::assertSame(3, $assets->downloadTo('a1', $sink));
        rewind($sink);
        self::assertSame("\x09\x08\x07", stream_get_contents($sink));

        $empty = fopen('php://memory', 'w+b');
        self::assertIsResource($empty);
        try {
            $assets->downloadTo('missing', $empty);
            self::fail('Expected a NotFoundException');
        } catch (NotFoundException) {
            rewind($empty);
            self::assertSame('', stream_get_contents($empty));
        }
    }

    public function testFoldersUsageAndRequestEscapeHatch(): void
    {
        $t = new FakeTransport(static function (Request $request): Response {
            $path = self::path($request);
            if ($path === '/api/v1/usage') {
                return Response::json(200, ['storageBytes' => 10]);
            }
            if ($path === '/api/v1/folders' && $request->getMethod() === 'POST') {
                return Response::json(201, ['id' => 'f1', 'path' => 'a/b']);
            }
            if ($request->getMethod() === 'DELETE') {
                return new Response(204);
            }

            return Response::json(200, []);
        });
        $client = $this->client($t);

        self::assertSame('f1', $client->folders()->create(['path' => 'a/b'])['id']);
        self::assertSame('{"path":"a/b"}', $t->bodies[0]);
        $client->folders()->list(['parentId' => 'root']);
        self::assertSame(self::API . '/folders?parentId=root', $t->requests[1]->getUrl());
        $client->folders()->update('f1', ['parent_id' => null, 'name' => 'b2']);
        self::assertSame('{"parentId":null,"name":"b2"}', $t->bodies[2]);
        $client->folders()->delete('f1');
        self::assertSame('DELETE /api/v1/folders/f1', $t->summary()[3]);
        self::assertSame(['storageBytes' => 10], $client->getUsage());

        $t->reset();
        $client->request('get', 'search', ['q' => 'red shoe']);
        $client->request('POST', '/webhooks', [], ['url' => 'https://example.com/hook', 'events' => ['asset.uploaded']]);
        self::assertSame(['GET /api/v1/search?q=red%20shoe', 'POST /api/v1/webhooks'], $t->summary());
        self::assertSame('{"url":"https://example.com/hook","events":["asset.uploaded"]}', $t->bodies[1]);
        self::assertNull($t->requests[0]->getBody());
    }

    public function testWaitForJobPollsUntilTerminalAndTimesOut(): void
    {
        $polls = 0;
        $t = new FakeTransport(static function (Request $request) use (&$polls): Response {
            ++$polls;

            return Response::json(200, ['id' => 'j1', 'status' => $polls < 3 ? 'ACTIVE' : 'COMPLETED', 'progress' => $polls * 33]);
        });
        $client = $this->client($t);

        $seen = [];
        $job = $client->waitForJob('j1', [
            'interval' => 2,
            'onProgress' => static function (array $job) use (&$seen): void {
                $seen[] = $job['status'];
            },
        ]);
        self::assertSame('COMPLETED', $job['status']);
        self::assertSame(['ACTIVE', 'ACTIVE', 'COMPLETED'], $seen);
        self::assertSame([2.0, 2.0], $this->sleeps);
        self::assertSame(self::API . '/jobs/j1', $t->requests[0]->getUrl());

        $polls = -1000;
        try {
            $client->jobs()->wait('j1', ['interval' => 1, 'timeout' => 2.5]);
            self::fail('Expected a timeout');
        } catch (CloudMediaException $e) {
            self::assertStringContainsString('Timed out waiting for job j1 (status ACTIVE)', $e->getMessage());
            self::assertSame('j1', $e->getDetails()['job']['id']);
        }
        self::assertSame([2.0, 2.0, 1.0, 1.0], $this->sleeps);
    }

    // ---------------------------------------------------------------------------------------------
    // Config & misc
    // ---------------------------------------------------------------------------------------------

    public function testFromEnvReadsCloudMediaVariables(): void
    {
        $vars = [
            'CLOUDMEDIA_API_URL' => 'https://api.example.com',
            'CLOUDMEDIA_MEDIA_URL' => 'https://media.example.com',
            'CLOUDMEDIA_CLOUD_NAME' => 'acme',
            'CLOUDMEDIA_API_KEY' => 'k',
            'CLOUDMEDIA_API_SECRET' => 's',
        ];
        $saved = [];
        foreach ($vars as $name => $value) {
            $saved[$name] = [$_ENV[$name] ?? null, $_SERVER[$name] ?? null, getenv($name)];
            unset($_ENV[$name], $_SERVER[$name]);
            putenv($name . '=' . $value);
        }
        try {
            $client = CloudMedia::fromEnv();
            self::assertSame('https://media.example.com/acme/x.jpg', $client->url('x', ['format' => 'jpg']));
            self::assertSame(self::API . '/assets', $client->getHttpClient()->url('/assets'));
            self::assertSame('Basic ' . base64_encode('k:s'), $client->getHttpClient()->authHeaders()['Authorization']);
            self::assertSame('other', CloudMedia::fromEnv(['cloud_name' => 'other'])->getConfig()->cloudName);
        } finally {
            foreach ($saved as $name => [$env, $server, $getenv]) {
                putenv($getenv === false ? $name : $name . '=' . $getenv);
                if ($env !== null) {
                    $_ENV[$name] = $env;
                }
                if ($server !== null) {
                    $_SERVER[$name] = $server;
                }
            }
        }
    }

    public function testConfigValidationAndSecretMasking(): void
    {
        $client = new CloudMedia(['apiKey' => 'k', 'api_secret' => 'super-secret-value']);
        self::assertStringNotContainsString('super-secret-value', print_r($client, true));
        self::assertStringNotContainsString('super-secret-value', print_r($client->getConfig(), true));
        self::assertSame('super-secret-value', $client->getConfig()->apiSecret);
        self::assertSame(30.0, $client->getConfig()->with(['timeout' => 30])->timeout);

        $this->expectException(ConfigurationException::class);
        Config::fromArray(['apiUrl' => 'https://x', 'bogus' => 1]);
    }

    public function testQueryEncodingAndApiBase(): void
    {
        self::assertSame('https://a.example.com/api/v1', HttpClient::apiBase('https://a.example.com///'));
        self::assertSame('https://a.example.com/api/v1', HttpClient::apiBase('https://a.example.com/api/v1/'));
        self::assertSame('https://a.example.com/x/api/v1', HttpClient::apiBase('https://a.example.com/x'));
        self::assertSame('', HttpClient::encodeQuery(['a' => null, 'b' => '', 'c' => []]));
        self::assertSame("?n=1.5&b=false&l=1%2Cx&s=%C3%A9%20'!", HttpClient::encodeQuery(['n' => 1.5, 'b' => false, 'l' => [1, 'x'], 's' => "é '!"]));
        self::assertSame('?d=2026-01-01T00%3A00%3A00.000Z', HttpClient::encodeQuery(['d' => new \DateTimeImmutable('2026-01-01 01:00:00', new \DateTimeZone('+01:00'))]));
    }

    public function testMultipartStreamsInChunksIdenticalToToString(): void
    {
        $path = $this->tempFile(str_repeat('0123456789', 100), 'bin');
        $form = (new Multipart('----TestBoundary'))
            ->addField('folder', 'a "quoted" name')
            ->addFile('file', UploadFile::fromPath($path, 'weird"name.bin'));
        $whole = $form->toString();
        self::assertSame(\strlen($whole), $form->getSize());
        self::assertStringContainsString('filename="weird%22name.bin"', $whole);
        self::assertStringEndsWith("\r\n------TestBoundary--\r\n", $whole);

        $form->rewind();
        $chunks = '';
        while (($chunk = $form->read(7)) !== '') {
            self::assertLessThanOrEqual(7, \strlen($chunk));
            $chunks .= $chunk;
        }
        self::assertSame($whole, $chunks);

        $parts = MultipartParser::parse($whole, $form->getContentType());
        self::assertSame('a "quoted" name', $parts[0]['content']);
        self::assertSame(str_repeat('0123456789', 100), $parts[1]['content']);
        self::assertSame('application/octet-stream', $parts[1]['contentType']);
    }

    public function testUploadFileReadsRangesFromPathsAndStreams(): void
    {
        $path = $this->tempFile('abcdefghij', 'txt');
        $file = UploadFile::fromPath($path);
        self::assertSame(10, $file->getSize());
        self::assertSame('def', $file->readRange(3, 3));
        self::assertSame('ij', $file->readRange(8, 10));
        self::assertSame('', $file->readRange(10, 1));
        self::assertSame(hash('sha256', 'abcdefghij'), $file->sha256());

        $stream = fopen('php://memory', 'w+b');
        self::assertIsResource($stream);
        fwrite($stream, 'HEADERabcdef');
        fseek($stream, 6);
        $fromStream = UploadFile::fromStream($stream, 'x.bin');
        self::assertSame(6, $fromStream->getSize());
        self::assertSame('cde', $fromStream->readRange(2, 3));
    }
}
