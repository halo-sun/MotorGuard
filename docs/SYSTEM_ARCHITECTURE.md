# MotorGuard — System Architecture

**Version:** 1.0.0  
**Companion documents:** `PROJECT_OVERVIEW.md`, `BACKEND_SPECIFICATION.md`, `DATABASE_SCHEMA.md`, `ESP32_INTEGRATION.md`

---

## 1. Architectural Style

MotorGuard is a four-tier edge-to-cloud-style system deployed as a single backend process and a static
frontend, with an embedded device at the edge:

1. **Sensing and edge tier** — analog conditioning, comparators, ESP32 firmware.
2. **Ingestion and domain tier** — Express HTTP API, validation, condition state machine, event lifecycle.
3. **Persistence tier** — SQLite (WAL) accessed through a versioned migration layer.
4. **Presentation tier** — React SPA receiving REST snapshots plus Socket.IO deltas.

Two asynchronous subsystems sit alongside the request path: the **notification dispatcher** (Telegram) and the
**monitor loop** (offline detection, retention pruning, notification retries, simulation ticks).

## 2. Complete System Architecture

```mermaid
flowchart LR
    subgraph Field["Field / Edge"]
        MOT["5V DC Motor"]
        PIEZO["Piezo vibration disc"]
        AMP["LM358 amplifier"]
        ENV["Rectifier + RC envelope"]
        CMP["LM393 dual comparator"]
        LEDS["Green / Yellow / Red LEDs"]
        BUZ["BC547 + active buzzer"]
        ESP["ESP32-WROOM-32<br/>sampling + Wi-Fi"]
        MOT --> PIEZO --> AMP --> ENV
        ENV --> CMP
        ENV --> ESP
        CMP -->|"open collector<br/>+ 3.3V pull-ups"| ESP
        CMP --> LEDS
        CMP --> BUZ
    end

    subgraph Server["Backend process (Node.js)"]
        API["Express REST API"]
        VAL["Zod validation"]
        AUTH["JWT + device secret auth"]
        EVAL["Condition evaluator"]
        EVT["Event lifecycle service"]
        SIM["Simulation service"]
        MON["Monitor loop<br/>offline / prune / retry"]
        TG["Telegram service"]
        DB[("SQLite WAL")]
        IO["Socket.IO gateway"]
        LOG["System logger"]
    end

    subgraph Client["Operator browser"]
        SPA["React SPA<br/>TanStack Query cache"]
        UI["Dashboard / Analytics / Logs /<br/>Faults / Telegram / Devices /<br/>Settings / Health"]
    end

    TGAPI["Telegram Bot API"]

    ESP -->|"HTTPS JSON POST<br/>X-Device-Secret"| API
    API --> VAL --> AUTH
    AUTH --> EVAL
    SIM --> EVAL
    EVAL --> EVT --> DB
    EVAL --> IO
    EVT --> TG
    TG -->|"sendMessage"| TGAPI
    TG --> DB
    MON --> DB
    MON --> EVT
    MON --> IO
    API --> DB
    API --> IO
    API --> LOG --> DB
    IO <-->|"WebSocket"| SPA
    SPA -->|"REST /api"| API
    SPA --> UI
```

## 3. Hardware-to-Software Communication

The analog front end produces a smoothed envelope whose amplitude scales with vibration energy. That node is
sampled by an ESP32 ADC channel. The two LM393 comparator outputs are digital indications that the envelope
has crossed the physical warning or fault reference set by RV1/RV2.

Key properties:

- The ESP32 does not know physical units. It reports `rawAdc` (0–4095) and `vibrationValue`, which by default
  equals the averaged ADC reading. `vibrationValue` is the value compared against backend thresholds.
- Comparator inputs are open-collector. Firmware assumes active-LOW comparator outputs with internal pull-ups
  enabled, which is the safe arrangement for open-collector parts. `COMPARATOR_ACTIVE_LOW` is a compile-time
  configuration flag; if the circuit is built with inverting buffers, it must be flipped.
- Comparator states are advisory inputs to evaluation. Server thresholds remain authoritative, so a
  misadjusted trimpot cannot silently disable software alerting.
- The buzzer and LEDs are **local** indications wired to the comparator circuit; the ESP32 does not drive them.
  This keeps local safety indication independent of network and software availability.

