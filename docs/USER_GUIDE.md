# MotorGuard — User Guide

**Audience:** Plant floor operator, bench technician, engineering lead.  
**Prerequisites:** Web browser (Chrome/Firefox/Edge), local network access to the MotorGuard server,
admin credentials (or device-registration permission).  
**Goal:** Monitor motor vibration, view condition states, receive Telegram alerts, manage devices, and export data.

---

## 1. Getting Started

### 1.1 First login

1. Start the server: `npm run dev` from the project root (or `npm run start` for production).
2. The browser opens at `http://localhost:5173/login` (Vite dev) or the production URL.
3. Enter username: `admin` and password: `Admin` (these are the defaults from `.env.example`).
4. Click **Login**. A JWT token is stored in your browser (localStorage or cookie, depending on config).
5. You are redirected to the Dashboard.

> **Note:** The first time you run the app, the backend seeds an admin user and a demo hardware device
> (`MOTORGUARD-ESP32-001`). The device secret (`motorguard-demo-device-secret`) is shown once when the device
> is registered.

### 1.2 Dashboard overview

The Dashboard is the landing page after login. It shows:

- **Current condition** badge (NORMAL/WARNING/CRITICAL/OFFLINE/UNKNOWN) with color coding.
- **Latest vibration reading** — value, timestamp, and threshold context.
- **Quick stats** — total readings, active events, Telegram delivery count.
- **Device status** — online/offline badge and last-seen timestamp.
- **Simulation control** — if a simulation device is provisioned, you'll see controls to start/stop/scenario.

### 1.3 Navigation

The top-level navigation is persistent (top or side depending on theme). Available pages:

| Page | Purpose |
|---|---|
| **Dashboard** | Real-time condition summary and latest reading |
| **Analytics** | Time‑range charts, condition distribution, export |
| **Logs** | Reading history, event history, CSV export |
| **Faults** | Active motor events, acknowledge/resolve, event details |
| **Telegram Center** | Alert status, delivery logs, test/retry controls |
| **Devices** | Register/rotate devices, view secrets, diagnostics |
| **Settings** | Thresholds, intervals, Telegram config, retention, theme |
| **Health** | Service status, recent errors, dependency health |

Click the navigation item or use the sidebar/bookmarks.

---

## 2. Operator Workflows

### 2.1 Register a new device (hardware)

1. Go to **Devices** → click **Register device**.
2. Fill in:
   - **Device name** — human‑readable label (e.g. "Conveyor Line Motor").
   - **Device identifier** — stable wire ID, `^[A-Za-z0-9._-]+$`, 3–64 chars. Must be unique across the system.
   - **Motor name** — appears in Telegram messages (e.g. "Conveyor Motor").
3. Click **Create**. The device row appears with status **OFFLINE**.
4. The **one-time secret** is displayed. Copy it into your ESP32 `secrets.h` as `DEVICE_SECRET`.
5. Flash the ESP32. The device status changes to **ONLINE** (once the first telemetry POST arrives).
6. The secret is **never shown again**; if lost, use **Rotate secret** (see below).

### 2.2 Register the demo device

If this is a fresh install, the backend seeds `MOTORGUARD-ESP32-001` with secret `motorguard-demo-device-secret`.
You can also register it manually via **Devices** → **Register device** if the row does not already exist.

### 2.3 Rotate a device secret

1. Go to **Devices** → find the device → click **Rotate secret**.
2. A new base64url secret is generated.
3. Update the ESP32 `secrets.h` with the new secret.
4. The old secret stops working immediately.

### 2.4 Send a manual telemetry reading (hardware device)

1. Ensure the device is registered and you have its secret.
2. Go to **Devices** → find the device → click **Test telemetry** (the `POST /api/devices/:id/test-telemetry` button).
3. The backend evaluates the condition and creates an event if a state change occurred.
4. A Telegram message may be sent (depending on settings and cooldown).

> **Alternative (curl):** ```bash
> curl -X POST http://localhost:4000/api/devices/MOTORGUARD-ESP32-001/telemetry \
>   -H "Content-Type: application/json" \
>   -H "X-Device-Secret: motorguard-demo-device-secret" \
>   -d '{"vibrationValue":1950,"rawAdc":1950,"motorStatus":"RUNNING"}'
> ```

