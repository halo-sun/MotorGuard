import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

interface Store {
  db: DatabaseSync;
  close(): void;
}

let store: Store | null = null;

export function initStore(dbPath?: string): DatabaseSync {
  if (store) return store.db;
  const p = dbPath || process.env.DATABASE_PATH || './data/motorguard.db';
  const dir = path.dirname(p);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(p);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;
    PRAGMA busy_timeout=5000;
    PRAGMA foreign_keys=ON;

    CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS users (id TEXT NOT NULL PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('ADMIN','OPERATOR')), created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS devices (id TEXT NOT NULL PRIMARY KEY, device_name TEXT NOT NULL, device_identifier TEXT NOT NULL UNIQUE, device_secret_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'OFFLINE' CHECK (status IN ('ONLINE','OFFLINE')), firmware_version TEXT, last_seen TEXT, source TEXT NOT NULL DEFAULT 'HARDWARE' CHECK (source IN ('HARDWARE','SIMULATED')), wifi_rssi INTEGER CHECK (wifi_rssi BETWEEN -120 AND 0), motor_name TEXT NOT NULL DEFAULT 'Main Test Motor', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS vibration_readings (id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE, raw_adc INTEGER CHECK (raw_adc BETWEEN 0 AND 65535), vibration_value REAL NOT NULL CHECK (vibration_value >= 0), warning_threshold REAL NOT NULL CHECK (warning_threshold > 0), fault_threshold REAL NOT NULL, warning_state INTEGER NOT NULL CHECK (warning_state IN (0,1)), fault_state INTEGER NOT NULL CHECK (fault_state IN (0,1)), motor_status TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (motor_status IN ('RUNNING','STOPPED','UNKNOWN')), condition TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (condition IN ('NORMAL','WARNING','CRITICAL','UNKNOWN')), source TEXT NOT NULL DEFAULT 'HARDWARE' CHECK (source IN ('HARDWARE','SIMULATED')), timestamp TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS motor_events (id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE, event_type TEXT NOT NULL CHECK (event_type IN ('WARNING','CRITICAL','DEVICE_OFFLINE','DEVICE_RECONNECTED','RECOVERY')), severity TEXT NOT NULL CHECK (severity IN ('INFO','WARNING','CRITICAL')), description TEXT NOT NULL, vibration_value REAL, threshold_value REAL, status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ACKNOWLEDGED','RESOLVED')), started_at TEXT NOT NULL, resolved_at TEXT, acknowledged_at TEXT, acknowledged_by TEXT, source TEXT NOT NULL DEFAULT 'HARDWARE' CHECK (source IN ('HARDWARE','SIMULATED')), last_notified_at TEXT);
    CREATE TABLE IF NOT EXISTS telegram_logs (id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, device_id TEXT REFERENCES devices(id) ON DELETE SET NULL, event_id INTEGER REFERENCES motor_events(id) ON DELETE SET NULL, notification_type TEXT NOT NULL CHECK (notification_type IN ('WARNING','CRITICAL','RECOVERY','DEVICE_OFFLINE','TEST')), message TEXT NOT NULL, recipient TEXT, delivery_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (delivery_status IN ('PENDING','SENT','FAILED','SKIPPED')), error_message TEXT, attempts INTEGER NOT NULL DEFAULT 0, sent_at TEXT, next_retry_at TEXT, created_at TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'HARDWARE' CHECK (source IN ('HARDWARE','SIMULATED')));
    CREATE TABLE IF NOT EXISTS system_settings (id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, setting_key TEXT NOT NULL UNIQUE, setting_value TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS system_logs (id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, level TEXT NOT NULL CHECK (level IN ('info','warn','error')), message TEXT NOT NULL, context TEXT, created_at TEXT NOT NULL);

    CREATE UNIQUE INDEX IF NOT EXISTS uq_events_active_motor ON motor_events(device_id, event_type) WHERE status IN ('ACTIVE','ACKNOWLEDGED') AND event_type IN ('WARNING','CRITICAL');
    CREATE INDEX IF NOT EXISTS idx_readings_device_time ON vibration_readings(device_id, timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_readings_timestamp ON vibration_readings(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_readings_source_time ON vibration_readings(source, timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_events_device_time ON motor_events(device_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_events_status ON motor_events(status);
    CREATE INDEX IF NOT EXISTS idx_events_started ON motor_events(started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_tg_logs_created ON telegram_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_tg_logs_status ON telegram_logs(delivery_status);
    CREATE INDEX IF NOT EXISTS idx_tg_logs_dedup ON telegram_logs(device_id, notification_type, sent_at DESC);
    CREATE INDEX IF NOT EXISTS idx_syslogs_created ON system_logs(created_at DESC);
  `);
  store = { db, close() { db.close(); } };
  return db;
}

export function storeDb(): DatabaseSync {
  if (!store) initStore();
  return (store as Store).db;
}

export function closeStore(): void {
  if (store) { store.close(); store = null; }
}

export function get<T = any>(sql: string, params: unknown[] = []): T | null {
  const row = storeDb().prepare(sql).get(...(params as any[]));
  return (typeof row === 'object' && row !== null ? row : null) as T | null;
}

export function all<T = any>(sql: string, params: unknown[] = []): T[] {
  const rows = storeDb().prepare(sql).all(...(params as any[]));
  return Array.isArray(rows) ? (rows as T[]) : [];
}

export function run(sql: string, params: unknown[] = []): { changes: number; lastInsertRowid: number } {
  const result = storeDb().prepare(sql).run(...(params as any[]));
  return {
    changes: Number(result.changes),
    lastInsertRowid: Number(result.lastInsertRowid),
  };
}
