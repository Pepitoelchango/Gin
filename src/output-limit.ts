import type { ResizeRequest } from './messages.js';

export function roundTiesToEven(value: number): number {
  const lower = Math.floor(value);
  const fraction = value - lower;
  if (fraction < 0.5) {
    return lower;
  }
  if (fraction > 0.5) {
    return lower + 1;
  }
  return lower % 2 === 0 ? lower : lower + 1;
}

export function resolveShrink(
  width: number,
  height: number,
  resize: ResizeRequest,
  targetWidth: number,
  targetHeight: number
): [number, number] {
  let hshrink = 1;
  let vshrink = 1;
  if (targetWidth > 0 && targetHeight > 0) {
    hshrink = width / targetWidth;
    vshrink = height / targetHeight;
    if (resize.fit === 'cover' || resize.fit === 'outside') {
      if (hshrink < vshrink) {
        vshrink = hshrink;
      } else {
        hshrink = vshrink;
      }
    } else if (resize.fit === 'contain' || resize.fit === 'inside') {
      if (hshrink > vshrink) {
        vshrink = hshrink;
      } else {
        hshrink = vshrink;
      }
    }
  } else if (targetWidth > 0) {
    hshrink = width / targetWidth;
    if (resize.fit !== 'fill') {
      vshrink = hshrink;
    }
  } else if (targetHeight > 0) {
    vshrink = height / targetHeight;
    if (resize.fit !== 'fill') {
      hshrink = vshrink;
    }
  }
  if (resize.withoutEnlargement) {
    hshrink = Math.max(1, hshrink);
    vshrink = Math.max(1, vshrink);
  }
  return [Math.min(hshrink, width), Math.min(vshrink, height)];
}

/**
 * Estimates the largest logical raster produced by the resize/embed portion of a pipeline from
 * the exact input dimensions and shrink factors used by the worker. For animated WebP the count
 * covers the complete vertical multipage raster. Cover crops can produce a smaller final frame,
 * but their preceding resize raster is included because libvips must realize those pixels before cropping.
 */
export function estimateResizeRasterPixels(
  inputWidth: number,
  inputHeight: number,
  resize: ResizeRequest,
  hshrink: number,
  vshrink: number,
  frames: number
): number {
  const resizedWidth = Math.max(1, roundTiesToEven(inputWidth / hshrink));
  const resizedHeight = Math.max(1, roundTiesToEven(inputHeight / vshrink));

  let finalWidth = resizedWidth;
  let finalHeight = resizedHeight;
  if (resize.fit === 'cover') {
    finalWidth = Math.min(resizedWidth, resize.width ?? resizedWidth);
    finalHeight = Math.min(resizedHeight, resize.height ?? resizedHeight);
  } else if (resize.fit === 'contain') {
    finalWidth = Math.max(resizedWidth, resize.width ?? resizedWidth);
    finalHeight = Math.max(resizedHeight, resize.height ?? resizedHeight);
  }

  return Math.max(resizedWidth * resizedHeight, finalWidth * finalHeight) * frames;
}
