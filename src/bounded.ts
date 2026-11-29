import { circle, classifyCell } from './geometry.js';
import { decodeGeohash } from './geohash.js';
import { coverRegion } from './cover.js';
import { createGeontfy } from './routing.js';
import { coverBoundedCircle as cover, createBoundedGeontfy as create } from '../shared/coverage.js';
import type { BoundedCoverOptions } from '../shared/coverage.js';
import type { Circle } from './types.js';

export type { BoundedCoverOptions, CoverageMetrics } from '../shared/coverage.js';
const core = { circle, classifyCell, decodeGeohash, coverRegion, createGeontfy };
export const coverBoundedCircle = (region: Circle, options?: BoundedCoverOptions) => cover(core, region, options);
export const createBoundedGeontfy = (options?: BoundedCoverOptions) => create(core, options);
