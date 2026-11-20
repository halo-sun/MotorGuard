import { get, run } from '../database/query';
import { readSettings, type Settings } from './settings';
import {
  thresholdsFromSettings,
  evaluateCondition,
  type Condition,
  type Thresholds,
} from '../evaluation/conditionEvaluator';
import { sendNotification, type TelegramLogRow } from '../telegram/service';
import { broadcast } from '../sockets/bus';

export interface IngestInput {
  deviceId: string;
  deviceIdentifier: string;
  motorName: string;
  source: 'HARDWARE' | 'SIMULATED';
  vibrationValue: number;
  rawAdc?: number;
  motorStatus?: 'RUNNING' | 'STOPPED' | 'UNKNOWN';
  warningState?: boolean;
  faultState?: boolean;
  timestamp?: string;
  firmwareVersion?: string;
  wifiRssi?: number;
  settings?: Settings;
}

export interface ReadingDto {
  id: number;
  deviceId: string;
  deviceIdentifier: string;
  rawAdc: number;
  vibrationValue: number;
  warningThreshold: number;
  faultThreshold: number;
  warningState: boolean;
  faultState: boolean;
  motorStatus: 'RUNNING' | 'STOPPED' | 'UNKNOWN';
  condition: Condition;
  source: 'HARDWARE' | 'SIMULATED';
  timestamp: string;
}

export interface EventDto {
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
  resolvedAt?: string | null;
  source: 'HARDWARE' | 'SIMULATED';
}

export interface IngestResult {
  reading: ReadingDto;
  condition: Condition;
  previousCondition: Condition;
  thresholds: Thresholds;
  eventsCreated: EventDto[];
  eventsResolved: EventDto[];
  nextIntervalMs: number;
}

interface ActiveEventRow {
  id: number;
  event_type: string;
}

function activeEvent(deviceId: string, eventType?: string): ActiveEventRow | null {
  const types = eventType ? 'AND event_type = ?' : '';
  const params = eventType ? [deviceId, eventType] : [deviceId];
  return get<ActiveEventRow>(
    `SELECT id, event_type FROM motor_events WHERE device_id = ? ${types} AND status IN ('ACTIVE','ACKNOWLEDGED') ORDER BY started_at DESC LIMIT 1`,
    params,
  );
}

interface EventContext {
  deviceId: string;
  deviceIdentifier: string;
  source: 'HARDWARE' | 'SIMULATED';
  value: number;
  nowIso: string;
}

function createEvent(
  ctx: EventContext,
  eventType: 'WARNING' | 'CRITICAL',
  threshold: number,
  description: string,
): EventDto | null {
  if (activeEvent(ctx.deviceId, eventType)) return null;
  const inserted = run(
    "INSERT INTO motor_events (device_id, event_type, severity, description, vibration_value, threshold_value, status, started_at, source) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)",
    [ctx.deviceId, eventType, eventType, description, ctx.value, threshold, ctx.nowIso, ctx.source],
  );
  const event: EventDto = {
    id: inserted.lastInsertRowid,
    deviceId: ctx.deviceId,
    deviceIdentifier: ctx.deviceIdentifier,
    eventType,
    severity: eventType,
    description,
    vibrationValue: ctx.value,
    thresholdValue: threshold,
    status: 'ACTIVE',
    startedAt: ctx.nowIso,
    source: ctx.source,
  };
  broadcast('event:new', event);
  return event;
}

function resolveEvent(
  ctx: EventContext,
  eventType: 'WARNING' | 'CRITICAL',
  description: string,
  threshold: number,
): EventDto | null {
  const active = activeEvent(ctx.deviceId, eventType);
  if (!active) return null;
  run("UPDATE motor_events SET status = 'RESOLVED', resolved_at = ?, last_notified_at = ? WHERE id = ?", [ctx.nowIso, ctx.nowIso, active.id]);
  broadcast('event:resolved', { id: active.id, deviceId: ctx.deviceId, eventType });
  return {
    id: active.id,
    deviceId: ctx.deviceId,
    deviceIdentifier: ctx.deviceIdentifier,
    eventType: 'RECOVERY',
    severity: 'INFO',
    description,
    vibrationValue: ctx.value,
    thresholdValue: threshold,
    status: 'RESOLVED',
    startedAt: ctx.nowIso,
    resolvedAt: ctx.nowIso,
    source: ctx.source,
  };
}

function touchDevice(input: IngestInput, timestamp: string): void {
  const columns = ["status = 'ONLINE'", 'last_seen = ?', 'updated_at = ?'];
  const params: unknown[] = [timestamp, timestamp];
  if (input.firmwareVersion && input.firmwareVersion.length <= 32) {
    columns.push('firmware_version = ?');
    params.push(input.firmwareVersion);
  }
  if (input.wifiRssi !== undefined && Number.isInteger(input.wifiRssi) && input.wifiRssi >= -120 && input.wifiRssi <= 0) {
    columns.push('wifi_rssi = ?');
    params.push(input.wifiRssi);
  }
  params.push(input.deviceId);
  run(`UPDATE devices SET ${columns.join(', ')} WHERE id = ?`, params);
}

