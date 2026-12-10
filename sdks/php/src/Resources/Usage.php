<?php

declare(strict_types=1);

namespace CloudMedia\Resources;

use CloudMedia\Http\HttpClient;
use CloudMedia\Util;

/** GET /usage: storage, bandwidth, quota and per-category totals (shape defined by the server). */
final class Usage
{
    public function __construct(private readonly HttpClient $http)
    {
    }

    /**
     * @param array<string, mixed> $params projectId
     *
     * @return array<string, mixed>
     */
    public function get(array $params = []): array
    {
        return $this->http->requestArray('GET', '/usage', ['query' => Util::normalizeKeys($params, ['project_id' => 'projectId'])]);
    }
}
