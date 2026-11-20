# MotorGuard — Database Schema

**Engine:** SQLite 3 (WAL mode) via Node.js `node:sqlite`  
**Schema version:** `001_init`  
**Migration ledger:** `schema_migrations(version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`

---

## 1. Design Principles

1. **Time-series first.** High-frequency readings are append-only and pruned by retention policy.
2. **Events are durable.** Events and notification logs survive telemetry pruning; they are the audit trail.
3. **Sources are explicit.** Every reading, event and notification carries `source ∈ {HARDWARE, SIMULATED}` so
   synthetic data can never masquerade as hardware.
4. **Derived state is stored for audit.** Each reading records the thresholds in force and the evaluated
   `condition`, so historical decisions remain explainable after settings change.
5. **UTC everywhere.** All timestamps are ISO-8601 strings with milliseconds (`2026-11-18T10:34:00.000Z`).
6. **Foreign keys enforced.** `PRAGMA foreign_keys = ON` per connection; `ON DELETE CASCADE` from devices to
   readings/events, `ON DELETE SET NULL` for notification → event references.

Connection pragmas: `journal_mode=WAL`, `synchronous=NORMAL`, `busy_timeout=5000`, `foreign_keys=ON`.

## 2. Entity–Relationship Overview

```mermaid
erDiagram
    USERS {
        text id PK
        text username UK
        text password_hash
        text role
        text created_at
    }
    DEVICES ||--o{ VIBRATION_READINGS : "1:N"
    DEVICES ||--o{ MOTOR_EVENTS : "1:N"
    DEVICES ||--o{ TELEGRAM_LOGS : "0:N"
    MOTOR_EVENTS ||--o{ TELEGRAM_LOGS : "0:N"

    DEVICES {
        text id PK
        text device_name
        text device_identifier UK
        text device_secret_hash
        text status
        text firmware_version
        text last_seen
        text source
        integer wifi_rssi
        text motor_name
        text created_at
        text updated_at
    }
    VIBRATION_READINGS {
        integer id PK
        text device_id FK
        integer raw_adc
        real vibration_value
        real warning_threshold
        real fault_threshold
        integer warning_state
        integer fault_state
        text motor_status
        text condition
        text source
        text timestamp
    }
    MOTOR_EVENTS {
        integer id PK
        text device_id FK
        text event_type
        text severity
        text description
        real vibration_value
        real threshold_value
        text status
        text started_at
        text resolved_at
        text acknowledged_at
        text source
        text last_notified_at
    }
    TELEGRAM_LOGS {
        integer id PK
        text device_id
        integer event_id
        text notification_type
        text message
        text recipient
        text delivery_status
        text error_message
        integer attempts
        text sent_at
        text created_at
        text source
    }
    SYSTEM_SETTINGS {
        integer id PK
        text setting_key UK
        text setting_value
        text updated_at
    }
    SYSTEM_LOGS {
        integer id PK
        text level
        text message
        text context
        text created_at
    }
```

## 3. Table Definitions

### 3.1 `users`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | TEXT | PK | UUID v4 |
| `username` | TEXT | NOT NULL, UNIQUE | Login name, 3–64 chars |
| `password_hash` | TEXT | NOT NULL | `scrypt$N$r$p$saltB64$hashB64` |
| `role` | TEXT | NOT NULL, CHECK IN (`ADMIN`,`OPERATOR`) | Authorization role |
| `created_at` | TEXT | NOT NULL | ISO timestamp |

Scrypt parameters: N=16384, r=8, p=1, keylen=64, random 16-byte salt. Comparisons use `timingSafeEqual`.
There is no public registration endpoint; users are seeded from environment variables.

