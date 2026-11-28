import { normalizePosition, validatePosition } from './geohash.js';
import type { Boundary, Bounds, Circle, Coordinate, Position, Region, Ring } from './types.js';

export const EARTH_RADIUS_METERS = 6_371_008.8;
const RAD = Math.PI / 180;
const EPS = 1e-12;
export type CellRelation = 'outside' | 'inside' | 'partial';

export function circle(center: Position, radiusMeters: number): Circle {
  validateRadius(radiusMeters);
  return { type: 'Circle', center: normalizePosition(center), radiusMeters };
}

export function validateRadius(radius: number): void {
  if (!Number.isFinite(radius) || radius < 0 || radius > Math.PI * EARTH_RADIUS_METERS) {
    throw new RangeError('radiusMeters must be between 0 and half the Earth circumference');
  }
}

export function distanceMeters(a: Position, b: Position): number {
  const p = normalizePosition(a), q = normalizePosition(b);
  const dlat = (q.lat - p.lat) * RAD, dlon = (q.lon - p.lon) * RAD;
  const h = Math.sin(dlat / 2) ** 2 + Math.cos(p.lat * RAD) * Math.cos(q.lat * RAD) * Math.sin(dlon / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(Math.min(1, h)), Math.sqrt(Math.max(0, 1 - h)));
}

function onSegment(p: Coordinate, a: Coordinate, b: Coordinate): boolean {
  const cross = (p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0]);
  return Math.abs(cross) <= EPS && p[0] >= Math.min(a[0], b[0]) - EPS && p[0] <= Math.max(a[0], b[0]) + EPS
    && p[1] >= Math.min(a[1], b[1]) - EPS && p[1] <= Math.max(a[1], b[1]) + EPS;
}

function orientation(a: Coordinate, b: Coordinate, c: Coordinate): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function segmentsIntersect(a: Coordinate, b: Coordinate, c: Coordinate, d: Coordinate): boolean {
  if (onSegment(a, c, d) || onSegment(b, c, d) || onSegment(c, a, b) || onSegment(d, a, b)) return true;
  return orientation(a, b, c) * orientation(a, b, d) < 0 && orientation(c, d, a) * orientation(c, d, b) < 0;
}

function inRing(point: Coordinate, ring: Ring): -1 | 0 | 1 {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1]!, b = ring[i]!;
    if (onSegment(point, a, b)) return 0;
    if ((a[1] > point[1]) !== (b[1] > point[1])
      && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside ? 1 : -1;
}

function inPolygon(point: Coordinate, rings: readonly Ring[]): boolean {
  const outer = inRing(point, rings[0]!);
  if (outer === -1) return false;
  if (outer === 0) return true;
  for (const hole of rings.slice(1)) {
    const result = inRing(point, hole);
    if (result === 0) return true;
    if (result === 1) return false;
  }
  return true;
}

export function validateBoundary(boundary: Boundary): void {
  if (!boundary || !['Polygon', 'MultiPolygon'].includes(boundary.type) || !Array.isArray(boundary.coordinates)) {
    throw new TypeError('expected GeoJSON Polygon or MultiPolygon');
  }
  const polygons = boundary.type === 'Polygon' ? [boundary.coordinates] : boundary.coordinates;
  if (!polygons.length) throw new TypeError('boundary must not be empty');
  let vertices = 0;
  for (const rings of polygons) {
    if (!Array.isArray(rings) || !rings.length) throw new TypeError('polygon needs an exterior ring');
    for (const ring of rings) {
      if (!Array.isArray(ring) || ring.length < 4) throw new TypeError('rings need at least four coordinates');
      vertices += ring.length;
      if (vertices > 100_000) throw new RangeError('boundary exceeds 100000 vertices');
      let area = 0;
      for (let i = 0; i < ring.length; i++) {
        const coordinate = ring[i]!;
        if (!Array.isArray(coordinate) || coordinate.length !== 2) throw new TypeError('coordinates must be [longitude, latitude]');
        validatePosition({ lon: coordinate[0], lat: coordinate[1] });
        if (i) {
          const previous = ring[i - 1]!;
          if (Math.abs(coordinate[0] - previous[0]) > 180) throw new RangeError('split antimeridian-crossing polygons into a MultiPolygon');
          area += previous[0] * coordinate[1] - coordinate[0] * previous[1];
        }
      }
      if (ring[0]![0] !== ring[ring.length - 1]![0] || ring[0]![1] !== ring[ring.length - 1]![1]) throw new TypeError('rings must be closed');
      if (area === 0) throw new TypeError('rings must have nonzero area');
    }
  }
}

