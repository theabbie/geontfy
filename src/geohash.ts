import type { Bounds, Position } from './types.js';

export const GEOHASH_ALPHABET = '0123456789bcdefghjkmnpqrstuvwxyz';

export function validatePrecision(precision: number): void {
  if (!Number.isInteger(precision) || precision < 1 || precision > 12) {
    throw new RangeError('precision must be an integer between 1 and 12');
  }
}

export function validatePosition(position: Position): void {
  if (!position || !Number.isFinite(position.lat) || !Number.isFinite(position.lon)
    || Math.abs(position.lat) > 90 || Math.abs(position.lon) > 180) {
    throw new RangeError('position requires lat in [-90, 90] and lon in [-180, 180]');
  }
}

export function normalizePosition(position: Position): Position {
  validatePosition(position);
  return { lat: position.lat, lon: Math.abs(position.lat) === 90 ? 0 : position.lon === 180 ? -180 : position.lon };
}

export function encodeGeohash(position: Position, precision = 6): string {
  validatePrecision(precision);
  const point = normalizePosition(position);
  let west = -180, east = 180, south = -90, north = 90;
  let result = '', value = 0;
  for (let bit = 0; bit < precision * 5; bit++) {
    const longitude = bit % 2 === 0;
    const middle = longitude ? (west + east) / 2 : (south + north) / 2;
    const upper = (longitude ? point.lon : point.lat) >= middle;
    value = value * 2 + Number(upper);
    if (longitude) {
      if (upper) west = middle;
      else east = middle;
    } else {
      if (upper) south = middle;
      else north = middle;
    }
    if (bit % 5 === 4) {
      result += GEOHASH_ALPHABET[value];
      value = 0;
    }
  }
  return result;
}

export function decodeGeohash(hash: string): Bounds {
  if (typeof hash !== 'string' || hash.length > 12 || !/^[0123456789bcdefghjkmnpqrstuvwxyz]*$/.test(hash)) {
    throw new TypeError('invalid geohash');
  }
  let west = -180, east = 180, south = -90, north = 90, index = 0;
  for (const char of hash) {
    const value = GEOHASH_ALPHABET.indexOf(char);
    for (let mask = 16; mask > 0; mask >>= 1) {
      const upper = (value & mask) !== 0;
      if (index++ % 2 === 0) {
        const middle = (west + east) / 2;
        if (upper) west = middle;
        else east = middle;
      } else {
        const middle = (south + north) / 2;
        if (upper) south = middle;
        else north = middle;
      }
    }
  }
  return { west, east, south, north };
}

export function ancestors(hash: string): string[] {
  decodeGeohash(hash);
  return Array.from({ length: hash.length + 1 }, (_, index) => hash.slice(0, index));
}
