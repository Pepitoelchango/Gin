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

export class GinError extends Error {
  readonly code: GinErrorCode;

  constructor(code: GinErrorCode, message: string) {
    super(message);
    this.name = 'GinError';
    this.code = code;
  }
}