export function validateRegion(region: Region): void {
  if (region?.type === 'Circle') {
    validatePosition(region.center);
    validateRadius(region.radiusMeters);
  } else validateBoundary(region as Boundary);
}

function polygonContains(boundary: Boundary, position: Position): boolean {
  const polygons = boundary.type === 'Polygon' ? [boundary.coordinates] : boundary.coordinates;
  if (Math.abs(position.lat) === 90) {
    return polygons.some(rings => rings[0]!.some(coordinate => coordinate[1] === position.lat));
  }
  const candidates = Math.abs(position.lon) === 180 ? [-180, 180] : [position.lon];
  return candidates.some(lon => polygons.some(rings => inPolygon([lon, position.lat], rings)));
}

export function containsPosition(region: Region, position: Position): boolean {
  validateRegion(region);
  validatePosition(position);
  return region.type === 'Circle'
    ? (region.radiusMeters === 0 ? distanceMeters(region.center, position) === 0 : distanceMeters(region.center, position) <= region.radiusMeters + 1e-6)
    : polygonContains(region, position);
}

function trigExtrema(a: number, b: number, low: number, high: number): [number, number] {
  const values = [a * Math.sin(low) + b * Math.cos(low), a * Math.sin(high) + b * Math.cos(high)];
  const stationary = Math.atan2(a, b);
  for (let k = -2; k <= 2; k++) {
    const angle = stationary + k * Math.PI;
    if (angle >= low && angle <= high) values.push(a * Math.sin(angle) + b * Math.cos(angle));
  }
  return [Math.min(...values), Math.max(...values)];
}

function cosineExtrema(low: number, high: number): [number, number] {
  const values = [Math.cos(low), Math.cos(high)];
  for (let k = -2; k <= 2; k++) {
    const angle = k * Math.PI;
    if (angle >= low && angle <= high) values.push(Math.cos(angle));
  }
  return [Math.min(...values), Math.max(...values)];
}

function circleRelation(region: Circle, bounds: Bounds): CellRelation {
  if (region.radiusMeters === Math.PI * EARTH_RADIUS_METERS) return 'inside';
  const lat = region.center.lat * RAD;
  const [minCos, maxCos] = cosineExtrema((bounds.west - region.center.lon) * RAD, (bounds.east - region.center.lon) * RAD);
  const [minDot] = trigExtrema(Math.sin(lat), Math.cos(lat) * minCos, bounds.south * RAD, bounds.north * RAD);
  const [, maxDot] = trigExtrema(Math.sin(lat), Math.cos(lat) * maxCos, bounds.south * RAD, bounds.north * RAD);
  const threshold = Math.cos(Math.min(Math.PI, (region.radiusMeters + 1e-6) / EARTH_RADIUS_METERS));
  if (maxDot < threshold - 1e-14) return 'outside';
  if (minDot > threshold + 1e-14) return 'inside';
  return 'partial';
}

function polygonRelation(boundary: Boundary, bounds: Bounds): CellRelation {
  const corners: Coordinate[] = [[bounds.west, bounds.south], [bounds.east, bounds.south], [bounds.east, bounds.north], [bounds.west, bounds.north]];
  const polygons = boundary.type === 'Polygon' ? [boundary.coordinates] : boundary.coordinates;
  let intersects = false;
  for (const rings of polygons) {
    for (const ring of rings) {
      for (let i = 1; i < ring.length; i++) {
        const a = ring[i - 1]!, b = ring[i]!;
        if (a[0] >= bounds.west && a[0] <= bounds.east && a[1] >= bounds.south && a[1] <= bounds.north) intersects = true;
        for (let edge = 0; edge < 4; edge++) {
          if (segmentsIntersect(a, b, corners[edge]!, corners[(edge + 1) % 4]!)) intersects = true;
        }
      }
    }
  }
  const inside = corners.map(([lon, lat]) => polygonContains(boundary, { lon, lat }));
  if (intersects) return 'partial';
  if (inside.every(Boolean)) return 'inside';
  return inside.some(Boolean) ? 'partial' : 'outside';
}

export function classifyCell(region: Region, bounds: Bounds): CellRelation {
  return region.type === 'Circle' ? circleRelation(region, bounds) : polygonRelation(region, bounds);
}
