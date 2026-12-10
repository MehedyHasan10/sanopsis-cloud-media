<?php

/**
 * Upload-token endpoint for browsers and mobile apps.
 *
 *   php -S localhost:8080 upload-token.php
 *   curl -X POST http://localhost:8080/   ->  {"token":"...","expiresAt":"...","uploadUrl":"...","header":"X-Upload-Token"}
 *
 * The browser then uploads directly to CloudMedia without ever seeing the API secret:
 *
 *   const { token, uploadUrl, header } = await (await fetch('/upload-token', { method: 'POST', credentials: 'include' })).json();
 *   const form = new FormData();
 *   form.append('file', input.files[0]);
 *   const asset = await (await fetch(uploadUrl, { method: 'POST', headers: { [header]: token }, body: form })).json();
 *
 * The token is short-lived and limited to one folder, a maximum size and a list of formats.
 */

declare(strict_types=1);

require __DIR__ . '/vendor/autoload.php';

use CloudMedia\CloudMedia;
use CloudMedia\Exception\CloudMediaException;

header('Content-Type: application/json');
header('Cache-Control: no-store');

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST') {
    http_response_code(405);
    header('Allow: POST');
    echo json_encode(['error' => 'Use POST']);
    exit;
}

// 1. AUTHORISE THE USER FIRST. Anyone who can call this endpoint can upload into your project,
//    so plug in your own session / API authentication here (and add CSRF protection if the
//    endpoint is called with cookies). This demo only reads a user id from the session.
session_start();
$userId = $_SESSION['user_id'] ?? null;
if ($userId === null && getenv('CLOUDMEDIA_EXAMPLE_ALLOW_ANONYMOUS') !== '1') {
    http_response_code(401);
    echo json_encode(['error' => 'Sign in first']);
    exit;
}
$userId ??= 'anonymous';

// 2. Issue a token scoped to this user's folder.
try {
    $cm = CloudMedia::fromEnv();
    $token = $cm->createUploadToken([
        'folder' => 'users/' . preg_replace('/[^A-Za-z0-9_-]/', '_', (string) $userId),
        'maxBytes' => 20 * 1024 * 1024,                 // 20 MiB
        'allowedFormats' => ['jpg', 'jpeg', 'png', 'webp', 'avif', 'heic'],
        'access' => 'PUBLIC',
        'expiresIn' => 600,                             // 10 minutes
    ]);
    echo json_encode($token, \JSON_UNESCAPED_SLASHES);
} catch (CloudMediaException $e) {
    // Do not leak internal details to the client; log them instead.
    error_log(sprintf('createUploadToken failed [%d] %s (request %s)', $e->getStatusCode(), $e->getMessage(), $e->getRequestId() ?? '-'));
    http_response_code(502);
    echo json_encode(['error' => 'Could not create an upload token']);
}
