import crypto from 'node:crypto';
import { hashPassword } from '../auth/password';
import { generateDeviceSecret, hashSecret } from '../auth/device-secret';
import { all, get, run } from '../database/query';
import { DEFAULT_SETTINGS, type Settings } from '../services/settings';
import { SIM_DEVICE_ID, ensureSimulatedDevice } from '../services/devices';

const now = (): string => new Date().toISOString();

function ensureSetting(key: keyof Settings, value: string | number): void {
  const existing = get<{ setting_value: string }>('SELECT setting_value FROM system_settings WHERE setting_key = ?', [key]);
  // Existing settings are authoritative: values changed from the UI must
  // survive restarts. Defaults only seed a fresh database.
  if (existing) return;
  run('INSERT INTO system_settings (setting_key, setting_value, updated_at) VALUES (?, ?, ?)', [key, String(value), now()]);
}

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function envBoolean(name: string, fallback: boolean): boolean {
  const raw = (process.env[name] || '').trim().toLowerCase();
  if (raw === '') return fallback;
  return raw === 'true' || raw === '1' || raw === 'yes';
}

export function bootstrap(): void {
  const existingUser = get<{ id: string }>('SELECT id FROM users LIMIT 1');
  if (!existingUser) {
    const username = process.env.ADMIN_USERNAME || 'admin';
    const password = process.env.ADMIN_PASSWORD || '';
    if (password.length < 8) throw new Error('ADMIN_PASSWORD must be at least 8 characters.');
    run("INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, 'ADMIN', ?)", [
      crypto.randomUUID(),
      username,
      hashPassword(password),
      now(),
    ]);
    console.log(`[bootstrap] Created initial administrator '${username}'.`);
  }

  const seed: Record<keyof Settings, string | number> = {
    warningThreshold: envNumber('WARNING_THRESHOLD', DEFAULT_SETTINGS.warningThreshold),
    faultThreshold: envNumber('FAULT_THRESHOLD', DEFAULT_SETTINGS.faultThreshold),
    recoveryThreshold: envNumber('RECOVERY_THRESHOLD', DEFAULT_SETTINGS.recoveryThreshold),
    telemetryIntervalMs: envNumber('TELEMETRY_INTERVAL_MS', DEFAULT_SETTINGS.telemetryIntervalMs),
    simulationIntervalMs: envNumber('SIMULATION_INTERVAL_MS', DEFAULT_SETTINGS.simulationIntervalMs),
    offlineTimeoutSeconds: envNumber('OFFLINE_TIMEOUT_SECONDS', DEFAULT_SETTINGS.offlineTimeoutSeconds),
    telegramCooldownSeconds: envNumber('TELEGRAM_COOLDOWN_SECONDS', DEFAULT_SETTINGS.telegramCooldownSeconds),
    retentionDays: envNumber('RETENTION_DAYS', DEFAULT_SETTINGS.retentionDays),
    telegramEnabled: String(envBoolean('TELEGRAM_ENABLED', DEFAULT_SETTINGS.telegramEnabled)),
    telegramNotifyRecovery: String(DEFAULT_SETTINGS.telegramNotifyRecovery),
    telegramNotifyDeviceOffline: String(DEFAULT_SETTINGS.telegramNotifyDeviceOffline),
    telegramNotifySimulated: String(DEFAULT_SETTINGS.telegramNotifySimulated),
    simulationEnabled: String(DEFAULT_SETTINGS.simulationEnabled),
  };
  for (const [key, value] of Object.entries(seed) as Array<[keyof Settings, string | number]>) {
    ensureSetting(key, value);
  }

  if (envBoolean('SEED_DEMO_DEVICE', true)) {
    const identifier = process.env.SEED_DEVICE_IDENTIFIER || 'MOTORGUARD-ESP32-001';
    const existingDemo = get<{ id: string }>('SELECT id FROM devices WHERE device_identifier = ?', [identifier]);
    if (!existingDemo) {
      const provided = (process.env.SEED_DEVICE_SECRET || '').trim();
      const generated = generateDeviceSecret();
      const rawSecret = provided || generated.raw;
      const secretHash = provided ? hashSecret(provided) : generated.hash;
      run(
        "INSERT INTO devices (id, device_name, device_identifier, device_secret_hash, status, firmware_version, motor_name, source, created_at, updated_at) VALUES (?, 'Bench Motor A', ?, ?, 'OFFLINE', '1.0.0', 'Main Test Motor', 'HARDWARE', ?, ?)",
        [crypto.randomUUID(), identifier, secretHash, now(), now()],
      );
      if (provided) {
        console.log(`[bootstrap] Seeded demo device "${identifier}" using SEED_DEVICE_SECRET.`);
      } else {
        console.log(`[bootstrap] Seeded demo device "${identifier}". One-time secret: ${rawSecret} (store it in your ESP32 secrets.h; it cannot be retrieved again).`);
      }
    }
  }

  ensureSimulatedDevice();

  const straySimulated = all<{ id: string }>("SELECT id FROM devices WHERE source = 'SIMULATED' AND id != ?", [SIM_DEVICE_ID]);
  for (const row of straySimulated) {
    run('DELETE FROM vibration_readings WHERE device_id = ?', [row.id]);
    run('DELETE FROM motor_events WHERE device_id = ?', [row.id]);
    run('UPDATE telegram_logs SET device_id = NULL WHERE device_id = ?', [row.id]);
    run('DELETE FROM devices WHERE id = ?', [row.id]);
  }
}
