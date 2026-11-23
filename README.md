# MotorGuard

**IoT-based motor vibration fault detection and early-warning platform.**

MotorGuard monitors a small 5 V DC motor through a piezoelectric vibration sensor, analog
conditioning, LM393 comparators and an ESP32. It stores telemetry, evaluates threshold-based
motor conditions, raises warning/critical events, sends Telegram alerts and visualises everything
in a dark industrial operations console.

> Vibration values are **relative, ADC-derived units**. They are not mm/s, mm/s² or g until the
> analog front end is calibrated against a reference accelerometer.

---

## 1. Feature overview

- Live dashboard: motor condition, vibration intensity, thresholds, device connectivity, counters.
- Simulated bench device with normal / ramp-up / warning / critical / spike / recovery scenarios,
  plus disconnect and reconnect controls. Simulated data is always labelled `SIMULATED`.
- Vibration analytics: 5 min / 15 min / 1 h / 24 h / custom ranges, average, min, max, peak and trend.
- Vibration logs: filter, search, sort, paginate and export CSV.
- Fault monitoring: warning and critical events with acknowledge/resolve workflow and recovery tracking.
- Telegram alert centre: bot verification, test notification, delivery logs, retry, cooldown and dedupe.
- ESP32 device management: registration, one-time secret issuance/rotation, editing, deletion,
  diagnostics and test telemetry injection.
- Settings: thresholds with validation (recovery < warning < critical), cadence, offline timeout,
  retention, Telegram policy and theme.
- System health: backend/database/socket/device/telegram diagnostics and recent errors.
- JWT authentication, device-secret authentication, rate limiting, input validation and CORS allow-list.
- Real-time updates over Socket.IO; no page refresh required.

## 2. Architecture

```
ESP32 (Wi-Fi) --HTTP POST--> Express API --SQLite--> persistent history
                                     |--> event state machine --> Telegram Bot API
                                     |--> Socket.IO ----------> React dashboard
LM393 comparators --> ESP32 GPIO (open-collector, pulled up)
```

- `backend/` — Node.js + TypeScript, Express, Socket.IO, `node:sqlite`, Zod-free explicit validation,
  JWT auth, Telegram service, simulation engine.
- `frontend/` — React + TypeScript + Vite, Tailwind CSS, Lucide icons, Recharts, React Router,
  TanStack Query, Socket.IO client.
- `firmware/esp32/` — Arduino IDE example firmware.
- `docs/` — 13 specification documents (overview, architecture, frontend, backend, schema, ESP32,
  Telegram, API reference, security, testing, roadmap, user guide, checklist).

See `docs/SYSTEM_ARCHITECTURE.md` for Mermaid diagrams.

## 3. Requirements

- Node.js **22.5+** (the backend uses the built-in `node:sqlite` module; Node 22 prints an
  experimental-feature warning, which is expected).
- npm 10+.
- Optional: Arduino IDE with the ESP32 board package and the ArduinoJson library.

## 4. Installation

```bash
git clone <repository-url> MotorGuard
cd MotorGuard
npm install
cp .env.example .env
```

Edit `.env` before the first start:

```dotenv
PORT=4000
JWT_SECRET=replace-with-at-least-32-random-characters
ADMIN_USERNAME=admin
ADMIN_PASSWORD=choose-a-password-at-least-8-chars
SEED_DEMO_DEVICE=true
SEED_DEVICE_SECRET=choose-a-device-secret
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
TELEGRAM_ENABLED=false
```

Generate a JWT secret with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

## 5. Environment configuration

