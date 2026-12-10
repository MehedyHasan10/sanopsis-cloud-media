<?php

declare(strict_types=1);

namespace CloudMedia\Tests;

use CloudMedia\CloudMedia;
use CloudMedia\Config;
use CloudMedia\Delivery;
use CloudMedia\Exception\ConfigurationException;
use CloudMedia\Exception\TransformationException;
use CloudMedia\Transformation;
use CloudMedia\Util;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/** Edge cases beyond the shared vectors. */
final class TransformationTest extends TestCase
{
    /** @return iterable<string, array{0: int|float, 1: string}> */
    public static function numberProvider(): iterable
    {
        yield 'int' => [42, '42'];
        yield 'negative int' => [-7, '-7'];
        yield 'integral float' => [2.0, '2'];
        yield 'negative zero' => [-0.0, '0'];
        yield 'half-up 4 decimals' => [5.12345, '5.1235'];
        yield '16/9' => [16 / 9, '1.7778'];
        yield '4/3' => [4 / 3, '1.3333'];
        yield '1/3' => [1 / 3, '0.3333'];
        yield 'tiny negative kept' => [-0.0005, '-0.0005'];
        yield 'negative half' => [-2.5, '-2.5'];
        yield 'rounds to integer' => [2.00001, '2'];
        yield 'rounds below precision to zero' => [0.00001, '0'];
        yield 'trailing zeros stripped' => [0.25, '0.25'];
        yield 'more decimals' => [1.23456, '1.2346'];
        yield 'large integral float' => [1.0e15, '1000000000000000'];
    }

    #[DataProvider('numberProvider')]
    public function testFormatNumber(int|float $input, string $expected): void
    {
        self::assertSame($expected, Transformation::formatNumber($input));
    }

    public function testEncodeUriComponentMatchesJavaScript(): void
    {
        self::assertSame("AZaz09-_.!~*'()", Util::encodeURIComponent("AZaz09-_.!~*'()"));
        self::assertSame('%20%2F%3F%23%26%3D%2B%2C%3B%3A%40%24%25%22%3C%3E', Util::encodeURIComponent(' /?#&=+,;:@$%"<>'));
        self::assertSame('%C3%A9%E2%98%95%F0%9F%98%80', Util::encodeURIComponent('é☕😀'));
    }

    public function testSnakeCaseAliases(): void
    {
        self::assertSame('ar_1.7778,c_fill', Transformation::build(['aspect_ratio' => '16:9', 'crop' => 'fill']));
        self::assertSame('so_1,eo_2,vc_h264,ac_aac,sp_hd', Transformation::build([
            'start_offset' => 1, 'end_offset' => 2, 'video_codec' => 'h264', 'audio_codec' => 'aac', 'streaming_profile' => 'hd',
        ]));
        self::assertSame('wm_a:b', Transformation::build(['watermark' => ['public_id' => 'a/b']]));
    }

    public function testAliasAndCanonicalTogetherIsAnError(): void
    {
        $this->expectException(TransformationException::class);
        Transformation::build(['aspectRatio' => 1.5, 'aspect_ratio' => 2]);
    }

    public function testRawStringsAreTrimmedAndChainsJoined(): void
    {
        self::assertSame('w_100/e_blur:100', Transformation::build('/w_100/e_blur:100/'));
        self::assertSame('w_100/c_fill', Transformation::build(['/w_100/', ['crop' => 'fill'], '', []]));
        self::assertSame('', Transformation::build(null));
        self::assertSame('', Transformation::build([]));
    }

    public function testNullOptionsAreIgnored(): void
    {
        self::assertSame('w_100', Transformation::build(['width' => 100, 'height' => null, 'unknown' => null]));
        self::assertSame('t_thumb', Transformation::build(['named' => 'thumb', 'width' => null]));
    }

    public function testFlagsStringWithDots(): void
    {
        self::assertSame('fl_attachment.progressive', Transformation::build(['flags' => 'progressive.attachment']));
    }

    public function testEffectsAsStringAndMap(): void
    {
        self::assertSame('e_negate.hue:45', Transformation::build(['effect' => 'negate', 'effects' => [['name' => 'hue', 'value' => '45']]]));
        self::assertSame('e_blur:300', Transformation::build(['effect' => 'blur:300']));
        self::assertSame('e_trim:10', Transformation::build(['effect' => 'trim:']));
    }

    public function testTextZeroIsKeptLikeJavaScript(): void
    {
        self::assertSame('tx_0', Transformation::build(['text' => '0']));
    }

    /** @return iterable<string, array{0: mixed}> */
    public static function invalidProvider(): iterable
    {
        yield 'list as options step' => [[['w_100', 'h_100']]];
        yield 'empty text' => [['text' => '']];
        yield 'text without text' => [['text' => ['size' => 12]]];
        yield 'watermark without public id' => [['watermark' => ['gravity' => 'north']]];
        yield 'border without underscore' => [['border' => '4']];
        yield 'border without color' => [['border' => ['width' => 4]]];
        yield 'non numeric width' => [['width' => 'wide']];
        yield 'infinite' => [['width' => \INF]];
        yield 'zero aspect ratio' => [['aspectRatio' => '16:0']];
        yield 'negative aspect ratio' => [['aspectRatio' => -1]];
        yield 'bad bitrate' => [['bitrate' => '2g']];
        yield 'negate with value' => [['effect' => 'negate:3']];
        yield 'effect without name' => [['effect' => ['value' => 3]]];
        yield 'hex of wrong length' => [['background' => '#12345']];
        yield 'not a transformation' => [42];
    }

