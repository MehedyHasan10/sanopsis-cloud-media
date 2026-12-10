<?php

declare(strict_types=1);

namespace CloudMedia\Resources;

use CloudMedia\Exception\CloudMediaException;
use CloudMedia\Http\HttpClient;
use CloudMedia\Multipart;
use CloudMedia\Transformation;
use CloudMedia\UploadFile;
use CloudMedia\Util;

/**
 * /assets endpoints. Every method returns decoded JSON (associative arrays shaped like AssetDto,
 * Paginated<AssetDto>, ... in docs/API.md) unless documented otherwise.
 */
final class Assets
{
    /** snake_case aliases accepted in list() filters. */
    private const LIST_ALIASES = [
        'project_id' => 'projectId',
        'folder_id' => 'folderId',
        'page_size' => 'pageSize',
    ];

    /** snake_case aliases accepted in update() input. */
    private const UPDATE_ALIASES = [
        'public_id' => 'publicId',
        'folder_id' => 'folderId',
        'alt_text' => 'altText',
    ];

    public function __construct(private readonly HttpClient $http)
    {
    }

    /**
     * GET /assets: one page. Filters: projectId, q, category (IMAGE|VIDEO|AUDIO|DOCUMENT|ARCHIVE),
     * folderId, folder (path), recursive, tags (list or comma string), access, status, favorite,
     * trash, format, from, to (string or DateTimeInterface), sort (createdAt|filename|size|updatedAt),
     * order (asc|desc), page (1-based), pageSize (<= 200).
     *
     * @param array<string, mixed> $params
     *
     * @return array{items: list<array<string, mixed>>, total: int, page: int, pageSize: int, totalPages: int}
     */
    public function list(array $params = []): array
    {
        /** @var array{items: list<array<string, mixed>>, total: int, page: int, pageSize: int, totalPages: int} */
        return $this->http->requestArray('GET', '/assets', ['query' => Util::normalizeKeys($params, self::LIST_ALIASES)]);
    }

    /**
     * Iterates over every matching asset, fetching pages lazily (pageSize defaults to 100).
     * Stops when page >= totalPages or a page is empty.
     *
     * @param array<string, mixed> $params Same filters as list()
     *
     * @return \Generator<int, array<string, mixed>>
     */
    public function iterate(array $params = []): \Generator
    {
        $params = Util::normalizeKeys($params, self::LIST_ALIASES);
        $page = (int) ($params['page'] ?? 1);
        $params['pageSize'] ??= 100;
        while (true) {
            $result = $this->list(array_replace($params, ['page' => $page]));
            $items = \is_array($result['items'] ?? null) ? $result['items'] : [];
            foreach ($items as $item) {
                yield $item;
            }
            if ($items === [] || $page >= (int) ($result['totalPages'] ?? 0)) {
                return;
            }
            ++$page;
        }
    }

    /**
     * Collects every matching asset (careful with very large libraries; prefer iterate()).
     *
     * @param array<string, mixed> $params
     *
     * @return list<array<string, mixed>>
     */
    public function listAll(array $params = []): array
    {
        return iterator_to_array($this->iterate($params), false);
    }

    /** @return array<string, mixed> AssetDto */
    public function get(string $assetId): array
    {
        return $this->http->requestArray('GET', '/assets/' . self::id($assetId));
    }

    /**
     * PATCH /assets/:id: rename / move / re-id / retag / edit metadata / change access.
     * Keys: filename, publicId, folderId (null = root), tags (list), title, description, altText, access.
     * Null values are sent (they clear the field).
     *
     * @param array<string, mixed> $input
     *
     * @return array<string, mixed> AssetDto
     */
    public function update(string $assetId, array $input): array
    {
        return $this->http->requestArray('PATCH', '/assets/' . self::id($assetId), ['json' => Util::normalizeKeys($input, self::UPDATE_ALIASES)]);
    }

    /** @return array<string, mixed> AssetDto */
    public function rename(string $assetId, string $filename): array
    {
        return $this->update($assetId, ['filename' => $filename]);
    }

