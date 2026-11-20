# MotorGuard — API Reference

**Base URL:** `http://localhost:4000/api`  
**Content type:** `application/json` (except CSV exports)  
**Auth:** `Authorization: Bearer <JWT>` for operator endpoints; `X-Device-Secret: <secret>` for device ingest.  
**Timestamps:** ISO-8601 UTC strings.

---

## 0. Conventions

### Error envelope

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid telemetry payload",
    "details": [{ "path": "vibrationValue", "message": "Expected number, received string" }],
    "requestId": "5f1c1f0e-6b28-4a3f-9d0e-3f0f2f0a9d11"
  }
}
```

| Code | HTTP | Meaning |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Malformed JSON / schema mismatch |
| `UNAUTHORIZED` | 401 | Missing/invalid token or device secret |
| `FORBIDDEN` | 403 | Role insufficient or device mismatch |
| `NOT_FOUND` | 404 | Resource does not exist |
| `CONFLICT` | 409 | Duplicate identifier / invalid state transition |
| `INVALID_SETTINGS` | 422 | Semantic configuration violation |
| `TELEGRAM_NOT_CONFIGURED` | 422 | Token/chat id missing |
| `RATE_LIMITED` | 429 | Too many requests |
| `DATABASE_BUSY` | 503 | SQLite lock contention |
| `INTERNAL_ERROR` | 500 | Unhandled error |

### Authentication

```http
POST /api/auth/login
Content-Type: application/json

