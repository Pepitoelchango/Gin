import { describe, expect, it } from 'vitest';
import { cacheControlForPath, categoryForPath, isHashAssetPath, negotiateEncoding } from './startup-http-utils.mjs';

describe('startup audit HTTP helpers', () => {
  it('negotiates brotli before gzip only when accepted', () => {
    expect(negotiateEncoding('gzip, deflate, br, zstd', '.js')).toBe('br');
    expect(negotiateEncoding('gzip, deflate', '.js')).toBe('gzip');
    expect(negotiateEncoding('gzip;q=0, br;q=0', '.js')).toBe('identity');
  });

  it('does not recompress image fixtures', () => {
    expect(negotiateEncoding('gzip, br', '.jpg')).toBe('identity');
    expect(negotiateEncoding('gzip, br', '.png')).toBe('identity');
    expect(negotiateEncoding('gzip, br', '.webp')).toBe('identity');
  });

  it('marks only hashed assets immutable in the cacheable profile', () => {
    expect(isHashAssetPath('/assets/worker-CHjHMZml.js')).toBe(true);
    expect(isHashAssetPath('/assets/vips-CZlrOMZa.wasm')).toBe(true);
    expect(isHashAssetPath('/lib/gin.js')).toBe(false);
    expect(cacheControlForPath('/assets/worker-CHjHMZml.js', 'cacheable')).toBe('public, max-age=31536000, immutable');
    expect(cacheControlForPath('/bench.html', 'cacheable')).toBe('no-cache');
    expect(cacheControlForPath('/assets/worker-CHjHMZml.js', 'no-store')).toBe('no-store');
  });

  it('categorizes startup traffic', () => {
    expect(categoryForPath('/bench.html')).toBe('document');
    expect(categoryForPath('/assets/bench-oVoV1hcY.js')).toBe('entry-js');
    expect(categoryForPath('/assets/worker-CHjHMZml.js')).toBe('worker');
    expect(categoryForPath('/assets/vips-CZlrOMZa.wasm')).toBe('wasm');
    expect(categoryForPath('/benchmark-fixtures/jpeg.jpg')).toBe('fixture');
  });
});
