# MotorGuard — Project Overview

**Version:** 1.0.0  
**Status:** Implemented reference platform  
**Document owner:** Systems architecture  
**Last updated:** 2026-11-18

---

## 1. Executive Summary

MotorGuard is an end-to-end condition-monitoring platform for a small 5 V brushed DC motor. A piezoelectric
sensor disc, an LM358 instrumentation stage, an RC envelope detector and an LM393 dual comparator produce a
conditioned vibration signal and two hardware threshold states. An ESP32 dev board samples those signals,
attaches device identity and telemetry metadata, and posts JSON to a Node.js backend over Wi-Fi. The backend
validates and persists telemetry, evaluates the motor condition with hysteresis, opens and resolves fault
events, pushes live updates to a React dashboard over Socket.IO, and sends deduplicated Telegram alerts and
recovery notifications.

The system is deliberately a **threshold-based early-warning system**. It does not perform machine learning,
predictive maintenance, calibrated vibration measurement, or automatic motor shutdown.

## 2. Motivation

Small DC motors in bench rigs, toy-grade mechanisms and light industrial equipment degrade through bearing
wear, imbalance, loose mounts and brush/commutator wear. All of these manifest as a change in vibration
amplitude. A technician watching a motor intermittently cannot detect a slowly rising trend, and a motor that
fails unattended can damage its mount or load.

A low-cost sensor plus an ESP32 can observe vibration continuously and raise an early warning long before
catastrophic failure. What such a system cannot do — without a calibrated accelerometer and a validated
calibration procedure — is report physical units. The platform therefore keeps measurements in **relative
vibration units** (ADC counts or a normalized intensity) and labels thresholds as configuration, not physics.

## 3. Problem Statement

1. Vibration condition of small motors is judged subjectively and intermittently.
2. Comparator-only hardware alarms are local: they produce a buzzer and LEDs but no history, no remote
   visibility and no escalation.
3. Low-cost piezoelectric front ends are uncalibrated, noisy and drifty; naive software that treats raw ADC
   counts as `mm/s²` produces misleading engineering claims.
4. Operators need to distinguish a motor that is genuinely healthy from one whose transmitter simply stopped
   reporting — silence is not recovery.
5. Alerts must not become noise: an alert per telemetry packet is worse than no alert.

## 4. Proposed Solution

| Layer | Solution |
|---|---|
| Sensing | Piezo disc + LM358 amplifier + rectifier/envelope stage → analog intensity; LM393 comparators → WARNING/FAULT digital states |
| Edge | ESP32 samples ADC with configurable averaging, reads two opto/pull-up-protected comparator inputs, posts JSON telemetry and heartbeats with a per-device secret |
| Ingestion | Express + Zod validation, per-device authentication, rate limiting, SQLite persistence |
| Evaluation | Server-side state machine (`NORMAL/WARNING/CRITICAL/UNKNOWN/OFFLINE`) with hysteresis, fault priority, event lifecycle |
| Realtime | Socket.IO broadcast of telemetry, condition changes, events, device status and notification results |
| Notification | Telegram Bot API service with cooldown, deduplication, retries and delivery logs |
| Presentation | React/TypeScript industrial dashboard: live chart, analytics, logs, fault console, Telegram center, device management, settings, health |
| Verification | Simulation service that generates marked synthetic telemetry, plus unit/integration/UI tests |

## 5. Objectives

- O1: Acquire motor vibration data continuously from an ESP32 and persist it with source attribution.
- O2: Evaluate motor condition server-side with explicit thresholds and fault-over-warning priority.
- O3: Detect, record, acknowledge and resolve motor fault events with clear lifecycle timestamps.
- O4: Deliver real-time visibility with no page refresh, and historical analytics with configurable ranges.
- O5: Notify operators through Telegram on genuine state transitions only, with deduplication and retries.
- O6: Keep uncalibrated data honest: relative units, configurable scaling, explicit hardware/simulation labels.
- O7: Allow full functional testing without physical hardware through backend-generated simulation.
- O8: Operate securely: hashed passwords and device secrets, protected API, rate limiting, no secret exposure.

## 6. Functional Requirements

