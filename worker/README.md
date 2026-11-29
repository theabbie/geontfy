# geontfy messaging Worker

Endpoint: https://geontfy.abbie.workers.dev

This Worker manages FCM topic subscriptions and publishing. It uses the published `geontfy@0.1.0` package to generate topics, verifies Firebase ID tokens with Google's public signing keys, and uses a dedicated Google service account to call the FCM Topic Subscription API. It does not store registration tokens or log requests.

Allowed browser origins are exactly:

- https://geontfy.web.app
- https://theabbie.github.io

`POST /subscriptions` accepts a bearer Firebase ID token, a browser FCM token, up to 32 desired `{ topicId, position }` subscriptions, and up to 544 previously acknowledged topics (including overlap during migration). It adds desired topics not already acknowledged, then removes obsolete topics only after successful additions. Each request performs at most 32 upstream operations; `pending: true` means the client should continue using the returned active topics. HTTP 207 indicates partial success; clients must persist `activeTopics` and offer retry. The endpoint validates its topic namespace and bounds request size. Cloudflare rate limiting is configured for 30 requests per minute per IP and per Firebase UID. CORS is not authentication; Firebase JWT verification is required independently. Possession of the FCM token is assumed to identify the caller's device, so it must be handled as a private capability.

`GET /health` reports readiness without secrets. Publishing readiness is included.

`POST /publish` accepts an authenticated request with a UUID `id`, `topicId`, `position`, `radiusMeters` (100–10,000), `data` containing a title (1–100 characters) and body (up to 300), and up to 32 `topics` from the event cover. The server recomputes and bounds the cover to 512 topics, scopes event IDs to the Firebase UID, and sends data-only FCM messages with a one-hour TTL. HTTP 207 reports partial results; retry only failed/unacknowledged topics with the same ID and payload. The browser filters exact distance and deduplicates before display. Success means FCM accepted the message, not guaranteed delivery. Anonymous authenticated users may publish public information.

## Deployment

```sh
npm ci --registry=https://registry.npmjs.org
npm test
wrangler deploy
```

Run from `worker/`. The Worker is named `geontfy` in account `e740966782f2431c7fa74738e754d871`.

Encrypted Worker secrets:

- `FIREBASE_CLIENT_EMAIL`
- `FIREBASE_PRIVATE_KEY`

Public environment variables:

- `FIREBASE_PROJECT_ID=codrcrew`
- `ALLOWED_ORIGINS=https://geontfy.web.app,https://theabbie.github.io`

The dedicated service account is `geontfy-topics@codrcrew.iam.gserviceaccount.com`. Its project custom role, `projects/codrcrew/roles/geontfyTopics`, grants `cloudmessaging.topicSubscriptions.create`, `delete`, `get`, and `list`, plus `cloudmessaging.messages.create` for publishing. The broader user-provided Firebase Admin credential was not uploaded.

Rotate the key through Google IAM and update the Worker secret using `wrangler secret put FIREBASE_PRIVATE_KEY`. Never commit credentials or print them to logs. `.dev.vars` and local secrets files are ignored. The deploy uses Cloudflare Workers, with no Firebase Functions deployment or Firebase billing upgrade.

## Bounded publisher-region cover

`shared/coverage.js` is used by both the frontend and Worker with published geontfy
geometry. The server independently recomputes a cover with at most 20% excess spherical
area and no cell extending beyond 1.25 times the radius. It adaptively refines through
precision 9, then greedily merges valid ancestors, up to 512 final topics. Infeasible
budgets fail without sending. All new topics use p9 and ten ancestors per subscription.
Legacy p6 topics are accepted only as previous state for safe removal during migration.
The 544-topic previous-state bound permits 320 new plus 224 legacy topics.
