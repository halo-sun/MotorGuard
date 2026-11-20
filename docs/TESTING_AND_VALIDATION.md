# MotorGuard — Testing and Validation

**Philosophy:** deterministic backend, bounded integration, no fake frontend data. All verification runs against the real
API and database; unit tests exercise pure functions and edge cases; integration tests use an in-memory SQLite
fixture or a transient file database.

---

## 1. Test Structure

```
backend/
  src/
    __tests__/          Vitest unit tests (pure logic, no DB)
    __integration__/    Supertest integration tests (DB + HTTP)
    database/           Migration + seed scripts
tests/                Acceptance scripts (curl / CLI)
frontend/
  src/
    __tests__/          RTL tests + Vitest component tests
    __e2e__/           Cypress or Playwright (if/when needed)
```

### 1.1 Unit tests (vitest)

- Location: `backend/src/__tests__/`
- Run: `npm run test -w backend` (or `cd backend && npx vitest run`)
- Coverage target: **80 %** on instrumented files (excludes generated Prisma client, migration code)
- Test patterns: describe/it/beforeEach, mock SQLite with `better-sqlite3` in CI, or use the
  `node:sqlite` mock adapter.

### 1.2 Integration tests (Supertest)

- Location: `backend/src/__integration__/`
- Run: `npm run test:integration -w backend` (or start the server first, then `supertest` scripts)
- Start the server in the background: `npm run dev -w backend &` then run the test file.
- Each test file opens a fresh in-memory or temp-file SQLite database (via migration runner) so tests are
  fully isolated and clean up after themselves.

### 1.3 Acceptance / CLI scripts

- Location: `tests/`
- Run: `node tests/acceptance/*.mjs` (ESM) or `bash tests/acceptance/*.sh`
- Verify end-to-end flows: login → device register → telemetry → events → settings → telegram.
- No mocks: all calls hit the real HTTP server and SQLite database.

---

## 2. Unit test categories

| Category | Example |
|---|---|
| `conditionEvaluator` | Given a reading with `value=1950`, `warningThreshold=1800`, `faultThreshold=2800`, `recoveryThreshold=1700`, `previousCondition='NORMAL'` → `WARNING`. |
| `thresholdValidator` | Given `{warningThreshold: 1800, faultThreshold: 2800}` → `422 INVALID_SETTINGS` when `recovery >= warning`. |
| `telegramService` | Given a SKIPPED row, the next retry respects cooldown. |
| `jwtService` | `scrypt` compare produces `true` for matching passwords and `false` for non-matching, constant-time. |
| `migration runner` | Applied migrations are idempotent on re-run; unapplied new files are applied in order. |
| `csvExporter` | Columns match the spec; no spreadsheet formula injection characters. |

### 2.1 Example: conditionEvaluator test

```ts
import { describe, it, expect } from 'vitest';
import { evaluateCondition } from '../conditionEvaluator';

describe('conditionEvaluator', () => {
  it('NORMAL → WARNING when value >= warning and previous is NORMAL', () => {
    expect(evaluateCondition(1950, 1800, 2800, 1700, 'NORMAL')).toBe('WARNING');
  });
  it('CRITICAL → WARNING when value between warning and fault, previous CRITICAL → hysteresis hold', () => {
    expect(evaluateCondition(2500, 1800, 2800, 1700, 'CRITICAL')).toBe('WARNING'); // hysteresis
  });
  it('CRITICAL stays CRITICAL when value >= fault', () => {
    expect(evaluateCondition(3050, 1800, 2800, 1700, 'NORMAL')).toBe('CRITICAL');
  });
  it('value <= recovery → NORMAL regardless of previous', () => {
    expect(evaluateCondition(1600, 1800, 2800, 1700, 'CRITICAL')).toBe('NORMAL');
  });
  it('UNKNOWN previous behaves like NORMAL for hysteresis', () => {
    expect(evaluateCondition(1950, 1800, 2800, 1700, 'UNKNOWN')).toBe('WARNING');
  });
});
```

---

## 3. Integration test categories