| Variable | Purpose |
| --- | --- |
| `PORT` | Backend HTTP port (default 4000) |
| `CORS_ORIGINS` | Comma-separated allowed browser origins |
| `DATABASE_PATH` | SQLite file (relative paths resolve against `backend/`) |
| `JWT_SECRET` | JWT signing secret, minimum 32 characters |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | First-boot administrator |
| `SEED_DEMO_DEVICE`, `SEED_DEVICE_SECRET`, `SEED_DEVICE_IDENTIFIER` | Demo hardware device seed |
| `WARNING_THRESHOLD`, `FAULT_THRESHOLD`, `RECOVERY_THRESHOLD` | Initial backend thresholds |
| `TELEMETRY_INTERVAL_MS`, `SIMULATION_INTERVAL_MS` | Suggested/persisted cadence |
| `OFFLINE_TIMEOUT_SECONDS`, `RETENTION_DAYS` | Connectivity and retention policy |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_ENABLED`, `TELEGRAM_API_BASE` | Telegram integration |

Secrets are only read by the backend. They are never returned by the API or bundled into the frontend.

## 6. Database initialization

The SQLite schema is created automatically on first boot (WAL mode, foreign keys, indexes,
partial unique index preventing duplicate active warning/critical events per device). First boot also
creates the administrator, default settings, the demo hardware device and the simulated bench device.

Reset local data:

```bash
npm run db:reset
```

This deletes the database file; the next start re-seeds it. It refuses to run with
`NODE_ENV=production`.

## 7. Starting the backend

```bash
npm run dev:backend
# or
npm run build:backend && npm start
```

Health check: <http://localhost:4000/api/health>

The server also runs a 10-second monitor loop for offline detection, Telegram retries and pruning.

## 8. Starting the frontend

```bash
npm run dev:frontend
```

Open <http://localhost:5173>. Vite proxies `/api` and `/socket.io` to port 4000.

## 9. One command for both

```bash
npm run dev
```

Production build:

```bash
npm run build     # backend tsc + frontend vite build
npm start         # serves the backend (frontend dist can be served by any static host)
```

## 10. Login setup

Use `ADMIN_USERNAME` / `ADMIN_PASSWORD` from `.env`. The administrator is created only when the
`users` table is empty. To create a different first administrator, change the variables before the
first boot or reset the database.

## 11. Simulation mode

1. Sign in as the administrator.
2. On the dashboard, press **Start simulation** in the Simulation bench panel.
3. Switch scenarios: Normal, Ramp up, Warning, Critical, Spike, Recovery.
4. Use **Disconnect** / **Reconnect** to test offline events, and **Inject reading** for a single sample.

Simulated readings are generated by the backend simulation engine, stored with `source = SIMULATED`,
run through the same event/notification pipeline, and are never mixed into hardware telemetry without
a visible source label. Telegram notifications for simulated data are disabled by default
(`telegramNotifySimulated`).

## 12. ESP32 integration

See `firmware/esp32/README.md` and `docs/ESP32_INTEGRATION.md`.

1. Register the device in **Devices** and copy the one-time secret.
2. Copy `firmware/esp32/secrets.h.example` to `secrets.h`, set Wi-Fi, backend LAN URL, identifier and secret.
3. Adjust GPIO constants for your wiring.
4. Flash and open the serial monitor at 115200 baud.

The firmware sends `POST /api/devices/:id/telemetry` with `X-Device-Secret` and periodic heartbeats.
LM393 outputs are open-collector: use pull-ups and never feed 5 V into ESP32 GPIOs.

## 13. Telegram bot setup

1. In Telegram, message **@BotFather** → `/newbot` → copy the token.
2. Send a message to your bot, then open
   `https://api.telegram.org/bot<TOKEN>/getUpdates` to find your `chat_id`.
3. Put `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` in `.env` and restart the backend.
4. In **System Settings**, enable Telegram alerts. In **Telegram Alerts**, press **Verify bot** and **Send test**.

Alerts are sent only on event transitions (NORMAL→WARNING, →CRITICAL, →NORMAL), with cooldown,
deduplication, persisted delivery logs, skipped-reason logging and bounded retries. Delivery failures
never break telemetry ingestion.

## 14. Troubleshooting

| Symptom | Check |
| --- | --- |
| `JWT_SECRET must be set` | `.env` exists and `JWT_SECRET` is ≥ 32 characters |
| Backend starts on port 0 | Set `PORT=4000`; the server falls back to 4000 if the value is invalid |
| Login fails after changing credentials | Users are seeded once; reset the DB or create the user manually |
| Device stays OFFLINE | Check identifier, `X-Device-Secret`, LAN URL and the offline timeout |
| No Telegram messages | Token/chat id set, alerts enabled, cooldown elapsed, check delivery logs |
| `Cannot reach the MotorGuard backend` | Backend not running on port 4000 or proxy misconfigured |
| Charts empty | No telemetry in range — start the simulation or send ESP32 data |
| SQLite experimental warning | Expected on Node 22; not an error |

## 15. Deployment

### Topology

| Piece | Runs on | Why |
| --- | --- | --- |
| `frontend/` | Vercel (static) | Vite build output plus SPA rewrites. Supabase provides the backend (Postgres, Auth, Realtime) via the JavaScript SDK. |

Supabase replaces the custom Express + SQLite backend. All data (devices, telemetry, events, settings, Telegram logs) lives in Supabase Postgres. Auth is handled by Supabase Auth (email/password, social logins). Realtime updates use Supabase Realtime subscriptions over WebSocket. |

### Supabase project

A Supabase project is required. Set these environment variables in the Vercel project (Dashboard → Settings → Environment Variables):

