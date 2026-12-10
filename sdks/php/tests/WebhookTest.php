<?php

declare(strict_types=1);

namespace CloudMedia\Tests;

use CloudMedia\Exception\ConfigurationException;
use CloudMedia\Exception\WebhookSignatureException;
use CloudMedia\Webhook;
use PHPUnit\Framework\TestCase;

final class WebhookTest extends TestCase
{
    private const SECRET = 'whsec_test_secret';

    public function testParseHeader(): void
    {
        $sig = str_repeat('ab', 32);
        self::assertSame(
            ['timestamp' => 1767225600, 'signatures' => [$sig, $sig]],
            Webhook::parseHeader(' t=1767225600 , v1=' . strtoupper($sig) . ',v0=ignored,=x,v1=' . $sig),
        );
        self::assertNull(Webhook::parseHeader('t=1767225600,v1=abc'));
        self::assertNull(Webhook::parseHeader('t=1234567890123,v1=' . $sig));
        self::assertNull(Webhook::parseHeader(null));
    }

    public function testSignAndVerifyRoundTrip(): void
    {
        $body = '{"id":"evt_2","event":"job.completed","data":{"jobId":"j1"}}';
        $header = Webhook::sign($body, self::SECRET, 1700000000);
        self::assertTrue(Webhook::verify($body, $header, self::SECRET, 300, 1700000300));
        self::assertFalse(Webhook::verify($body, $header, self::SECRET, 300, 1700000301));
        self::assertFalse(Webhook::verify($body . ' ', $header, self::SECRET, 300, 1700000000));
        self::assertSame('job.completed', Webhook::constructEvent($body, $header, self::SECRET, 300, 1700000000)['event']);
    }

    public function testAssertValidExplainsTheFailure(): void
    {
        $this->expectException(WebhookSignatureException::class);
        $this->expectExceptionMessage('tolerance');
        Webhook::assertValid('{}', Webhook::sign('{}', self::SECRET, 1000), self::SECRET, 300, 5000);
    }

    public function testSignedNonJsonBodyIsRejectedByConstructEvent(): void
    {
        $this->expectException(WebhookSignatureException::class);
        $this->expectExceptionMessage('not valid JSON');
        Webhook::constructEvent('not json', Webhook::sign('not json', self::SECRET, 1000), self::SECRET, 300, 1000);
    }

    public function testEmptySecretIsAConfigurationError(): void
    {
        $this->expectException(ConfigurationException::class);
        Webhook::verify('{}', 't=1,v1=' . str_repeat('0', 64), '');
    }

    public function testHeaderFromServerArray(): void
    {
        self::assertSame('t=1,v1=x', Webhook::headerFromGlobals(['HTTP_X_CLOUDMEDIA_SIGNATURE' => 't=1,v1=x']));
        self::assertNull(Webhook::headerFromGlobals([]));
    }
}
