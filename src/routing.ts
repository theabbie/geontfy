import { ancestors, encodeGeohash, normalizePosition, validatePrecision } from './geohash.js';
import { circle, containsPosition, validateRadius, validateRegion } from './geometry.js';
import { coverRegion, positiveInteger } from './cover.js';
import type { BoundaryProvider, CoverOptions, GeoEvent, JsonValue, Position, PublicationPlan, PublishInput, Region, RoutingMode, SubscriptionPlan } from './types.js';

export interface GeontfyOptions extends CoverOptions {
  mode?: RoutingMode;
  namespace?: string;
  maxTopics?: number;
  boundaryProvider?: BoundaryProvider;
}

function identifier(value: string, name: string): void {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(value)) {
    throw new TypeError(`${name} must contain 1–80 ASCII letters, digits, underscores or hyphens`);
  }
}

function validateJson(value: unknown, depth = 0, seen = new Set<unknown>()): void {
  if (depth > 64) throw new RangeError('data exceeds 64 nesting levels');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (typeof value !== 'object' || seen.has(value)) throw new TypeError('data must be finite, acyclic JSON');
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    throw new TypeError('data must contain only plain JSON objects');
  }
  seen.add(value);
  for (const item of Array.isArray(value) ? value : Object.values(value)) validateJson(item, depth + 1, seen);
  seen.delete(value);
}

export function validateEvent(event: GeoEvent): void {
  if (!event || event.protocol !== 'geontfy/1') throw new TypeError('unsupported event protocol');
  identifier(event.namespace, 'namespace');
  identifier(event.topicId, 'topicId');
  if (typeof event.id !== 'string' || event.id.length < 1 || event.id.length > 256) throw new TypeError('id must contain 1–256 characters');
  validatePrecision(event.precision);
  if (!['publisher-region', 'subscriber-region'].includes(event.mode)) throw new TypeError('invalid routing mode');
  normalizePosition(event.position);
  validateRadius(event.radiusMeters);
  if (event.mode === 'subscriber-region' && event.radiusMeters !== 0) throw new TypeError('subscriber-region events must be points');
  validateJson(event.data);
}

function snapshot<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function createGeontfy(options: GeontfyOptions = {}) {
  const precision = options.precision ?? 6;
  const mode = options.mode ?? 'publisher-region';
  const namespace = options.namespace ?? 'geontfy';
  const maxTopics = positiveInteger(options.maxTopics ?? 2000, 'maxTopics');
  const coverOptions = { precision, maxCells: options.maxCells, maxVisited: options.maxVisited };
  const boundaryProvider = options.boundaryProvider;
  validatePrecision(precision);
  identifier(namespace, 'namespace');
  if (!['publisher-region', 'subscriber-region'].includes(mode)) throw new TypeError('invalid routing mode');
  positiveInteger(options.maxCells ?? 2048, 'maxCells');
  positiveInteger(options.maxVisited ?? 100_000, 'maxVisited');
  function topics(topicId: string, cells: readonly string[]): string[] {
    identifier(topicId, 'topicId');
    const result = cells.map(cell => `${namespace}.v1.${mode}.p${precision}.${topicId}.${cell || 'world'}`);
    if (result.length > maxTopics) throw new RangeError(`plan exceeds maxTopics=${maxTopics}`);
    return result;
  }
  function subscribe(topicId: string, target: Position | Region): SubscriptionPlan {
    identifier(topicId, 'topicId');
    let normalized: Position | Region;
    let cells: string[];
    if (mode === 'publisher-region') {
      if ('type' in target) throw new TypeError('publisher-region subscribers must provide a position');
      normalized = normalizePosition(target);
      cells = ancestors(encodeGeohash(normalized, precision));
    } else {
      if (!('type' in target)) throw new TypeError('subscriber-region subscribers must provide a Circle, Polygon or MultiPolygon');
      validateRegion(target);
      normalized = snapshot(target);
      cells = coverRegion(normalized, coverOptions);
    }
    return { namespace, precision, mode, topicId, target: normalized, cells, topics: topics(topicId, cells) };
  }
  function publish<T extends JsonValue>(input: PublishInput<T>): PublicationPlan<T> {
    const event: GeoEvent<T> = {
      protocol: 'geontfy/1', namespace, precision, mode,
      id: input.id, topicId: input.topicId, position: normalizePosition(input.position),
      radiusMeters: input.radiusMeters ?? 0, data: input.data,
    };
    validateEvent(event);
    const cells = mode === 'publisher-region'
      ? coverRegion(circle(event.position, event.radiusMeters), coverOptions)
      : ancestors(encodeGeohash(event.position, precision));
    return { cells, topics: topics(event.topicId, cells), event: snapshot(event) };
  }
  async function lookupBoundary(osmId: string) {
    if (!boundaryProvider) throw new Error('configure boundaryProvider to resolve OSM boundaries');
    const boundary = await boundaryProvider.lookup(osmId);
    validateRegion(boundary);
    return snapshot(boundary);
  }
  return { subscribe, publish, lookupBoundary };
}

export function matchesSubscription(subscription: SubscriptionPlan, event: GeoEvent): boolean {
  validateEvent(event);
  if (subscription.namespace !== event.namespace || subscription.precision !== event.precision
    || subscription.mode !== event.mode || subscription.topicId !== event.topicId) return false;
  if (subscription.mode === 'publisher-region') {
    if ('type' in subscription.target) throw new TypeError('invalid point subscription');
    return containsPosition(circle(event.position, event.radiusMeters), subscription.target);
  }
  if (!('type' in subscription.target)) throw new TypeError('invalid region subscription');
  return containsPosition(subscription.target, event.position);
}
