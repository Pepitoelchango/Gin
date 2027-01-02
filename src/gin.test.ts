import { describe, expect, it } from 'vitest';
import gin, { processImage } from './gin.js';
import { coverPositionValues, normalizeCoverPosition, normalizeResizeBackground } from './resize.js';

const input = new Uint8Array([0xff, 0xd8, 0xff]);

describe('API validation', () => {
  it('rejects resize without dimensions or unsupported fit, kernel and position values', () => {
    expect(() => gin(input).resize({})).toThrow('resize requires width, height or both.');
    expect(() => gin(input).resize({ width: 100, fit: 'bad' as never })).toThrow(
      'fit must be one of: inside, cover, contain, fill, outside.'
    );
    for (const fit of ['inside', 'cover', 'contain', 'fill', 'outside'] as const) {
      expect(() => gin(input).resize({ width: 100, fit })).not.toThrow();
    }
    expect(() => gin(input).resize({ width: 100, kernel: 'bad' as never })).toThrow(
      'kernel must be one of: lanczos3, lanczos2, mks2013, mks2021.'
    );
    expect(() => gin(input).resize({ width: 100, fit: 'cover', position: 'entropy' })).not.toThrow();
    expect(() => gin(input).resize({ width: 100, fit: 'cover', position: 'attention' })).not.toThrow();
    expect(() => gin(input).resize({ width: 100, fit: 'cover', position: 'bad' as never })).toThrow('position must be one of:');
  });

  it('normalizes cover positions and aliases to the sharp numeric enum', () => {
    const expected = {
      centre: 0,
      center: 0,
      top: 1,
      north: 1,
      right: 2,
      east: 2,
      bottom: 3,
      south: 3,
      left: 4,
      west: 4,
      'right top': 5,
      northeast: 5,
      'right bottom': 6,
      southeast: 6,
      'left bottom': 7,
      southwest: 7,
      'left top': 8,
      northwest: 8,
      entropy: 16,
      attention: 17
    };
    expect(coverPositionValues).toEqual(expected);
    expect(normalizeCoverPosition(undefined)).toBe(0);
    for (const [position, value] of Object.entries(expected)) {
      expect(normalizeCoverPosition(position)).toBe(value);
      expect(() => gin(input).resize({ width: 100, fit: 'cover', position: position as never })).not.toThrow();
    }
  });

  it('normalizes resize backgrounds like sharp and rejects invalid colours', () => {
    expect(normalizeResizeBackground(undefined)).toEqual([0, 0, 0, 255]);
    expect(normalizeResizeBackground({ r: 20, g: 80, b: 160 })).toEqual([20, 80, 160, 255]);
    expect(normalizeResizeBackground({ r: 255, g: 0, b: 0, alpha: 0.5 })).toEqual([255, 0, 0, 128]);
    expect(normalizeResizeBackground('red')).toEqual([255, 0, 0, 255]);
    expect(normalizeResizeBackground('rgba(20, 80, 160, 0.5)')).toEqual([20, 80, 160, 128]);
    expect(normalizeResizeBackground('#10203080')).toEqual([16, 32, 48, 128]);
    expect(() => normalizeResizeBackground('notacolor')).toThrow('background must be a valid colour object or string.');
    expect(() => normalizeResizeBackground(42 as never)).toThrow('background must be a colour object or string.');
    expect(() => gin(input).resize({ width: 100, fit: 'contain', background: 'notacolor' })).toThrow(
      'background must be a valid colour object or string.'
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

  it('validates explicit output pixel limits', () => {
    expect(() => gin(input, { limitOutputPixels: 0 })).toThrow('limitOutputPixels must be a positive integer.');
    expect(() => gin(input, { limitOutputPixels: 1.5 })).toThrow('limitOutputPixels must be a positive integer.');
    expect(() => gin(input, { limitOutputPixels: false })).not.toThrow();
    expect(() => gin(input, { limitOutputPixels: 1_000 })).not.toThrow();
  });

  it('rejects invalid cancellation and progress options', () => {
    expect(() => gin(input, { signal: {} as AbortSignal })).toThrow('signal must be an AbortSignal.');
    expect(() => gin(input, { onProgress: true as never })).toThrow('onProgress must be a function.');
    expect(() => gin(input, { transfer: 1 as never })).toThrow('transfer must be a boolean.');
    expect(() => gin(input, { animated: 1 as never })).toThrow('animated must be a boolean.');
    expect(() => gin(input, { animated: true })).not.toThrow();
    expect(() => gin(input, { animated: false })).not.toThrow();
  });

  it('accepts the reference case configuration', () => {
    expect(() =>
      gin(input).rotate().resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 })
    ).not.toThrow();
  });
});