### 3.2 `devices`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | TEXT | PK | UUID, internal identifier |
| `device_name` | TEXT | NOT NULL | Human label ("Bench Motor A") |
| `device_identifier` | TEXT | NOT NULL, UNIQUE | Stable wire id (`MOTORGUARD-ESP32-001`), 3–64 `[A-Za-z0-9._-]` |
| `device_secret_hash` | TEXT | NOT NULL | SHA-256 hex of secret + pepper |
| `status` | TEXT | NOT NULL, CHECK (`ONLINE`,`OFFLINE`) | Derived from last valid contact |
| `firmware_version` | TEXT | NULL | Last reported version |
| `last_seen` | TEXT | NULL | Last telemetry *or* heartbeat |
| `source` | TEXT | NOT NULL, CHECK (`HARDWARE`,`SIMULATED`) | Device class |
| `wifi_rssi` | INTEGER | NULL, CHECK −120…0 | Last reported RSSI |
| `motor_name` | TEXT | NOT NULL DEFAULT `'Main Test Motor'` | Shown in Telegram messages |
| `created_at` | TEXT | NOT NULL | |
| `updated_at` | TEXT | NOT NULL | |

`device_secret_hash` is never selected into API DTOs. A missing secret cannot be recovered; it is rotated.

### 3.3 `vibration_readings`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | INTEGER | PK AUTOINCREMENT | |
| `device_id` | TEXT | NOT NULL, FK → devices(id) ON DELETE CASCADE | |
| `raw_adc` | INTEGER | NULL, CHECK 0…65535 | Unprocessed ADC sample |
| `vibration_value` | REAL | NOT NULL, CHECK ≥ 0 | Relative vibration units (ADC counts by default) |
| `warning_threshold` | REAL | NOT NULL, CHECK > 0 | Threshold in force at ingest |
| `fault_threshold` | REAL | NOT NULL | Threshold in force at ingest |
| `warning_state` | INTEGER | NOT NULL, CHECK 0/1 | Comparator input |
| `fault_state` | INTEGER | NOT NULL, CHECK 0/1 | Comparator input |
| `motor_status` | TEXT | NOT NULL, CHECK (`RUNNING`,`STOPPED`,`UNKNOWN`) | Device-reported/inferred |
| `condition` | TEXT | NOT NULL, CHECK (`NORMAL`,`WARNING`,`CRITICAL`,`UNKNOWN`) | Server evaluation |
| `source` | TEXT | NOT NULL, CHECK (`HARDWARE`,`SIMULATED`) | Provenance |
| `timestamp` | TEXT | NOT NULL | Device or server time (server replaces invalid/far-future values) |

### 3.4 `motor_events`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | INTEGER | PK AUTOINCREMENT | |
| `device_id` | TEXT | NOT NULL, FK → devices(id) ON DELETE CASCADE | |
| `event_type` | TEXT | NOT NULL, CHECK (`WARNING`,`CRITICAL`,`DEVICE_OFFLINE`,`DEVICE_RECONNECTED`,`RECOVERY`) | Kind |
| `severity` | TEXT | NOT NULL, CHECK (`INFO`,`WARNING`,`CRITICAL`) | Presentation/severity |
| `description` | TEXT | NOT NULL | Operator-readable explanation |
| `vibration_value` | REAL | NULL | Value at opening/update |
| `threshold_value` | REAL | NULL | Threshold that was breached |
| `status` | TEXT | NOT NULL, CHECK (`ACTIVE`,`ACKNOWLEDGED`,`RESOLVED`) | Lifecycle state |
| `started_at` | TEXT | NOT NULL | |
| `resolved_at` | TEXT | NULL | |
| `acknowledged_at` | TEXT | NULL | |
| `acknowledged_by` | TEXT | NULL | Username, for audit |
| `source` | TEXT | NOT NULL, CHECK (`HARDWARE`,`SIMULATED`) | |
| `last_notified_at` | TEXT | NULL | Last successful Telegram notification |

Lifecycle rules:

- Exactly one ACTIVE `WARNING` and one ACTIVE `CRITICAL` event per device are allowed; enforced by a partial
  unique index and by service-level dedup.
- `ACKNOWLEDGED` retains `started_at`; acknowledgement never clears the fault.
- `RESOLVED` requires `resolved_at`. Resolution happens on recovery below the recovery threshold, on
  CRITICAL→WARNING transition for the previous CRITICAL, or by operator action (documented as manual).
- Device offline creates `DEVICE_OFFLINE` but **does not resolve** active motor events.