### 2.5 View and acknowledge faults

1. Go to **Faults**. The table lists all active motor events.
2. Each row shows: event type, severity, description, start time, and a **Acknowledge** button.
3. Click **Acknowledge** — the event status changes to `ACKNOWLEDGED`. The dashboard event list updates.
4. Acknowledgment does **not** resolve the fault; the event remains ACTIVE until the condition recovers.

### 2.6 Resolve a fault (admin only)

1. Go to **Faults**.
2. Find the ACTIVE event and click **Resolve**.
3. Optionally add a note (e.g. "Bearing replaced").
4. The event status becomes `RESOLVED`; the dashboard reflects the change.

### 2.7 Telegram integration

#### 2.7.1 Configure Telegram

1. Talk to `@BotFather`; create a bot and copy the token.
2. In the MotorGuard app, go to **Settings** → **Telegram**.
3. Paste the token and a **Chat ID** (private chat, group, or channel).
4. Toggle **Telegram enabled** on.
5. Click **Save**. The backend tests the connection (`getMe`); if ok, the status badge turns green.

#### 2.7.2 Understand notification behaviour

| Situation | Message sent |
|---|---|
| NORMAL → WARNING (first time) | `WARNING` |
| WARNING → CRITICAL | `CRITICAL` |
| CRITICAL → WARNING (recovery in progress) | `RECOVERY` (includes improved status) |
| CRITICAL → NORMAL | `RECOVERY` |
| Device offline (no telemetry/heartbeat) | `DEVICE_OFFLINE` if `telegramNotifyDeviceOffline` is on |
| Operator clicks **Test** in Telegram Center | `TEST` |
| Simulation generates an event | `WARNING`/`CRITICAL` only if `telegramNotifySimulated=true` |

#### 2.7.3 Cooldown and dedup

- After a WARNING or CRITICAL message is sent, a **300 s** (configurable) cooldown starts. Re‑triggering the
  same state within the window produces a `SKIPPED` log entry — no duplicate message.
- Only one ACTIVE event per device+type exists; the notification service refuses to send again for the same
  event type until the event is resolved and a new transition occurs.

#### 2.7.4 Manual retry

If a Telegram send failed (network, provider error), the log shows `FAILED` with a **Retry** button.
Clicking it resets the eligibility counter and attempts another send (still subject to the 3‑attempt automatic
limit, but manual retries increment the `attempts` counter).

### 2.8 Adjust thresholds

1. Go to **Settings**.
2. Modify **Warning threshold**, **Fault threshold**, **Recovery threshold**, cooldown, intervals, retention, or Telegram options.
3. Click **Save**.
4. Validation enforces: `0 ≤ recovery < warning < fault`; intervals within bounds.
5. New thresholds apply to future evaluations; existing readings keep their stored thresholds for audit.

### 2.9 Export data

- **Telemetry CSV:** On the **Analytics** or **Logs** page, click **Export telemetry CSV**. The file downloads with
  columns: `timestamp,device_identifier,raw_adc,vibration_value,warning_threshold,fault_threshold,warning_state,fault_state,motor_status,condition,source`.
- **Events CSV:** On the **Faults** page, click **Export events CSV**. Columns: `id,device_identifier,event_type,severity,description,vibration_value,threshold_value,status,started_at,resolved_at,acknowledged_at,source`.

### 2.10 Change theme (dark/light/system)

- Click the **theme selector** in the header (or the app follows the OS preference when set to `system`).
- The CSS variables `--bg`, `--surface`, `--accent` and the normal/warning/critical colors update instantly.

---

## 3. Simulation User Guide

If the backend is booted with `SEED_DEMO_DEVICE=true` (default) and the simulation device `MOTORGUARD-SIM-001`
exists, the following controls appear on the Dashboard and in the **Simulation** section of the navigation.

### 3.1 Start / stop simulation

- **Start** — begins emitting telemetry at the configured `simulationIntervalMs` (default 2 s). The device
  identifier `MOTORGUARD-SIM-001` appears ONLINE. The condition cycles through the selected mode.
