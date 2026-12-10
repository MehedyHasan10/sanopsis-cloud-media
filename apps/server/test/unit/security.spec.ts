import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { SecretBox, deriveKey, safeEqual, sha256 } from '../../src/common/crypto';
import { base32Decode, base32Encode, hotp, otpauthUrl, verifyTotp } from '../../src/modules/auth/totp';
import { assertPasswordStrength, hashPassword, verifyPassword } from '../../src/modules/auth/passwords';
import { ipMatchesAny, isPrivateAddress, normalizeCidr, normalizeIp, assertPublicHttpUrl } from '../../src/common/net';
import { parseApiKeyHeader } from '../../src/modules/credentials/api-key-auth.service';
import { webhookSignature } from '../../src/worker/processors/notify.processor';
import { renderMail } from '../../src/modules/notifications/mail.service';
import { describeUserAgent } from '../../src/common/user-agent';
import { uuidv7 } from '../../src/common/uuid';
import { resolveConcurrency, defaultQueueConcurrency } from '../../src/common/resources';

const MASTER = 'a'.repeat(64);

describe('SecretBox (AES-256-GCM)', () => {
  it('round-trips and produces distinct ciphertexts', () => {
    const box = new SecretBox(MASTER);
    const a = box.encrypt('top secret');
    const b = box.encrypt('top secret');
    assert.notEqual(a, b);
    assert.equal(box.decrypt(a), 'top secret');
  });
  it('detects tampering and wrong keys', () => {
    const box = new SecretBox(MASTER);
    const parts = box.encrypt('payload').split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    assert.throws(() => box.decrypt(parts.join('.')));
    assert.throws(() => new SecretBox('b'.repeat(64)).decrypt(box.encrypt('x')));
  });
  it('derives independent purpose keys', () => {
    assert.notDeepEqual(deriveKey(MASTER, 'a'), deriveKey(MASTER, 'b'));
    assert.equal(deriveKey(MASTER, 'a').length, 32);
  });
  it('compares in constant time and hashes', () => {
    assert.equal(safeEqual('abc', 'abc'), true);
    assert.equal(safeEqual('abc', 'abd'), false);
    assert.equal(safeEqual('abc', 'abcd'), false);
    assert.equal(sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('TOTP (RFC 6238 / RFC 4226)', () => {
  // RFC 4226 Appendix D test vectors, secret "12345678901234567890".
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  it('matches the RFC 4226 HOTP vectors', () => {
    const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
    expected.forEach((code, counter) => assert.equal(hotp(secret, counter), code));
  });
  it('matches RFC 6238 SHA-1 vectors (last 6 digits)', () => {
    assert.equal(verifyTotp(secret, '287082', 0, 59_000), 1);
    assert.equal(verifyTotp(secret, '081804', 0, 1_111_111_109_000), 37_037_036);
    assert.equal(verifyTotp(secret, '005924', 0, 1_234_567_890_000), 41_152_263);
  });
  it('allows ±1 step of drift and rejects malformed codes', () => {
    const now = 1_700_000_000_000;
    const current = Math.floor(now / 30_000);
    assert.equal(verifyTotp(secret, hotp(secret, current - 1), 1, now), current - 1);
    assert.equal(verifyTotp(secret, hotp(secret, current - 2), 1, now), null);
    assert.equal(verifyTotp(secret, '12345', 1, now), null);
    assert.equal(verifyTotp(secret, 'abcdef', 1, now), null);
  });
  it('base32 round-trips and builds otpauth URLs', () => {
    assert.deepEqual(base32Decode(base32Encode(Buffer.from([0, 255, 17, 42, 99]))), Buffer.from([0, 255, 17, 42, 99]));
    assert.match(otpauthUrl(secret, 'a@b.c', 'CloudMedia'), /^otpauth:\/\/totp\/CloudMedia%3Aa%40b\.c\?secret=/);
  });
});

describe('passwords', () => {
  it('hashes with Argon2id and verifies', async () => {
    const hash = await hashPassword('correct horse battery staple');
    assert.match(hash, /^\$argon2id\$/);
    assert.equal(await verifyPassword(hash, 'correct horse battery staple'), true);
    assert.equal(await verifyPassword(hash, 'wrong password!!'), false);
    assert.equal(await verifyPassword('not-a-hash', 'x'), false);
  });
  it('enforces the password policy', () => {
    assert.throws(() => assertPasswordStrength('short', 'a@b.c'), /at least 12/);
    assert.throws(() => assertPasswordStrength('password1234', 'a@b.c'), /too common/);
    assert.throws(() => assertPasswordStrength('aaaaaaaaaaaaaa', 'a@b.c'), /repetitive/);
    assert.throws(() => assertPasswordStrength('my-alice-password-x', 'alice@example.com'), /email/);
    assert.doesNotThrow(() => assertPasswordStrength('Tangerine-Rocket-92', 'alice@example.com'));
  });
});

describe('network guards', () => {
  it('classifies private and reserved addresses', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '::1', 'fc00::1', '0.0.0.0', '::ffff:127.0.0.1', '100.64.0.1']) {
      assert.equal(isPrivateAddress(ip), true, ip);
    }
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) assert.equal(isPrivateAddress(ip), false, ip);
  });
  it('matches IP allowlists with CIDR', () => {
    assert.equal(ipMatchesAny('203.0.113.7', []), true);
    assert.equal(ipMatchesAny('203.0.113.7', ['203.0.113.0/24']), true);
    assert.equal(ipMatchesAny('::ffff:203.0.113.7', ['203.0.113.7']), true);
    assert.equal(ipMatchesAny('198.51.100.1', ['203.0.113.0/24']), false);
    assert.equal(ipMatchesAny(undefined, ['203.0.113.0/24']), false);
    assert.equal(normalizeCidr('10.0.0.0/8'), '10.0.0.0/8');
    assert.equal(normalizeCidr('not-an-ip'), null);
    assert.equal(normalizeIp('::ffff:10.0.0.1'), '10.0.0.1');
  });
  it('rejects SSRF targets', async () => {
    await assert.rejects(assertPublicHttpUrl('http://127.0.0.1/hook'), /private/);
    await assert.rejects(assertPublicHttpUrl('http://169.254.169.254/latest/meta-data'), /private/);
    await assert.rejects(assertPublicHttpUrl('http://[::1]:8080/'), /private/);
    await assert.rejects(assertPublicHttpUrl('file:///etc/passwd'), /http/);
    await assert.rejects(assertPublicHttpUrl('https://user:pass@example.com/'), /credentials/);
    const ok = await assertPublicHttpUrl('https://93.184.216.34/hook');
    assert.equal(ok.address, '93.184.216.34');
  });
});

describe('credentials and signatures', () => {
  it('parses Basic and Bearer key:secret headers', () => {
    assert.deepEqual(parseApiKeyHeader(`Basic ${Buffer.from('cmabc:s3cr3t').toString('base64')}`), { apiKey: 'cmabc', secret: 's3cr3t' });
    assert.deepEqual(parseApiKeyHeader('Bearer cmabc:s3:cr3t'), { apiKey: 'cmabc', secret: 's3:cr3t' });
    assert.equal(parseApiKeyHeader('Bearer eyJhbGciOi.jwt.token'), null);
    assert.equal(parseApiKeyHeader('Digest abc'), null);
  });
  it('signs webhooks as t=<ts>,v1=<hmac>', () => {
    const expected = createHmac('sha256', 'whsec_test').update('1700000000.{"a":1}').digest('hex');
    assert.equal(webhookSignature('whsec_test', '{"a":1}', 1700000000), `t=1700000000,v1=${expected}`);
  });
});

describe('misc helpers', () => {
  it('escapes HTML in emails', () => {
    const mail = renderMail('CloudMedia', { template: 'invitation', vars: { organization: '<script>x</script>', inviter: 'a', role: 'Editor', link: 'https://x/"y' } });
    assert.ok(!mail.html.includes('<script>'));
    assert.ok(mail.html.includes('&lt;script&gt;'));
    assert.ok(mail.text.includes('https://x/"y'));
  });
  it('describes user agents', () => {
    assert.equal(describeUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'), 'Chrome on Windows');
    assert.equal(describeUserAgent('curl/8.5.0'), 'curl');
    assert.equal(describeUserAgent(undefined), 'Unknown device');
  });
  it('generates time-ordered UUIDv7', () => {
    const a = uuidv7();
    const b = uuidv7();
    assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.ok(a.slice(0, 13) <= b.slice(0, 13));
  });
  it('derives worker concurrency from resources', () => {
    const c = defaultQueueConcurrency({ cpus: 16, memoryBytes: 32 * 1024 ** 3, source: 'host' });
    assert.equal(c.image, 15);
    assert.equal(c.video, 4);
    const small = defaultQueueConcurrency({ cpus: 2, memoryBytes: 2 * 1024 ** 3, source: 'cgroup' });
    assert.equal(small.video, 1);
    assert.equal(resolveConcurrency('auto', 5), 5);
    assert.equal(resolveConcurrency(3, 5), 3);
  });
});
