export type Condition = 'NORMAL' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';
export type Source = 'HARDWARE' | 'SIMULATED';
export type DataMode = 'REALTIME' | 'SIMULATION';

export interface User {
  id: string;
  username: string;
  role: 'ADMIN' | 'OPERATOR';
  createdAt: string;
}

export interface Device {
  id: string;
  deviceName: string;
  deviceIdentifier: string;
  status: 'ONLINE' | 'OFFLINE';
  firmwareVersion: string;
  lastSeen: string;
  wifiRssi: number | null;
  motorName: string;
  source: Source;
  secretConfigured: boolean;
  deviceSecret?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Reading {
  id: number;
  deviceId: string;
  deviceIdentifier: string;
  rawAdc: number | null;
  vibrationValue: number;
  warningThreshold: number;
  faultThreshold: number;
  warningState: boolean;
  faultState: boolean;
  motorStatus: string;
  condition: Condition;
  source: Source;
  timestamp: string;
  edges?: number | null;
  baseline?: number | null;
  deviation?: number | null;
  criticalEvents?: number | null;
  calibrationComplete?: boolean | null;
  motorSignal?: boolean | null;
  sequence?: number | null;
}

export interface EventRecord {
  id: number;
  deviceId: string;
  deviceIdentifier: string;
  eventType: 'WARNING' | 'CRITICAL' | 'RECOVERY' | 'DEVICE_OFFLINE' | 'DEVICE_RECONNECTED';
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  description: string;
  vibrationValue: number | null;
  thresholdValue: number | null;
  status: 'ACTIVE' | 'ACKNOWLEDGED' | 'RESOLVED';
  startedAt: string;
  resolvedAt: string | null;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
  source: Source;
}

export interface TelegramLog {
  id: number;
  deviceId: string | null;
  deviceIdentifier: string;
  eventId: number | null;
  notificationType: 'WARNING' | 'CRITICAL' | 'RECOVERY' | 'DEVICE_OFFLINE' | 'TEST';
  message: string;
  recipient: string;
  deliveryStatus: 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';
  errorMessage: string | null;
  attempts: number;
  sentAt: string | null;
  createdAt: string;
  source: Source;
}

export interface Thresholds {
  warning: number;
  fault: number;
  recovery: number;
}

export interface DashboardSummary {
  generatedAt: string;
  system: { api: string; database: string; mode: Source; socketClients: number };
  device: Device;
  condition: Condition;
  latestReading: Reading | null;
  thresholds: Thresholds;
  counters: {
    readings: number;
    warningEvents: number;
    criticalEvents: number;
    activeEvents: number;
    telegramSent: number;
    telegramFailed: number;
  };
  devices: { total: number; online: number; offline: number };
  telegram: {
    enabled: boolean;
    configured: boolean;
    lastDelivery: { status: string; sentAt: string | null; type: string } | null;
  };
  simulation: { running: boolean; mode: string };
  recentEvents: EventRecord[];
  recentTelegramLogs: TelegramLog[];
  offlineTimeoutSeconds: number;
  dataFreshnessSeconds: number;
  source: Source;
  dataMode: DataMode;
}

export interface Settings {
  warningThreshold: number;
  faultThreshold: number;
  recoveryThreshold: number;
  telemetryIntervalMs: number;
  simulationIntervalMs: number;
  offlineTimeoutSeconds: number;
  telegramEnabled: boolean;
  telegramCooldownSeconds: number;
  telegramNotifyRecovery: boolean;
  telegramNotifyDeviceOffline: boolean;
  telegramNotifySimulated: boolean;
  retentionDays: number;
  simulationEnabled: boolean;
  dataMode: DataMode;
}

export interface SimulationStatus {
  enabled: boolean;
  running: boolean;
  disconnected: boolean;
  mode: string;
  scenario: string;
  deviceId: string;
  deviceIdentifier: string;
  deviceStatus: 'ONLINE' | 'OFFLINE';
  intervalMs: number;
  lastTickAt: string | null;
  availableModes: string[];
  dataMode?: string;
}

export interface TelegramStatus {
  enabled: boolean;
  configured: boolean;
  chatIdMasked: string;
  cooldownSeconds: number;
  notify: { recovery: boolean; offline: boolean; simulated: boolean };
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastFailureReason: string | null;
  counts: { sent: number; failed: number; pending: number; skipped: number };
  last7Days: { warning: number; critical: number; recovery: number; offline: number; test: number };
}

export interface HealthDetails {
  services: Array<{ name: string; status: 'ok' | 'warn' | 'error'; detail: string }>;
  recentErrors: Array<{ id: number; level: string; message: string; context: string | null; created_at: string }>;
  deviceComms: Array<{ id: number; level: string; message: string; context: string | null; created_at: string }>;
  counts: { readingsLast24h: number; eventsLast24h: number; failedDeliveries: number };
}

export interface HealthResponse {
  status: string;
  timestamp: string;
  uptimeSeconds: number;
  version: string;
  database: { status: string; error: string | null };
  socket: { connectedClients: number };
  devices: { total: number; online: number; offline: number };
  telegram: { enabled: boolean; configured: boolean };
  simulation: { running: boolean };
}

export interface Paged<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface RawEvent {
  id: number;
  deviceId: string;
  deviceIdentifier: string;
  eventType: 'WARNING' | 'CRITICAL' | 'RECOVERY' | 'DEVICE_OFFLINE' | 'DEVICE_RECONNECTED';
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  description: string;
  vibrationValue: number;
  thresholdValue: number;
  status: 'ACTIVE' | 'ACKNOWLEDGED' | 'RESOLVED';
  startedAt: string;
  resolvedAt: string | null;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
  source: Source;
  rawAdc: number | null;
  warningThreshold: number;
  faultThreshold: number;
  warningState: boolean;
  faultState: boolean;
  motorStatus: string;
  condition: 'NORMAL' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';
  timestamp: string;
}

export interface Diagnostics {
  id: string;
  deviceIdentifier: string;
  /** Derived from the newest stored reading, never from devices.status. */
  connected: boolean;
  lastSeenAgeSeconds: number | null;
  offlineTimeoutSeconds: number;
  readingsLast24h: number;
  eventsLast24h: number;
  activeEvents: number;
  lastReading: { rawAdc: number | null; vibrationValue: number; condition: string; timestamp: string } | null;
  checks: Array<{ name: string; status: 'ok' | 'warn' | 'error'; detail: string }>;
}

export interface Stats {
  count: number;
  average: number | null;
  min: number | null;
  max: number | null;
  peak: number | null;
  warningCount: number;
  criticalCount: number;
  from: string;
  to: string;
}