export function ingestReading(input: IngestInput): IngestResult {
  const settings = input.settings ?? readSettings();
  const thresholds = thresholdsFromSettings(settings);
  const timestamp = input.timestamp ?? new Date().toISOString();
  const value = input.vibrationValue;
  const rawAdc = input.rawAdc !== undefined ? input.rawAdc : Math.min(65535, Math.max(0, Math.round(value)));
  const motorStatus = input.motorStatus ?? 'UNKNOWN';

  const previous = activeEvent(input.deviceId);
  const previousCondition: Condition = previous
    ? (previous.event_type === 'CRITICAL' ? 'CRITICAL' : 'WARNING')
    : 'NORMAL';
  const condition = evaluateCondition(value, thresholds, previousCondition);

  run(
    'INSERT INTO vibration_readings (device_id, raw_adc, vibration_value, warning_threshold, fault_threshold, warning_state, fault_state, motor_status, condition, source, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      input.deviceId,
      rawAdc,
      value,
      thresholds.warning,
      thresholds.fault,
      input.warningState ? 1 : condition === 'WARNING' || condition === 'CRITICAL' ? 1 : 0,
      input.faultState ? 1 : condition === 'CRITICAL' ? 1 : 0,
      motorStatus,
      condition,
      input.source,
      timestamp,
    ],
  );
  touchDevice(input, timestamp);

  const ctx: EventContext = {
    deviceId: input.deviceId,
    deviceIdentifier: input.deviceIdentifier,
    source: input.source,
    value,
    nowIso: timestamp,
  };
  const eventsCreated: EventDto[] = [];
  const eventsResolved: EventDto[] = [];

  if (condition === 'CRITICAL') {
    const event = createEvent(
      ctx, 'CRITICAL', thresholds.fault,
      `Vibration ${value.toFixed(1)} reached the critical fault threshold ${thresholds.fault}.`,
    );
    if (event) eventsCreated.push(event);
  } else if (condition === 'WARNING') {
    const event = createEvent(
      ctx, 'WARNING', thresholds.warning,
      `Vibration ${value.toFixed(1)} exceeded the warning threshold ${thresholds.warning}.`,
    );
    if (event) eventsCreated.push(event);
  } else if (condition === 'NORMAL') {
    for (const [eventType, label] of [['CRITICAL', 'critical fault'], ['WARNING', 'warning']] as const) {
      const event = resolveEvent(
        ctx, eventType,
        `Vibration ${value.toFixed(1)} recovered below the recovery threshold ${thresholds.recovery}; ${label} resolved.`,
        thresholds.recovery,
      );
      if (event) eventsResolved.push(event);
    }
  }

  const reading: ReadingDto = {
    id: 0,
    deviceId: input.deviceId,
    deviceIdentifier: input.deviceIdentifier,
    rawAdc,
    vibrationValue: value,
    warningThreshold: thresholds.warning,
    faultThreshold: thresholds.fault,
    warningState: condition === 'WARNING' || condition === 'CRITICAL',
    faultState: condition === 'CRITICAL',
    motorStatus,
    condition,
    source: input.source,
    timestamp,
  };

  broadcast('telemetry:new', { reading, condition, previousCondition, source: input.source });
  if (condition !== previousCondition) {
    broadcast('condition:change', {
      deviceId: input.deviceId,
      deviceIdentifier: input.deviceIdentifier,
      previousCondition,
      condition,
      source: input.source,
      timestamp,
    });
  }

  if (settings.telegramEnabled) {
    for (const event of eventsCreated) {
      notify(input, settings, event.eventType === 'CRITICAL' ? 'CRITICAL' : 'WARNING', event, previousCondition);
    }
    for (const event of eventsResolved) {
      if (settings.telegramNotifyRecovery) notify(input, settings, 'RECOVERY', event, previousCondition);
    }
  }

  return {
    reading,
    condition,
    previousCondition,
    thresholds,
    eventsCreated,
    eventsResolved,
    nextIntervalMs: settings.telemetryIntervalMs,
  };
}

function notify(
  input: IngestInput,
  settings: Settings,
  type: 'WARNING' | 'CRITICAL' | 'RECOVERY',
  event: EventDto,
  previousCondition: Condition,
): void {
  void sendNotification({
    deviceId: input.deviceId,
    eventId: event.id,
    notificationType: type,
    deviceIdentifier: input.deviceIdentifier,
    motorName: input.motorName,
    vibrationValue: input.vibrationValue,
    thresholdValue: event.thresholdValue,
    previousCondition,
    source: input.source,
    settings,
  })
    .then((log: TelegramLogRow) => broadcast('telegram:delivery', log))
    .catch((err: unknown) => console.error('[telemetry] telegram notification failed:', err));
}
