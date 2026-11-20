# MotorGuard — Security and Deployment

**Executive summary:** MotorGuard is a local bench monitor for motor vibration. It does **not** control the
motor, does not perform automatic shutdown, and does not expose secrets. The threat model assumes a trusted
 LAN/bench environment with an operator who has console access. Production hardening requires additional
 measures.

---

## 1. Data Classification

| Data | Classification | Retention | Sensitivity |
|---|---|---|---|
| Vibration readings | Operational | 30 days (configurable) | Low |
| Motor events | Operational/Audit | Indefinite | Medium (contains timestamps, motor names) |
| Telegram delivery logs | Operational/Audit | Indefinite | Medium |
| User credentials | Auth | Until rotation | High |
| Device secrets | Per-device | Until rotation | High |
| System settings | Config | Persistent | Medium |

### 1.1 Never stored in plain text

- **Passwords**: Node `scrypt` (N=16384, r=8, p=1) with 16-byte salt, 64-byte derived key.
- **Device secrets**: `SHA-256(secret + pepper)`, pepper = first 16 bytes of `JWT_SECRET`. Secret is
  returned once at device registration only; thereafter it is only verified.
- **JWT_SECRET**: From environment; never logged, never returned by API.
- **Telegram token**: From environment; redacted in all error output.

---

## 2. Threat Model

| Threat | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Telegram token leak | Medium | High (unauthorized messages) | Bot token only in process env; masked in logs; rotate via `/revoke` |
| JWT_SECRET exposure | Medium | High (token forgery) | Never logged; 12 h expiry; rotation invalidates all sessions |
| Device secret exposure | Low | Medium (unauthorized telemetry) | One-time secret at registration; rotate from Devices page; constant-time compare |
| Unauthenticated telemetry | Low | Low (fake readings) | `X-Device-Secret` or JWT required; per-device secret scope |
| SQLite DB tampering | Low | Medium | WAL mode, `busy_timeout`, foreign-key cascade on delete |
| Open HTTP on LAN | Low | Low (bench only) | Documented as acceptable for prototype; use reverse proxy + TLS for LAN deployment |
| Default/weak passwords | Low | High | Admin credentials from env vars; no public registration |
| Default device secrets leaked in repo | Medium | High | `.env` and `secrets.h` are git-ignored; rotate after any exposure |

### 2.1 Secrets management

- `.env` and `.env.local` are git-ignored; only `.env.example` is committed, with placeholder values.
- `secrets.h` on the ESP32 is git-ignored; users create it from `secrets.example.h`.
- After any suspicious event, rotate `JWT_SECRET`, the affected device secret, and the Telegram token.

---

## 3. Deployment Architecture

### 3.1 Recommended stack

| Component | Recommended | Notes |
|---|---|---|
| OS | Linux (Ubuntu 22.04+) or macOS | Windows Subsystem for Linux also works |
| Runtime | Node.js 20 LTS or 22 LTS | Node 20+ has built-in `node:sqlite` |
| Web server | Built-in Express (no reverse proxy required for bench) | For production, behind nginx/Caddy with TLS |
| TLS termination | nginx, Caddy, Traefik, Cloudflare Tunnel | Front the Express server; websockets + Socket.IO need sticky sessions or proper config |
| Socket.IO | Standard Node setup; `cors` origin must include the frontend URL | For LAN, `cors: "*"` is acceptable |
| Database | SQLite in `data/motorguard.db` (WAL mode) | Backups: copy `motorguard.db` and `-wal`/`-shm` after clean shutdown |
| Logging | `pino` (JSON) to `stdout` or `logs/motorguard.log` | Rotation via `pino-transport` or external `logrotate` |
| Process manager | `systemd`, `pm2`, or Docker `restart: unless-stopped` | `concurrently` with `npm run dev` for local dev only |

### 3.2 Dockerfile (reference)

```dockerfile
FROM node:22-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm install --production
COPY . .
RUN npx tsc -b

FROM node:22-alpine
WORKDIR /app
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/package*.json ./
RUN npm prune --production
ENV NODE_ENV=production
ENV PORT=4000
EXPOSE 4000
CMD ["node", "dist/server.js"]
```

