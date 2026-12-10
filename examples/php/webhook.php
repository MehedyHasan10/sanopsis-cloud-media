<?php

/**
 * Webhook receiver: verifies X-CloudMedia-Signature against the RAW request body.
 *
 *   CLOUDMEDIA_WEBHOOK_SECRET=whsec_... php -S localhost:8081 webhook.php
 *
 * Register http(s)://<your-host>/ as a webhook URL in the dashboard (or POST /api/v1/webhooks),
 * then use "Send test" to deliver a signed event.
 */

declare(strict_types=1);

require __DIR__ . '/vendor/autoload.php';

use CloudMedia\Exception\WebhookSignatureException;
use CloudMedia\Webhook;

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST') {
    http_response_code(405);
    header('Allow: POST');
    exit;
}

$secret = getenv('CLOUDMEDIA_WEBHOOK_SECRET');
if (!\is_string($secret) || $secret === '') {
    error_log('CLOUDMEDIA_WEBHOOK_SECRET is not set');
    http_response_code(500);
    exit;
}

// Raw bytes exactly as sent: never json_decode + json_encode before verifying.
$payload = (string) file_get_contents('php://input');

try {
    $event = Webhook::constructEvent($payload, Webhook::headerFromGlobals(), $secret);
} catch (WebhookSignatureException $e) {
    error_log('Rejected webhook: ' . $e->getMessage());
    http_response_code(400);
    header('Content-Type: application/json');
    echo json_encode(['error' => 'Invalid signature']);
    exit;
}

// Deliveries can be retried: make handlers idempotent (e.g. remember processed $event['id']).
$data = \is_array($event['data'] ?? null) ? $event['data'] : [];
switch ($event['event'] ?? '') {
    case 'asset.uploaded':
        error_log(sprintf('Asset uploaded: %s (%s)', $data['id'] ?? '?', $data['publicId'] ?? '?'));
        break;
    case 'asset.deleted':
    case 'asset.purged':
        error_log(sprintf('Asset removed: %s', $data['id'] ?? '?'));
        break;
    case 'job.completed':
    case 'job.failed':
        error_log(sprintf('Job %s: %s', $event['event'], $data['id'] ?? '?'));
        break;
    default:
        error_log('Unhandled CloudMedia event ' . ($event['event'] ?? '?'));
}

// Answer quickly (do slow work in a queue) so the delivery is not retried.
http_response_code(204);
