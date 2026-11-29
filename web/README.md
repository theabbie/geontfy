# geontfy web

Live app: https://geontfy.web.app

Messaging backend: https://geontfy.abbie.workers.dev

The app installs `geontfy@0.1.0` from public npm. It uses Leaflet with OpenStreetMap tiles. A user pins a location, chooses an interest and optionally adds `general`. Both are ordinary topic IDs in the library's precision-9 publisher-region protocol, with ten ancestor subscriptions per location/topic. Exact physical topics are shown in the map's hierarchy panel.

Subscribe obtains browser notification permission, registers the service worker with the project's public VAPID key, signs in anonymously to Firebase, and calls the Worker with the browser's FCM token. Only acknowledged topics are marked active. Saved subscriptions, partial results, and recent matching events stay in IndexedDB on this browser. Unsubscribe and retry are available. Foreground and background messages are filtered through the published library and deduplicated in IndexedDB before display. Delivery is not guaranteed, and Web Push background delivery remains subject to browser/OS rules. Native browser notification permission must be granted by the person using the app.

Publisher mode previews a radius cover and sends real data-only FCM messages through the authenticated Worker. Radius is limited to 100 m–10 km and 512 cover topics, sent in batches of 32. The server recomputes the cover and validates every requested topic. Partial failures retain the event ID and remaining topics in session storage, including after reload; retry the unchanged message to avoid duplicate display. FCM acceptance is reported separately from device delivery. Anonymous Firebase users can publish to public topics; these are not private groups.

## Commands

```sh
npm ci --registry=https://registry.npmjs.org
npm run dev
npm test
npm run build
firebase deploy --only hosting --project codrcrew
```

Run these from `web/`. Local preview can explore the map and publisher UI, but subscription requests from localhost are intentionally rejected by production CORS. Test real subscriptions on the deployed site.

`public/app-config.json` holds the backend URL, public VAPID key and tile URL. `src/firebase-config.json` holds the public Firebase SDK configuration retrieved via Firebase CLI. Neither contains a server secret. The service worker is bundled to `/firebase-messaging-sw.js`. Firebase Hosting deploys only the existing `geontfy` site in `codrcrew`.

The Firebase account has anonymous sign-in enabled, along with the FCM, FCM Registration, and Firebase Installations APIs. No Firebase billing upgrade was made. Map attribution is visible and tile requests use normal browser caching and referrer headers.

Do not put the Firebase Admin JSON or a private VAPID key into this directory. The interface uses system sans-serif and monospace fonts, square controls, muted colors, and a compact utility layout.

Validation completed: eight frontend tests, twelve Worker tests, production build, zero reported npm audit vulnerabilities, desktop/mobile layout checks, and a real browser FCM subscribe/unsubscribe cycle covering fourteen physical topics including `general`. Real publishing was also verified: FCM accepted 113 bounded-cover topic sends and the subscribed browser displayed one matching event. Temporary test subscriptions were removed.

## Bounded cover and migration

The app shares `../shared/coverage.js` with the Worker, using geometry from published
`geontfy@0.1.0`. Covers permit at most 20% excess area and fit within 125% of the
requested radius. Precision adapts from 6 through 9; all routing topics use p9.
See the root README for formulas, tradeoffs, examples, and the library API introduced in 0.2.0.
Existing users must use Retry sync to migrate p6 subscriptions to ten p9 ancestors.
New topics are added before old ones are removed, in batches of 32 operations.
Acknowledged state is saved after every batch. Old pending publications are isolated
by the new session-storage key and are not replayed automatically.

The logo has no CSS border. Layers controls area, cover cells, the reference grid,
and routing details; preferences persist locally. OpenStreetMap tiles are unfiltered.

## Publisher checkbox

The reCAPTCHA script loads only in publisher mode. A checkbox appears immediately
above Publish; the normal horizontal widget fits the wider sidebar, with reduced side padding on narrow phones. If Publish is pressed before
verification completes, the app freezes the prepared input, waits for the challenge,
and sends automatically when solved. Cancel pending publish stops the wait.
Network errors and expiration are shown inline. A verified user still needs to press
Publish; merely solving the checkbox does not send an update.

The app exchanges the response for an event-specific server grant, then uses that
grant for the existing 32-topic batches. Verification tokens and grants remain in
memory and are never saved with pending publications. A later retry requires fresh
verification, while preserving the event ID for recipient deduplication.