| Category | Endpoints |
|---|---|
| Auth | `POST /api/auth/login`, `GET /api/auth/me` |
| Devices CRUD | `GET /api/devices`, `POST /api/devices`, `POST /api/devices/:id/test-telemetry` |
| Telemetry ingest | `POST /api/devices/:id/telemetry` |
| Events | `GET /api/events`, `POST /api/events/:id/acknowledge`, `POST /api/events/:id/resolve` |
| Settings | `GET /api/settings`, `PUT /api/settings` |
| Telegram | `GET /api/telegram/status`, `POST /api/telegram/test`, `POST /api/telegram/retry/:id` |
| Simulation | `GET /api/simulation/status`, `POST /api/simulation/start`, `POST /api/simulation/stop`, `POST /api/simulation/scenario` |
| Export | `GET /api/export/telemetry.csv`, `GET /api/export/events.csv` |

### 3.1 Acceptance flow (one example script)

`tests/acceptance/01_auth_and_device.mjs`:

```mjs
import { createServer } from '../backend/src/server.js';
import { execSync } from 'child_process';

// start fresh DB
execSync('cd backend && npx tsx db/reset.ts'); // or: npm run db:reset -w backend

const server = await createServer();
await new Promise(r => setTimeout(r, 500)); // let migrations settle

// 1. Login
const loginRes = await fetch('http://localhost:4000/api/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'Admin' })
});
const { token } = await loginRes.json();
if (!token) throw new Error('login failed');

// 2. Register device
const devRes = await fetch('http://localhost:4000/api/devices', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`
  },
  body: JSON.stringify({
    deviceName: 'Bench Motor A',
    deviceIdentifier: 'MOTORGUARD-ESP32-001',
    motorName: 'Main Test Motor'
  })
});
const { device, deviceSecret } = await devRes.json();
if (!deviceSecret) throw new Error('secret not returned');

// 3. Send telemetry
const telRes = await fetch(`http://localhost:4000/api/devices/${device.id}/telemetry`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-Device-Secret': deviceSecret
  },
  body: JSON.stringify({ vibrationValue: 1950, rawAdc: 1950, motorStatus: 'RUNNING' })
});
const { condition } = await telRes.json();
console.log('condition after telemetry:', condition); // should be WARNING

// 4. Check dashboard summary
const dashRes = await fetch('http://localhost:4000/api/dashboard/summary', {
  headers: { Authorization: `Bearer ${token}` }
});
const dash = await dashRes.json();
console.log('dashboard condition:', dash.condition);
console.log('active events:', dash.activeEvents);
```

---

## 4. Test data fixtures

- Admin credentials from `.env` (test helper reads them).
- Demo device: `device_identifier = 'MOTORGUARD-ESP32-001'`, secret = `motorguard-demo-device-secret`.
- Simulation device: `device_identifier = 'MOTORGUARD-SIM-001'`, `source = 'SIMULATED'`.
- All fixture data is scoped to the test; migrations clean up after each file (transaction rollback or DB recreation).

---

## 5. Simulated data disclaimer

- Unit/integration tests may generate readings/events with `source = 'SIMULATED'` so that the evaluation and
  Telegram logic branches are covered without hardware.
- When `telegramNotifySimulated = false` (default), Telegram test/retry actions are blocked and the test
  verifies the `422 TELEGRAM_NOT_CONFIGURED` / SKIPPED behaviour.
- Tests that need simulation must set `TELEGRAM_ENABLED=true`, `TELEGRAM_BOT_TOKEN=...`, `TELEGRAM_CHAT_ID=...`
  in the test environment, or mock the API calls.

---

## 6. Validation / linting

| Command | Scope | Notes |
|---|---|---|
| `npm run typecheck -w backend` | TypeScript compile | Fails on `any` expansion; target `ES2022`, `lib ES2020` |
| `npm run typecheck -w frontend` | TSX/Vite | Same |
| `npm run lint -w backend` | ESLint (airbnb-base + custom rules) | |
| `npm run lint -w frontend` | ESLint + React hooks | |
| `npm run test -w backend -- --coverage` | Vitest with Istanbul | Generate coverage report in `coverage/` |
| `npm run test -w frontend -- --coverage` | Vitest + RTL | |
| `npm run build -w backend` | `tsc -b` | Fails on types / missing imports |
| `npm run build -w frontend` | `tsc -b && vite build` | |

---

## 7. CI (GitHub Actions) — skeleton

```yaml
name: CI