| ID | Requirement |
|---|---|
| FR-01 | The system shall ingest telemetry via `POST /api/devices/:id/telemetry` authenticated with a per-device secret. |
| FR-02 | The system shall persist every accepted reading with raw ADC, vibration value, thresholds, comparator states, motor status, evaluated condition, source and timestamp. |
| FR-03 | The system shall evaluate condition as CRITICAL when fault state is asserted or vibration ≥ fault threshold; WARNING when warning state is asserted or vibration ≥ warning threshold; NORMAL otherwise. |
| FR-04 | The system shall give fault state priority over warning state. |
| FR-05 | The system shall resolve an active event only when vibration falls to or below the recovery threshold (hysteresis), or when an operator manually resolves it. |
| FR-06 | The system shall open exactly one ACTIVE event per device and event type; repeated abnormal readings update the existing event instead of creating duplicates. |
| FR-07 | The system shall mark a device OFFLINE when no telemetry or heartbeat arrives within the configured offline timeout, without closing active motor faults. |
| FR-08 | The system shall send Telegram notifications for NORMAL→WARNING, →CRITICAL and recovery transitions, subject to enabling, cooldown and deduplication. |
| FR-09 | The system shall log every Telegram delivery attempt with status, error and attempt count, and support retry. |
| FR-10 | The system shall allow operators to acknowledge active events. |
| FR-11 | The system shall stream telemetry, condition changes, events, device status and Telegram delivery updates over Socket.IO. |
| FR-12 | The system shall export telemetry and events as CSV. |
| FR-13 | The system shall let an administrator register, edit, rotate the secret of, and delete devices. |
| FR-14 | The system shall run a backend simulation service with scenarios NORMAL, RAMP_UP, WARNING, CRITICAL, SPIKE, RECOVERY, DISCONNECT and RECONNECT. |
| FR-15 | The system shall mark all simulated readings, events and notifications with `source = SIMULATED`. |
| FR-16 | The system shall enforce `0 < recoveryThreshold < warningThreshold < faultThreshold` for backend alert thresholds. |
| FR-17 | The system shall retain telemetry for a configurable number of days and prune older rows on a schedule. |
| FR-18 | The system shall expose system health diagnostics including database, sockets, device connectivity and recent errors. |

## 7. Non-Functional Requirements

| ID | Requirement |
|---|---|
| NFR-01 | Local startup with a single command (`npm run dev`) for backend and frontend. |
| NFR-02 | Responsive layout usable from 360 px mobile to wide desktop. |
| NFR-03 | Dashboard updates propagate within one telemetry interval (default 2 s) under normal load. |
| NFR-04 | API responses under 300 ms at p95 for a single-device history query of 5 000 points on local SQLite. |
| NFR-05 | Secrets (JWT secret, Telegram token, device secrets) never returned by list/detail APIs or committed. |
| NFR-06 | Passwords hashed with scrypt (64-byte key, per-user salt); device secrets stored as SHA-256 hashes. |
| NFR-07 | All telemetry input validated and bounded; malformed payloads rejected with 400/422 and a structured error. |
| NFR-08 | Telegram failures never fail telemetry ingestion. |
| NFR-09 | WCAG 2.1 AA intent: semantic landmarks, labelled controls, visible focus, non-color status text. |
| NFR-10 | Telemetry storage pruned by retention policy; no unbounded growth of high-frequency samples. |
| NFR-11 | Deterministic, testable evaluation logic isolated from HTTP and database layers. |
| NFR-12 | Compatibility: Node.js ≥ 22.5 (uses built-in `node:sqlite`), modern evergreen browsers. |

## 8. System Boundaries

**In scope**

- Motor vibration acquisition and backend ingestion.
- Condition evaluation, event lifecycle and operator acknowledgement.
- Real-time dashboard, analytics, logs, exports and device management.
- Telegram escalation with delivery audit.
- Simulation of all telemetry and fault paths.
- Local/LAN deployment with documented production hardening notes.

**Out of scope**

- Motor control, relay drivers or automatic shutdown. MotorGuard is read-only with respect to the motor.
- Calibrated physical units (`mm/s`, `mm/s²`, `g`) and accelerometer-grade frequency analysis.
- Machine learning, anomaly models, RUL estimation or "AI prediction".
- Multi-tenant SaaS, SSO, mobile native apps.
- Firmware OTA updates and remote comparator threshold adjustment.

## 9. Hardware Overview

| Ref | Component | Role |
|---|---|---|
| M1 | 5 V brushed DC hobby motor | Plant under observation |
| S1 | Piezoelectric vibration disc | Vibration transducer, mV-level output |
| U1 | LM358 op-amp | Non-inverting amplification of the piezo signal |
| D1/R1/C1 | Rectifier + RC network | Envelope detection → smoothed intensity |
| U2 | LM393 dual comparator | Warning and fault threshold comparators |
| RV1/RV2 | Trimpots | Physical comparator threshold adjustment |
| MCU | ESP32 DevKit V1 / WROOM-32 | Sampling, Wi-Fi, HTTP telemetry |
| LED-G/Y/R | Status LEDs | Local NORMAL / WARNING / CRITICAL indication |
| Q1+BUZ | BC547 + 5 V active buzzer | Local audible alarm |
| PS1 | 2×18650 + LM2596 buck | Isolated ~5 V motor/analog supply |
| PS2 | Laptop USB | ESP32 supply and serial console during development |

