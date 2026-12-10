<?php

declare(strict_types=1);

namespace CloudMedia\Http;

use CloudMedia\Exception\CloudMediaException;
use CloudMedia\Exception\ConnectionException;
use CloudMedia\Exception\TimeoutException;

/**
 * Default transport, based on ext-curl.
 *
 * - Streamed bodies (multipart uploads) are sent with CURLOPT_UPLOAD + CURLOPT_READFUNCTION and a
 *   known Content-Length, so files are read from disk chunk by chunk (never loaded whole).
 * - Responses with a sink are written to it chunk by chunk (downloads).
 * - Redirects are followed (max 5); curl drops the Authorization header on cross-host redirects.
 */
final class CurlTransport implements TransportInterface
{
    private const CURLE_OPERATION_TIMEDOUT = 28;

    /**
     * @param float            $connectTimeout Connection timeout in seconds
     * @param array<int, mixed> $curlOptions   Extra CURLOPT_* options (proxy, CA bundle, ...), applied last
     */
    public function __construct(
        private readonly float $connectTimeout = 10.0,
        private readonly array $curlOptions = [],
    ) {
    }

    public function send(Request $request): Response
    {
        $handle = curl_init();
        if ($handle === false) {
            throw new ConnectionException('Could not initialise cURL');
        }

        $method = strtoupper($request->getMethod());
        $body = $request->getBody();
        $sink = $request->getSink();
        $headers = $request->getHeaders();

        $responseHeaders = [];
        $reasonPhrase = '';
        $buffer = '';
        $readError = null;
        $writeError = null;

        $options = [
            \CURLOPT_URL => $request->getUrl(),
            \CURLOPT_CUSTOMREQUEST => $method,
            \CURLOPT_FOLLOWLOCATION => true,
            \CURLOPT_MAXREDIRS => 5,
            \CURLOPT_NOSIGNAL => true,
            \CURLOPT_CONNECTTIMEOUT_MS => (int) ceil($this->connectTimeout * 1000),
            \CURLOPT_TIMEOUT_MS => $request->getTimeout() > 0 ? (int) ceil($request->getTimeout() * 1000) : 0,
            \CURLOPT_ENCODING => '',
            \CURLOPT_HEADERFUNCTION => static function ($ch, string $line) use (&$responseHeaders, &$reasonPhrase): int {
                $length = \strlen($line);
                $trimmed = trim($line);
                if ($trimmed === '') {
                    return $length;
                }
                if (preg_match('#^HTTP/\S+\s+\d{3}(?:\s+(.*))?$#', $trimmed, $m) === 1) {
                    // A new response (redirect, 100 Continue): start over.
                    $responseHeaders = [];
                    $reasonPhrase = $m[1] ?? '';

                    return $length;
                }
                $colon = strpos($trimmed, ':');
                if ($colon !== false) {
                    $name = strtolower(trim(substr($trimmed, 0, $colon)));
                    $value = trim(substr($trimmed, $colon + 1));
                    $responseHeaders[$name] = isset($responseHeaders[$name]) ? $responseHeaders[$name] . ', ' . $value : $value;
                }

                return $length;
            },
            \CURLOPT_WRITEFUNCTION => static function ($ch, string $data) use (&$buffer, &$writeError, $sink): int {
                $status = (int) curl_getinfo($ch, \CURLINFO_RESPONSE_CODE);
                if ($sink === null || $status < 200 || $status >= 300) {
                    $buffer .= $data;

                    return \strlen($data);
                }
                $written = 0;
                $length = \strlen($data);
                while ($written < $length) {
                    $n = fwrite($sink, $written === 0 ? $data : substr($data, $written));
                    if ($n === false || $n === 0) {
                        $writeError = 'Could not write the response body to the sink';

                        return 0; // aborts the transfer
                    }
                    $written += $n;
                }

                return $length;
            },
        ];

        if ($method === 'HEAD') {
            $options[\CURLOPT_NOBODY] = true;
        }

        if ($body instanceof BodyStreamInterface) {
            $body->rewind();
            $options[\CURLOPT_UPLOAD] = true;
            $options[\CURLOPT_INFILESIZE] = $body->getSize();
            $options[\CURLOPT_READFUNCTION] = static function ($ch, $fd, int $length) use ($body, &$readError): string {
                if ($readError !== null) {
                    return '';
                }
                try {
                    return $body->read($length);
                } catch (\Throwable $e) {
                    $readError = $e;

                    return '';
                }
            };
            $headers = self::withoutHeader($headers, 'Content-Length');
            $headers = self::withoutHeader($headers, 'Transfer-Encoding');
            $headers['Expect'] = '';
        } elseif (\is_string($body)) {
            $options[\CURLOPT_POSTFIELDS] = $body;
            $headers['Expect'] = '';
            if (self::findHeader($headers, 'Content-Type') === null) {
                // Stop curl from adding "application/x-www-form-urlencoded".
                $headers['Content-Type'] = '';
            }
        } elseif (\in_array($method, ['POST', 'PUT', 'PATCH'], true)) {
            // Send "Content-Length: 0" like browsers do, without a Content-Type.
            $options[\CURLOPT_POSTFIELDS] = '';
            if (self::findHeader($headers, 'Content-Type') === null) {
                $headers['Content-Type'] = '';
            }
        }

        $lines = [];
        foreach ($headers as $name => $value) {
            // "Name:" with an empty value removes a header curl would otherwise add.
            $lines[] = $value === '' ? $name . ':' : $name . ': ' . $value;
        }
        $options[\CURLOPT_HTTPHEADER] = $lines;

        foreach ($this->curlOptions as $option => $value) {
            $options[$option] = $value;
        }

        if (!curl_setopt_array($handle, $options)) {
            $error = curl_error($handle);
            unset($handle);
            throw new ConnectionException('Invalid cURL options: ' . $error);
        }

        curl_exec($handle);
        $errno = curl_errno($handle);
        $error = curl_error($handle);
        $status = (int) curl_getinfo($handle, \CURLINFO_RESPONSE_CODE);
        unset($handle);

        if ($readError !== null) {
            throw new CloudMediaException('Could not read the request body: ' . $readError->getMessage(), previous: $readError);
        }
        if ($writeError !== null) {
            throw new CloudMediaException($writeError);
        }
        if ($errno !== 0) {
            $target = $method . ' ' . self::describe($request->getUrl());
            if ($errno === self::CURLE_OPERATION_TIMEDOUT) {
                throw new TimeoutException(sprintf('Request timed out after %s s: %s (%s)', rtrim(rtrim(sprintf('%.3f', $request->getTimeout()), '0'), '.'), $target, $error));
            }
            throw new ConnectionException(sprintf('Network error: %s: %s', $target, $error !== '' ? $error : 'cURL error ' . $errno));
        }

        return new Response($status, $responseHeaders, $buffer, $reasonPhrase);
    }

    /**
     * @param array<string, string> $headers
     */
    private static function findHeader(array $headers, string $name): ?string
    {
        foreach ($headers as $key => $value) {
            if (strcasecmp((string) $key, $name) === 0) {
                return $value;
            }
        }

        return null;
    }

    /**
     * @param array<string, string> $headers
     *
     * @return array<string, string>
     */
    private static function withoutHeader(array $headers, string $name): array
    {
        foreach (array_keys($headers) as $key) {
            if (strcasecmp((string) $key, $name) === 0) {
                unset($headers[$key]);
            }
        }

        return $headers;
    }

    /** URL without the query string (error messages). */
    private static function describe(string $url): string
    {
        $q = strpos($url, '?');

        return $q === false ? $url : substr($url, 0, $q);
    }
}