### 3.5 `telegram_logs`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | INTEGER | PK AUTOINCREMENT | |
| `device_id` | TEXT | NULL, FK → devices(id) ON DELETE SET NULL | |
| `event_id` | INTEGER | NULL, FK → motor_events(id) ON DELETE SET NULL | |
| `notification_type` | TEXT | NOT NULL, CHECK (`WARNING`,`CRITICAL`,`RECOVERY`,`DEVICE_OFFLINE`,`TEST`) | |
| `message` | TEXT | NOT NULL | Exact text attempted |
| `recipient` | TEXT | NULL | Masked chat reference |
| `delivery_status` | TEXT | NOT NULL, CHECK (`PENDING`,`SENT`,`FAILED`,`SKIPPED`) | |
| `error_message` | TEXT | NULL | Provider/network error |
| `attempts` | INTEGER | NOT NULL DEFAULT 0 | Incremented per attempt |
| `sent_at` | TEXT | NULL | Success timestamp |
| `next_retry_at` | TEXT | NULL | Backoff scheduling |
| `created_at` | TEXT | NOT NULL | |
| `source` | TEXT | NOT NULL, CHECK (`HARDWARE`,`SIMULATED`) | |

`SKIPPED` rows record suppression reasons (`cooldown`, `simulation_not_allowed`, `not_configured`,
`disabled`) in `error_message`, making "why didn't I get an alert?" auditable.

### 3.6 `system_settings`

| Column | Type | Constraints |
|---|---|---|
| `id` | INTEGER | PK AUTOINCREMENT |
| `setting_key` | TEXT | NOT NULL UNIQUE |
| `setting_value` | TEXT | NOT NULL (string-encoded) |
| `updated_at` | TEXT | NOT NULL |

Typed by the settings service — never read as raw strings by controllers.

| Key | Type | Default | Validation |
|---|---|---|---|
| `warningThreshold` | number | 1800 | > 0, < faultThreshold |
| `faultThreshold` | number | 2800 | > warningThreshold |
| `recoveryThreshold` | number | 1700 | ≥ 0, < warningThreshold |
| `telemetryIntervalMs` | number | 2000 | 500–60000 |
| `simulationIntervalMs` | number | 2000 | 500–60000 |
| `offlineTimeoutSeconds` | number | 60 | 15–3600 |
| `telegramEnabled` | boolean | false | requires env config to actually send |
| `telegramCooldownSeconds` | number | 300 | 0–3600 |
| `telegramNotifyRecovery` | boolean | true | |
| `telegramNotifyDeviceOffline` | boolean | true | |
| `telegramNotifySimulated` | boolean | false | explicit opt-in |
| `retentionDays` | number | 30 | 1–365 |

### 3.7 `system_logs`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | INTEGER | PK AUTOINCREMENT | |
| `level` | TEXT | NOT NULL, CHECK (`info`,`warn`,`error`) | |
| `message` | TEXT | NOT NULL | Sanitized message |
| `context` | TEXT | NULL | JSON string (request id, device, code) |
| `created_at` | TEXT | NOT NULL | |

Backs the Health page "recent errors" and "device communication failures" panels.

## 4. Indexes

```sql
CREATE INDEX idx_readings_device_time   ON vibration_readings(device_id, timestamp DESC);
CREATE INDEX idx_readings_timestamp     ON vibration_readings(timestamp DESC);
CREATE INDEX idx_readings_source_time   ON vibration_readings(source, timestamp DESC);
CREATE INDEX idx_events_device_time     ON motor_events(device_id, started_at DESC);
CREATE INDEX idx_events_status          ON motor_events(status);
CREATE INDEX idx_events_started         ON motor_events(started_at DESC);
CREATE UNIQUE INDEX uq_events_active_motor
  ON motor_events(device_id, event_type) WHERE status IN ('ACTIVE','ACKNOWLEDGED')
    AND event_type IN ('WARNING','CRITICAL');
CREATE INDEX idx_tg_logs_created        ON telegram_logs(created_at DESC);
CREATE INDEX idx_tg_logs_status         ON telegram_logs(delivery_status);
CREATE INDEX idx_tg_logs_dedup          ON telegram_logs(device_id, notification_type, sent_at DESC);
CREATE INDEX idx_syslogs_created        ON system_logs(created_at DESC);
```

