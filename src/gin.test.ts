import { describe, expect, it } from 'vitest';
import gin, { processImage } from './gin';

const input = new Uint8Array([0xff, 0xd8, 0xff]);

describe('API validation', () => {
  it('rejects resize without dimensions', () => {
    expect(() => gin(input).resize({})).toThrow('resize requires width, height or both.');
    expect(() => gin(input).resize({ width: 100, kernel: 'bad' as never })).toThrow(
      'kernel must be one of: lanczos3, lanczos2, mks2013, mks2021.'
    );
  });

  it('rejects unsupported explicit rotation angles', () => {
    expect(() => gin(input).rotate(45 as never)).toThrow('angle must be one of: 90, 180, 270.');
    expect(() => gin(input).rotate(0 as never)).toThrow('angle must be one of: 90, 180, 270.');
    expect(() => gin(input).rotate(90).rotate(180)).toThrow('rotate(angle) can only be used once per pipeline.');
  });

  it('accepts explicit right-angle rotations', () => {
    expect(() => gin(input).rotate(90)).not.toThrow();
    expect(() => gin(input).rotate(180)).not.toThrow();
    expect(() => gin(input).rotate(270)).not.toThrow();
    expect(() => gin(input).rotate().rotate(90)).not.toThrow();
  });

  it('rejects out-of-range qualities', () => {
    expect(() => gin(input).jpeg({ quality: 0 })).toThrow('quality must be an integer between 1 and 100.');
    expect(() => gin(input).webp({ quality: 101 })).toThrow('quality must be an integer between 1 and 100.');
  });

  it('rejects out-of-range encoder options', () => {
    expect(() => gin(input).png({ compression: 10 })).toThrow('compression must be an integer between 0 and 9.');
    expect(() => gin(input).webp({ effort: 7 })).toThrow('effort must be an integer between 0 and 6.');
    expect(() => gin(input).png({ filter: 'bad' as never })).toThrow('filter must be one of: none, sub, up, avg, paeth, all.');
  });

  it('accepts explicit encoder options without changing defaults', () => {
    expect(() => gin(input).jpeg({ quality: 82, optimizeCoding: false })).not.toThrow();
    expect(() => gin(input).png({ compression: 6, filter: 'paeth' })).not.toThrow();
    expect(() => gin(input).webp({ quality: 82, effort: 4 })).not.toThrow();
  });

  it('rejects an invalid simple API format', async () => {
    await expect(processImage(input, { format: 'bad' as never })).rejects.toThrow('format must be one of: jpeg, png, webp.');
  });

  it('rejects invalid cancellation and progress options', () => {
    expect(() => gin(input, { signal: {} as AbortSignal })).toThrow('signal must be an AbortSignal.');
    expect(() => gin(input, { onProgress: true as never })).toThrow('onProgress must be a function.');
    expect(() => gin(input, { transfer: 1 as never })).toThrow('transfer must be a boolean.');
  });

  it('accepts the reference case configuration', () => {
    expect(() =>
      gin(input).rotate().resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 })
    ).not.toThrow();
  });
});
