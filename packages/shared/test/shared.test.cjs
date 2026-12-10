// Tests for @cloudmedia/shared (run against the compiled dist).
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const s = require('../dist');

describe('transformation grammar', () => {
  it('parses and canonicalises with a fixed key order', () => {
    assert.equal(s.canonicalTransformation('f_webp,q_80,c_fill,h_700,w_500'), 'w_500,h_700,c_fill,q_80,f_webp');
    assert.equal(s.canonicalTransformation('w_500,h_700,q_80,f_webp,c_fill'), s.canonicalTransformation('c_fill,f_webp,q_80,h_700,w_500'));
    assert.equal(s.canonicalTransformation('f_jpeg'), 'f_jpg');
  });
  it('supports chained steps, effects, colours, overlays, text', () => {
    const steps = s.parseTransformation('w_400,e_grayscale.contrast:20/r_max,bo_2_rgb:ff0000,bg_white');
    assert.equal(steps.length, 2);
    assert.deepEqual(steps[0].effects, [{ name: 'grayscale' }, { name: 'contrast', value: 20 }]);
    assert.equal(steps[1].background, '#ffffff');
    assert.deepEqual(steps[1].border, { width: 2, color: '#ff0000' });
    const overlay = s.parseTransformation('l_brand:logo,lw_120,lg_north_east,lo_80')[0].overlay;
    assert.deepEqual(overlay, { publicId: 'brand/logo', width: 120, gravity: 'north_east', opacity: 80 });
    const text = s.parseTransformation('tx_Hello%2C%20World,txs_40,txc_ff0000')[0].text;
    assert.equal(text.text, 'Hello, World');
    assert.equal(s.serializeStep({ text }), 'tx_Hello%2C%20World,txs_40,txc_rgb:ff0000');
  });
  it('applies default effect values and video parameters', () => {
    assert.deepEqual(s.parseTransformation('e_blur')[0].effects, [{ name: 'blur', value: 100 }]);
    const v = s.parseTransformation('so_2.5,eo_10,br_1500k,fps_30,vc_h265,ac_none,f_mp4')[0];
    assert.equal(v.bitrate, 1_500_000);
    assert.equal(s.serializeStep(v), 'so_2.5,eo_10,vc_h265,ac_none,br_1500k,fps_30,f_mp4');
  });
  it('rejects invalid input with clear errors', () => {
    const bad = ['w_0', 'w_99999', 'q_101', 'f_exe', 'zz_1', 'w_10,w_20', 'c_explode', 'e_melt', 'e_grayscale:5', 'x_10', 'eo_1,so_5', 'wmg_north', 't_thumb,w_10', 'tx_%E0%A4%A', 'bo_red', 'br_1k'];
    for (const t of bad) assert.throws(() => s.parseTransformation(t), s.TransformationError, t);
    assert.throws(() => s.parseTransformation('w_1/w_1/w_1/w_1/w_1/w_1/w_1'), /chained steps/);
  });
  it('distinguishes transformation segments from folder names', () => {
    assert.equal(s.isTransformationSegment('w_500,h_300'), true);
    assert.equal(s.isTransformationSegment('t_thumbnail'), true);
    assert.equal(s.isTransformationSegment('my_folder'), false);
    assert.equal(s.isTransformationSegment('summer-2026'), false);
  });
});