on: [push, pull_request]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: '20' }
      - run: npm ci
      - run: npm run lint -- --max-warnings=0
      - run: npm run typecheck
      - run: npm run test -- --coverage
      - run: npm run build
```

No secrets are stored in CI; integration tests are skipped unless `RUN_INTEGRATION=1` and the required
environment variables are set.

---

## 8. Manual verification checklist

| # | Action | Expected |
|---|---|---|
| 1 | `npm run dev` starts both frontend and backend; browser opens `/login`. | Both processes running, no errors. |
| 2 | Login with admin / Admin. | JWT token returned; dashboard loads. |
| 3 | Register device `MOTORGUARD-ESP32-001`. | Device appears; secret shown once. |
| 4 | Send telemetry `vibrationValue: 1950`. | Dashboard shows WARNING; event appears as ACTIVE; (if Telegram enabled) one message sent. |
| 5 | Send another telemetry `vibrationValue: 1950` within cooldown. | No new Telegram message; log shows SKIPPED/cooldown. |
| 6 | Adjust `vibrationValue: 3100`. | Dashboard shows CRITICAL; new CRITICAL event (only one active). |
| 7 | Reduce to `vibrationValue: 1600` after cooldown. | Dashboard returns to NORMAL; RECOVERY Telegram sent; critical event resolved. |
| 8 | Stop simulation / disconnect device. | Device shows OFFLINE after timeout; active fault retained (not auto-resolved). |
| 9 | Reconnect / start simulation. | Device ONLINE; offline event resolved. |
| 10 | Export telemetry CSV. | File downloads; columns match spec; no formula injection. |
| 11 | Settings: change `warningThreshold` to 2000, save. | Backend validates (`recovery < warning < fault`); all existing readings keep stored thresholds; dashboard uses new thresholds for future evaluations. |
| 12 | Health page loads; recent errors panel shows none (or from system_logs). | Page renders without error. |

These checklists are not exhaustive but cover the critical paths a new operator would exercise.
---

## 9. Executed verification for this build

The following checks were run in the development environment (Linux, Node 22) against the
implemented code, not just planned.

| Check | Command | Result |
|---|---|---|
| Backend typecheck | `npm run typecheck -w backend` | Pass |
| Frontend typecheck | `npm run typecheck -w frontend` | Pass |
| Backend production build | `npm run build -w backend` | Pass |
| Frontend production build | `npm run build -w frontend` | Pass (Vite, 2092 modules) |
| Backend unit tests | `npm run test -w backend` | 3 files, 18 tests pass |
| Frontend unit tests | `npm run test -w frontend` | 1 file, 5 tests pass |
| API boot and login | `GET /api/health`, `POST /api/auth/login` | 200, JWT issued |
| Dashboard summary | `GET /api/dashboard/summary` | Condition, counters, thresholds and recent events returned |
| Simulation engine | `POST /api/simulation/start`, `/scenario`, `/step` | Continuous readings in 2 s cadence, labelled `SIMULATED` |
| Event lifecycle | Scenario transitions NORMAL → WARNING → CRITICAL → WARNING → RECOVERY | Events created once per state, resolved at recovery, no duplicates |
| Settings persistence | Change settings, restart backend | Values survive restart; simulation resumes when enabled |
| Stale/downgrade handling | Stop data flow, switch CRITICAL → WARNING | Condition becomes UNKNOWN after the offline timeout; critical downgrades to warning in the warning band |
| Device lookup | `GET /api/telemetry/latest?deviceId=unknown` | `404 NOT_FOUND` |
| Realtime gateway | Unauthenticated Socket.IO handshake | Rejected; authenticated dashboard sockets receive telemetry |
| Browser smoke test | Vite dev server + login + dashboard | Login page renders, JWT stored, dashboard renders live chart with realtime link |

### Not verified in this environment

- **Physical ESP32 / analog front end** — no hardware attached. Firmware compiles only against the
  documented Arduino libraries and is verified by inspection, not on a device.
- **Live Telegram delivery** — no bot token or chat id available. The service, templates, cooldown,
  deduplication, retry and delivery logging are unit-tested; end-to-end delivery requires credentials.
- **Calibrated vibration units** — deliberately not implemented; values remain relative units until a
  physical calibration procedure exists.
