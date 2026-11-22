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
| `frontend/` | Vercel (static) | Vite build output plus SPA rewrites |
| `backend/` | A host with a persistent disk | Express + `node:sqlite` + long-lived Socket.IO |

Vercel serves the SPA only. Its serverless runtime cannot host this backend: there is no persistent
filesystem for the SQLite file and no WebSocket upgrade support. The SPA therefore calls the backend
directly over HTTPS/WSS, so the backend must allow the Vercel origin through `CORS_ORIGINS`.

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
`/events/12` survive a refresh. If an `/api` rewrite is added later, it must come before that rule.

### Frontend build variables

Vite inlines these into the bundle at build time. Set them for Production and Preview in the Vercel
project, then redeploy — editing them afterwards has no effect until a new build runs.

| Variable | Example | Purpose |
| --- | --- | --- |
| `VITE_API_URL` | `https://api.motorguard.example` | REST and CSV origin, no trailing slash |
| `VITE_SOCKET_URL` | `https://api.motorguard.example` | Socket.IO origin, no trailing slash |

Leaving them empty makes the app call its own origin, which only works behind a reverse proxy
(`npm run dev` relies on the Vite proxy for exactly that). `frontend/.env.example` lists both for
local builds against a remote backend.

### Backend CORS

`CORS_ORIGINS` is an exact-match allowlist shared by the REST API and Socket.IO:

```bash
CORS_ORIGINS=https://motorguard.vercel.app,https://dashboard.example.com
```

List every deployed frontend origin (production, preview deployments, custom domain), comma-separated,
with no wildcards, paths or trailing slashes. Requests without an `Origin` header — curl, the ESP32 —
are always allowed.

### Backend hosting options

| Option | Notes |
| --- | --- |
| VPS with Nginx/Caddy + systemd | Full control; TLS and WebSocket proxying are straightforward |
| Render or Railway | Mount a persistent disk for `DATABASE_PATH`; free tiers sleep |
| Fly.io | Attach a volume for the SQLite file |
| Docker anywhere | `npm run build -w backend` then `npm start`, port from `PORT` |

Every host needs Node ≥ 22.5, a writable directory for the SQLite file (`DATABASE_PATH`, for example
`/data/motorguard.db` on a mounted volume), the backend variables from `.env.example`, and public
HTTPS/WSS. Browsers block mixed content, so an `https://` frontend cannot call an `http://` API.

### Optional same-origin API

To keep REST calls same-origin, add this rewrite above the SPA fallback and leave `VITE_API_URL` empty:

```json
{ "source": "/api/(.*)", "destination": "https://api.motorguard.example/api/$1" }
```

Socket.IO still needs `VITE_SOCKET_URL` pointing at the backend: Vercel rewrites and serverless
functions do not carry WebSocket upgrades.

### Operational notes

- Use a strong `JWT_SECRET`, a unique `ADMIN_PASSWORD` and rotate device secrets after provisioning.
- Back up the SQLite file (plus `-wal`/`-shm` when live) or use SQLite's online backup API.
- Keep `.env`, `secrets.h`, database files and logs out of version control (already covered by `.gitignore`).
- Terminate TLS before exposing the API beyond a trusted network; the API is HTTP-only by design for LAN use.

## Verification performed

- `npm run typecheck -w backend` — passes.
- `npm run typecheck -w frontend` — passes.
- `npm run build -w frontend` — passes (Vite production build).
- `npm run test -w backend` — 18 unit tests pass (threshold state machine, scrypt hashing, Telegram templates).
- `npm run test -w frontend` — 5 unit tests pass (formatting, condition/severity helpers).
- `npm run build -w backend` — passes.
- Backend boot, login, dashboard summary, simulation start/scenario, telemetry history and event
  creation were exercised against the running API.

Real ESP32 hardware and a live Telegram bot were not available in this environment; both integrations
are implemented and can be verified with the procedures in `docs/ESP32_INTEGRATION.md` and
`docs/TELEGRAM_INTEGRATION.md`.
