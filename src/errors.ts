/**
 * Stable machine-readable error codes thrown by Gin.
 *
 * `GIN_NO_CROSS_ORIGIN_ISOLATED`: required COOP/COEP isolation or SharedArrayBuffer is missing.
 * `GIN_INPUT_TYPE`: an input object or option has the wrong type, value or combination.
 * `GIN_FORMAT`: bytes are not a supported JPEG, PNG or WebP image.
 * `GIN_DECODE`: the image is damaged or cannot be decoded completely.
 * `GIN_PIXEL_LIMIT`: input raster pixels exceed `limitInputPixels`.
 * `GIN_OUTPUT_PIXEL_LIMIT`: estimated or actual output raster pixels exceed `limitOutputPixels`.
 * `GIN_TIMEOUT`: the total per-operation deadline expired.
 * `GIN_CANCELLED`: the operation was cancelled through its `AbortSignal` or batch cancellation.
 * `GIN_ENGINE`: browser, worker or wasm-vips initialization/execution failed, including CSP WebAssembly blocking.
 */
export type GinErrorCode =
  | 'GIN_NO_CROSS_ORIGIN_ISOLATED'
  | 'GIN_INPUT_TYPE'
  | 'GIN_FORMAT'
  | 'GIN_DECODE'
  | 'GIN_PIXEL_LIMIT'
  | 'GIN_OUTPUT_PIXEL_LIMIT'
  | 'GIN_TIMEOUT'
  | 'GIN_CANCELLED'
  | 'GIN_ENGINE';

/** Error thrown by Gin with a stable machine-readable `code` and a human-readable message. */
export class GinError extends Error {
  /** Machine-readable failure category suitable for programmatic handling. */
  readonly code: GinErrorCode;

  constructor(code: GinErrorCode, message: string) {
    super(message);
    this.name = 'GinError';
    this.code = code;
  }
}