```mermaid
sequenceDiagram
    participant Motor
    participant Analog as Piezo + LM358 + RC
    participant Cmp as LM393
    participant ESP as ESP32
    participant API as Backend
    participant DB as SQLite
    participant WS as Socket.IO
    participant UI as Dashboard
    participant TG as Telegram

    loop every TELEMETRY_INTERVAL_MS (default 2000)
        ESP->>ESP: sample ADC N times, average
        ESP->>ESP: read warning/fault comparator pins
        ESP->>API: POST /api/devices/{id}/telemetry
        API->>API: validate + authenticate secret
        API->>DB: INSERT vibration_readings
        API->>API: evaluate condition (hysteresis)
        alt transition to WARNING/CRITICAL
            API->>DB: INSERT/refresh motor_events
            API->>TG: enqueue notification (cooldown-checked)
        else recovery to NORMAL
            API->>DB: RESOLVE active events
            API->>TG: recovery notification (if enabled)
        end
        API->>WS: emit telemetry:new, state:changed, event:*
        WS->>UI: live update
        API-->>ESP: 200 {condition, thresholds}
    end
```

## 4. ESP32-to-Backend Data Flow

1. Firmware connects to Wi-Fi (blocking with timeout on boot, non-blocking supervision afterwards).
2. Firmware posts telemetry to `/api/devices/MOTORGUARD-ESP32-001/telemetry` with header
   `X-Device-Secret: <per-device secret>` and `Content-Type: application/json`.
3. The API resolves the device by **identifier or internal id**, verifies the secret hash, and rejects unknown
   devices with `401`.
4. Zod validates the payload. Unknown keys are rejected; optional fields (`rawAdc`, `wifiRssi`,
   `firmwareVersion`, `motorStatus`) are permitted.
5. A transaction inserts the reading and updates `devices.last_seen`, `status = 'ONLINE'` and the reported
   firmware version/RSSI.
6. The evaluator computes the new condition and returns a transition descriptor.
7. Event service applies the transition (create/update/resolve) and returns notification intents.
8. Notification dispatcher attempts Telegram delivery asynchronously; telemetry responds immediately even if
   Telegram is slow or down.
9. The response returns the authoritative condition, thresholds and next interval so the firmware can adapt.

Heartbeats use `POST /api/devices/:id/heartbeat` and follow the same authentication but insert no reading.

## 5. Backend-to-Frontend Real-Time Communication

Transport: Socket.IO over the same origin (Vite proxies `/socket.io` in development). The client connects with
`auth: { token }`; the gateway verifies the JWT during the handshake and rejects unauthenticated sockets.

Broadcast model: a single logical `ops` room for all authenticated operators. Payloads are small domain
events, not full page state.

| Event | Payload | Consumer effect |
|---|---|---|
| `telemetry:new` | `{ deviceId, reading }` | Append to live chart, update last-seen and current value |
| `state:changed` | `{ deviceId, previous, condition, at }` | Update condition badge/panel |
| `event:new` | `{ event }` | Insert into recent events, increment counters |
| `event:updated` | `{ event }` | Update acknowledgement/resolution state |
| `device:status` | `{ deviceId, status, lastSeen }` | Connectivity indicator |
| `telegram:log` | `{ log }` | Alert center history and delivery counts |
| `simulation:status` | `{ running, mode }` | Mode indicator and control panel |
| `health:tick` | `{ uptimeSeconds, connectedClients }` | Health page liveness |

The SPA also uses TanStack Query for REST. On receiving a socket event, it updates or invalidates the relevant
query keys. If the socket disconnects, the UI shows a "reconnecting" banner, retries with backoff, and falls
back to periodic REST polling (10 s) so the console never freezes on stale data.

## 6. Backend-to-Telegram Communication

```mermaid
sequenceDiagram
    participant EVT as Event service
    participant NTF as Notification service
    participant DB as SQLite
    participant TG as Telegram Bot API

    EVT->>NTF: notify(transition, event)
    NTF->>NTF: enabled? configured? simulated allowed?
    alt suppressed
        NTF->>DB: telegram_logs (SKIPPED, reason)
    else dispatch
        NTF->>DB: telegram_logs (PENDING)
        NTF->>TG: POST /bot{token}/sendMessage
        alt 2xx ok
            TG-->>NTF: {ok:true}
            NTF->>DB: UPDATE SENT, sent_at
        else failure
            TG-->>NTF: error
            NTF->>DB: UPDATE FAILED, error_message, attempts+1
        end
    end
```

Telegram is strictly backend-side. The token is read from environment variables and is never serialized into an
API response; the settings API only exposes booleans and a masked chat id.

## 7. Database Architecture