    #[DataProvider('invalidProvider')]
    public function testInvalidOptionsThrow(mixed $input): void
    {
        $this->expectException(TransformationException::class);
        Transformation::build($input);
    }

    private static function delivery(array $overrides = []): Delivery
    {
        return new Delivery(Config::fromArray($overrides + [
            'mediaUrl' => 'https://media.example.com',
            'cloudName' => 'demo',
            'apiKey' => 'cm_test_key',
            'apiSecret' => 'cm_test_secret_0123456789',
            'clock' => static fn (): float => 1767225600.0,
        ]));
    }

    public function testPublicIdSegmentsAreEncoded(): void
    {
        self::assertSame(
            'https://media.example.com/demo/folder/my%20file%231(1)',
            self::delivery()->url('/folder/my file#1(1)'),
        );
    }

    public function testUrlLevelKeysAndAliases(): void
    {
        $d = self::delivery();
        self::assertSame('https://media.example.com/demo/videos/clip.mp4', $d->url('clip', ['resource_type' => 'video', 'format' => 'MP4']));
        self::assertSame('https://media.example.com/demo/x.jpg', $d->url('x', ['format' => 'jpeg', 'version' => 0]));
        self::assertSame('https://media.example.com/demo/v7/x', $d->url('x', ['version' => 'V7']));
    }

    public function testSignedUrlUsesExpiresInAndClock(): void
    {
        $d = self::delivery();
        $url = $d->signedUrl('photos/cat', ['expiresIn' => 600]);
        $expectedSig = Delivery::sign("cm_test_key\n/demo/photos/cat\n1767226200", 'cm_test_secret_0123456789');
        self::assertSame('https://media.example.com/demo/photos/cat?exp=1767226200&sig=' . $expectedSig . '&key=cm_test_key', $url);
        self::assertSame($url, $d->url('photos/cat', ['signed' => true, 'expires_in' => 600]));
        self::assertStringContainsString('exp=1767229200&', $d->signedUrl('photos/cat'));
        self::assertStringContainsString('exp=1767225700&', $d->signedUrl('photos/cat', ['expiresAt' => new \DateTimeImmutable('@1767225700')]));
    }

    public function testSigningNeedsTheSecret(): void
    {
        $this->expectException(ConfigurationException::class);
        self::delivery(['apiSecret' => null])->signedUrl('x');
    }

    public function testMediaUrlIsRequired(): void
    {
        $this->expectException(ConfigurationException::class);
        (new CloudMedia(['cloudName' => 'demo']))->url('x');
    }

    public function testUnknownUrlOptionThrows(): void
    {
        $this->expectException(TransformationException::class);
        self::delivery()->url('x', ['widht' => 100]);
    }

    public function testUnknownResourceTypeThrows(): void
    {
        $this->expectException(TransformationException::class);
        self::delivery()->url('x', ['category' => 'spreadsheet']);
    }

    public function testInvalidVersionThrows(): void
    {
        $this->expectException(TransformationException::class);
        self::delivery()->url('x', ['version' => 'v1.5']);
    }

    public function testEmptyPublicIdThrows(): void
    {
        $this->expectException(TransformationException::class);
        self::delivery()->url('');
    }

    public function testSrcsetDefaultsAndChains(): void
    {
        $d = self::delivery();
        $default = $d->srcset('hero');
        self::assertCount(\count(Delivery::DEFAULT_SRCSET_WIDTHS), explode(', ', $default));
        self::assertStringStartsWith('https://media.example.com/demo/w_320,c_limit/hero 320w, ', $default);

        // The last array of a transformation list gets the width; pixel height scales.
        self::assertSame(
            'https://media.example.com/demo/e_grayscale/w_100,h_50,c_fill/p 100w',
            $d->srcset('p', ['widths' => [100.4, 100], 'transformation' => ['e_grayscale', ['width' => 200, 'height' => 100, 'crop' => 'fill']]]),
        );
        // A trailing raw string means a c_limit step is appended.
        self::assertSame(
            'https://media.example.com/demo/w_200/e_blur:100/w_50,c_limit/p 50w',
            $d->srcset('p', ['widths' => [50], 'transformation' => [['width' => 200], 'e_blur:100']]),
        );
        // Zero / negative widths are dropped.
        self::assertSame('', $d->srcset('p', ['widths' => [0, -10]]));
    }

    public function testWithWidthLeavesFractionalWidthsUnscaled(): void
    {
        $options = Delivery::withWidth(['width' => 0.5, 'height' => 300], 640);
        self::assertSame(640, $options['width']);
        self::assertSame(300, $options['height']);
    }

    public function testInlineOptionsAreTheLastStep(): void
    {
        self::assertSame(
            'https://media.example.com/demo/c_fill,f_webp/w_100/x.png',
            self::delivery()->url('x', ['transformation' => ['crop' => 'fill', 'format' => 'webp'], 'width' => 100, 'format' => 'png']),
        );
    }
}