Query patterns covered: latest reading per device (`ORDER BY timestamp DESC LIMIT 1`), windowed history,
windowed statistics (`AVG/MIN/MAX`), active-event lookup, delivery history and cooldown probes.

## 5. Constraints Summary

- `PRAGMA foreign_keys = ON` and cascade on device deletion (readings/events), set-null on notification
  references.
- CHECK constraints for enumerations and numeric ranges as listed.
- Partial unique index guarantees at most one active WARNING/CRITICAL event per device.
- Threshold ordering is enforced in the settings service inside a transaction (SQLite CHECK across rows is not
  possible); writes are atomic, so an invalid combination cannot be partially persisted.
- Event status transitions validated in the service: `ACTIVE→ACKNOWLEDGED`, `ACTIVE→RESOLVED`,
  `ACKNOWLEDGED→RESOLVED`; no resurrection of RESOLVED events.
- Timestamps stored as text but always ISO-8601 UTC, so lexicographic ordering equals chronological ordering.

## 6. Retention Policy

| Data | Default retention | Mechanism |
|---|---|---|
| `vibration_readings` | 30 days (`retentionDays`) | Monitor tick deletes in batches of 5 000 |
| `motor_events` | Indefinite | Audit trail; operators may rely on CSV export |
| `telegram_logs` | Indefinite (bounded by events/ops) | Delivery audit |
| `system_logs` | 30 days | Monitor tick deletes older rows |
| `schema_migrations` | Indefinite | Migration history |

At the default 2 s interval a device produces 43 200 readings/day (≈1.3 M/month). The retention default of 30
days is intentionally conservative for a single bench device; lower `retentionDays` or raise
`telemetryIntervalMs` for long-term deployments. The backend never stores raw samples at kHz rates: averaging
happens on the ESP32, and only the aggregated value is transmitted.

## 7. Migration Strategy

1. Migrations are numbered SQL files in `backend/src/database/migrations/` (e.g. `001_init.sql`).
2. On startup the runner creates `schema_migrations` if absent, then applies unapplied files in filename order
   inside a transaction each; failures roll back and abort boot with a non-zero exit.
3. Migrations are forward-only. Changes require a new numbered file; existing files are immutable.
4. Example future migration `002_add_device_location.sql`:
   ```sql
   ALTER TABLE devices ADD COLUMN location TEXT;
   ```
5. Backup before migrating: stop the process and copy `motorguard.db` (plus `-wal`/`-shm` if not cleanly shut
   down), or use `sqlite3 motorguard.db ".backup 'backup.db'"`.
6. `npm run db:reset -w backend` deletes the local database file; it refuses to run when `NODE_ENV=production`.

## 8. Seed Data (idempotent, first boot only)

- Admin user from `ADMIN_USERNAME`/`ADMIN_PASSWORD` when `users` is empty.
- All default settings (only missing keys inserted; existing values preserved on restart).
- Demo hardware device `MOTORGUARD-ESP32-001` when `SEED_DEMO_DEVICE=true`, with secret
  `SEED_DEVICE_SECRET` and `motor_name='Main Test Motor'`.
- Simulation device `MOTORGUARD-SIM-001` (`source='SIMULATED'`) so simulation works without provisioning.

Secrets are never echoed by the API; the demo secret is known only from the environment and is intended for
local development. Rotate it from the Devices page before any LAN exposure.

## 9. Entity Volume Estimates (single device, default settings)

| Table | Rows/day | Rows/30 days |
|---|---|---|
| `vibration_readings` | 43 200 | 1 296 000 |
| `motor_events` | 5–50 | 150–1 500 |
| `telegram_logs` | 5–50 | 150–1 500 |
| `system_logs` | < 100 | < 3 000 |

SQLite handles this comfortably with the indexes above; typical database size is ~120–180 MB at full retention
for one device and scales linearly.