    /**
     * Moves the asset to a folder (null = root).
     *
     * @return array<string, mixed> AssetDto
     */
    public function move(string $assetId, ?string $folderId): array
    {
        return $this->http->requestArray('PATCH', '/assets/' . self::id($assetId), ['json' => ['folderId' => $folderId]]);
    }

    /**
     * Replaces the tags.
     *
     * @param list<string> $tags
     *
     * @return array<string, mixed> AssetDto
     */
    public function setTags(string $assetId, array $tags): array
    {
        return $this->update($assetId, ['tags' => array_values($tags)]);
    }

    /** Moves the asset to the recycle bin (DELETE /assets/:id). */
    public function delete(string $assetId): void
    {
        $this->http->request('DELETE', '/assets/' . self::id($assetId));
    }

    /** Permanently deletes the asset (DELETE /assets/:id?permanent=true). */
    public function purge(string $assetId): void
    {
        $this->http->request('DELETE', '/assets/' . self::id($assetId), ['query' => ['permanent' => true]]);
    }

    /** @return array<string, mixed> AssetDto */
    public function restore(string $assetId): array
    {
        return $this->http->requestArray('POST', '/assets/' . self::id($assetId) . '/restore');
    }

    /** @return array<string, mixed> AssetDto */
    public function publish(string $assetId): array
    {
        return $this->http->requestArray('POST', '/assets/' . self::id($assetId) . '/publish');
    }

    /** @return array<string, mixed> AssetDto */
    public function unpublish(string $assetId): array
    {
        return $this->http->requestArray('POST', '/assets/' . self::id($assetId) . '/unpublish');
    }

    /**
     * Revocable share link. Options: expiresIn (s), maxDownloads, password, allowDownload.
     *
     * @param array<string, mixed> $options
     *
     * @return array<string, mixed> ShareLinkDto
     */
    public function share(string $assetId, array $options = []): array
    {
        return $this->http->requestArray('POST', '/assets/' . self::id($assetId) . '/share', ['json' => self::withoutNulls($options)]);
    }

    /** @return list<array<string, mixed>> ShareLinkDto[] */
    public function listShares(string $assetId): array
    {
        /** @var list<array<string, mixed>> */
        return $this->http->requestArray('GET', '/assets/' . self::id($assetId) . '/shares');
    }

    /** DELETE /shares/:shareId. */
    public function revokeShare(string $shareId): void
    {
        $this->http->request('DELETE', '/shares/' . self::id($shareId));
    }

    /**
     * Server-issued signed URL (POST /assets/:id/signed-url). To sign locally (no request) use
     * CloudMedia::signedUrl(). Options: expiresIn (s), transformation (string / array / list).
     *
     * @param array<string, mixed> $options
     *
     * @return array{url: string, expiresAt: string}
     */
    public function signedUrl(string $assetId, array $options = []): array
    {
        $options = Util::normalizeKeys($options, ['expires_in' => 'expiresIn']);
        $body = [];
        if (isset($options['expiresIn'])) {
            $body['expiresIn'] = $options['expiresIn'];
        }
        if (isset($options['transformation'])) {
            $body['transformation'] = Transformation::build($options['transformation']);
        }

        /** @var array{url: string, expiresAt: string} */
        return $this->http->requestArray('POST', '/assets/' . self::id($assetId) . '/signed-url', ['json' => $body]);
    }

    /**
     * Renders (and caches) a derivative: POST /assets/:id/transform.
     *
     * @param string|array<array-key, mixed> $transformation
     *
     * @return array{url: string, size: int, width: ?int, height: ?int, format: string, cached: bool}
     */
    public function transform(string $assetId, string|array $transformation): array
    {
        /** @var array{url: string, size: int, width: ?int, height: ?int, format: string, cached: bool} */
        return $this->http->requestArray('POST', '/assets/' . self::id($assetId) . '/transform', ['json' => ['transformation' => Transformation::build($transformation)]]);
    }

    /** @return list<array<string, mixed>> AssetVersionDto[] */
    public function versions(string $assetId): array
    {
        /** @var list<array<string, mixed>> */
        return $this->http->requestArray('GET', '/assets/' . self::id($assetId) . '/versions');
    }

