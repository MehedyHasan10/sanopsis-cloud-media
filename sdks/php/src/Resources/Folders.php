<?php

declare(strict_types=1);

namespace CloudMedia\Resources;

use CloudMedia\Http\HttpClient;
use CloudMedia\Util;

/** /folders endpoints. Folder arrays are shaped like FolderDto { id, name, path, parentId, assetCount, childCount, createdAt }. */
final class Folders
{
    private const ALIASES = ['project_id' => 'projectId', 'parent_id' => 'parentId'];

    public function __construct(private readonly HttpClient $http)
    {
    }

    /**
     * Lists folders. Params: projectId, parentId ('root' for the top level; omit for all folders).
     *
     * @param array<string, mixed> $params
     *
     * @return list<array<string, mixed>>
     */
    public function list(array $params = []): array
    {
        /** @var list<array<string, mixed>> */
        return $this->http->requestArray('GET', '/folders', ['query' => Util::normalizeKeys($params, self::ALIASES)]);
    }

    /**
     * Creates a folder: ['name' => 'shoes', 'parentId' => '...'] or ['path' => 'products/shoes']
     * (creates intermediate folders). Optional projectId.
     *
     * @param array<string, mixed> $input
     *
     * @return array<string, mixed> FolderDto
     */
    public function create(array $input): array
    {
        $input = array_filter(Util::normalizeKeys($input, self::ALIASES), static fn (mixed $v): bool => $v !== null);

        return $this->http->requestArray('POST', '/folders', ['json' => $input]);
    }

    /**
     * Renames and/or moves a folder: ['name' => ..., 'parentId' => ... | null (root)].
     * Descendant paths and public ids are updated by the server.
     *
     * @param array<string, mixed> $input
     *
     * @return array<string, mixed> FolderDto
     */
    public function update(string $folderId, array $input): array
    {
        return $this->http->requestArray('PATCH', '/folders/' . Util::encodeURIComponent($folderId), ['json' => Util::normalizeKeys($input, self::ALIASES)]);
    }

    /** Deletes the folder; contained assets go to the recycle bin. */
    public function delete(string $folderId): void
    {
        $this->http->request('DELETE', '/folders/' . Util::encodeURIComponent($folderId));
    }
}
