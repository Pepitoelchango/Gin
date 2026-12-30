import { GinError } from './errors.js';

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
  | 'northwest';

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
  northwest: 8
};

const validPositions =
  'centre, center, top, right top, right, right bottom, bottom, left bottom, left, left top, north, northeast, east, southeast, south, southwest, west, northwest';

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