    /** @return array<string, mixed> AssetDto */
    public function restoreVersion(string $assetId, int $version): array
    {
        return $this->http->requestArray('POST', '/assets/' . self::id($assetId) . '/versions/' . $version . '/restore');
    }

    /**
     * Replaces the file content (PUT /assets/:id/file, multipart: comment then file), keeping the
     * public URL and creating a new version. Options: comment, filename, contentType, timeout.
     *
     * @param string|resource|\SplFileInfo|UploadFile $file
     * @param array<string, mixed>                     $options
     *
     * @return array<string, mixed> AssetDto
     */
    public function replaceFile(string $assetId, mixed $file, array $options = []): array
    {
        $options = Util::normalizeKeys($options, ['content_type' => 'contentType']);
        Util::assertKnownKeys($options, ['comment', 'filename', 'contentType', 'timeout'], 'replaceFile');
        $upload = UploadFile::from($file, $options['filename'] ?? null, $options['contentType'] ?? null);
        $form = new Multipart();
        if (isset($options['comment']) && $options['comment'] !== '') {
            $form->addField('comment', Util::stringify($options['comment']));
        }
        $form->addFile('file', $upload);

        return $this->http->requestArray('PUT', '/assets/' . self::id($assetId) . '/file', [
            'body' => $form,
            'headers' => ['Content-Type' => $form->getContentType()],
            'timeout' => $options['timeout'] ?? null,
        ]);
    }

    /**
     * Copies the asset. Options: folderId, publicId.
     *
     * @param array<string, mixed> $options
     *
     * @return array<string, mixed> AssetDto
     */
    public function copy(string $assetId, array $options = []): array
    {
        $options = Util::normalizeKeys($options, ['folder_id' => 'folderId', 'public_id' => 'publicId']);

        return $this->http->requestArray('POST', '/assets/' . self::id($assetId) . '/copy', ['json' => self::withoutNulls($options)]);
    }

    public function favorite(string $assetId): void
    {
        $this->http->request('POST', '/assets/' . self::id($assetId) . '/favorite');
    }

    public function unfavorite(string $assetId): void
    {
        $this->http->request('DELETE', '/assets/' . self::id($assetId) . '/favorite');
    }

    /** @return array{url: string, html: string, markdown: string, srcset: string} */
    public function embed(string $assetId): array
    {
        /** @var array{url: string, html: string, markdown: string, srcset: string} */
        return $this->http->requestArray('GET', '/assets/' . self::id($assetId) . '/embed');
    }

    /** @return list<array<string, mixed>> Generated derivatives (thumbnails, posters, HLS, pages, ...) */
    public function derivatives(string $assetId): array
    {
        /** @var list<array<string, mixed>> */
        return $this->http->requestArray('GET', '/assets/' . self::id($assetId) . '/derivatives');
    }

    /**
     * Queues AI operations: tag, caption, ocr, moderate, embed, remove_background, quality, detect.
     *
     * @param list<string> $operations
     *
     * @return array<string, mixed> JobDto
     */
    public function analyze(string $assetId, array $operations): array
    {
        return $this->http->requestArray('POST', '/assets/' . self::id($assetId) . '/ai', ['json' => ['operations' => array_values($operations)]]);
    }

    /**
     * Queues a video job: transcode, hls, thumbnails, extract_audio.
     *
     * @param array<string, mixed> $options Operation options
     *
     * @return array<string, mixed> JobDto
     */
    public function processVideo(string $assetId, string $operation, array $options = []): array
    {
        return $this->http->requestArray('POST', '/assets/' . self::id($assetId) . '/video', ['json' => array_replace($options, ['operation' => $operation])]);
    }

