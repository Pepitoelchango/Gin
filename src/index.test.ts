import { describe, expect, it } from 'vitest';
import type {
  BatchProgress,
  BlobResult,
  BufferResult,
  CoverPosition,
  FormatOptions,
  GinErrorCode,
  GinInput,
  GinOptions,
  GinProgress,
  JpegOptions,
  MetadataResult,
  OutputFormat,
  PngFilter,
  PngOptions,
  PreheatOptions,
  ProcessBatchOptions,
  ProcessImageOptions,
  ResizeBackground,
  ResizeFit,
  ResizeOptions,
  ResizePosition,
  RotationAngle,
  WebpOptions
} from './index.js';
import gin, { GinError, preheat, processBatch, processImage } from './index.js';

describe('public package entrypoint', () => {
  it('exposes the public functions and GinError', () => {
    expect(typeof gin).toBe('function');
    expect(typeof preheat).toBe('function');
    expect(typeof processImage).toBe('function');
    expect(typeof processBatch).toBe('function');
    expect(new GinError('GIN_INPUT_TYPE', 'example')).toBeInstanceOf(Error);
  });

  it('exposes the public API types', () => {
    type PublicTypes = [
      GinInput,
      GinOptions,
      PreheatOptions,
      GinProgress,
      ResizeBackground,
      ResizeFit,
      ResizeOptions,
      ResizePosition,
      FormatOptions,
      JpegOptions,
      PngFilter,
      PngOptions,
      WebpOptions,
      BufferResult,
      BlobResult,
      ProcessImageOptions,
      BatchProgress,
      ProcessBatchOptions,
      MetadataResult,
      OutputFormat,
      RotationAngle,
      CoverPosition,
      GinErrorCode
    ];
    const compileTimeOnly: PublicTypes | null = null;
    expect(compileTimeOnly).toBeNull();
  });
});