### 3.3 Environment matrix

| Variable | Required | Default | Description |
|---|---|---|---|
| `PORT` | no | 4000 | Server port |
| `JWT_SECRET` | yes (dev) | `motorguard-dev-password-change-me` | 32-byte minimum, for HS256 |
| `JWT_EXPIRES_IN` | no | `12h` | Token lifetime |
| `ADMIN_USERNAME` | yes | `admin` | Login name |
| `ADMIN_PASSWORD` | yes | `Admin` | Scrypt-derived |
| `DATABASE_PATH` | no | `./data/motorguard.db` | SQLite absolute or relative to cwd |
| `TELEGRAM_BOT_TOKEN` | no | _(empty)_ | Set to enable Telegram |
| `TELEGRAM_CHAT_ID` | no | _(empty)_ | Target chat id |
| `TELEGRAM_ENABLED` | no | `false` | Master switch |
| `SEED_DEMO_DEVICE` | yes (first boot) | `true` | Create `MOTORGUARD-ESP32-001` |
| `SEED_DEVICE_SECRET` | yes if demo seeded | `motorguard-demo-device-secret` | One-time secret |
| `CORS_ORIGINS` | no | `http://localhost:5173` | Comma-separated; `*` for LAN dev |

---

## 4. Production Hardening Checklist

- [ ] Replace `JWT_SECRET` with a random 32+ byte value.
- [ ] Set `ADMIN_PASSWORD` to a strong value; rotate from environment, not through the UI first time.
- [ ] If Telegram enabled: configure `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` behind a secret manager.
- [ ] Enable `CORS_ORIGINS` with the exact frontend origin; avoid `*` in production.
- [ ] Set `retentionDays` appropriate for the deployment scale (30 days is a bench default).
- [ ] If exposing beyond LAN: terminate TLS at a reverse proxy; do not rely on Express `app.listen` on a public IP.
- [ ] Ensure the SQLite file and its `-wal`/`-shm` are owned by the process user and not world-readable.
- [ ] Schedule regular backups: `sqlite3 motorguard.db ".backup 'backup-$(date +%Y%m%d).db'"` or file copy after shutdown.
- [ ] Audit `system_logs` for `level=error` entries and correlate with operational incidents.
- [ ] Review `telegram_logs` for skipped/failed deliveries and ensure cooldown policy is understood.
- [ ] Document the motor‑guard separation: MotorGuard **does not** control the motor; it only monitors.
- [ ] Run `npm run security` if a vulnerability scanner is used.

---

## 5. User-facing Security Notes (embedded in UI)

- The Devices page warns before a secret is rotated: "Old secret stops working immediately. Record the new secret."
- The Settings page shows the threshold warning: "Backend alert thresholds only. LM393 comparator thresholds are set
  physically with RV1/RV2 and are not synchronized automatically."
- The Health page never discloses internal details (salt values, hashes, DB file paths) beyond `database: ok`.
- All API error messages are generic; stack traces are suppressed in production (`NODE_ENV=production`).

---

## 6. Incident Response

| Event | Action |
|---|---|
| Telegram token leaked | Revoke in BotFather; set new token in `.env`; restart server; audit `telegram_logs` for unauthorized sends. |
| JWT_SECRET leaked | Rotate secret; all existing sessions become invalid; re-login required. |
| Device secret leaked | Rotate from Devices page; new secret takes effect immediately for new POSTs; old secret stops working. |
| Database locked / busy | Check for concurrent writer processes; `busy_timeout=5000` mitigates transient contention. |
| Unexpected OFFLINE device | Check ESP32 power, Wi-Fi, and backend uptime. Resolution: reconnect or `POST /api/simulation/reconnect`. |

---

## 7. Legal & Compliance

- MotorGuard is open-source software; no export controls.
- No personal data is knowingly collected beyond device names and motor labels, which are under operator control.
- The project assumes no liability for motor failure, injury, or data loss resulting from use or misuse.
- By running MotorGuard, the operator acknowledges that the system does **not** perform automatic motor shutdown
  and that motor safety is their sole responsibility.