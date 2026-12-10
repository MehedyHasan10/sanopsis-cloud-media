<?php

declare(strict_types=1);

namespace CloudMedia\Tests;

use CloudMedia\CloudMedia;
use CloudMedia\Config;
use CloudMedia\Delivery;
use CloudMedia\Exception\TransformationException;
use CloudMedia\Exception\WebhookSignatureException;
use CloudMedia\Signature;
use CloudMedia\Transformation;
use CloudMedia\Webhook;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * The cross-language contract: every case of sdks/test-vectors.json must pass.
 */
final class VectorsTest extends TestCase
{
    /** @var array<string, mixed>|null */
    private static ?array $vectors = null;

    /** @return array<string, mixed> */
    private static function vectors(): array
    {
        if (self::$vectors === null) {
            $json = file_get_contents(__DIR__ . '/../../test-vectors.json');
            if ($json === false) {
                throw new \RuntimeException('Cannot read sdks/test-vectors.json');
            }
            self::$vectors = json_decode($json, true, 512, \JSON_THROW_ON_ERROR);
        }

        return self::$vectors;
    }

    /**
     * Top-level config merged with the per-case config (cloudName: null = none).
     *
     * @param array<string, mixed> $case
     */
    private static function configFor(array $case): Config
    {
        $config = self::vectors()['config'];
        if (isset($case['config']) && \is_array($case['config'])) {
            $config = array_replace($config, $case['config']);
        }

        return Config::fromArray($config);
    }

    /** @return iterable<string, array{0: array<string, mixed>}> */
    private static function cases(string $section): iterable
    {
        foreach (self::vectors()[$section] as $case) {
            yield $case['name'] => [$case];
        }
    }

    public static function transformationProvider(): iterable
    {
        return self::cases('transformations');
    }

    public static function transformationErrorProvider(): iterable
    {
        return self::cases('transformationErrors');
    }

    public static function urlProvider(): iterable
    {
        return self::cases('urls');
    }

    public static function signedUrlProvider(): iterable
    {
        return self::cases('signedUrls');
    }

    public static function uploadSignatureProvider(): iterable
    {
        return self::cases('uploadSignatures');
    }

    public static function webhookProvider(): iterable
    {
        foreach (self::vectors()['webhooks']['cases'] as $case) {
            yield $case['name'] => [$case];
        }
    }

    public static function srcsetProvider(): iterable
    {
        return self::cases('srcsets');
    }

    public function testEverySectionHasCases(): void
    {
        $v = self::vectors();
        foreach (['transformations', 'transformationErrors', 'urls', 'signedUrls', 'uploadSignatures', 'srcsets'] as $section) {
            self::assertNotEmpty($v[$section], $section);
        }
        self::assertNotEmpty($v['webhooks']['cases']);
        self::assertSame(Webhook::DEFAULT_TOLERANCE, $v['webhooks']['defaultTolerance']);
    }

    /** @param array<string, mixed> $case */
    #[DataProvider('transformationProvider')]
    public function testTransformation(array $case): void
    {
        self::assertSame($case['expected'], Transformation::build($case['options']));
        $client = new CloudMedia(self::configFor($case));
        self::assertSame($case['expected'], $client->transformation($case['options']));
    }

    /** @param array<string, mixed> $case */
    #[DataProvider('transformationErrorProvider')]
    public function testTransformationError(array $case): void
    {
        $this->expectException(TransformationException::class);
        Transformation::build($case['options']);
    }

    /** @param array<string, mixed> $case */
    #[DataProvider('urlProvider')]
    public function testUrl(array $case): void
    {
        $config = self::configFor($case);
        self::assertSame($case['expected'], (new Delivery($config))->url($case['publicId'], $case['options']));
        self::assertSame($case['expected'], (new CloudMedia($config))->url($case['publicId'], $case['options']));
    }

    /** @param array<string, mixed> $case */
    #[DataProvider('signedUrlProvider')]
    public function testSignedUrl(array $case): void
    {
        $config = self::configFor($case);
        $options = $case['options'];

        self::assertSame($case['payload'], Delivery::signaturePayload($case['path'], (int) $options['expiresAt'], $config->apiKey));
        self::assertSame($case['signature'], Delivery::sign($case['payload'], (string) $config->apiSecret));

        $url = (new CloudMedia($config))->url($case['publicId'], $options);
        self::assertSame($case['expected'], $url);
        self::assertSame($case['path'], parse_url($url, \PHP_URL_PATH));

        // signedUrl() is url() with signed forced on.
        unset($options['signed']);
        self::assertSame($case['expected'], (new CloudMedia($config))->signedUrl($case['publicId'], $options));
    }

    /** @param array<string, mixed> $case */
    #[DataProvider('uploadSignatureProvider')]
    public function testUploadSignature(array $case): void
    {
        $v = self::vectors();
        self::assertSame($case['payload'], Signature::payload($case['params']));
        self::assertSame($case['signature'], Signature::compute($case['payload'], $v['config']['apiSecret']));

        $signed = Signature::sign($v['config']['apiKey'], $v['config']['apiSecret'], $case['params']);
        $expected = $case['signedParams'];
        ksort($signed, \SORT_STRING);
        ksort($expected, \SORT_STRING);
        self::assertSame($expected, $signed);

        $client = new CloudMedia(Config::fromArray($v['config']));
        $fromClient = $client->signUploadParams($case['params']);
        ksort($fromClient, \SORT_STRING);
        self::assertSame($expected, $fromClient);
    }

    /** @param array<string, mixed> $case */
    #[DataProvider('webhookProvider')]
    public function testWebhook(array $case): void
    {
        $webhooks = self::vectors()['webhooks'];
        $secret = $webhooks['secret'];
        $tolerance = (int) ($case['tolerance'] ?? $webhooks['defaultTolerance']);
        $now = (int) $case['now'];

        self::assertSame($case['valid'], Webhook::verify($case['body'], $case['header'], $secret, $tolerance, $now));

        if ($case['valid']) {
            $event = Webhook::constructEvent($case['body'], $case['header'], $secret, $tolerance, $now);
            self::assertSame('evt_1', $event['id']);
            self::assertSame('asset.uploaded', $event['event']);
        } else {
            $this->expectException(WebhookSignatureException::class);
            Webhook::constructEvent($case['body'], $case['header'], $secret, $tolerance, $now);
        }
    }

    /** @param array<string, mixed> $case */
    #[DataProvider('srcsetProvider')]
    public function testSrcset(array $case): void
    {
        $config = self::configFor($case);
        self::assertSame($case['expected'], (new Delivery($config))->srcset($case['publicId'], $case['options']));
        self::assertSame($case['expected'], (new CloudMedia($config))->srcset($case['publicId'], $case['options']));
    }

    public function testWebhookSignRoundTrip(): void
    {
        $webhooks = self::vectors()['webhooks'];
        $valid = $webhooks['cases'][0];
        $header = Webhook::sign($valid['body'], $webhooks['secret'], 1767225600);
        self::assertSame($valid['header'], $header);
    }
}
