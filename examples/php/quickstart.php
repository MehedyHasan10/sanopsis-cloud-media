<?php

/**
 * CloudMedia PHP quick start: upload a file, list assets, build URLs, then delete the upload.
 *
 *   php quickstart.php ./photo.jpg
 *
 * Needs CLOUDMEDIA_API_URL, CLOUDMEDIA_MEDIA_URL, CLOUDMEDIA_CLOUD_NAME, CLOUDMEDIA_API_KEY and
 * CLOUDMEDIA_API_SECRET in the environment. Server-side / CLI only: never expose the API secret.
 */

declare(strict_types=1);

require __DIR__ . '/vendor/autoload.php';

use CloudMedia\CloudMedia;
use CloudMedia\Exception\CloudMediaException;

if ($argc < 2) {
    fwrite(\STDERR, "Usage: php quickstart.php <file>\n");
    exit(1);
}
$path = $argv[1];

$cm = CloudMedia::fromEnv();

try {
    // 1. Upload. Files above 32 MiB automatically switch to a resumable upload session.
    $asset = $cm->upload($path, [
        'folder' => 'examples/php',
        'tags' => ['example', 'quickstart'],
        'altText' => 'Uploaded by the PHP quick start',
        'onProgress' => static function (int $loaded, int $total): void {
            printf("\rUploading... %3d%%", $total > 0 ? intdiv(100 * $loaded, $total) : 100);
        },
    ]);
    echo "\n";
    printf("Uploaded %s (%s, %d bytes) as public id \"%s\"\n", $asset['id'], $asset['format'] ?? '?', $asset['size'] ?? 0, $asset['publicId']);

    // 2. List the newest assets of the folder.
    $page = $cm->assets()->list(['folder' => 'examples/php', 'sort' => 'createdAt', 'order' => 'desc', 'pageSize' => 5]);
    printf("Folder examples/php holds %d asset(s); newest:\n", $page['total']);
    foreach ($page['items'] as $item) {
        printf("  - %s  %s\n", $item['id'], $item['publicId']);
    }

    // 3. A transformation URL (no request is made).
    $isImage = ($asset['category'] ?? 'IMAGE') === 'IMAGE';
    $transformed = $cm->url($asset['publicId'], $isImage
        ? ['width' => 600, 'height' => 400, 'crop' => 'fill', 'gravity' => 'auto', 'quality' => 'auto', 'format' => 'webp']
        : ['category' => $asset['category'], 'format' => $asset['extension'] ?? null]);
    echo "Transformed URL: {$transformed}\n";

    if ($isImage) {
        echo 'srcset: ' . $cm->srcset($asset['publicId'], ['widths' => [320, 640, 1280], 'format' => 'webp']) . "\n";
    }

    // 4. A signed URL valid for 10 minutes (works for SIGNED / PRIVATE assets).
    $signed = $cm->signedUrl($asset['publicId'], [
        'category' => $asset['category'] ?? null,
        'format' => $asset['extension'] ?? null,
        'expiresIn' => 600,
    ]);
    echo "Signed URL (10 min): {$signed}\n";

    // 5. Clean up: move the asset to the recycle bin (use purge() to delete it permanently).
    $cm->assets()->delete($asset['id']);
    echo "Deleted {$asset['id']} (moved to the recycle bin)\n";
} catch (CloudMediaException $e) {
    fwrite(\STDERR, sprintf("\nCloudMedia error [%d] %s (request id: %s)\n", $e->getStatusCode(), $e->getMessage(), $e->getRequestId() ?? '-'));
    exit(1);
}