```mermaid
erDiagram
    USERS ||--o{ MOTOR_EVENTS : "acknowledges (logical)"
    DEVICES ||--o{ VIBRATION_READINGS : "emits"
    DEVICES ||--o{ MOTOR_EVENTS : "raises"
    DEVICES ||--o{ TELEGRAM_LOGS : "produces"
    MOTOR_EVENTS ||--o{ TELEGRAM_LOGS : "notifies"

    USERS {
        text id PK
        text username UK
        text password_hash
        text role
        text created_at
    }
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

Details, indexes, constraints and retention live in `DATABASE_SCHEMA.md`.

## 8. Component Responsibilities

| Component | Module | Responsibility | Must not |
|---|---|---|---|
| HTTP router | `routes/*` | Route definitions, auth middleware composition | Contain domain rules |
| Controller | `controllers/*` | Parse/validate input, call services, map errors | Talk to Telegram directly |
| Condition evaluator | `services/evaluation.service.ts` (pure) | Map measurement + previous state → condition | Touch DB or network |
| Telemetry service | `telemetry/ingest.ts` | Transactional persist + evaluate + event transitions | Wait on Telegram |
| Event service | `services/event.service.ts` | Lifecycle, dedup, resolution, queries | Close events on silence |
| Notification service | `telegram/*` | Message templates, cooldown, delivery, retry | Throw into telemetry path |
| Simulation service | `services/simulation.service.ts` | Scenario-driven synthetic readings | Write rows marked HARDWARE |
| Monitor loop | `services/monitor.service.ts` | Offline sweep, retention prune, retry queue | Resolve motor faults on offline |
| Socket gateway | `sockets/index.ts` | Auth handshake, rooms, typed emit helpers | Persist anything |
| Settings service | `services/settings.service.ts` | Typed, validated key/value settings | Accept invalid threshold ordering |
| DB layer | `database/*` | Connection, migrations, prepared statements | Business logic |

## 9. Error Handling Architecture

**Principles:** fail closed on authentication, fail loudly on validation, fail softly on side effects.

| Failure | Detection | System behaviour | Operator-visible result |
|---|---|---|---|
| Invalid telemetry JSON/schema | Zod | Reject whole request, record `system_logs` warning | `400 VALIDATION_ERROR` with issue list; device retries |
| Wrong/unknown device secret | Constant-time compare | `401 AUTH_FAILED`; rate-limited per IP+device | Firmware logs auth failure, backs off |
| Invalid threshold configuration | Zod + ordering refine | `422 INVALID_SETTINGS`, nothing persisted | Inline settings error |
| Duplicate alert within cooldown | Notification service | New `SKIPPED` delivery log, event still recorded | Alert center shows suppression |
| Telegram 4xx/5xx/timeout | Fetch timeout (8 s) | Log `FAILED`, retry job attempts ≤3 with backoff | Retry button + error message |
| SQLite busy | Driver error | Request-level `503` with retry hint; WAL + busy timeout | Toast, automatic query retry |
| Device silent past timeout | Monitor sweep (10 s cadence) | `status=OFFLINE`, `DEVICE_OFFLINE` event, optional alert; motor fault left ACTIVE | Grey offline badge, fault console warning |
| Unhandled exception | Express error middleware | Sanitized `500`, logged with request id | Generic error state + log id |
| Socket disconnect | Client manager | Reconnect with exponential backoff; poll fallback | Amber "Live stream reconnecting" banner |

No error path may leak stack traces, SQL, secrets, tokens or file paths to the client.

## 10. System Deployment Architecture

```mermaid
flowchart TB
    subgraph LAN["LAN / localhost"]
        subgraph Host["Host machine (Node.js ≥ 22.5)"]
            BE["backend :4000<br/>Express + Socket.IO + monitor"]
            FE["frontend build<br/>static assets (dev :5173)"]
            FS[("data/motorguard.db")]
            BE --- FS
        end
        ESP["ESP32 (Wi-Fi)"] -->|"HTTP POST /api"| BE
        BROWSER["Operator browser"] -->|"HTTP :5173 / :4000"| FE
        BROWSER --> BE
    end
    BE -->|"HTTPS 443"| TG["Telegram Bot API"]

    subgraph Prod["Production option"]
        PROXY["Reverse proxy (Caddy/Nginx)<br/>TLS termination"] --> BEP["backend :4000"]
        PROXY --> FEP["static frontend"]
        BEP --- DBF[("persistent volume<br/>motorguard.db")]
    end
```

**Development:** Vite dev server on `:5173` proxies `/api` and `/socket.io` to `:4000`. Backend runs via
`tsx watch`. Single root command `npm run dev` starts both.

**Local production:** `npm run build` emits `backend/dist` and `frontend/dist`; `npm start` serves the API. The
frontend build can be served by any static host and pointed at the API with `VITE_API_URL` /
`VITE_SOCKET_URL`.

**LAN:** bind the backend to `0.0.0.0` (default), set `CORS_ORIGINS` to the operator origin(s), and configure
the ESP32 with the host's LAN IP. Use a fixed DHCP reservation for the server.

**Production considerations:** TLS termination at a reverse proxy, a strong `JWT_SECRET`, changed
`ADMIN_PASSWORD`, rotated device secrets, disabled simulation for production benches, database backups,
process supervision (systemd/NSSM/PM2), and firewall restrictions so only the reverse proxy and the device
VLAN can reach `:4000`.
