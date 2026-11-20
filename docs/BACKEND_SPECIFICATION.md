# MotorGuard — Backend Specification

**Version:** 1.0.0  
**Stack:** Node.js ≥ 22.5, TypeScript 5, Express 4, Socket.IO 4, Zod 3, `node:sqlite`, `jsonwebtoken`

---

## 1. Technology and Structure

| Concern | Decision | Rationale |
|---|---|---|
| Runtime | Node.js ≥ 22.5 | Needed for stable built-in `node:sqlite` |
| Language | TypeScript, CommonJS build via `tsc` | No bundler, simple production start |
| HTTP | Express 4 | Mature middleware ecosystem, predictable error handling |
| Realtime | Socket.IO 4 | Auth handshake, reconnection, rooms out of the box |
| Validation | Zod | Schema reuse for body, query and settings |
| Database | SQLite via `node:sqlite` (`DatabaseSync`) | Single file, WAL, zero native build |
| Migrations | Versioned `.sql` files + `schema_migrations` ledger | Auditable, deterministic |
| Auth | JWT (HS256) for users; hashed per-device secret for devices | Simple and appropriate for a bench deployment |
| Hashing | `node:crypto` scrypt (users), SHA-256 + pepper (device secrets) | No native dependency |
| Telegram | `fetch` to Bot API | No extra dependency; easy to stub in tests |

```
backend/
  src/
    config/env.ts            validated environment, defaults, feature flags
    database/
      index.ts               connection, pragmas, migration runner, helpers
      migrations/001_init.sql
      migrate.ts
    models/types.ts          domain + DTO types
    validation/schemas.ts    Zod schemas for every endpoint
    middleware/
      auth.ts                requireAuth, requireRole
      device-auth.ts         resolveDevice + verify secret
      rate-limit.ts          apiLimiter, loginLimiter, telemetryLimiter
      error-handler.ts       ApiError, notFound, errorMiddleware
      request-log.ts         request id + access logging
    services/
      evaluation.service.ts  pure condition state machine
      device.service.ts      CRUD, secret generation/rotation, status
      telemetry.service.ts   history, stats, ingest transaction
      event.service.ts       lifecycle, queries, acknowledgement
      settings.service.ts    typed settings, validation, defaults
      dashboard.service.ts   aggregated summary
      health.service.ts      diagnostics
      simulation.service.ts  scenario engine
      monitor.service.ts     offline sweep, retention, retry tick
      export.service.ts      CSV serialization
    telegram/
      client.ts              Bot API transport (fetch, timeout)
      templates.ts           message formatting
      notification.service.ts cooldown, dedup, dispatch, retry
    sockets/index.ts         gateway, typed emitters
    controllers/*            request handlers
    routes/*                 routers
    utils/                   logger, crypto, time, errors, asyncHandler
    app.ts                   express app factory (no listen)
    server.ts                bootstrap: db, auth seed, socket, loops, listen
  scripts/reset-db.ts
  tests/*.test.ts
```

`app.ts` exports `createApp()` and accepts no I/O beyond the DB module so Supertest can exercise the real stack.

## 2. API Architecture

- Base path `/api`. JSON only (`express.json({ limit: '64kb' })`).
- Versioning is intentionally pathless at v1; breaking changes would introduce `/api/v2`.
- Every response is JSON except CSV exports and `204` responses.
- Success envelope: either a resource object (`{ device }`) or a list envelope (`{ items, total, limit, offset }`).
- Error envelope (always):
  ```json
  { "error": { "code": "VALIDATION_ERROR", "message": "Invalid telemetry payload", "details": [], "requestId": "..." } }
  ```
- HTTP semantics: `200` read/update, `201` create, `204` delete/logout, `400` malformed, `401`
  unauthenticated, `403` forbidden role/device, `404` missing, `409` conflict, `422` semantic validation,
  `429` rate limited, `500` internal, `503` dependency unavailable.
- Pagination: `limit` default 50 (max 500), `offset` default 0 for events/logs; telemetry history uses
  `limit` default 500 (max 5000) ordered ascending for charting.
- Timestamps are ISO-8601 UTC strings (`2026-11-18T10:34:00.000Z`) everywhere.

Endpoint catalogue (full schemas in `API_REFERENCE.md`):

