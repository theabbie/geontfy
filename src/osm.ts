import { positiveInteger } from './cover.js';
import { validateBoundary } from './geometry.js';
import type { Boundary, BoundaryProvider } from './types.js';

export interface NominatimOptions {
  endpoint: string;
  userAgent: string;
  headers?: Record<string, string>;
  fetch?: typeof globalThis.fetch;
  minIntervalMs?: number;
  timeoutMs?: number;
  cacheTtlMs?: number;
  maxCacheEntries?: number;
}

export function createNominatimProvider(options: NominatimOptions): BoundaryProvider {
  const base = new URL(options.endpoint.endsWith('/') ? options.endpoint : `${options.endpoint}/`);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new TypeError('endpoint must be an HTTP(S) base URL without credentials, query or fragment');
  }
  if (!options.userAgent?.trim()) throw new TypeError('userAgent must identify your application and contact information');
  const interval = options.minIntervalMs ?? 1000;
  if (!Number.isFinite(interval) || interval < 0) throw new RangeError('minIntervalMs must be nonnegative');
  if (base.hostname === 'nominatim.openstreetmap.org' && interval < 1000) throw new RangeError('public Nominatim permits at most one request per second');
  const timeout = positiveInteger(options.timeoutMs ?? 10_000, 'timeoutMs');
  const ttl = positiveInteger(options.cacheTtlMs ?? 86_400_000, 'cacheTtlMs');
  const maxEntries = positiveInteger(options.maxCacheEntries ?? 100, 'maxCacheEntries');
  const fetcher = options.fetch ?? globalThis.fetch;
  const headers = { ...options.headers, 'User-Agent': options.userAgent, Accept: 'application/json' };
  const cache = new Map<string, { expires: number; boundary: Boundary }>();
  const pending = new Map<string, Promise<Boundary>>();
  let tail = Promise.resolve();
  let lastStart = 0;
  const clone = (value: Boundary): Boundary => JSON.parse(JSON.stringify(value)) as Boundary;
  async function request(osmId: string): Promise<Boundary> {
    const wait = Math.max(0, lastStart + interval - Date.now());
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    lastStart = Date.now();
    const url = new URL('lookup', base);
    url.search = new URLSearchParams({ osm_ids: osmId, format: 'jsonv2', polygon_geojson: '1' }).toString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetcher(url, { headers, signal: controller.signal });
      if (!response.ok) throw new Error(`boundary lookup failed with HTTP ${response.status}`);
      const body: unknown = await response.json();
      if (!Array.isArray(body) || body.length !== 1) throw new Error(`no unique boundary found for ${osmId}`);
      const item = body[0] as { osm_type?: string; osm_id?: number | string; geojson?: Boundary };
      if (item.osm_type !== (osmId[0] === 'R' ? 'relation' : 'way') || String(item.osm_id) !== osmId.slice(1)) {
        throw new Error('boundary response does not match requested OSM object');
      }
      validateBoundary(item.geojson as Boundary);
      const boundary = clone(item.geojson!);
      if (cache.size >= maxEntries) cache.delete(cache.keys().next().value!);
      cache.set(osmId, { expires: Date.now() + ttl, boundary });
      return boundary;
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    async lookup(osmId) {
      if (!/^[RW][1-9]\d*$/.test(osmId)) throw new TypeError('osmId must be a way or relation ID, such as R12345');
      const cached = cache.get(osmId);
      if (cached && cached.expires > Date.now()) return clone(cached.boundary);
      let operation = pending.get(osmId);
      if (!operation) {
        operation = tail.then(() => request(osmId));
        pending.set(osmId, operation);
        tail = operation.then(() => undefined, () => undefined);
      }
      try {
        return clone(await operation);
      } finally {
        pending.delete(osmId);
      }
    },
  };
}