Safety-critical wiring notes:

- LM393 outputs are **open collector**. They require pull-ups (e.g. 10 kΩ to 3.3 V) before reaching ESP32
  GPIOs. A 5 V-referenced comparator output must never be wired directly to an ESP32 pin. Level shifting
  (divider or opto-isolator) or 3.3 V pull-ups are mandatory.
- The motor supply and the ESP32 supply are separate. Common ground is required for the analog and
  comparator signals, but motor transients must be decoupled (bulk capacitance, star ground) to avoid
  false comparator triggering.
- GPIO assignments and ADC attenuation are configuration, not constants. See `docs/ESP32_INTEGRATION.md`.

## 10. Software Overview

| Component | Stack | Responsibility |
|---|---|---|
| `backend/` | Node.js, TypeScript, Express 4, Socket.IO 4, Zod, `node:sqlite` | API, telemetry pipeline, evaluation, events, notifications, simulation |
| `frontend/` | React 18, TypeScript, Vite 6, Tailwind 3, Recharts, TanStack Query, Socket.IO client | Operator console |
| `firmware/esp32/` | Arduino C++ (ESP32 core) | Sensing, payload construction, HTTP transport, reconnection |
| `docs/` | Markdown + Mermaid | Architecture, API, schema, operations |
| `tests/` (per package) | Vitest, Supertest, React Testing Library | Verification |

**Database decision.** A hand-written SQL migration layer over Node's built-in `node:sqlite` driver is used
instead of Prisma. Rationale: zero native compilation on Windows/Linux, a single-file database that is trivial
to back up, and migrations that are readable SQL. The layer provides versioned migrations
(`backend/src/database/migrations`) and a `schema_migrations` ledger, satisfying the migration-capability
requirement without an engine download at install time.

## 11. Main Features

1. **Live operational dashboard** — system status, motor condition, current intensity, thresholds,
   connectivity, last telemetry, counters, notification status, live chart, recent events and alerts.
2. **Vibration analytics** — 5 min / 15 min / 1 h / 24 h / custom ranges, average, min, max, peak, event
   markers, threshold overlays, source filtering.
3. **Vibration logs** — paginated, searchable, filterable history with CSV export.
4. **Fault monitoring** — ACTIVE/ACKNOWLEDGED/RESOLVED lifecycle, acknowledgement, triggered thresholds,
   recovery timestamps, offline events that never masquerade as recovery.
5. **Telegram alert center** — configuration status, bot verification, test send, delivery history, failed
   retry, per-type counts.
6. **ESP32 device management** — registration, editing, secret rotation, deletion, diagnostics, test telemetry.
7. **System settings** — thresholds with validation, recovery hysteresis, intervals, offline timeout,
   notification policy and retention.
8. **System health** — backend/database/socket/Telegram diagnostics and recent server or device failures.
9. **Simulation mode** — clearly labelled synthetic telemetry driving the same pipeline as hardware.
10. **Authentication** — scrypt password hashing, JWT sessions, role-gated administration.

## 12. Expected Outcomes

- An operator can identify a deteriorating motor from a rising relative vibration trend and a WARNING event
  before it becomes a CRITICAL fault.
- Every abnormal condition has an auditable event with start, recovery and acknowledgement timestamps.
- Every escalation attempt is recorded with delivery outcome.
- The same dashboard works unchanged for simulated and real hardware telemetry, distinguished by source labels.
- The project is deployable on a laptop or LAN host with `.env` configuration only.

## 13. Known Limitations

1. **No calibrated units.** Values are ADC counts / relative intensity. Thresholds are empirical.
2. **No frequency-domain analysis.** A single envelope amplitude cannot separate bearing tones from mount
   resonance, load variation or supply ripple.
3. **Sampling limits.** ESP32 ADC is 12-bit, noisy, and non-linear near the rails; averaging reduces but does
   not remove this. Wi-Fi latency makes the effective sample rate unsuitable for spectral work.
4. **Backend thresholds ≠ comparator thresholds.** Settings changed in the UI affect server-side evaluation
   only. RV1/RV2 on the LM393 must be adjusted physically. No authenticated remote configuration protocol is
   implemented.
5. **No motor command channel.** `motorStatus` is device-reported/inferred, not measured by MotorGuard; the
   platform cannot start or stop the motor.
6. **Telegram depends on external availability.** Failures are retried and logged, not guaranteed.
7. **Single-node deployment.** Socket.IO runs in-process; horizontal scaling would require a shared adapter.
8. **SQLite concurrency.** Adequate for a bench-scale deployment with one device; not intended for
   high-frequency multi-device fleets.
9. **Firmware example, not safety-certified firmware.** Watchdog behaviour, TLS pinning and provisioning are
   documented but must be validated for any real installation.