- **Stop** — emission stops; existing readings/events remain in the database. The device status reverts to whatever
  its last contact indicates.

### 3.2 Scenario modes

| Mode | Behaviour |
|---|---|
| `NORMAL` | Vibration stays near the normal band (±10 % around warningThreshold − 200). |
| `RAMP_UP` | Amplitude increases ~50 units per tick, wrapping from CRITICAL back to NORMAL. |
| `WARNING` | Vibration hovers just above the warning threshold. |
| `CRITICAL` | Vibration hovers just above the fault threshold. |
| `SPIKE` | One high reading (≈ faultThreshold + 200) then returns to the previous target. |
| `RECOVERY` | Amplitude decays toward the normal band each tick. |

Select a mode from the **Scenario** dropdown (or use `POST /api/simulation/scenario { "mode": "..." }`).

### 3.3 Single step

- **Step** emits exactly one reading now, without starting the interval. Useful for deterministic manual testing.
- The returned `condition` follows the same evaluation logic as hardware telemetry.

### 3.4 Disconnect / reconnect

- **Disconnect** marks the simulated device OFFLINE immediately, creates a `DEVICE_OFFLINE` event, and stops
  telemetry. Active motor faults are **retained** (not auto-resolved).
- **Reconnect** marks the device ONLINE, resolves its offline event, and resumes telemetry.

### 3.5 Simulation and Telegram

- By default `telegramNotifySimulated=false`. If you enable it, simulation scenarios will attempt Telegram
  messages according to the normal dedup/cooldown rules.
- Set `telegramNotifySimulated=true` in Settings if you want to test the full flow with synthetic data.

### 3.6 Simulation safety note

- Simulation is **for monitoring and testing only**. It does not control the motor.
- The offline timeout (`offlineTimeoutSeconds`, default 60 s) applies: if the simulated device stops emitting,
  it is marked OFFLINE after that window.
- Active motor events from a previous scenario are **not** cleared when a new scenario starts; they persist
  until resolved by recovery or operator action.

---

## 4. Browser and Accessibility Notes

- The UI uses Tailwind CSS for responsive layouts; it works at 320px mobile width and up to 1920px+.
- All color conveyance (condition badges) has a text fallback via `aria-label` and the badge text itself.
- Forms are labelled; error messages are announced by screen readers.
- The theme switch respects `prefers-color-scheme` when set to `system`.
- Keyboard navigation: Tab moves between interactive elements; Space/Enter activates buttons and toggles.

---

## 5. Glossary

| Term | Definition |
|---|---|
| `condition` | Server‑evaluated state: NORMAL, WARNING, CRITICAL, OFFLINE, UNKNOWN. |
| `hysteresis` | Recovery threshold (`1700`) is lower than warning (`1800`) so a CRITICAL condition can settle to WARNING without oscillating. |
| `cooldown` | Per‑device, per‑notification-type timer (default 300 s) that suppresses duplicate Telegram messages. |
| `dedup` | Guarantees exactly one ACTIVE event per device+type (WARNING or CRITICAL). |
| `source` | Provenance of a reading/event: `HARDWARE` (ESP32) or `SIMULATED` (software). |
| `recoveryThreshold` | 1700 — a reading at or below this value resolves a CRITICAL/WARNING event. |
| `offlineTimeoutSeconds` | 60 — after this many seconds without telemetry/heartbeat, the device is marked OFFLINE. |
| `telemetryIntervalMs` | 2000 — how often the ESP32 sends a telemetry payload. |
| `simulationIntervalMs` | 2000 — how often the simulation emits a synthetic reading. |
| `vibrationValue` | Relative vibration units (ADC counts by default). |
| `rawAdc` | 12‑bit ADC sample (0–65535). |
| `motor_status` | Device‑reported/inferred: RUNNING, STOPPED, UNKNOWN. |
| `event_type` | WARNING, CRITICAL, DEVICE_OFFLINE, DEVICE_RECONNECTED, RECOVERY. |
| `severity` | INFO, WARNING, CRITICAL (presentation layer). |
| `conditionEvaluator` | The function that maps `(value, thresholds, previousCondition)` → one of the five conditions. |