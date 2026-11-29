# geontfy

[![geontfy map app](assets/geontfy-web.png)](https://geontfy.web.app)

OpenStreetMap Geohash Proximity PubSub Utility

[Open the live map app](https://geontfy.web.app) · [npm package](https://www.npmjs.com/package/geontfy)

The app supports location/topic subscriptions and radius-targeted publishing through
Firebase Cloud Messaging, with a Cloudflare Worker backend. Publishing requires a
server-verified reCAPTCHA v2 checkbox; subscriptions do not. General is an ordinary
opt-in topic. See [web](web/README.md) and [backend](worker/README.md) setup details.

Turn geographic regions into exact-match pub/sub topics. Plan subscriptions and
publications, filter spatial false positives, and suppress repeated event IDs.
TypeScript, ESM and CommonJS; Node 18+; no runtime dependencies. The core also
uses browser-compatible APIs and does not import Node modules.

This package calculates routing. Your application owns the broker, credentials,
subscriber identity, notification UI, persistence, and delivery policy. No network
requests happen unless you explicitly use a boundary provider or transport.

## Bounded circle covering in the web app

The deployed app uses a bounded-spill circle cover. It guarantees geometric coverage of
an entire positive-radius circle while allowing at most **20% excess spherical area**.
Every retained cell must also fit within **1.25 × the requested radius**. These are
geometric limits, not delivery guarantees or probabilities about subscriber locations.
Exact-radius filtering still happens before an alert is displayed.

The algorithm starts with a conservative cover at precision 6, refining up to precision 9
until both limits are satisfied. It then considers ancestor replacements, choosing the
least added area per topic saved. A replacement removes every covered descendant, so
the result stays prefix-free. Area is computed from spherical latitude/longitude cell
bounds; the circle uses spherical-cap area. Distance containment uses the existing
spherical distance-extrema classifier, not corner sampling. Ties are resolved by hash
order so browser and backend generate identical topics.

This greedy merge strategy reduces topic count; it does not guarantee a globally
minimum cover. It never relaxes a bound to fit the final 512-cell budget. Infeasible
precision, traversal, area, distance, or cell budgets produce an explicit error.
Very small radii and near-pole covers can exhaust those limits. The web app permits
100 m–10 km. The bounded API requires a positive radius; the existing unbounded
`createGeontfy` API retains its zero-radius and polygon behavior.

Measured at 12.9716° N, 77.5946° E with both default limits:

| Radius | Starting cover | Final cells | Excess area |
| --- | ---: | ---: | ---: |
| 100 m | 418 at precision 9 | 144 | 15.3% |
| 1.5 km | 170 at precision 7 | 113 | 16.0% |
| 5 km | 738 at precision 7 | 106 | 19.7% |
| 10 km | 234 at precision 6 | 100 | 16.4% |

Twenty percent excess area would mean at most about 16.7% outside candidates only
under a uniform distribution of subscribers. Actual traffic depends on subscriber
density; the area budget cannot guarantee a recipient false-positive rate.

The app uses **precision-9 routing topics**, with ten ancestor subscriptions per
location/topic, even when the selected cover uses coarser cells. All participants must
agree on that routing precision. Existing app users see a **Retry sync** notice:
replacement subscriptions are added before legacy precision-6 topics are removed.
Until refreshed, legacy subscriptions do not receive precision-9 publications.
Topic management and publishing run in batches of at most 32 upstream operations.
Partial acknowledgements are persisted; publishing retries retain the event ID.
Old precision-6 pending publications are not automatically replayed.

The app and Worker still install the published `geontfy@0.1.0` geometry, routing, and
FCM utilities. They share the new implementation in `shared/coverage.js`, injecting
those published utilities. The library source also exports typed wrappers:

```ts
import { createBoundedGeontfy, coverBoundedCircle, circle } from 'geontfy';

const geo = createBoundedGeontfy({
  precision: 9,
  maxSpillRatio: 0.2,
  maxOvershootRatio: 0.25,
  maxCells: 512,
});
const subscription = geo.subscribe('roads', { lat: 12.9716, lon: 77.5946 });
const publication = geo.publish({
  id: 'roadworks-001',
  topicId: 'roads',
  position: { lat: 12.9716, lon: 77.5946 },
  radiusMeters: 1500,
  data: { title: 'Roadworks nearby' },
});
console.log(publication.coverage.spillRatio);
const cover = coverBoundedCircle(circle({ lat: 12.9716, lon: 77.5946 }, 1500));
```

These new exports are included in **geontfy 0.2.0**. The original `createGeontfy`
API remains unchanged; bounded covering is opt-in through the new exports.
The bounded wrapper currently uses the default `geontfy` namespace and publisher-region
mode. The lower-level cover function returns cells and area metrics without broker coupling.

The Layers menu independently controls the selected area, cover cells, nearby
precision-6 reference grid, and routing details. The map uses unfiltered OpenStreetMap
tiles; layer visibility does not change subscriptions or publishing.

## Publisher chooses the radius

```ts
import { createGeontfy, createReceiver } from 'geontfy';

const geo = createGeontfy({ precision: 6 });
const subscription = geo.subscribe('road-alerts', { lat: 12.9716, lon: 77.5946 });
const publication = geo.publish({
  id: 'road-closure-2026-001',
  topicId: 'road-alerts',
  position: { lat: 12.972, lon: 77.595 },
  radiusMeters: 1500,
  data: { title: 'Road closure', detailsUrl: 'https://example.org/alerts/001' },
});

const receiver = createReceiver();
const shouldDisplay = await receiver.accept(subscription, publication.event);
```

Subscribe the device to `subscription.topics`; send `publication.event` to each
`publication.topics` entry. Keep the receiver alive across incoming messages.
Call `accept` before displaying an alert. A successful call claims the event ID;
it is not an acknowledgement that your UI displayed it.

The default `publisher-region` mode subscribes a location to its precision-P
geohash and every ancestor, including a world cell. At P=6 that is seven topics
per logical topic ID. The publisher covers its radius with disjoint cells. A
covered location matches exactly one publication topic.

## Subscriber chooses the region

```ts
import { circle, createGeontfy } from 'geontfy';

const geo = createGeontfy({ mode: 'subscriber-region', precision: 6 });
const subscription = geo.subscribe(
  'road-alerts',
  circle({ lat: 12.9716, lon: 77.5946 }, 1500),
);
const publication = geo.publish({
  id: 'road-closure-2026-001',
  topicId: 'road-alerts',
  position: { lat: 12.972, lon: 77.595 },
  data: { title: 'Road closure' },
});
```

Here subscribers use the region's disjoint cover. Publishers send point events
to every ancestor. A covered point matches exactly one subscription topic.
Subscribers can also pass GeoJSON `Polygon` or `MultiPolygon` geometries,
including holes and disconnected components.

| Mode | Subscriber | Publisher | Topics on the point side |
| --- | --- | --- | --- |
| `publisher-region` | Position | Position plus radius in meters | P + 1 subscriptions |
| `subscriber-region` | Circle or polygon | Position, radius omitted or zero | P + 1 publications |

These are distinct protocols. Namespace, mode, precision and topic ID are part
of each physical topic. All participants must agree on them. Region-to-region
intersection is deliberately unsupported: simply fanning out two independently
compressed covers can miss matches or deliver duplicates. Passing a region to
the default subscriber or a positive event radius in the reverse mode throws.
Use separate channels when an application needs both directions.

## Covering and precision

Geohash interleaves longitude and latitude bits. It is a binary spatial
hierarchy; each full character adds five bits and has 32 children, rather than
four quadtree children. A length-6 cell is approximately 1.22 km east–west by
0.61 km north–south at the equator; east–west width decreases with latitude.

`coverRegion(region, options)` traverses this hierarchy, rejects exterior cells,
stops at contained cells, and retains intersecting boundary cells at precision
P. It recursively merges complete sets of 32 siblings. The result is prefix-free
and maximally compact for that retained P-level cell union. It is not a claim
of global minimum subscriptions: one world topic would minimize count by
broadcasting everything. Precision trades filtering traffic against topic count.

Circle/cell classification uses extrema of spherical distance over each cell,
not a sampled polygon approximation of a circle. Distances use a mean-radius
sphere (6,371,008.8 meters), not an ellipsoidal surveying model. Radius comparisons
have a one-micrometer numerical tolerance. Zero radius means the same normalized
position. Longitude 180 normalizes to -180; either pole has a canonical longitude.
Circles crossing the date line or enclosing poles are supported.

GeoJSON coordinates use `[longitude, latitude]`; position objects use
`{ lat, lon }`. Polygons use straight longitude/latitude segments as in GeoJSON,
not geodesic edges. Supply topologically valid polygons: structural validation
checks coordinates and closed, nondegenerate rings, but does not repair
self-intersections or invalid hole topology. Split date-line-crossing polygons
into a MultiPolygon before use, following [RFC 7946](https://www.rfc-editor.org/rfc/rfc7946.html).
Edges jumping more than 180 degrees are rejected. Polygon boundaries, including
hole edges, count as inside. Boundaries touching a pole include that geographic
pole regardless of its input longitude.

The empty geohash represents the world, encoded as `world` in broker topics.
This allows a whole-world radius to use one publication topic. Precision is an
integer from 1 to 12. Very high precision or complex boundaries may be expensive.

```ts
const geo = createGeontfy({
  namespace: 'myapp',
  precision: 6,
  maxCells: 2048,
  maxVisited: 100_000,
  maxTopics: 2000,
});
```

Budgets throw instead of returning incomplete covers. `maxVisited` counts
visited cells, `maxCells` limits the final compact cover, and `maxTopics` limits
each individual plan. Geometry accepts up to 100,000 coordinates; computational
cost also scales with vertex count. Reduce/simplify very detailed boundaries
upstream if necessary, taking responsibility for the changed boundary.

Topic IDs and namespaces accept 1–80 ASCII letters, digits, underscores or
hyphens. Data must be finite, acyclic JSON. Plans snapshot input data; treat the
returned plans as immutable. Give each logical event a stable, unique ID within
its namespace, mode and topic ID. Reuse that ID on retries, not on new events.

## FCM integration

```ts
import {
  createFcmTransport,
  dispatch,
  fromFcmData,
  reconcileSubscriptions,
} from 'geontfy';

const transport = createFcmTransport(message => messaging.send(message));
const result = await dispatch(publication, transport);

const updated = await reconcileSubscriptions(previousTopics, subscription, {
  async subscribe(topic) {
    const response = await messaging.subscribeToTopic([deviceToken], topic);
    if (response.failureCount) throw response.errors[0].error;
  },
  async unsubscribe(topic) {
    const response = await messaging.unsubscribeFromTopic([deviceToken], topic);
    if (response.failureCount) throw response.errors[0].error;
  },
});

const envelope = fromFcmData(incomingMessage.data);
const shouldDisplay = await receiver.accept(subscription, envelope);
```

`messaging` is your initialized Firebase Admin SDK instance, held on your server.
Client apps receive and filter the data; they do not receive server credentials.
The bridge only requires a `send` function, so Firebase is not a dependency.
It emits data-only messages: display alerts only after spatial filtering and
ID suppression. Automatic notification display would show edge-cell false
positives before filtering. Background execution restrictions still apply.
[FCM message types](https://firebase.google.com/docs/cloud-messaging/customize-messages/set-message-type)

FCM permits 2,000 topics per app instance across all interests, not per geontfy
plan. Account for the union of your subscriptions, other app topics, and temporary
old/new overlap during movement. Topic delivery favors throughput over latency;
topics are appropriate for public information, not access control. Physical topic
names reveal coarse location. [FCM topic limits](https://firebase.google.com/docs/cloud-messaging/topic-messaging)

The bridge enforces a conservative 2,048-byte UTF-8 serialized data budget and
FCM-safe topic names. Keep event payloads small; send an authenticated content
reference when needed. It does not add TTL, priority, collapse keys, platform
options or automatic retries. Wrap the send function to apply your delivery
policy. [FCM payload limits](https://firebase.google.com/docs/cloud-messaging/error-codes)

`dispatch` sends sequentially and returns `{ succeeded, failed }`. A success
means the transport accepted the send, not that devices received it. Retry only
failed topics with the original event ID:

```ts
await dispatch({
  ...publication,
  topics: result.failed.map(failure => failure.topic),
}, transport);
```

The generic `PublishTransport.publish(topic, event)` works with other exact-match
brokers. `SubscriptionTransport` has independent `subscribe`/`unsubscribe`
methods. Adapters must reject when the underlying operation fails, including SDK
responses that resolve with per-item failures.

`reconcileSubscriptions` adds new topics before removing old ones. If any addition
fails, it leaves all old topics subscribed. It returns the best-known `active`
topics and operation-specific failures so the app can persist state and retry.
A lost transport acknowledgement leaves actual broker state uncertain. It cannot
make movement atomic or share reference counts across independently managed
interests; reconcile the union for the whole device when interests overlap.

## Delivery guarantees

The one-match property applies to a single point/region pair, stable matching
configuration and a fully applied subscription plan. A point has one ancestor
at each depth; a prefix-free cover contains at most one of them. Conservative
covering ensures an in-region point has that match. Exact filtering then removes
boundary-cell candidates outside the requested region.

That spatial property is not exactly-once network delivery. FCM may delay or
discard messages, and does not guarantee ordering. Devices can be offline or
moving while subscriptions change. For alerts that must not be missed, persist
an event log and implement authenticated catch-up alongside push.
[FCM delivery behavior](https://firebase.google.com/docs/cloud-messaging/customize-messages/collapsible-message-types)

`createReceiver` filters before claiming an event ID. Its default in-memory store
suppresses repeated IDs for 24 hours, up to 10,000 entries, evicting the oldest
entry when full. Restart, eviction or expiry permits duplicates again. Share one
receiver across overlapping interests on a device to suppress duplicate display.
If each interest should process an event separately, give it its own receiver.

Inject `{ claim(key): boolean | Promise<boolean> }` via `dedupe` for persistence
or multi-process consumers. `claim` must atomically return true only for a new
key, with your own expiry policy. Claiming before display can lose a display if
the process crashes afterward; transactional inbox/processing semantics belong
in the application. Malformed envelopes throw; callers should catch and reject
them. Spatial matching is not authentication or authorization.

## OpenStreetMap boundaries

No OSM API or key is needed for coordinates, circles, distance or geohashes.
OSM provides geographic data, not a proximity pub/sub service. Bring an existing
GeoJSON boundary, inject a custom `BoundaryProvider`, or use the optional
Nominatim-compatible lookup adapter:

```ts
import { createGeontfy, createNominatimProvider } from 'geontfy';

const geo = createGeontfy({
  mode: 'subscriber-region',
  boundaryProvider: createNominatimProvider({
    endpoint: 'https://your-nominatim-provider.example/',
    userAgent: 'myapp/1.0 (contact@example.com)',
    headers: { Authorization: `Bearer ${providerApiKey}` },
  }),
});

const boundary = await geo.lookupBoundary('R12345');
const subscription = geo.subscribe('local-alerts', boundary);
```

The relation ID above is illustrative. Choose a real OSM way (`W…`) or relation
(`R…`) representing the desired administrative/neighbourhood boundary. Tags such
as `boundary=administrative` and `place=neighbourhood` do not guarantee a polygon;
a place may be a node. The adapter rejects non-polygon or missing results rather
than inventing a boundary. It looks up known IDs, not arbitrary place searches.
[Nominatim lookup API](https://nominatim.org/release-docs/latest/api/Lookup/)

Configure the endpoint and any provider-specific headers at initialization.
Providers differ in authentication requirements. The adapter serializes requests,
coalesces concurrent identical lookups, uses a bounded 24-hour in-memory cache,
and times out after 10 seconds. You can configure `fetch`, `minIntervalMs`,
`timeoutMs`, `cacheTtlMs`, and `maxCacheEntries`. Cache entries are copied on return.
There is no automatic retry or cross-process rate limiter.

No public service is selected by default. If you deliberately choose
`https://nominatim.openstreetmap.org/`, you must comply with its
[usage policy](https://operations.osmfoundation.org/policies/nominatim/): at most
one request per second across the entire application, identifying requests,
caching, attribution, and no systematic/bulk boundary harvesting. The adapter's
per-instance limiter is insufficient across multiple instances. The public
service restricts generic geocoding platforms and large-scale usage; use your
own instance or a suitable provider. The public endpoint rejects configured
intervals below one second. Browser integrations may require a server proxy for
headers and centralized limits. Display OpenStreetMap contributor attribution
and comply with the applicable ODbL terms when using OSM-derived data.

## Development

```sh
npm ci --ignore-scripts --registry=https://registry.npmjs.org
npm run build
npm run check
npm test
npm pack --dry-run
```

Tests exercise both routing directions, deterministic randomized coverage,
prefix splits, date-line and polar circles, polygon holes and disconnected
regions, false positives, deduplication, partial transport failures, mocked OSM
lookups, FCM serialization, and packaged ESM/CommonJS entry points.
No live FCM or OSM calls are made by the tests.

The existing publish workflow uses npm trusted publishing and requires npm-side
configuration after the first manual publication. Version 0.2.0 adds the bounded-cover APIs. All publish commands should explicitly target
`https://registry.npmjs.org`; `publishConfig.registry` also selects that registry.