{ "username": "admin", "password": "Admin" }
```

```json
200 OK
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "user": { "id": "c1f0...", "username": "admin", "role": "ADMIN" }
}
```

Send `Authorization: Bearer <token>` on every subsequent request. Default lifetime 12 h.

Roles: `OPERATOR` (read, acknowledge, test telemetry, simulation, Telegram test/retry) and `ADMIN` (all
operator rights plus device create/delete/secret rotation and settings writes).

---

## 1. Auth

### `GET /api/auth/me` — current user

Auth: JWT.

```json
200 OK
{ "user": { "id": "c1f0...", "username": "admin", "role": "ADMIN", "createdAt": "..." } }
```

`401 UNAUTHORIZED` if the token is invalid/expired.

### `POST /api/auth/logout` — invalidate client session

Auth: JWT. JWTs are stateless; this endpoint exists for audit/contract completeness and returns `204`. The
client removes its token. Operational recommendation: rotate `JWT_SECRET` to invalidate all sessions.

---

## 2. Health

### `GET /api/health` — public liveness/readiness

No auth.

```json
200 OK
{
  "status": "ok",
  "timestamp": "2026-11-18T10:34:00.000Z",
  "uptimeSeconds": 3821,
  "version": "1.0.0",
  "database": { "status": "ok" },
  "socket": { "connectedClients": 2 },
  "devices": { "total": 2, "online": 1, "offline": 1 },
  "telegram": { "enabled": true, "configured": true },
  "simulation": { "running": false, "mode": "NORMAL" }
}
```

`status` becomes `degraded` when the database probe fails or no device is online. The endpoint never throws;
it reports.

### `GET /api/health/details` — diagnostics

Auth: JWT.

```json
200 OK
{
  "services": [
    { "name": "API", "status": "ok", "detail": "Responding" },
    { "name": "Database", "status": "ok", "detail": "WAL, 2 ms probe" },
    { "name": "Telegram", "status": "warn", "detail": "Configured, last delivery failed" },
    { "name": "Socket.IO", "status": "ok", "detail": "2 clients connected" }
  ],
  "recentErrors": [
    { "id": 44, "level": "error", "message": "Telegram send failed", "context": "{\"status\":401}", "createdAt": "..." }
  ],
  "deviceComms": [
    { "id": 43, "level": "warn", "message": "Device authentication failed", "context": "{\"identifier\":\"MOTORGUARD-ESP32-001\"}", "createdAt": "..." }
  ],
  "counts": { "readingsLast24h": 42110, "eventsLast24h": 6, "failedDeliveries": 1 }
}
```

---

## 3. Dashboard

### `GET /api/dashboard/summary`

Auth: JWT. Query: `deviceId?` (internal id or identifier). Without it, the backend selects the simulation
device if simulation is running, otherwise the most recently seen device.

```json
200 OK
{
  "generatedAt": "2026-11-18T10:35:00.000Z",
  "system": { "api": "online", "database": "online", "mode": "SIMULATION", "socketClients": 2 },
  "device": {
    "id": "9f0d...", "deviceName": "Simulation Bench Motor",
    "deviceIdentifier": "MOTORGUARD-SIM-001", "status": "ONLINE",
    "firmwareVersion": "sim-1.0.0", "lastSeen": "2026-11-18T10:34:58.000Z",
    "wifiRssi": null, "motorName": "Main Test Motor", "source": "SIMULATED",
    "createdAt": "...", "updatedAt": "...", "secretConfigured": true
  },
  "condition": "WARNING",
  "latestReading": {
    "id": 1043, "deviceId": "9f0d...", "deviceIdentifier": "MOTORGUARD-SIM-001",
    "rawAdc": 1950, "vibrationValue": 1950, "warningThreshold": 1800,
    "faultThreshold": 2800, "warningState": true, "faultState": false,
    "motorStatus": "RUNNING", "condition": "WARNING", "source": "SIMULATED",
    "timestamp": "2026-11-18T10:34:58.000Z"
  },
  "thresholds": { "warning": 1800, "fault": 2800, "recovery": 1700 },
  "counters": {
    "readings": 1043, "warningEvents": 4, "criticalEvents": 1,
    "activeEvents": 1, "telegramSent": 3, "telegramFailed": 0
  },
  "devices": { "total": 2, "online": 1, "offline": 1 },
  "telegram": {
    "enabled": true, "configured": true,
    "lastDelivery": { "status": "SENT", "sentAt": "2026-11-18T10:30:12.000Z", "type": "WARNING" }
  },
  "simulation": { "running": true, "mode": "WARNING" },
  "recentEvents": [ /* EventDTO[] max 8 */ ],
  "recentTelegramLogs": [ /* TelegramLogDTO[] max 6 */ ],
  "offlineTimeoutSeconds": 60,
  "dataFreshnessSeconds": 2,
  "source": "SIMULATED"
}
```

`condition` is one of `NORMAL`, `WARNING`, `CRITICAL`, `OFFLINE`, `UNKNOWN`. `OFFLINE` overrides a stale motor
condition for display; counters and active events remain intact.

---

## 4. Telemetry

### `GET /api/telemetry/latest`

Auth: JWT. Query: `deviceId?`.

```json
200 OK
{ "reading": { /* ReadingDTO */ } }
```

`200 { "reading": null }` when the device has no readings. `404 NOT_FOUND` for an unknown `deviceId`.

### `GET /api/telemetry/history`

Auth: JWT. Query:

| Param | Type | Default | Notes |
|---|---|---|---|
| `deviceId` | string | all devices | id or identifier |
| `from` | ISO | now − 15 min | |
| `to` | ISO | now | must be > from |
| `limit` | int | 500 | max 5 000 |
| `source` | `HARDWARE`\|`SIMULATED` | all | provenance filter |

```json
200 OK
{
  "items": [ /* ReadingDTO[], ascending by timestamp */ ],
  "count": 500,
  "from": "2026-11-18T10:20:00.000Z",
  "to": "2026-11-18T10:35:00.000Z",
  "limit": 500
}
```

If more than `limit` rows exist, the backend returns the **most recent** `limit` rows in ascending order so
charts remain current. `400 VALIDATION_ERROR` for inverted ranges.

### `GET /api/telemetry/stats`

Auth: JWT. Query: `deviceId?`, `from`, `to`, `source?`.

```json
200 OK
{
  "count": 4210,
  "average": 1683.42,
  "min": 902,
  "max": 3050,
  "peak": 3050,
  "warningCount": 212,
  "criticalCount": 41,
  "from": "2026-11-18T09:35:00.000Z",
  "to": "2026-11-18T10:35:00.000Z"
}
```

Empty range returns `count: 0` and `null` for average/min/max/peak. `warningCount`/`criticalCount` count
readings whose evaluated `condition` matches.

---

## 5. Devices

Device identifier rules: 3–64 characters, `^[A-Za-z0-9._-]+$`, unique.

### `GET /api/devices`

Auth: JWT.

```json
200 OK
{ "items": [ /* DeviceDTO[] ordered by createdAt DESC */ ], "total": 2 }
```

`DeviceDTO`:

```json
{
  "id": "9f0d...",
  "deviceName": "Bench Motor A",
  "deviceIdentifier": "MOTORGUARD-ESP32-001",
  "status": "ONLINE",
  "firmwareVersion": "1.0.0",
  "lastSeen": "2026-11-18T10:34:58.000Z",
  "wifiRssi": -58,
  "motorName": "Main Test Motor",
  "source": "HARDWARE",
  "secretConfigured": true,
  "createdAt": "2026-11-10T08:00:00.000Z",
  "updatedAt": "2026-11-18T10:34:58.000Z"
}
```

No secret or hash is ever included.

### `POST /api/devices` — register

Auth: JWT, `ADMIN`.

```json
{
  "deviceName": "Bench Motor A",
  "deviceIdentifier": "MOTORGUARD-ESP32-002",
  "motorName": "Main Test Motor",
  "firmwareVersion": "1.0.0"
}
```

```json
201 Created
{
  "device": { /* DeviceDTO, status OFFLINE */ },
  "deviceSecret": "A9f3...base64url",
  "warning": "Store this secret now. It cannot be retrieved again."
}
```

`deviceSecret` appears only in this response and in the rotate-secret response. `409 CONFLICT` for a duplicate
identifier; `400` for invalid fields.

### `GET /api/devices/:id`

Auth: JWT. Returns `{ "device": DeviceDTO }` plus `"lastReading": ReadingDTO|null`.
`404` when unknown.

### `PUT /api/devices/:id` — edit metadata

Auth: JWT (OPERATOR may edit metadata; identifier changes require ADMIN).

```json
{ "deviceName": "Bench Motor A (west)", "motorName": "Conveyor Motor", "firmwareVersion": "1.0.1" }
```

```json
200 OK { "device": { /* DeviceDTO */ } }
```

All fields optional; at least one required. `deviceIdentifier` may be changed by ADMIN and must remain unique.
Status is **not** settable here; it is derived from contact.

### `DELETE /api/devices/:id`

Auth: JWT, `ADMIN`. `204 No Content`. Cascades readings and events; Telegram logs keep `device_id = NULL`.
Returns `409 CONFLICT` when the device is the simulation device and simulation is running.

### `POST /api/devices/:id/rotate-secret`

Auth: JWT, `ADMIN`.

```json
200 OK
{
  "device": { /* DeviceDTO */ },
  "deviceSecret": "newOneTimeSecret..."
}
```

Old firmware credentials stop working immediately. Document this in the confirmation UI.

### `POST /api/devices/:id/test-telemetry` — manual injection

Auth: JWT. Simulates a device reading through the real pipeline, marked `source='HARDWARE'` for hardware
devices and `source='SIMULATED'` for the simulation device. Body (all optional):

```json
{ "vibrationValue": 1950, "rawAdc": 1950, "motorStatus": "RUNNING", "warningState": false, "faultState": false }
```

A missing `vibrationValue` is derived from the last reading or the warning threshold + 5 %.

```json
200 OK
{
  "reading": { /* ReadingDTO */ },
  "condition": "WARNING",
  "eventsCreated": [ { /* EventDTO */ } ],
  "eventsResolved": []
}
```

### `GET /api/devices/:id/diagnostics`

Auth: JWT.

```json
200 OK
{
  "device": { /* DeviceDTO */ },
  "connected": true,
  "lastSeenAgeSeconds": 4,
  "offlineTimeoutSeconds": 60,
  "readingsLast24h": 42110,
  "eventsLast24h": 6,
  "activeEvents": 1,
  "lastReading": { /* ReadingDTO|null */ },
  "checks": [
    { "name": "Authentication", "status": "ok", "detail": "Secret configured; last auth succeeded" },
    { "name": "Connectivity", "status": "ok", "detail": "Contact 4 s ago" },
    { "name": "Telemetry flow", "status": "ok", "detail": "42 readings in the last 5 minutes" },
    { "name": "Threshold sanity", "status": "ok", "detail": "Recovery < warning < fault" }
  ]
}
```

---

## 6. Device Ingest

These two endpoints authenticate with `X-Device-Secret` **or** a valid operator JWT (used by the simulator and
manual tests). A JWT-authenticated caller may target any device; a device secret may only target its own row.

### `POST /api/devices/:id/telemetry`

```http
POST /api/devices/MOTORGUARD-ESP32-001/telemetry
X-Device-Secret: <secret>
Content-Type: application/json