describe('delivery URLs', () => {
  it('builds canonical URLs', () => {
    assert.equal(
      s.buildDeliveryUrl({ baseUrl: 'https://media.example.com/', cloudName: 'acme', category: 'IMAGE', publicId: 'shoes/red sneaker', extension: 'webp', transformation: 'w_500', version: 3 }),
      'https://media.example.com/acme/images/w_500/v3/shoes/red%20sneaker.webp',
    );
    assert.equal(s.buildDeliveryUrl({ baseUrl: 'https://img.customer.com', publicId: 'a', extension: 'jpg', query: { exp: 10, sig: 'x' } }), 'https://img.customer.com/a.jpg?exp=10&sig=x');
  });
  it('parses every documented URL shape', () => {
    assert.deepEqual(s.parseDeliveryPath('/project-name/images/product.webp'), { cloudName: 'project-name', category: 'IMAGE', typeSegment: 'images', transformation: '', publicId: 'product', extension: 'webp' });
    const t = s.parseDeliveryPath('/project/w_500,h_700,q_80,f_webp,c_fill/product.jpg');
    assert.equal(t.transformation, 'w_500,h_700,q_80,f_webp,c_fill');
    assert.equal(t.publicId, 'product');
    const chained = s.parseDeliveryPath('/acme/videos/w_720/e_grayscale/v12/clips/intro.mp4');
    assert.equal(chained.transformation, 'w_720/e_grayscale');
    assert.equal(chained.version, 12);
    assert.equal(chained.publicId, 'clips/intro');
    assert.equal(s.parseDeliveryPath('/acme/documents/report.v2.pdf').publicId, 'report.v2');
    assert.equal(s.parseDeliveryPath('/acme/documents/notes.v2').publicId, 'notes.v2');
    assert.equal(s.parseDeliveryPath('/shoes/red.jpg', false).publicId, 'shoes/red');
  });
  it('refuses traversal and malformed paths', () => {
    assert.equal(s.parseDeliveryPath('/acme/../secret.png'), null);
    assert.equal(s.parseDeliveryPath('/acme/%2e%2e/secret.png'), null);
    assert.equal(s.parseDeliveryPath('/ACME!/x.png'), null);
    assert.equal(s.parseDeliveryPath('/acme//x.png'), null);
    assert.equal(s.parseDeliveryPath('/acme/%E0%A4%A.png'), null);
  });
  it('validates and generates public ids', () => {
    assert.equal(s.validatePublicId('products/shoes/red-1'), null);
    assert.match(s.validatePublicId('../etc/passwd'), /segments/);
    assert.match(s.validatePublicId('w_500/x'), /transformation/);
    assert.match(s.validatePublicId('v12'), /version/);
    assert.match(s.validatePublicId('s/token'), /reserved/);
    assert.equal(s.slugifyFilename('Résumé Final (v2).PDF'), 'Resume_Final_v2');
    assert.equal(s.slugifyFilename('w_500.png'), 'file_w_500');
  });
  it('builds signature payloads deterministically', () => {
    assert.equal(s.uploadSignaturePayload({ timestamp: 1, folder: 'a', file: 'x', api_key: 'k', signature: 's', empty: '' }), 'folder=a&timestamp=1');
    assert.equal(s.deliverySignaturePayload('/a/b.jpg', 10, 'key'), 'key\n/a/b.jpg\n10');
  });
});

describe('formats', () => {
  it('maps extensions and sniffed MIME types', () => {
    assert.equal(s.formatForExtension('.JPEG').format, 'jpg');
    assert.equal(s.resolveDetectedFormat('application/x-cfb', 'xls').format, 'xls');
    assert.equal(s.resolveDetectedFormat('application/x-cfb', 'bin'), undefined);
    assert.equal(s.resolveDetectedFormat('audio/x-m4a', 'm4a').category, 'AUDIO');
    assert.equal(s.extensionOf('archive.tar.gz'), 'gz');
    assert.equal(s.extensionOf('.env'), '');
  });
  it('covers every format required by the specification', () => {
    const required = ['jpg', 'png', 'webp', 'avif', 'gif', 'bmp', 'tiff', 'heic', 'svg', 'mp4', 'mov', 'avi', 'mkv', 'webm', 'mpeg', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'txt', 'json', 'mp3', 'wav', 'aac', 'flac', 'ogg', 'm4a', 'zip', 'rar', 'tar', 'gz', '7z'];
    for (const f of required) assert.ok(s.formatInfo(f), f);
    assert.ok(s.formatForExtension('jpeg') && s.formatForExtension('gzip'));
  });
  it('formats byte counts', () => {
    assert.equal(s.formatBytes(0), '0 B');
    assert.equal(s.formatBytes(1536), '1.5 KB');
    assert.equal(s.formatBytes(5 * 1024 ** 3), '5.0 GB');
  });
});

describe('permissions', () => {
  it('implements the role hierarchy', () => {
    assert.equal(s.roleHas('OWNER', 'org:delete'), true);
    assert.equal(s.roleHas('ADMIN', 'org:delete'), false);
    assert.equal(s.roleHas('DEVELOPER', 'keys:manage'), true);
    assert.equal(s.roleHas('EDITOR', 'keys:manage'), false);
    assert.equal(s.roleHas('EDITOR', 'assets:delete'), true);
    assert.equal(s.roleHas('VIEWER', 'assets:write'), false);
    assert.equal(s.roleHas('VIEWER', 'assets:read'), true);
    assert.equal(s.canAssignRole('ADMIN', 'OWNER'), false);
    assert.equal(s.canAssignRole('ADMIN', 'EDITOR'), true);
    assert.equal(s.canAssignRole('PROJECT_MANAGER', 'ADMIN'), false);
  });
  it('maps every API key scope to a permission', () => {
    for (const scope of s.API_KEY_SCOPES) assert.ok(s.PERMISSIONS.includes(scope), scope);
    for (const scope of s.DEFAULT_API_KEY_SCOPES) assert.ok(s.API_KEY_SCOPES.includes(scope));
  });
});
