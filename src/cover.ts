import { decodeGeohash, encodeGeohash, GEOHASH_ALPHABET, validatePrecision } from './geohash.js';
import { classifyCell, validateRegion } from './geometry.js';
import type { CoverOptions, Region } from './types.js';

export class CoverLimitError extends RangeError {
  constructor(public readonly limit: 'maxCells' | 'maxVisited', public readonly maximum: number) {
    super(`geohash cover exceeds ${limit}=${maximum}; reduce precision or increase the explicit budget`);
    this.name = 'CoverLimitError';
  }
}

export function positiveInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(`${name} must be a positive safe integer`);
  return value;
}

export function coverRegion(region: Region, options: CoverOptions = {}): string[] {
  const precision = options.precision ?? 6;
  const maxCells = positiveInteger(options.maxCells ?? 2048, 'maxCells');
  const maxVisited = positiveInteger(options.maxVisited ?? 100_000, 'maxVisited');
  validatePrecision(precision);
  validateRegion(region);
  if (region.type === 'Circle' && region.radiusMeters === 0) return [encodeGeohash(region.center, precision)];
  let visited = 0;
  function visit(hash: string): string[] {
    if (++visited > maxVisited) throw new CoverLimitError('maxVisited', maxVisited);
    const relation = classifyCell(region, decodeGeohash(hash));
    if (relation === 'outside') return [];
    if (relation === 'inside' || hash.length === precision) return [hash];
    const result = [...GEOHASH_ALPHABET].flatMap(char => visit(hash + char));
    if (result.length === 32 && result.every(cell => cell.length === hash.length + 1)) return [hash];
    return result;
  }
  const cells = visit('');
  if (cells.length > maxCells) throw new CoverLimitError('maxCells', maxCells);
  return cells;
}
