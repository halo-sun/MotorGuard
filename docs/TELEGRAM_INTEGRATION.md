# MotorGuard — Telegram Integration

**Service:** Telegram Bot API (`https://api.telegram.org`)  
**Implementation:** `backend/src/telegram/*`  
**Configuration:** environment variables only

---

## 1. Architecture

```mermaid
sequenceDiagram
    participant DEV as ESP32 / Simulation
    participant API as Telemetry ingest
    participant EV as Condition evaluator
    participant ES as Event service
    participant NS as Notification service
    participant DB as SQLite
    participant TG as Telegram Bot API
    participant UI as Alert Center

    DEV->>API: telemetry
    API->>EV: evaluate
    EV->>ES: transition (WARNING / CRITICAL / RECOVERY)
    ES->>NS: notify(intent)
    NS->>NS: enabled? configured? cooldown? duplicate?
    alt suppressed
        NS->>DB: INSERT telegram_logs (SKIPPED, reason)
    else send
        NS->>DB: INSERT telegram_logs (PENDING)
        NS->>TG: POST /bot<token>/sendMessage
        TG-->>NS: ok / error
        NS->>DB: UPDATE (SENT | FAILED)
    end
    NS-->>UI: socket telegram:log
    NS-->>API: (async, never blocks response)
```

Key property: notifications are triggered only by **state transitions**, never by individual readings. A
CRITICAL motor that keeps reporting CRITICAL produces one alert (plus operator-visible active event), not one
message every two seconds.

## 2. Bot Creation (BotFather)

1. Open Telegram and message `@BotFather`.
2. Send `/newbot`.
3. Provide a display name, e.g. `MotorGuard Alerts`.
4. Provide a username ending in `bot`, e.g. `motorguard_alerts_bot`.
5. BotFather returns a token like `123456789:AAExampleTokenValueDoNotCommit`.
6. Store it only in `.env` as `TELEGRAM_BOT_TOKEN`.

Do not paste the token into chat, screenshots, issues or frontend code. If leaked, revoke it with
`/revoke` in BotFather and update `.env`.

## 3. Token Configuration

```dotenv
TELEGRAM_BOT_TOKEN=123456789:AA...
TELEGRAM_CHAT_ID=-1001234567890
TELEGRAM_ENABLED=true
TELEGRAM_API_BASE=https://api.telegram.org
```

The backend lazily reads the token through `env.ts`; the value is never serialized. `TELEGRAM_ENABLED` is the
master switch. The runtime setting `telegramEnabled` (Settings page) can disable sends while keeping
configuration intact; both must be true for a send.

## 4. Chat ID Configuration

| Destination | How to obtain |
|---|---|
| Private chat | Message the bot, then `GET https://api.telegram.org/bot<token>/getUpdates` and read `message.chat.id` |
| Group | Add the bot to the group, send a message, read the negative `chat.id` from `getUpdates` |
| Public channel | Use `@channelusername` after adding the bot as an administrator |
| Diagnostic | `POST /api/telegram/verify` performs `getMe`; delivery failures are shown in the Alert Center |

Groups and channels require the bot to have permission to post. A `403` from Telegram is logged with the
provider description (e.g. "bot was kicked from the group chat").

## 5. Secure Backend-Only Token Storage

- Token exists only in process environment and is passed directly to `fetch`.
- No endpoint returns it; `GET /api/telegram/status` returns `configured`, `enabled`, bot username (public) and
  a masked chat id (`***7890`).
- Logs redact `/bot<token>/` paths: a custom `sanitizeTelegramError` strips the token from any provider error.
- Frontend never receives the token, never calls Telegram directly, and has no code path that could.
- `.env` is git-ignored; `.env.example` contains empty placeholders.
- Use a dedicated bot for this deployment so revocation does not affect other systems.

## 6. Notification Templates

Plain text is used (no `parse_mode`) to avoid escaping failures and HTML injection from device names.

**Warning**

```
⚠️ MOTORGUARD WARNING

Motor: Main Test Motor
Device: MOTORGUARD-ESP32-001
Vibration: 1950
Warning Threshold: 1800
Status: WARNING
Time: 2026-11-18 10:34:12 UTC

Please inspect the motor.
```

**Critical**

```
🚨 MOTORGUARD CRITICAL FAULT

Motor: Main Test Motor
Device: MOTORGUARD-ESP32-001
Vibration: 3050
Critical Threshold: 2800
Status: CRITICAL
Time: 2026-11-18 10:35:02 UTC

Immediate inspection recommended.
```

**Recovery**

```
✅ MOTORGUARD RECOVERY

Motor: Main Test Motor
Device: MOTORGUARD-ESP32-001
Condition: NORMAL
Previous event: CRITICAL
Vibration: 1620
Recovery Threshold: 1700
Time: 2026-11-18 10:39:44 UTC

The vibration level has returned below the configured recovery threshold.
```

**Device offline**

```
📡 MOTORGUARD DEVICE OFFLINE

Device: MOTORGUARD-ESP32-001
Last seen: 2026-11-18 10:40:00 UTC
Offline timeout: 60 s

No telemetry or heartbeat received. Active motor faults are retained.
```

**Test**

