<?php

declare(strict_types=1);

namespace CloudMedia\Resources;

use CloudMedia\Exception\CloudMediaException;
use CloudMedia\Http\HttpClient;
use CloudMedia\Util;

/** /jobs endpoints. Job arrays are shaped like JobDto { id, type, status, progress, result, error, ... }. */
final class Jobs
{
    /** Statuses after which a job no longer changes. */
    public const TERMINAL_STATUSES = ['COMPLETED', 'FAILED', 'CANCELLED'];

    private const ALIASES = ['project_id' => 'projectId', 'page_size' => 'pageSize'];

    public function __construct(private readonly HttpClient $http)
    {
    }

    /**
     * Params: projectId, status (QUEUED|ACTIVE|COMPLETED|FAILED|CANCELLED), type, page, pageSize.
     *
     * @param array<string, mixed> $params
     *
     * @return array{items: list<array<string, mixed>>, total: int, page: int, pageSize: int, totalPages: int}
     */
    public function list(array $params = []): array
    {
        /** @var array{items: list<array<string, mixed>>, total: int, page: int, pageSize: int, totalPages: int} */
        return $this->http->requestArray('GET', '/jobs', ['query' => Util::normalizeKeys($params, self::ALIASES)]);
    }

    /** @return array<string, mixed> JobDto */
    public function get(string $jobId): array
    {
        return $this->http->requestArray('GET', '/jobs/' . Util::encodeURIComponent($jobId));
    }

    /** @return array<string, mixed> JobDto */
    public function retry(string $jobId): array
    {
        return $this->http->requestArray('POST', '/jobs/' . Util::encodeURIComponent($jobId) . '/retry');
    }

    /** @return array<string, mixed> JobDto */
    public function cancel(string $jobId): array
    {
        return $this->http->requestArray('POST', '/jobs/' . Util::encodeURIComponent($jobId) . '/cancel');
    }

    /**
     * Polls until the job is COMPLETED, FAILED or CANCELLED and returns it (a FAILED job is
     * returned, not thrown: check $job['status']).
     *
     * Options:
     *   - interval:   seconds between polls (default 1)
     *   - timeout:    give up after this many seconds (default 300) with a CloudMediaException
     *                 whose getDetails() is ['job' => <last JobDto>]
     *   - onProgress: fn(array $job): void, called after every poll
     *
     * @param array<string, mixed> $options
     *
     * @return array<string, mixed> JobDto
     *
     * @throws CloudMediaException on timeout or API errors
     */
    public function wait(string $jobId, array $options = []): array
    {
        $options = Util::normalizeKeys($options, ['on_progress' => 'onProgress']);
        Util::assertKnownKeys($options, ['interval', 'timeout', 'onProgress'], 'waitForJob');
        $interval = (float) ($options['interval'] ?? 1.0);
        $timeout = (float) ($options['timeout'] ?? 300.0);
        $onProgress = $options['onProgress'] ?? null;
        if ($onProgress !== null && !\is_callable($onProgress)) {
            throw new CloudMediaException('onProgress must be callable');
        }
        $config = $this->http->getConfig();
        $clock = $config->clock ?? static fn (): float => microtime(true);
        $sleep = $config->sleeper ?? static function (float $seconds): void {
            if ($seconds > 0) {
                usleep((int) round($seconds * 1_000_000));
            }
        };

        $deadline = (float) $clock() + $timeout;
        while (true) {
            $job = $this->get($jobId);
            if ($onProgress !== null) {
                $onProgress($job);
            }
            $status = $job['status'] ?? null;
            if (\in_array($status, self::TERMINAL_STATUSES, true)) {
                return $job;
            }
            if ((float) $clock() + $interval > $deadline) {
                throw new CloudMediaException(
                    sprintf('Timed out waiting for job %s (status %s)', $jobId, \is_string($status) ? $status : 'unknown'),
                    details: ['job' => $job],
                );
            }
            $sleep($interval);
        }
    }
}