| Area | Endpoints |
|---|---|
| Auth | `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout` |
| Health | `GET /api/health`, `GET /api/health/details` |
| Dashboard | `GET /api/dashboard/summary` |
| Telemetry | `GET /api/telemetry/latest`, `GET /api/telemetry/history`, `GET /api/telemetry/stats` |
| Devices | `GET/POST /api/devices`, `GET/PUT/DELETE /api/devices/:id`, `POST /api/devices/:id/rotate-secret`, `POST /api/devices/:id/test-telemetry`, `GET /api/devices/:id/diagnostics` |
| Device ingest | `POST /api/devices/:id/telemetry`, `POST /api/devices/:id/heartbeat` |
| Events | `GET /api/events`, `POST /api/events/:id/acknowledge` |
| Telegram | `GET /api/telegram/status`, `GET /api/telegram/logs`, `POST /api/telegram/test`, `POST /api/telegram/retry/:id`, `POST /api/telegram/verify` |
| Settings | `GET /api/settings`, `PUT /api/settings` |
| Simulation | `GET /api/simulation/status`, `POST /api/simulation/start`, `POST /api/simulation/stop`, `POST /api/simulation/scenario`, `POST /api/simulation/disconnect`, `POST /api/simulation/reconnect`, `POST /api/simulation/step` |
| Export | `GET /api/export/telemetry.csv`, `GET /api/export/events.csv` |

`:id` for device routes accepts the internal UUID **or** the `device_identifier` (e.g.
`MOTORGUARD-ESP32-001`), so firmware configuration stays stable across database rebuilds.

## 3. Authentication and Authorization

**Users.** `POST /api/auth/login` verifies a scrypt hash, then issues a JWT containing
`{ sub, username, role }` with `JWT_EXPIRES_IN` (default 12 h). Clients send `Authorization: Bearer <token>`.
Roles: `ADMIN` and `OPERATOR`.

| Capability | OPERATOR | ADMIN |
|---|---|---|
| Read dashboard/analytics/logs/events/telemetry/settings/health | ✅ | ✅ |
| Acknowledge events, retry/test Telegram | ✅ | ✅ |
| Send test telemetry, view diagnostics, edit device metadata | ✅ | ✅ |
| Create/delete devices, rotate secrets | ❌ | ✅ |
| Change system settings | ❌ | ✅ |
| Start/stop simulation | ✅ | ✅ |

**Devices.** Telemetry/heartbeat requests require `X-Device-Secret`. The secret is generated with
`randomBytes(24).toString('base64url')`, returned exactly once, and stored as
`SHA-256(secret + DEVICE_SECRET_PEPPER)` (pepper derived from `JWT_SECRET`). Comparisons use
`timingSafeEqual`. A device may only write to its own path identifier.

Authenticated operators may also post test telemetry and subscribe to sockets. Sockets authenticate with
`auth.token` at handshake; failures are rejected with `connect_error: UNAUTHORIZED`.

**Bootstrap.** On start, if `users` is empty, an admin is created from `ADMIN_USERNAME` / `ADMIN_PASSWORD`
(defaults documented, change required for real use) and the fact is logged. Passwords are never logged.

## 4. Data Validation

All input is validated before it reaches a service:

| Input | Schema highlights |
|---|---|
| Login | `username` 3–64 chars, `password` 8–128 |
| Telemetry | `vibrationValue` finite ≥ 0 ≤ 1 000 000; `rawAdc` integer 0–65535 optional; `warningThreshold`/`faultThreshold` finite ≥ 0 optional; `warningState`/`faultState` boolean optional; `motorStatus` enum `RUNNING/STOPPED/UNKNOWN` optional; `timestamp` ISO optional; `firmwareVersion` ≤ 32 chars; `wifiRssi` −120…0; `deviceId` must match path if supplied; `.strict()` |
| Device create | `deviceName` 1–80, `deviceIdentifier` `^[A-Za-z0-9._-]{3,64}$`, `motorName` ≤ 80, `firmwareVersion` ≤ 32 |
| Device update | same fields optional + `status`? No: status is derived from telemetry |
| Events query | `status` `ACTIVE/ACKNOWLEDGED/RESOLVED`, `severity` `WARNING/CRITICAL/INFO`, ISO dates, `limit ≤ 500` |
| Settings update | numeric thresholds with ordering refine; intervals bounded; booleans; retention 1–365 |
| Simulation | `mode` enum, `value` finite optional for single step |
| IDs | numeric event/log ids must be positive integers |

