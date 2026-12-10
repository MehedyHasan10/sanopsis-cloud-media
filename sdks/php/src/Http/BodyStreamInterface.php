<?php

declare(strict_types=1);

namespace CloudMedia\Http;

/**
 * A request body of known size that is produced in chunks (so large uploads are streamed from disk
 * instead of being loaded into memory).
 */
interface BodyStreamInterface
{
    /** Total body size in bytes (sent as Content-Length). */
    public function getSize(): int;

    /** Returns up to $length bytes; an empty string at the end of the body. */
    public function read(int $length): string;

    /** Restarts from the first byte (needed to retry a request). Returns false when impossible. */
    public function rewind(): bool;
}
