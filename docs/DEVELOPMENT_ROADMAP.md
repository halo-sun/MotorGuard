# MotorGuard — Development Roadmap

## Phase 0 — Foundations (completed)
- [x] Repository scaffold: root `package.json`, `backend/package.json`, `frontend/package.json`, `.gitignore`, `.env.example`
- [x] `npm install --no-audit --no-fund` (442 packages)
- [x] Node v24.17.0, npm 11.17.0, git 2.54.0, Chrome installed
- [x] Vite 6.4.6, tsx v4.23.15 verified
- [x] Scaffolded `docs/` directory structure

## Phase 1 — Documentation (active)
- [x] `docs/PROJECT_OVERVIEW.md` — requirements, FR-01..FR-18, NFRs, hardware table, safety wiring, limitations
- [x] `docs/SYSTEM_ARCHITECTURE.md` — tiers, architecture/sequence/ER diagrams, socket event table, error matrix, deployment
- [x] `docs/FRONTEND_SPECIFICATION.md` — routes, component tree, design tokens, states, a11y, interactions
- [x] `docs/BACKEND_SPECIFICATION.md` — module layout, endpoint catalogue, Zod validation ranges, evaluation/event tables, monitor loop, Telegram behavior, config reference
- [x] `docs/DATABASE_SCHEMA.md` — table definitions, indexes, constraints, retention, migration strategy, seed data
- [x] `docs/ESP32_INTEGRATION.md` — hardware pinout, Wi-Fi, protocol, configurable GPIO, sensor acquisition, comparator handling, auth, reconnection, offline handling, heartbeat, testing
- [x] `docs/TELEGRAM_INTEGRATION.md` — bot creation, token config, chat ID, templates, dedup/cooldown/retry, delivery logs, behaviour table
- [x] `docs/API_REFERENCE.md` — full REST contract (20+ endpoints), error envelope, auth, pagination, rate limits, CSV exports
- [x] `docs/SECURITY_AND_DEPLOYMENT.md` — data classification, threat model, deployment hardening, secrets mgmt, incident response
- [x] `docs/TESTING_AND_VALIDATION.md` — unit/integration/acceptance categories, test fixtures, validation/lint commands, CI skeleton, manual verification checklist
- [x] `docs/DOCUMENTATION_CHECKLIST.md` — *(this checklist)*
- [x] `docs/USER_GUIDE.md` — *(next: operator-facing guide)*
- [ ] `docs/DEVELOPMENT_ROADMAP.md` — *(this file)*
- [ ] All 12 docs complete; checklist cross-checked

## Phase 2 — Backend Implementation
### 2.1 Core scaffolding
- [ ] `backend/src/index.ts` entry, Vite/tsconfig build config
- [ ] `backend/src/config/env.ts` — read env, validate required fields, type-safe defaults
- [ ] `backend/src/database/migrations/` — migration files `001_init.sql` and future-placeholders
- [ ] `backend/src/database/query.ts` — thin wrapper around `node:sqlite` DatabaseSync with pragmas
- [ ] `backend/src/database/seeds.ts` — idempotent admin, settings, demo device, simulation device

### 2.2 Auth module
- [ ] `backend/src/auth/password.ts` — `scrypt` hash, `scrypt` verify (constant-time)
- [ ] `backend/src/auth/jwt.ts` — `jsonwebtoken` HS256 sign/verify, 12 h expiry
- [ ] `backend/src/auth/device-secret.ts` — SHA-256(secret + pepper), constant-time compare, one-time secret reveal
- [ ] `backend/src/middleware/auth.ts` — Express middleware: `jwtAuth`, `deviceSecretAuth`, role checks