Semantic rules enforced server-side (not only in the browser):

1. `recoveryThreshold < warningThreshold < faultThreshold`; all > 0.
2. `offlineTimeoutSeconds` 15–3600; `telemetryIntervalMs` 500–60 000; `telegramCooldownSeconds` 0–3600.
3. Identifiers unique (409 `CONFLICT`), device names free-form.
4. Event acknowledgement only transitions `ACTIVE → ACKNOWLEDGED` (idempotent for already
   ACKNOWLEDGED; `409` when RESOLVED).
5. A screenshot of validation failures is never returned as HTML; always the error envelope.

## 5. Error Handling

- `ApiError` carries status, code, message, optional details.
- `asyncHandler` wraps controllers so rejected promises reach the error middleware.
- `ZodError` → `400 VALIDATION_ERROR` with `details: [{ path, message }]`.
- SQLite unique constraint → `409 CONFLICT`; busy/locked → `503 DATABASE_BUSY`.
- Unknown routes → `404 NOT_FOUND`; unknown errors → `500 INTERNAL_ERROR` with a `requestId`, logged with stack
  server-side only.
- Every 5xx and every device auth failure is written to `system_logs` (level `error`/`warn`).
- Side-effect isolation: notification dispatch is `void`-ed from the telemetry path and catches internally, so a
  Telegram outage cannot produce a 500 for the device.

## 6. Telemetry Processing

```
validate → resolve device → verify secret → transaction {
  insert reading (source HARDWARE unless internal simulation call)
  update device last_seen/status/firmware/RSSI
} → evaluate(previousCondition, reading, thresholds, hysteresis)
  → transition handling (events) → broadcast → notification intents → respond
```

**Evaluation rules (pure function).**

| Input | Result |
|---|---|
| `faultState === true` OR `value ≥ faultThreshold` | `CRITICAL` |
| `warningState === true` OR `value ≥ warningThreshold` | `WARNING` |
| `value ≤ recoveryThreshold` | `NORMAL` |
| `recoveryThreshold < value < warningThreshold` and previous ∈ {WARNING, CRITICAL} | previous (hysteresis hold) |
| `recoveryThreshold < value < warningThreshold` and previous ∈ {NORMAL, UNKNOWN} | `NORMAL` |
| no data / no valid numeric value | `UNKNOWN` |

Priority: `CRITICAL` > `WARNING` > `NORMAL`. The evaluated condition is stored on the reading
(`condition` column) so history is self-describing.

**Events.**

| Transition | Action |
|---|---|
| → WARNING (from NORMAL/UNKNOWN) | Create `WARNING` event (`severity=WARNING`, `threshold_value=warningThreshold`), notify |
| → CRITICAL | Create `CRITICAL` event, resolve an open WARNING event, notify critical |
| CRITICAL → WARNING | Resolve CRITICAL, create WARNING, notify recovery-to-warning |
| → NORMAL from WARNING/CRITICAL | Resolve all active motor events, notify recovery |
| unchanged | Update the active event's `vibration_value`; never create a duplicate |
| device OFFLINE | `DEVICE_OFFLINE` event (`severity=INFO`), motor events left ACTIVE |

Resolution sets `status=RESOLVED` and `resolved_at`. Acknowledgement does not resolve. An offline device never
auto-resolves a fault: silence is not evidence of health.

**Retention.** A monitor tick deletes `vibration_readings` older than `retentionDays`; events and Telegram logs
are retained for audit. Batched delete (`LIMIT 5000` per tick) avoids long write locks.

## 7. Real-Time Communication

Socket.IO is attached to the same HTTP server (`path: /socket.io`). Handshake middleware verifies the JWT and
stores `{ userId, role }` on the socket. On connection the socket joins room `ops`; `disconnect` updates the
connected-client gauge. CORS for sockets mirrors `CORS_ORIGINS`.

Server-side emitter helpers:

