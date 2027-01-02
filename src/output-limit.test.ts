import { describe, expect, it } from 'vitest';
import type { ResizeRequest } from './messages.js';
import { estimateResizeRasterPixels, resolveShrink } from './output-limit.js';

const resize = (options: Partial<ResizeRequest> & { fit: ResizeRequest['fit'] }): ResizeRequest => ({
  position: 0,
  background: [0, 0, 0, 255],
  withoutEnlargement: false,
  ...options
});

const estimateFor = (
  inputWidth: number,
  inputHeight: number,
  resizeRequest: ResizeRequest,
  targetWidth: number,
  targetHeight: number,
  frames = 1
): number => {
  const [hshrink, vshrink] = resolveShrink(inputWidth, inputHeight, resizeRequest, targetWidth, targetHeight);
  return estimateResizeRasterPixels(inputWidth, inputHeight, resizeRequest, hshrink, vshrink, frames);
};

describe('output raster pixel estimation', () => {
  it('counts independent fill dimensions before encoding', () => {
    const resizeRequest = resize({ width: 200, height: 200, fit: 'fill' });
    expect(estimateFor(640, 420, resizeRequest, 200, 200)).toBe(40_000);
  });

  it('uses the larger shrink factor for inside and contain resize geometry', () => {
    const inside = resize({ width: 50, height: 50, fit: 'inside' });
    expect(estimateFor(100, 50, inside, 50, 50)).toBe(1_250);

    const contain = resize({ width: 200, height: 200, fit: 'contain' });
    expect(estimateFor(100, 50, contain, 200, 200)).toBe(40_000);
  });

  it('includes the pre-crop cover raster as well as the smaller final frame', () => {
    const cover = resize({ width: 50, height: 50, fit: 'cover' });
    expect(estimateFor(100, 50, cover, 50, 50)).toBe(5_000);
  });

  it('counts every preserved animated frame but only one first-frame output', () => {
    const resizeRequest = resize({ width: 100, height: 100, fit: 'fill' });
    expect(estimateFor(64, 48, resizeRequest, 100, 100, 2)).toBe(20_000);
    expect(estimateFor(64, 48, resizeRequest, 100, 100, 1)).toBe(10_000);
  });

  it('respects withoutEnlargement through the shared shrink calculation', () => {
    const inside = resize({ width: 200, height: 200, fit: 'inside', withoutEnlargement: true });
    expect(resolveShrink(100, 50, inside, 200, 200)).toEqual([1, 1]);
  });
});