{
  "deviceId": "MOTORGUARD-ESP32-001",
  "timestamp": "2026-11-18T10:34:00.000Z",
  "rawAdc": 1250,
  "vibrationValue": 1250,
  "warningThreshold": 1800,
  "faultThreshold": 2800,
  "warningState": false,
  "faultState": false,
  "motorStatus": "RUNNING",
  "firmwareVersion": "1.0.0",
  "wifiRssi": -58
}
```

```json
200 OK
{
  "status": "ok",
  "reading": { /* ReadingDTO */ },
  "condition": "NORMAL",
  "previousCondition": "UNKNOWN",
  "eventsCreated": [],
  "eventsResolved": [],
  "thresholds": { "warning": 1800, "fault": 2800, "recovery": 1700 },
  "nextIntervalMs": 2000
}
```

`400 VALIDATION_ERROR` (unknown field, wrong type, out-of-range), `401 UNAUTHORIZED`, `403 FORBIDDEN` (secret
belongs to another device), `404 NOT_FOUND`, `429 RATE_LIMITED` (per-device limit), `503 DATABASE_BUSY`.
Thresholds sent by the device are recorded for audit but do **not** change server evaluation settings.

### `POST /api/devices/:id/heartbeat`

Same auth. Body `{}` or omitted.

```json
200 OK
{
  "status": "ok",
  "serverTime": "2026-11-18T10:34:30.000Z",
  "offlineTimeoutSeconds": 60,
  "thresholds": { "warning": 1800, "fault": 2800, "recovery": 1700 }
}
```

Heartbeats update `last_seen`/status and resolve a `DEVICE_OFFLINE` event, but never create readings or motor
events.

---

## 7. Events

### `GET /api/events`

Auth: JWT. Query: `status?`, `severity?`, `deviceId?`, `eventType?`, `from?`, `to?`, `limit?` (default 50,
max 500), `offset?` (default 0), `includeOffline?` (`true` default).

```json
200 OK
{
  "items": [ /* EventDTO[] ordered by startedAt DESC */ ],
  "total": 37,
  "limit": 50,
  "offset": 0
}
```

`EventDTO`:

```json
{
  "id": 12,
  "deviceId": "9f0d...",
  "deviceIdentifier": "MOTORGUARD-ESP32-001",
  "eventType": "CRITICAL",
  "severity": "CRITICAL",
  "description": "Vibration 3050 exceeded critical threshold 2800.",
  "vibrationValue": 3050,
  "thresholdValue": 2800,
  "status": "ACTIVE",
  "startedAt": "2026-11-18T10:30:00.000Z",
  "resolvedAt": null,
  "acknowledgedAt": null,
  "acknowledgedBy": null,
  "source": "HARDWARE",
  "lastNotifiedAt": "2026-11-18T10:30:02.000Z"
}
```

### `POST /api/events/:id/acknowledge`

Auth: JWT (OPERATOR or ADMIN).

```json
200 OK { "event": { /* EventDTO with status ACKNOWLEDGED */ } }
```

- `ACTIVE → ACKNOWLEDGED` sets `acknowledged_at`/`acknowledged_by`.
- Already `ACKNOWLEDGED` is idempotent (`200`).
- `RESOLVED` → `409 CONFLICT` (`EVENT_ALREADY_RESOLVED`).
- `404` when unknown. Acknowledgement does not resolve the event or silence escalation of a worsening state.

### `POST /api/events/:id/resolve`

Auth: JWT, `ADMIN`. Manual resolution for a physically repaired motor whose readings are unavailable.

```json
200 OK { "event": { /* EventDTO with status RESOLVED */ } }
```

Body: `{ "note": "Bearing replaced" }` optional, appended to description. `409` when already resolved.

---

## 8. Telegram

### `GET /api/telegram/status`

Auth: JWT.

```json
200 OK
{
  "enabled": true,
  "configured": true,
  "chatIdMasked": "***7890",
  "cooldownSeconds": 300,
  "notify": { "recovery": true, "offline": true, "simulated": false },
  "lastSuccessAt": "2026-11-18T10:30:02.000Z",
  "lastFailureAt": null,
  "counts": { "sent": 14, "failed": 1, "pending": 0, "skipped": 3 },
  "last7Days": { "warning": 8, "critical": 3, "recovery": 3, "offline": 1, "test": 1 }
}
```

### `GET /api/telegram/logs`

Auth: JWT. Query: `status?`, `type?`, `deviceId?`, `limit?` (50, max 500), `offset?`.

```json
200 OK
{
  "items": [ /* TelegramLogDTO[] */ ],
  "total": 18, "limit": 50, "offset": 0
}
```

`TelegramLogDTO`:

```json
{
  "id": 31, "deviceId": "9f0d...", "deviceIdentifier": "MOTORGUARD-ESP32-001",
  "eventId": 12, "notificationType": "CRITICAL",
  "message": "🚨 MOTORGUARD CRITICAL FAULT\n\nMotor: Main Test Motor\n...",
  "recipient": "***7890", "deliveryStatus": "SENT", "errorMessage": null,
  "attempts": 1, "sentAt": "2026-11-18T10:30:02.000Z",
  "createdAt": "2026-11-18T10:30:01.000Z", "source": "HARDWARE"
}
```

### `POST /api/telegram/test`

Auth: JWT.

```json
{ "message": "Optional custom test text" }
```

```json
200 OK
{
  "ok": true,
  "log": { /* TelegramLogDTO, notificationType TEST, deliveryStatus SENT */ }
}
```

`422 TELEGRAM_NOT_CONFIGURED` if token/chat id missing. If Telegram rejects the message, returns `200` with
`ok: false`, `log.deliveryStatus = "FAILED"` and a sanitized error (the request itself succeeded in recording an
attempt). `429` when rate limited.

### `POST /api/telegram/retry/:id`

Auth: JWT. Retries a `FAILED` delivery log.

```json
200 OK { "ok": true, "log": { /* updated TelegramLogDTO */ } }
```

`404` unknown, `409` when the log is `SENT` or `SKIPPED`.

### `POST /api/telegram/verify`

Auth: JWT. Calls Telegram `getMe`.

```json
200 OK { "ok": true, "botUsername": "motorguard_alerts_bot", "botName": "MotorGuard Alerts" }
```

```json
200 OK { "ok": false, "error": "Unauthorized" }
```

Errors are sanitized; the token is never returned.

---

## 9. Settings

### `GET /api/settings`

Auth: JWT.

```json
200 OK
{
  "settings": {
    "warningThreshold": 1800,
    "faultThreshold": 2800,
    "recoveryThreshold": 1700,
    "telemetryIntervalMs": 2000,
    "simulationIntervalMs": 2000,
    "offlineTimeoutSeconds": 60,
    "telegramEnabled": false,
    "telegramCooldownSeconds": 300,
    "telegramNotifyRecovery": true,
    "telegramNotifyDeviceOffline": true,
    "telegramNotifySimulated": false,
    "retentionDays": 30
  },
  "thresholdScope": "BACKEND",
  "notes": {
    "thresholds": "Backend alert thresholds only. LM393 comparator thresholds are set physically with RV1/RV2 and are not synchronized automatically.",
    "telegram": "Outbound delivery additionally requires TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID and TELEGRAM_ENABLED."
  }
}
```

### `PUT /api/settings`

Auth: JWT, `ADMIN`. Partial updates allowed; unknown keys rejected.

```json
{ "warningThreshold": 2000, "faultThreshold": 3000, "recoveryThreshold": 1850, "telegramCooldownSeconds": 600 }
```

```json
200 OK { "settings": { /* complete settings */ } }
```

Validation: `0 ≤ recoveryThreshold < warningThreshold < faultThreshold`; intervals within bounds; retention
1–365. Failure → `422 INVALID_SETTINGS` with details and no partial write.

---

## 10. Simulation

All simulation endpoints require a JWT. The simulation device is auto-provisioned
(`MOTORGUARD-SIM-001`, `source='SIMULATED'`). Simulated notifications require
`telegramNotifySimulated=true` in settings.

### `GET /api/simulation/status`

```json
200 OK
{
  "enabled": true,
  "running": true,
  "mode": "WARNING",
  "deviceId": "…",
  "deviceIdentifier": "MOTORGUARD-SIM-001",
  "intervalMs": 2000,
  "lastTickAt": "2026-11-18T10:36:02.000Z",
  "availableModes": ["NORMAL","RAMP_UP","WARNING","CRITICAL","SPIKE","RECOVERY"]
}
```

### `POST /api/simulation/start`

```json
{ "mode": "NORMAL" }
```

`201 Created` (or `200` if already running) with the status object. `400` for an invalid mode.

### `POST /api/simulation/stop`

Stops generation; existing readings/events remain. Returns the status object (`running: false`).

### `POST /api/simulation/scenario`

```json
{ "mode": "CRITICAL" }
```

Changes the active scenario (starts the engine if stopped). Modes: `NORMAL`, `RAMP_UP`, `WARNING`, `CRITICAL`,
`SPIKE`, `RECOVERY`. RAMP_UP increases amplitude each tick; SPIKE emits one high reading then returns to the
previous target; RECOVERY decays toward the normal band.

### `POST /api/simulation/disconnect`

Stops emission for the simulated device and marks it OFFLINE immediately (as if the ESP32 lost power), creating
a `DEVICE_OFFLINE` event. Returns the status object with `connected: false`.

### `POST /api/simulation/reconnect`

Resumes telemetry, marks the device ONLINE and resolves its offline event. Returns the status object.

### `POST /api/simulation/step`

Emits exactly one reading now (useful for deterministic manual testing), without starting the interval.

```json
{ "vibrationValue": 3100, "motorStatus": "RUNNING" }
```

Returns `{ "reading": ReadingDTO, "condition": "CRITICAL", "eventsCreated": [...] }`.

---

## 11. Exports

### `GET /api/export/telemetry.csv`

Auth: JWT. Query: `deviceId?`, `from?`, `to?`, `source?`, `limit?` (default 5 000, max 50 000).

```http
200 OK
Content-Type: text/csv; charset=utf-8
Content-Disposition: attachment; filename="motorguard-telemetry-2026-11-18.csv"
```

Columns: `timestamp,device_identifier,raw_adc,vibration_value,warning_threshold,fault_threshold,warning_state,fault_state,motor_status,condition,source`.

### `GET /api/export/events.csv`

Auth: JWT. Query: `status?`, `severity?`, `deviceId?`, `from?`, `to?`.

Columns: `id,device_identifier,event_type,severity,description,vibration_value,threshold_value,status,started_at,resolved_at,acknowledged_at,source`.

CSV is RFC 4180 quoted; values are sanitized (no leading `=`, `+`, `-`, `@`) to prevent spreadsheet formula
injection. `429` under rate limiting.

---

## 12. Rate Limits

| Scope | Limit |
|---|---|
| `POST /api/auth/login` | 10 requests / 15 min / IP |
| Device ingest (`telemetry`, `heartbeat`) | 120 requests / min / device+IP |
| `/api/telegram/test` and `/retry` | 20 requests / 5 min / user |
| General `/api` (authenticated) | 600 requests / min / IP |
| Socket events | No per-event limit; server emits only on ingest |

Exceeded limits return `429` with `error.code = "RATE_LIMITED"` and a `Retry-After` header. The ESP32 honours
`Retry-After` and backs off.