    /**
     * POST /assets/bulk. Actions: delete, restore, purge, move, copy, publish, unpublish, tag, untag,
     * favorite, unfavorite. Options: folderId (move/copy), tags (tag/untag).
     *
     * @param list<string>         $ids
     * @param array<string, mixed> $options
     *
     * @return array{succeeded: list<string>, failed: list<mixed>}
     */
    public function bulk(string $action, array $ids, array $options = []): array
    {
        $options = Util::normalizeKeys($options, ['folder_id' => 'folderId']);
        $body = array_replace(['action' => $action, 'ids' => array_values($ids)], self::withoutNulls($options));

        /** @var array{succeeded: list<string>, failed: list<mixed>} */
        return $this->http->requestArray('POST', '/assets/bulk', ['json' => $body]);
    }

    /** Original bytes (GET /assets/:id/download), loaded into memory. Use downloadTo() for large files. */
    public function download(string $assetId): string
    {
        return (string) $this->http->request('GET', '/assets/' . self::id($assetId) . '/download', ['raw' => true, 'headers' => ['Accept' => '*/*']]);
    }

    /**
     * Streams the original file to a local path or an open stream; returns the number of bytes written.
     *
     * @param string|resource $destination
     */
    public function downloadTo(string $assetId, mixed $destination): int
    {
        return $this->stream('GET', '/assets/' . self::id($assetId) . '/download', [], $destination);
    }

    /**
     * ZIP of several assets (POST /assets/bulk/download), loaded into memory.
     *
     * @param list<string> $ids
     */
    public function bulkDownload(array $ids): string
    {
        return (string) $this->http->request('POST', '/assets/bulk/download', ['json' => ['ids' => array_values($ids)], 'raw' => true, 'headers' => ['Accept' => '*/*']]);
    }

    /**
     * Streams the ZIP of several assets to a local path or an open stream; returns bytes written.
     *
     * @param list<string>    $ids
     * @param string|resource $destination
     */
    public function bulkDownloadTo(array $ids, mixed $destination): int
    {
        return $this->stream('POST', '/assets/bulk/download', ['json' => ['ids' => array_values($ids)]], $destination);
    }

    /**
     * Groups of assets sharing a SHA-256.
     *
     * @param array<string, mixed> $params projectId
     *
     * @return list<mixed>
     */
    public function duplicates(array $params = []): array
    {
        /** @var list<mixed> */
        return $this->http->requestArray('GET', '/assets/duplicates', ['query' => Util::normalizeKeys($params, self::LIST_ALIASES)]);
    }

    /**
     * Tag counts (GET /tags).
     *
     * @param array<string, mixed> $params projectId
     *
     * @return list<array{tag: string, count: int}>
     */
    public function tags(array $params = []): array
    {
        /** @var list<array{tag: string, count: int}> */
        return $this->http->requestArray('GET', '/tags', ['query' => Util::normalizeKeys($params, self::LIST_ALIASES)]);
    }

    /**
     * @param array<string, mixed> $options
     * @param string|resource      $destination
     */
    private function stream(string $method, string $path, array $options, mixed $destination): int
    {
        $ownHandle = false;
        if (\is_string($destination)) {
            $handle = @fopen($destination, 'w+b');
            if ($handle === false) {
                throw new CloudMediaException(sprintf('Cannot open "%s" for writing', $destination));
            }
            $ownHandle = true;
        } elseif (\is_resource($destination)) {
            $handle = $destination;
        } else {
            throw new CloudMediaException('The download destination must be a file path or a writable stream resource');
        }
        $start = ftell($handle);
        try {
            $this->http->request($method, $path, $options + ['sink' => $handle, 'headers' => ['Accept' => '*/*']]);
            $end = ftell($handle);

            return $start !== false && $end !== false ? $end - $start : 0;
        } catch (\Throwable $e) {
            if ($ownHandle) {
                fclose($handle);
                $ownHandle = false;
                @unlink($destination);
            }
            throw $e;
        } finally {
            if ($ownHandle) {
                fclose($handle);
            }
        }
    }

    /**
     * @param array<string, mixed> $values
     *
     * @return array<string, mixed>
     */
    private static function withoutNulls(array $values): array
    {
        return array_filter($values, static fn (mixed $v): bool => $v !== null);
    }

    private static function id(string $value): string
    {
        return Util::encodeURIComponent($value);
    }
}