### 2.3 API routes (as documented)
- [ ] `GET /api/auth/login`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`
- [ ] `GET /api/health`, `GET /api/health/details`
- [ ] `GET /api/dashboard/summary`
- [ ] Telemetry: `GET /api/telemetry/latest|history|stats`
- [ ] Devices: `GET/POST /api/devices`, `GET/PUT/DELETE /api/devices/:id`, `POST /api/devices/:id/rotate-secret|test-telemetry`, `GET /api/devices/:id/diagnostics`
- [ ] Ingest: `POST /api/devices/:id/telemetry|heartbeat`
- [ ] Events: `GET /api/events`, `POST /api/events/:id/acknowledge`, `POST /api/events/:id/resolve`
- [ ] Telegram: `GET /api/telegram/status|logs`, `POST /api/telegram/test|retry/:id|verify`
- [ ] Settings: `GET/PUT /api/settings`
- [ ] Simulation: `GET /api/simulation/status`, `POST /api/simulation/start|stop|scenario|disconnect|reconnect|step`
- [ ] Export: `GET /api/export/telemetry.csv|events.csv`

### 2.4 Evaluation & condition monitor
- [ ] `backend/src/evaluation/conditionEvaluator.ts` — NORMAL/WARNING/CRITICAL with hysteresis per spec
- [ ] `backend/src/monitor/tick.ts` — periodic tick: read settings, evaluate latest reading, create/update events, handle recovery/offline, prune old readings
- [ ] `backend/src/monitor/index.ts` — start/stop, interval from settings, safe from Express request cycle

### 2.5 Telegram service
- [ ] `backend/src/telegram/service.ts` — sendMessage, cooldown check, dedup, retry loop, delivery log management
- [ ] `backend/src/telegram/templates.ts` — warning/critical/recovery/offline/test plain-text messages
- [ ] `backend/src/telegram/monitor-integration.ts` — hook into condition monitor events

### 2.6 Socket.IO
- [ ] `backend/src/socket/index.ts` — namespace, auth from handshake `auth.token`, rooms per device, `ops` room
- [ ] Emit `telemetry:new`, `state:changed`, `event:new`, `event:updated`, `device:status`, `telegram:log`
- [ ] `frontend/src/socket/useSocket.ts` — hook for the frontend

### 2.7 Frontend (Phase 3, parallel)
- [ ] Design tokens (`tailwind.config.ts`, `src/styles/tokens.css`)
- [ ] shadcn/ui equivalent primitives (button, card, table, dialog, badge, alert)
- [ ] Lucide icons
- [ ] 9 pages: Login, Dashboard, Analytics, Logs, Faults, Telegram Center, Devices, Settings, Health

## Phase 3 — Frontend Implementation
### 3.1 Design system
- [ ] Tailwind 3.4 config with `--bg`, `--surface`, `--accent`, normal/warning/critical colors
- [ ] `lucide-react` import setup
- [ ] `clsx` + `tailwind-merge` for conditional classes

### 3.2 Components (reusable)
- [ ] `DashboardHeader`, `Card`, `Metric`, `ConditionBadge`, `EventList`, `TelegramAlertBanner`
- [ ] `Table`, `TableRow`, `TableCell` with sorting / resize
- [ ] `ChartComponent` using Recharts (line chart of recent readings, histogram of conditions)
- [ ] `SettingsForm` with Zod validation
- [ ] `DeviceForm`, `DeviceTable`

### 3.3 Pages
- [ ] `LoginPage` — form with username/password, error handling
- [ ] `DashboardPage` — condition summary, latest reading, quick stats, realtime socket updates
- [ ] `AnalyticsPage` — time-range picker, line chart, condition distribution
- [ ] `LogsPage` — reading history table, pagination, CSV export button
- [ ] `FaultsPage` — active events table, acknowledge/resolve buttons, event detail panel
- [ ] `TelegramCenterPage` — status, logs, test/retry controls, cooldown display
- [ ] `DevicesPage` — device table, register new, rotate secret, diagnostics, status badges
- [ ] `SettingsPage` — threshold inputs, interval toggles, Telegram config, retention, theme switch
- [ ] `HealthPage` — service status, recent errors, device comms, dependency health

### 3.4 Routing + Query
- [ ] `React Router 6` with `createBrowserRouter` / `MemoryRouter` for tests
- [ ] Route-level `useAsyncData` (TanStack Query) for API fetches
- [ ] `useQuery` for telemetry, events, settings; `useMutation` for post actions
- [ ] Optimistic updates on acknowledge/resolve and Telegram retry

### 3.5 Real-time via Socket.IO
- [ ] `useSocket` hook joins device room + `ops` room on login
- [ ] Listen for `telemetry:new`, `state:changed`, `event:new`, `telegram:log`
- [ ] Update condition badge, latest reading, event list, Telegram log entry
- [ ] Reconnect handling, exponential backoff

### 3.6 Testing
- [ ] Vitest + RTL for components (form validation, condition badge, settings form)
- [ ] End-to-end via Cypress or Playwright (if budget allows); otherwise manual checklist

## Phase 4 — ESP32 Firmware
### 4.1 Firmware delivery
- [ ] `firmware/esp32/motorguard_esp32.ino` complete (all sections from the integration guide)
- [ ] `firmware/esp32/README.md` — build, flash, troubleshooting
- [ ] `firmware/esp32/secrets.example.h` — template, git-ignored
- [ ] `firmware/esp32/secrets.h` — user-created, not tracked

### 4.2 Testing
- [ ] Backend-only test without hardware (curl telemetry POST, verify dashboard condition)
- [ ] Bench test with analog circuit (RV1/RV2 adjustment, comparator states)
- [ ] Offline/online toggle verification
- [ ] Failure tests: wrong secret, backend down, malformed payload

## Phase 5 — Finalization
### 5.1 Build & deployment
- [ ] `npm run build` succeeds for both back and front
- [ ] `npm run start` serves production build
- [ ] Dockerfile produces a lean image
- [ ] Root `README.md` with dev command (`npm run dev`), build (`npm run build`), start (`npm run start`), test (`npm run test`), typecheck (`npm run typecheck`), db:reset
- [ ] `.env.example` has all documented placeholders
- [ ] `.gitignore` covers node_modules, dist, .env*, backend/data/, *.db*, logs, tsbuildinfo

### 5.2 Documentation checklist
- [ ] All 12 docs complete and cross-checked
- [ ] Checklist file lists every doc with ✓/✗ status
- [ ] No TODO stubs remain in any doc
- [ ] Accuracy limits documented (no ML/AI, no 5 V direct to GPIO, no auto shutdown, no fake hardware data)

### 5.3 Validation
- [ ] `npm run test` (all unit + integration, 80 %+ coverage)
- [ ] `npm run typecheck` (no errors)
- [ ] `npm run build` (both workspaces)
- [ ] Manual verification checklist (Section 8 of TESTING_AND_VALIDATION.md) passed
- [ ] curl / smoke tests for every API contract row
- [ ] Telegram integration test (config → test → cooldown → retry)
- [ ] ESP32 simulation test via `POST /api/devices/:id/telemetry` with correct secret

### 5.4 Completion report
- [ ] Honest list of checks run, failures encountered, and resolutions
- [ ] No invented calibration/units; all values are ADC counts / relative
- [ ] No ML/AI claims
- [ ] No automatic motor shutdown implication
- [ ] Root `README.md`, `.env.example`, `.gitignore` present and correct
- [ ] One dev command, one production build command
- [ ] Secrets not committed