| Variable | Value |
| --- | --- |
| `VITE_SUPABASE_URL` | `https://ljvwijsvutoizclneygn.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | `sb_publishable_skHIWSNcEMikSjv8SMuf0w_VQULv2dT` |

These are read at build time by Vite and available as `import.meta.env.VITE_SUPABASE_URL` and
`import.meta.env.VITE_SUPABASE_ANON_KEY`. The Supabase anon key is public-safe; the service_role key
should never be committed to the frontend repo.

### Vercel project

The repository-root `vercel.json` is already configured for the monorepo:

| Setting | Value |
| --- | --- |
| Root Directory | repository root (`.`) — not `frontend/` |
| Framework | Vite (from `vercel.json`) |
| Install Command | `npm ci` |
| Build Command | `npm run build -w frontend` |
| Output Directory | `frontend/dist` |
| Node.js | 22.x (`engines` requires ≥ 22.5) |

The catch-all rewrite sends any path without a matching file to `index.html`, so deep links such as
`/events/12` survive a refresh.

### Frontend build variables

Vite inlines these into the bundle at build time. Set them for Production and Preview in the Vercel
project, then redeploy — editing them afterwards has no effect until a new build runs.

| Variable | Example | Purpose |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | `https://ljvwijsvutoizclneygn.supabase.co` | Supabase project URL, inlined at build time |
| `VITE_SUPABASE_ANON_KEY` | `sb_publishable_skHIWSNcEMikSjv8SMuf0w_VQULv2dT` | Supabase anon key, inlined at build time |
| `VITE_API_URL` | left empty (Supabase handles all API calls) |
| `VITE_SOCKET_URL` | left empty (Supabase Realtime handles WebSocket) |

Leaving `VITE_API_URL` and `VITE_SOCKET_URL` empty is the standard configuration for the Supabase
replacement mode. If you keep a separate backend, set these to the backend's HTTPS origin.

### Backend hosting — no longer required

The custom Express + SQLite backend has been replaced by Supabase. No VPS, Docker, or persistent disk
is needed for the backend. If you need a custom API or additional services, you can add them alongside
Supabase, but the core MotorGuard data, auth, and realtime are fully managed by Supabase.

### Operational notes

- Use Supabase Auth for user management (email/password, Google, GitHub). User roles (ADMIN/OPERATOR)
  are stored in the `public.users` table or managed via Supabase edge functions.
- Telegram notifications still require `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` in the backend
  environment (outside the frontend repo). These are not bundled into the frontend.
- User passwords are hashed by Supabase Auth; never store plaintext passwords.
- The Supabase project URL and anon key are public-safe; the service_role key should never be committed
  to the frontend repo or version control.
- Back up the Supabase project via the Supabase dashboard or `pg_dump` if you need external backups.
- Monitor Supabase usage limits (database rows, concurrent realtime connections, function executions).

### Known differences from the original SQLite backend

| Feature | Original (SQLite) | Supabase replacement |
| --- | --- | --- |
| Database | Local SQLite file | Postgres via Supabase (cloud-hosted) |
| Auth | Custom JWT + device secrets | Supabase Auth (email/password, social) +
  device-secret flow for ESP32 telemetry |
| Realtime | Socket.IO over TCP | Supabase Realtime (WebSocket-based) |
| Simulation engine | Express + in-memory | Supabase + edge function or external worker |
| Telegram | Backend service with retry loop | Supabase Functions or external service |
| ESP32 device secrets | Generated per-device, stored in SQLite | Generated per-device, stored in Supabase Postgres |
| Retention | SQL DELETE queries | Supabase row-level TTL or manual deletion |

### Migration note

To migrate existing SQLite data to Supabase, use the Supabase dashboard SQL editor or `pg_dump`/psql to
transfer the following tables: `users`, `devices`, `vibration_readings`, `motor_events`, `telegram_logs`,
`system_settings`. After migration, re-seed the simulation state and regenerate device secrets for any
registered ESP32 devices.

## Verification performed

- `npm run typecheck -w frontend` — passes.
- `npm run build -w frontend` — passes (Vite production build).
- `npm run test -w frontend` — 5 unit tests pass (formatting, condition/severity helpers).
- Frontend builds successfully from the monorepo root with `VITE_SUPABASE_URL` and
  `VITE_SUPABASE_ANON_KEY` set in Vercel env vars.
- All API calls are routed through the Supabase JavaScript SDK; no custom Express backend is required.
- Real ESP32 hardware and a live Telegram bot were not available in this environment; both integrations
  are implemented and can be verified with the procedures in `docs/ESP32_INTEGRATION.md` and
  `docs/TELEGRAM_INTEGRATION.md`, adapted for Supabase-backed storage.
