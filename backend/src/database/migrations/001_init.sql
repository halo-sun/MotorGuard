-- 001_init.sql
-- Run via: npm run db:reset -w backend  or  npx tsx -e "import { runMigration } from './src/database/query'; await runMigration(`<sql>`)"
-- This file is idempotent: safe to re-run; the schema_migrations ledger prevents double-application.

-- --------------------------------------------------------
-- Enable pragmas (handled by query.ts init, but keep here for clarity)
-- --------------------------------------------------------
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;
PRAGMA busy_timeout=5000;
PRAGMA foreign_keys=ON;

-- --------------------------------------------------------
-- Users table
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id TEXT NOT NULL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('ADMIN','OPERATOR')),
  created_at TEXT NOT NULL
);

-- --------------------------------------------------------
-- Devices table
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS devices (
  id TEXT NOT NULL PRIMARY KEY,
  device_name TEXT NOT NULL,
  device_identifier TEXT NOT NULL UNIQUE,
  device_secret_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OFFLINE' CHECK (status IN ('ONLINE','OFFLINE')),
  firmware_version TEXT,
  last_seen TEXT,
  source TEXT NOT NULL DEFAULT 'HARDWARE' CHECK (source IN ('HARDWARE','SIMULATED')),
  wifi_rssi INTEGER CHECK (wifi_rssi BETWEEN -120 AND 0),
  motor_name TEXT NOT NULL DEFAULT 'Main Test Motor',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- --------------------------------------------------------
-- Vibration readings table
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS vibration_readings (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL,
  raw_adc INTEGER CHECK (raw_adc BETWEEN 0 AND 65535),
  vibration_value REAL NOT NULL CHECK (vibration_value >= 0),
  warning_threshold REAL NOT NULL CHECK (warning_threshold > 0),
  fault_threshold REAL NOT NULL,
  warning_state INTEGER NOT NULL CHECK (warning_state IN (0,1)),
  fault_state INTEGER NOT NULL CHECK (fault_state IN (0,1)),
  motor_status TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (motor_status IN ('RUNNING','STOPPED','UNKNOWN')),
  condition TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (condition IN ('NORMAL','WARNING','CRITICAL','UNKNOWN')),
  source TEXT NOT NULL DEFAULT 'HARDWARE' CHECK (source IN ('HARDWARE','SIMULATED')),
  timestamp TEXT NOT NULL
);

-- --------------------------------------------------------
-- Motor events table
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS motor_events (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('WARNING','CRITICAL','DEVICE_OFFLINE','DEVICE_RECONNECTED','RECOVERY')),
  severity TEXT NOT NULL CHECK (severity IN ('INFO','WARNING','CRITICAL')),
  description TEXT NOT NULL,
  vibration_value REAL,
  threshold_value REAL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ACKNOWLEDGED','RESOLVED')),
  started_at TEXT NOT NULL,
  resolved_at TEXT,
  acknowledged_at TEXT,
  acknowledged_by TEXT,
  source TEXT NOT NULL DEFAULT 'HARDWARE' CHECK (source IN ('HARDWARE','SIMULATED')),
  last_notified_at TEXT
);

-- --------------------------------------------------------
-- Telegram logs table
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS telegram_logs (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  device_id TEXT,
  event_id INTEGER,
  notification_type TEXT NOT NULL CHECK (notification_type IN ('WARNING','CRITICAL','RECOVERY','DEVICE_OFFLINE','TEST')),
  message TEXT NOT NULL,
  recipient TEXT,
  delivery_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (delivery_status IN ('PENDING','SENT','FAILED','SKIPPED')),
  error_message TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT,
  next_retry_at TEXT,
  created_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'HARDWARE' CHECK (source IN ('HARDWARE','SIMULATED'))
);

-- --------------------------------------------------------
-- System settings table
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS system_settings (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  setting_key TEXT NOT NULL UNIQUE,
  setting_value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- --------------------------------------------------------
-- System logs table
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS system_logs (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  level TEXT NOT NULL CHECK (level IN ('info','warn','error')),
  message TEXT NOT NULL,
  context TEXT,
  created_at TEXT NOT NULL
);

-- --------------------------------------------------------
-- Partial unique index: at most one ACTIVE WARNING or CRITICAL event per device
-- --------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS uq_events_active_motor
  ON motor_events(device_id, event_type) WHERE status IN ('ACTIVE','ACKNOWLEDGED')
    AND event_type IN ('WARNING','CRITICAL');

-- --------------------------------------------------------
-- Indexes for common query patterns
-- --------------------------------------------------------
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