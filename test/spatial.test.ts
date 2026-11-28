import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ancestors, circle, containsPosition, coverRegion, CoverLimitError, createGeontfy,
  decodeGeohash, distanceMeters, EARTH_RADIUS_METERS, encodeGeohash, GEOHASH_ALPHABET,
  matchesSubscription, validateBoundary,
} from '../src/index.js';
import type { Boundary, Position } from '../src/index.js';

function random(seed = 1729) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function destination(center: Position, distance: number, bearing: number): Position {
  const lat = center.lat * Math.PI / 180, lon = center.lon * Math.PI / 180;
  const angle = distance / EARTH_RADIUS_METERS;
  const nextLat = Math.asin(Math.sin(lat) * Math.cos(angle) + Math.cos(lat) * Math.sin(angle) * Math.cos(bearing));
  const nextLon = lon + Math.atan2(Math.sin(bearing) * Math.sin(angle) * Math.cos(lat), Math.cos(angle) - Math.sin(lat) * Math.sin(nextLat));
  return { lat: nextLat * 180 / Math.PI, lon: ((nextLon * 180 / Math.PI + 540) % 360) - 180 };
}

function overlap(a: readonly string[], b: readonly string[]) {
  const set = new Set(a);
  return b.filter(value => set.has(value)).length;
}

function assertCanonical(cells: string[]) {
  assert.equal(new Set(cells).size, cells.length);
  for (const cell of cells) {
    assert.equal(cells.some(other => other !== cell && cell.startsWith(other)), false);
    assert.equal([...GEOHASH_ALPHABET].every(char => cells.includes(cell.slice(0, -1) + char)), false);
  }
}

const polygon: Boundary = {
  type: 'Polygon',
  coordinates: [
    [[-0.04, -0.04], [0.04, -0.04], [0.04, 0.04], [-0.04, 0.04], [-0.04, -0.04]],
    [[-0.01, -0.01], [-0.01, 0.01], [0.01, 0.01], [0.01, -0.01], [-0.01, -0.01]],
  ],
};

test('geohash known vectors, cell bounds, hierarchy and canonical positions', () => {
  assert.equal(encodeGeohash({ lat: 42.6, lon: -5.6 }, 5), 'ezs42');
  assert.equal(encodeGeohash({ lat: 57.64911, lon: 10.40744 }, 11), 'u4pruydqqvj');
  assert.deepEqual(decodeGeohash(''), { west: -180, east: 180, south: -90, north: 90 });
  assert.deepEqual(ancestors('tdr'), ['', 't', 'td', 'tdr']);
  assert.equal(encodeGeohash({ lat: 0, lon: 180 }), encodeGeohash({ lat: 0, lon: -180 }));
  assert.equal(encodeGeohash({ lat: 90, lon: 100 }), encodeGeohash({ lat: 90, lon: -90 }));
  assert.throws(() => encodeGeohash({ lat: NaN, lon: 0 }));
  assert.throws(() => encodeGeohash({ lat: 0, lon: 0 }, 0));
  assert.throws(() => decodeGeohash('a'));
});

test('distance uses meters and handles the date line and poles', () => {
  assert.ok(Math.abs(distanceMeters({ lat: 0, lon: 0 }, { lat: 0, lon: 1 }) - 111195.0802) < 0.001);
  assert.ok(distanceMeters({ lat: 0, lon: 179.999 }, { lat: 0, lon: -179.999 }) < 223);
  assert.equal(distanceMeters({ lat: 90, lon: 179 }, { lat: 90, lon: -179 }), 0);
  assert.throws(() => circle({ lat: 0, lon: 0 }, -1));
});

test('radius covers do not miss points across prefixes, the date line, or the poles', () => {
  const rand = random();
  const cases = [
    { center: { lat: 0, lon: 0 }, radius: 1000, precision: 6 },
    { center: { lat: 12.97, lon: 77.59 }, radius: 5000, precision: 6 },
    { center: { lat: 0, lon: 179.999 }, radius: 2000, precision: 6 },
    { center: { lat: 89.99, lon: 20 }, radius: 3000, precision: 3 },
    { center: { lat: -89.99, lon: -20 }, radius: 3000, precision: 3 },
    { center: { lat: 40, lon: -70 }, radius: 15_000_000, precision: 2 },
  ];
  for (const { center, radius, precision } of cases) {
    const cells = coverRegion(circle(center, radius), { precision, maxCells: 10000 });
    assertCanonical(cells);
    for (let i = 0; i < 250; i++) {
      const point = destination(center, radius * (i < 100 ? 1 : rand()), rand() * Math.PI * 2);
      const hash = encodeGeohash(point, precision);
      assert.equal(cells.filter(cell => hash.startsWith(cell)).length, 1, JSON.stringify({ center, radius, point, hash }));
    }
  }
});

test('random circles satisfy routing coverage and one-match invariants', () => {
  const rand = random(541);
  for (let i = 0; i < 50; i++) {
    const center = { lat: rand() * 178 - 89, lon: rand() * 360 - 180 };
    const radius = 100 + rand() * 1_000_000;
    const router = createGeontfy({ precision: 3, maxTopics: 10000 });
    const published = router.publish({ id: `event${i}`, topicId: 'weather', position: center, radiusMeters: radius, data: null });
    for (let j = 0; j < 30; j++) {
      const point = destination(center, radius * rand(), rand() * Math.PI * 2);
      const subscription = router.subscribe('weather', point);
      assert.equal(overlap(subscription.topics, published.topics), 1);
      assert.equal(matchesSubscription(subscription, published.event), true);
    }
  }
});