```
✅ MOTORGUARD TEST NOTIFICATION

Telegram integration is configured correctly.
Sent at: 2026-11-18 10:41:00 UTC
```

Vibration values are printed as relative units to one decimal when fractional, with no physical unit suffix.
Motor name comes from `devices.motor_name`; device from `devices.device_identifier`.

## 7. Warning / Critical / Recovery Behaviour

| Transition | Notified type | Notes |
|---|---|---|
| NORMAL → WARNING | `WARNING` | Cooldown applies |
| WARNING → CRITICAL | `CRITICAL` | Warning event resolved; critical alert sent |
| CRITICAL → WARNING | `RECOVERY` | Includes "improved to WARNING"; no new critical |
| WARNING → NORMAL | `RECOVERY` if `telegramNotifyRecovery` | Resolves warning event |
| CRITICAL → NORMAL | `RECOVERY` | Resolves critical event |
| CRITICAL → CRITICAL | none | Event updated, no notification per reading |
| ONLINE → OFFLINE | `DEVICE_OFFLINE` if `telegramNotifyDeviceOffline` | Fault events remain ACTIVE |
| OFFLINE → ONLINE | none (audit event only) | Avoids redundant "back online" noise |

Recovery is explicit: a device that stops transmitting does not produce recovery. Only a reading at or below
`recoveryThreshold` (or an operator manual resolution) resolves a fault.

## 8. Deduplication and Cooldown

Two independent guards:

1. **Event dedup** — one ACTIVE event per device/type. The notification service refuses to send again for the
   same `event_id` and `notification_type` when a `SENT` or `PENDING` row exists.
2. **Cooldown** — per `(device_id, notification_type)`, default 300 s (`telegramCooldownSeconds`, configurable
   0–3600). If the last `SENT` row is newer than the window, the attempt is recorded as `SKIPPED` with
   `error_message = 'cooldown'`.

Additional suppression reasons: `disabled` (setting/env), `not_configured` (missing token/chat id),
`simulation_not_allowed` (`telegramNotifySimulated=false`), `duplicate_event`.

Suppressed attempts are intentionally persisted: an operator asking "why was no message sent?" can see the
exact reason instead of an empty log.

## 9. Retry Handling

- First attempt is inline (asynchronous from the request) with an 8 s timeout.
- Failures set `delivery_status=FAILED`, `attempts=1`, `next_retry_at = now + 30 s`.
- The monitor loop retries every 10 s where `attempts < 3`, `delivery_status='FAILED'` and
  `next_retry_at <= now`. Backoff: 30 s, 90 s, 180 s.
- Manual retry: `POST /api/telegram/retry/:id` resets eligibility and attempts once more regardless of backoff
  (still capped at 3 automatic attempts; manual retries increment `attempts` and are recorded).
- Never retried: `SKIPPED` rows (suppression is a policy decision, not a failure).
- Retry does not create a new event; it updates the existing delivery row so history stays truthful.

## 10. Delivery Logs

`telegram_logs` is the audit trail. The Alert Center shows:

| Column | Source |
|---|---|
| Created | `created_at` |
| Type | `notification_type` |
| Device | joined `device_identifier` |
| Status | `delivery_status` badge |
| Attempts | `attempts` |
| Sent | `sent_at` |
| Error / reason | `error_message` |
| Source | HARDWARE / SIMULATED |
| Action | Retry (FAILED only) |

Counters in `GET /api/telegram/status`: sent, failed, pending, skipped, and per-type warning/critical/recovery
totals over the last 7 days.

## 11. Configuration Testing

1. **Verify credentials** — `POST /api/telegram/verify` calls `getMe`.
   - Success: `{ ok: true, botUsername: "motorguard_alerts_bot" }`.
   - Failure: `{ ok: false, error: "Unauthorized" }` (sanitized).
2. **Send test message** — `POST /api/telegram/test` with optional `{ "message": "..." }`.
   - Requires configuration; otherwise `422 TELEGRAM_NOT_CONFIGURED`.
   - Logs a `TEST` notification and returns the delivery row.
3. **End-to-end** — enable Telegram, start simulation, switch to WARNING: one `WARNING` message; switch to
   CRITICAL: one `CRITICAL` message; switch to RECOVERY: one recovery message.
4. **Cooldown test** — re-trigger the same state inside the cooldown window: no message, a `SKIPPED` log.
5. **Failure test** — set an invalid token, send a test: `FAILED` row with sanitized error, telemetry still
   ingested successfully, retry available.

## 12. Privacy and Security

- Message content includes device names, motor name, relative vibration values and timestamps. Treat Telegram
  as an external processor of operational data; do not use personal data in device or motor names.
- Bot token grants full control of the bot. Store it in a secret manager or protected `.env` with restrictive
  file permissions; rotate on any suspicion of exposure.
- The backend only makes outbound HTTPS calls; it does not accept Telegram webhooks, so no inbound exposure is
  required.
- Rate limits: Telegram tolerates ~30 messages/s per bot; MotorGuard's cooldown makes this a non-issue.
- Delivery logs retain message text. Configure `retentionDays` for readings and prune logs manually if message
  content is sensitive.
- Never send secrets, IP addresses beyond operational need, or credentials in messages.