```ts
emitTelemetry(reading)            // telemetry:new
emitStateChange(deviceId, prev, next)
emitEvent(event)                  // event:new | event:updated
emitDeviceStatus(device, status)
emitTelegramLog(log)
emitSimulation(status)
```

Emissions never throw into callers: the gateway is guarded and logs failures. Payloads contain only data the
user is already authorized to read (no secrets, no tokens).

## 8. Logging

- Structured console lines: `ts level msg {json context}`; no colors in production.
- Request log middleware assigns `requestId` (`crypto.randomUUID`), logs method, path, status, duration and
  truncated IP (last octet masked in production).
- `system_logs` table stores warnings/errors for the Health page (max 200 rows returned, 30-day retention).
- Secrets, authorization headers and full payloads are never logged.

## 9. Background Processing

A single in-process monitor loop runs every 10 s (`setInterval`, `unref`-ed so tests exit cleanly):

1. **Offline sweep** — devices with `status='ONLINE'` and `last_seen` older than
   `offlineTimeoutSeconds` → mark `OFFLINE`, raise `DEVICE_OFFLINE`, notify if policy allows.
2. **Retention** — delete expired readings in batches.
3. **Notification retry** — failed deliveries with `attempts < 3` and age > 60 s are retried with backoff
   (30 s × attempts) and logged.
4. **Health tick** — emit socket gauge to `ops`.

The simulation engine runs on its own interval (`simulationIntervalMs`, default 2 s) and is stopped explicitly;
it does not run in `NODE_ENV=test` unless a test starts it.

All loops are idempotent and safe if a tick overlaps (SQLite serialization + monotonic state checks).

## 10. Telegram Service Integration

| Aspect | Behaviour |
|---|---|
| Configuration | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_ENABLED` (env) |
| Runtime toggle | `telegramEnabled` setting, ANDed with env availability |
| Transport | `POST {TELEGRAM_API_BASE}/bot{token}/sendMessage`, 8 s AbortController timeout, `parse_mode=HTML` avoided in favour of plain text (no injection/escaping failures) |
| Cooldown | Per `(device, notification_type)`, default 300 s, enforced by querying the last `SENT` log |
| Dedup | Never sends for the same active event twice; unchanged conditions produce no notification |
| Simulated data | Blocked unless `telegramNotifySimulated=true` (default false) |
| Logging | `telegram_logs` row per attempt intent, including `SKIPPED` with reason |
| Retry | Failed rows retried up to 3 attempts; manual retry endpoint available |
| Failure isolation | All errors caught; telemetry still returns 200 |
| Secret exposure | Token never in responses/logs; `chatId` masked (`***1234`) in status DTO |

Message templates are defined in `telegram/templates.ts` and include motor name, device identifier, vibration
value, threshold, status and timestamp, matching the formats in `TELEGRAM_INTEGRATION.md`.

## 11. Simulation Integration

The simulation service owns a dedicated device row (`MOTORGUARD-SIM-001`, `source='SIMULATED'`). It generates
readings through the **same** ingest function with `source: 'SIMULATED'`. Scenarios adjust a target amplitude
and noise: NORMAL (below recovery), RAMP_UP (linear to warning), WARNING (between thresholds), CRITICAL (above
fault), SPIKE (short high burst then settle), RECOVERY (decay to normal), DISCONNECT (stop emitting + mark
offline), RECONNECT (resume). Scenario state is in memory; `GET /api/simulation/status` reports it.

## 12. Configuration Reference

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `4000` | HTTP + Socket.IO |
| `NODE_ENV` | `development` | `test` disables loops |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated |
| `DATABASE_PATH` | `./data/motorguard.db` | Resolved against `backend/` |
| `JWT_SECRET` | dev value | Must be replaced |
| `JWT_EXPIRES_IN` | `12h` | `jsonwebtoken` duration |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | `admin` / `Admin` | Used only on empty DB |
| `SEED_DEMO_DEVICE` | `true` | Creates demo hardware device row |
| `SEED_DEVICE_SECRET` | `motorguard-demo-device-secret` | Secret for demo row |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` / `TELEGRAM_ENABLED` | empty / empty / `false` | Backend only |
| `DEFAULT_*` thresholds | `1800/2800/1700`, `60 s`, `30 d` | Seed values for settings |
