<?php

declare(strict_types=1);

namespace CloudMedia;

use CloudMedia\Exception\CloudMediaException;

/**
 * Encoding helpers shared by the SDK.
 *
 * @internal Not part of the public API; may change without notice.
 */
final class Util
{
    private function __construct()
    {
    }

    /**
     * Exact equivalent of JavaScript's encodeURIComponent for UTF-8 strings:
     * everything except `A-Z a-z 0-9 - _ . ! ~ * ' ( )` is percent-encoded (upper-case hex).
     */
    public static function encodeURIComponent(string $value): string
    {
        return strtr(rawurlencode($value), [
            '%21' => '!',
            '%2A' => '*',
            '%27' => "'",
            '%28' => '(',
            '%29' => ')',
        ]);
    }

    /**
     * Converts a scalar to the string that is sent on the wire (form fields, query strings,
     * signature payloads): booleans become "true"/"false", integers print as integers and
     * floats use the shortest round-trip representation (like JavaScript's String(n)).
     */
    public static function stringify(mixed $value): string
    {
        if (\is_string($value)) {
            return $value;
        }
        if (\is_bool($value)) {
            return $value ? 'true' : 'false';
        }
        if (\is_int($value)) {
            return (string) $value;
        }
        if (\is_float($value)) {
            return self::floatToString($value);
        }
        if ($value instanceof \BackedEnum) {
            return self::stringify($value->value);
        }
        if ($value instanceof \DateTimeInterface) {
            return self::isoDate($value);
        }
        if ($value instanceof \Stringable) {
            return (string) $value;
        }

        throw new CloudMediaException(sprintf('Cannot convert a value of type %s to a string', get_debug_type($value)));
    }

    /**
     * Form / signature value: null stays null (= omitted), lists are comma-joined,
     * everything else goes through stringify().
     */
    public static function formValue(mixed $value): ?string
    {
        if ($value === null) {
            return null;
        }
        if (\is_array($value)) {
            return implode(',', array_map(self::stringify(...), array_values($value)));
        }

        return self::stringify($value);
    }

    /** JavaScript-like String(float): no exponent noise for integers, shortest round-trip otherwise. */
    public static function floatToString(float $value): string
    {
        if (is_nan($value)) {
            return 'NaN';
        }
        if (is_infinite($value)) {
            return $value > 0 ? 'Infinity' : '-Infinity';
        }
        if ($value == 0.0) {
            return '0';
        }
        if (floor($value) === $value && abs($value) < 1.0e21) {
            return sprintf('%.0f', $value);
        }
        // json_encode uses serialize_precision (-1 = shortest round-trip), unlike (string) which uses `precision`.
        $encoded = json_encode($value);
        if ($encoded === false) {
            return sprintf('%.17g', $value);
        }
        $encoded = strtolower($encoded);
        if (str_contains($encoded, 'e')) {
            // "1.0e-7" -> "1e-7", like JavaScript.
            $encoded = (string) preg_replace('/\.0(?=e)/', '', $encoded);
        }

        return $encoded;
    }

    /** ISO-8601 in UTC with milliseconds, like JavaScript's Date#toISOString(). */
    public static function isoDate(\DateTimeInterface $date): string
    {
        return \DateTimeImmutable::createFromInterface($date)
            ->setTimezone(new \DateTimeZone('UTC'))
            ->format('Y-m-d\TH:i:s.v\Z');
    }

    /**
     * Renames snake_case aliases to their canonical camelCase key. A key given under both
     * spellings (with non-null values) is an error.
     *
     * @param array<array-key, mixed>        $options
     * @param array<string, string>          $aliases alias => canonical
     * @param class-string<CloudMediaException> $exception
     *
     * @return array<string, mixed>
     */
    public static function normalizeKeys(array $options, array $aliases, string $exception = CloudMediaException::class): array
    {
        $out = [];
        foreach ($options as $key => $value) {
            $key = (string) $key;
            $name = $aliases[$key] ?? $key;
            if ($value === null) {
                if (!\array_key_exists($name, $out)) {
                    $out[$name] = null;
                }
                continue;
            }
            if (isset($out[$name])) {
                throw new $exception(sprintf('Option "%s" is given twice (camelCase and snake_case spellings)', $name));
            }
            $out[$name] = $value;
        }

        return $out;
    }

    /**
     * Throws when $options contains a key that is not in $allowed (catches typos early).
     *
     * @param array<array-key, mixed>          $options
     * @param list<string>                     $allowed
     * @param class-string<CloudMediaException> $exception
     */
    public static function assertKnownKeys(array $options, array $allowed, string $context, string $exception = CloudMediaException::class): void
    {
        foreach ($options as $key => $_) {
            if (!\in_array((string) $key, $allowed, true)) {
                throw new $exception(sprintf('Unknown %s option "%s". Allowed: %s', $context, (string) $key, implode(', ', $allowed)));
            }
        }
    }

    /** Last path component of a local path ("/a/b.jpg" or "C:\a\b.jpg" -> "b.jpg"). */
    public static function basename(string $path): string
    {
        $normalized = str_replace('\\', '/', $path);
        $pos = strrpos($normalized, '/');
        $name = $pos === false ? $normalized : substr($normalized, $pos + 1);

        return $name === '' ? 'file' : $name;
    }

    /** JavaScript-like truthiness for option values (note: the string "0" is truthy, like in JS). */
    public static function truthy(mixed $value): bool
    {
        return !($value === null || $value === false || $value === '' || $value === 0 || $value === 0.0);
    }
}