test('world and zero radius collapse correctly; limits throw rather than truncate', () => {
  assert.deepEqual(coverRegion(circle({ lat: 0, lon: 0 }, Math.PI * EARTH_RADIUS_METERS)), ['']);
  assert.deepEqual(coverRegion(circle({ lat: 0, lon: 0 }, 0)), ['s00000']);
  assert.throws(() => coverRegion(circle({ lat: 0, lon: 0 }, 1000), { maxCells: 1 }), CoverLimitError);
  assert.throws(() => coverRegion(circle({ lat: 0, lon: 0 }, 1000), { maxVisited: 1 }), CoverLimitError);
  assert.throws(() => coverRegion(circle({ lat: 0, lon: 0 }, 1000), { maxCells: 0 }));
});

test('polygon covers handle holes, edges, concavity and disconnected islands', () => {
  assert.equal(containsPosition(polygon, { lat: 0, lon: 0 }), false);
  assert.equal(containsPosition(polygon, { lat: 0, lon: 0.01 }), true);
  const shapes: Boundary[] = [polygon, {
    type: 'Polygon', coordinates: [[[-0.03, -0.03], [0.03, -0.03], [0.03, 0], [0, 0], [0, 0.03], [-0.03, 0.03], [-0.03, -0.03]]],
  }, {
    type: 'MultiPolygon', coordinates: [
      [[[179.98, -0.02], [180, -0.02], [180, 0.02], [179.98, 0.02], [179.98, -0.02]]],
      [[[-180, -0.02], [-179.98, -0.02], [-179.98, 0.02], [-180, 0.02], [-180, -0.02]]],
    ],
  }];
  for (const shape of shapes) {
    const router = createGeontfy({ mode: 'subscriber-region', precision: 6 });
    const sub = router.subscribe('alerts', shape);
    assertCanonical([...sub.cells]);
    const start = shape.type === 'MultiPolygon' ? 179.96 : -0.05;
    for (let x = 0; x <= 20; x++) for (let y = 0; y <= 20; y++) {
      const lon = start + x * 0.005;
      const point = { lon: lon > 180 ? lon - 360 : lon, lat: -0.05 + y * 0.005 };
      const event = router.publish({ id: 'a', topicId: 'alerts', position: point, data: null });
      if (containsPosition(shape, point)) assert.equal(overlap(sub.topics, event.topics), 1, JSON.stringify(point));
      assert.equal(matchesSubscription(sub, event.event), containsPosition(shape, point));
    }
  }
});

test('invalid or unsplit boundary geometry is rejected', () => {
  assert.throws(() => validateBoundary({ type: 'Polygon', coordinates: [] }));
  assert.throws(() => validateBoundary({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] }));
  assert.throws(() => validateBoundary({ type: 'Polygon', coordinates: [[[179, 0], [-179, 0], [-179, 1], [179, 0]]] }));
});

test('routing modes reject unsupported combinations and isolate configuration', () => {
  const router = createGeontfy();
  const sub = router.subscribe('alerts', { lat: 0, lon: 0 });
  assert.equal(sub.topics.length, 7);
  assert.throws(() => router.subscribe('alerts', circle({ lat: 0, lon: 0 }, 100)));
  const reverse = createGeontfy({ mode: 'subscriber-region' });
  assert.throws(() => reverse.subscribe('alerts', { lat: 0, lon: 0 }));
  assert.throws(() => reverse.publish({ id: 'x', topicId: 'alerts', position: { lat: 0, lon: 0 }, radiusMeters: 1, data: null }));
  for (const options of [{ precision: 5 }, { namespace: 'other' }, { mode: 'subscriber-region' as const }]) {
    const event = createGeontfy(options).publish({ id: 'x', topicId: 'alerts', position: { lat: 0, lon: 0 }, data: null });
    assert.equal(overlap(sub.topics, event.topics), 0);
    assert.equal(matchesSubscription(sub, event.event), false);
  }
  assert.throws(() => createGeontfy({ maxTopics: 2 }).subscribe('alerts', { lat: 0, lon: 0 }));
  assert.throws(() => router.subscribe('a.b', { lat: 0, lon: 0 }));
});

test('filter removes edge-cell false positives and snapshots caller data', () => {
  const router = createGeontfy({ precision: 2 });
  const position = { lat: 12, lon: 77 };
  const data = { message: 'initial' };
  const plan = router.publish({ id: 'a', topicId: 'x', position, radiusMeters: 1, data });
  const sub = router.subscribe('x', { lat: 12.001, lon: 77.001 });
  assert.equal(overlap(sub.topics, plan.topics), 1);
  assert.equal(matchesSubscription(sub, plan.event), false);
  position.lat = 20;
  data.message = 'changed';
  assert.equal(plan.event.position.lat, 12);
  assert.equal(plan.event.data.message, 'initial');
  assert.throws(() => router.publish({ id: 'x', topicId: 'x', position, data: NaN }));
});
