import color from '@img/colour';
import { GinError } from './errors.js';

/** Fixed, gravity or smart-crop position used by cover/contain resize. */
export type CoverPosition =
  | 'centre'
  | 'center'
  | 'top'
  | 'right top'
  | 'right'
  | 'right bottom'
  | 'bottom'
  | 'left bottom'
  | 'left'
  | 'left top'
  | 'north'
  | 'northeast'
  | 'east'
  | 'southeast'
  | 'south'
  | 'southwest'
  | 'west'
  | 'northwest'
  | 'entropy'
  | 'attention';

/** Position accepted by resize. Currently the same union as `CoverPosition`. */
export type ResizePosition = CoverPosition;
/** Resize fitting mode: proportional inside/outside, crop cover, canvas contain or independent-axis fill. */
export type ResizeFit = 'inside' | 'cover' | 'contain' | 'fill' | 'outside';
/** Canvas colour for contain resize: a CSS colour string or RGB object with alpha in the 0-1 range. */
export type ResizeBackground = string | { r: number; g: number; b: number; alpha?: number };

export const coverPositionValues: Record<CoverPosition, number> = {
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

const validPositions =
  'centre, center, top, right top, right, right bottom, bottom, left bottom, left, left top, north, northeast, east, southeast, south, southwest, west, northwest, entropy, attention';

export function normalizeCoverPosition(position: string | undefined): number {
  if (position === undefined) {
    return 0;
  }
  const value = coverPositionValues[position as CoverPosition];
  if (value === undefined) {
    throw new GinError('GIN_INPUT_TYPE', `position must be one of: ${validPositions}.`);
  }
  return value;
}

export function normalizeResizeBackground(background: ResizeBackground | undefined): [number, number, number, number] {
  if (background === undefined) {
    return [0, 0, 0, 255];
  }
  const validType =
    (typeof background === 'object' && background !== null) ||
    (typeof background === 'string' && background.length >= 3 && background.length <= 200);
  if (!validType) {
    throw new GinError('GIN_INPUT_TYPE', 'background must be a colour object or string.');
  }
  try {
    const parsed = color(background);
    const rgba: [number, number, number, number] = [parsed.red(), parsed.green(), parsed.blue(), Math.round(parsed.alpha() * 255)];
    if (!rgba.every((component) => Number.isFinite(component))) {
      throw new Error('non-finite colour component');
    }
    return rgba;
  } catch {
    throw new GinError('GIN_INPUT_TYPE', 'background must be a valid colour object or string.');
  }
}
