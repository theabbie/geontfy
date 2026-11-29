import type { Circle, JsonValue, PublicationPlan, PublishInput } from '../src/types';
export interface BoundedCoverOptions {
  precision?: number;
  maxSpillRatio?: number;
  maxOvershootRatio?: number;
  maxCells?: number;
}
export interface CoverageMetrics {
  cells: string[];
  circleArea: number;
  coveredArea: number;
  spillRatio: number;
  usedPrecision: number;
  baselineCells: number;
}
export interface CoverCore {
  circle: typeof import('../src/geometry').circle;
  classifyCell: typeof import('../src/geometry').classifyCell;
  decodeGeohash: typeof import('../src/geohash').decodeGeohash;
  coverRegion: typeof import('../src/cover').coverRegion;
  createGeontfy: typeof import('../src/routing').createGeontfy;
}
export function coverBoundedCircle(core: CoverCore, region: Circle, options?: BoundedCoverOptions): CoverageMetrics;
export function createBoundedGeontfy(core: CoverCore, options?: BoundedCoverOptions): Omit<ReturnType<CoverCore['createGeontfy']>, 'publish'> & {
  publish<T extends JsonValue>(input: PublishInput<T>): PublicationPlan<T> & { coverage: CoverageMetrics };
};
