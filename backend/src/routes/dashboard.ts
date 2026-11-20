import { Router } from 'express';
import { get, all } from '../database/query';
import { jwtAuth } from '../middleware/auth';
import { readSettings } from '../services/settings';
import { thresholdsFromSettings, conditionFromReading } from '../evaluation/conditionEvaluator';
import { SIM_DEVICE_ID, deviceDto, type DeviceRow } from '../services/devices';
import { isConfigured, deliveryCounts, type TelegramLogRow } from '../telegram/service';
import { connectedClients } from '../sockets/bus';

const router = Router();

const EMPTY_DEVICE = {
  id: '',
  deviceName: '',
  deviceIdentifier: '',
  status: 'OFFLINE',
  firmwareVersion: '',
  lastSeen: '',
  wifiRssi: null,
  motorName: '',
  source: 'HARDWARE',
  secretConfigured: false,
  createdAt: '',
  updatedAt: '',
};

const RECENT_EVENTS = `SELECT e.id, e.device_id, d.device_identifier, e.event_type, e.severity, e.description,
  e.vibration_value, e.threshold_value, e.status, e.started_at, e.resolved_at, e.acknowledged_at, e.source
  FROM motor_events e LEFT JOIN devices d ON d.id = e.device_id ORDER BY e.started_at DESC LIMIT 8`;

const RECENT_LOGS = `SELECT t.id, t.device_id, d.device_identifier, t.event_id, t.notification_type, t.message,
  t.recipient, t.delivery_status, t.error_message, t.attempts, t.sent_at, t.created_at, t.source
  FROM telegram_logs t LEFT JOIN devices d ON d.id = t.device_id ORDER BY t.created_at DESC LIMIT 6`;

function withIdentifier<T extends { device_identifier: string | null }>(row: T) {
  return { ...row, deviceIdentifier: row.device_identifier || '' };
}

router.get('/summary', jwtAuth, async (_req, res) => {
  try {
    const settings = readSettings();
    const thresholds = thresholdsFromSettings(settings);
    const simulatedOnline = get<{ status: string }>("SELECT status FROM devices WHERE id = ? AND source = 'SIMULATED'", [SIM_DEVICE_ID])?.status === 'ONLINE';
    const simRunning = settings.simulationEnabled && simulatedOnline;

    const recentDevice = simRunning
      ? get<DeviceRow>('SELECT * FROM devices WHERE id = ?', [SIM_DEVICE_ID])
      : get<DeviceRow>('SELECT * FROM devices ORDER BY last_seen DESC, created_at DESC LIMIT 1');
    const device = recentDevice ?? null;
    const focusDeviceId = device?.id ?? null;
    const focusSource = device?.source ?? 'HARDWARE';

    const latestReading = focusDeviceId
      ? get(
          'SELECT raw_adc, vibration_value, warning_threshold, fault_threshold, warning_state, fault_state, motor_status, condition, source, timestamp FROM vibration_readings WHERE device_id = ? ORDER BY timestamp DESC LIMIT 1',
          [focusDeviceId],
        )
      : null;

    let condition = 'UNKNOWN';
    if (latestReading && device) {
      condition = conditionFromReading(latestReading.condition);
      const ageSeconds = device.last_seen ? (Date.now() - new Date(device.last_seen).getTime()) / 1000 : Infinity;
      // Stale data must not keep reporting a live condition.
      if (device.status === 'OFFLINE' || ageSeconds > settings.offlineTimeoutSeconds) condition = 'UNKNOWN';
    }

    const readings = focusDeviceId
      ? get<{ n: number }>('SELECT COUNT(*) AS n FROM vibration_readings WHERE device_id = ?', [focusDeviceId])?.n ?? 0
      : 0;
    const eventCounts = focusDeviceId
      ? get<{ activeEvents: number; warningEvents: number; criticalEvents: number }>(
          `SELECT COUNT(*) AS activeEvents,
            SUM(CASE WHEN event_type = 'WARNING' THEN 1 ELSE 0 END) AS warningEvents,
            SUM(CASE WHEN event_type = 'CRITICAL' THEN 1 ELSE 0 END) AS criticalEvents
           FROM motor_events WHERE device_id = ? AND status IN ('ACTIVE','ACKNOWLEDGED')`,
          [focusDeviceId],
        )
      : null;
    const deviceCounts = get<{ total: number; online: number; offline: number }>(
      "SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'ONLINE' THEN 1 ELSE 0 END) AS online, SUM(CASE WHEN status = 'OFFLINE' THEN 1 ELSE 0 END) AS offline FROM devices",
    );
    const telegramCounts = await deliveryCounts();
    const lastDelivery = get<TelegramLogRow>(
      "SELECT * FROM telegram_logs WHERE delivery_status = 'SENT' ORDER BY sent_at DESC LIMIT 1",
    );
    const freshnessSeconds = latestReading ? Math.max(0, Math.round((Date.now() - new Date(latestReading.timestamp).getTime()) / 1000)) : 0;

    res.json({
      generatedAt: new Date().toISOString(),
      system: { api: 'online', database: 'online', mode: focusSource, socketClients: connectedClients() },
      device: device ? deviceDto(device) : EMPTY_DEVICE,
      condition,
      latestReading: latestReading
        ? {
            id: 0,
            deviceId: focusDeviceId || '',
            deviceIdentifier: device?.device_identifier ?? '',
            rawAdc: latestReading.raw_adc,
            vibrationValue: latestReading.vibration_value,
            warningThreshold: latestReading.warning_threshold,
            faultThreshold: latestReading.fault_threshold,
            warningState: Boolean(latestReading.warning_state),
            faultState: Boolean(latestReading.fault_state),
            motorStatus: latestReading.motor_status,
            condition: latestReading.condition,
            source: latestReading.source,
            timestamp: latestReading.timestamp,
          }
        : null,
      thresholds,
      counters: {
        readings,
        warningEvents: eventCounts?.warningEvents ?? 0,
        criticalEvents: eventCounts?.criticalEvents ?? 0,
        activeEvents: eventCounts?.activeEvents ?? 0,
        telegramSent: telegramCounts.sent,
        telegramFailed: telegramCounts.failed,
      },
      devices: {
        total: deviceCounts?.total ?? 0,
        online: deviceCounts?.online ?? 0,
        offline: deviceCounts?.offline ?? 0,
      },
      telegram: {
        enabled: settings.telegramEnabled,
        configured: isConfigured(),
        lastDelivery: lastDelivery
          ? { status: lastDelivery.delivery_status, sentAt: lastDelivery.sent_at, type: lastDelivery.notification_type }
          : null,
      },
      simulation: { running: simRunning, mode: condition },
      recentEvents: all<{ device_identifier: string | null }>(RECENT_EVENTS).map(withIdentifier),
      recentTelegramLogs: all<{ device_identifier: string | null }>(RECENT_LOGS).map(withIdentifier),
      offlineTimeoutSeconds: settings.offlineTimeoutSeconds,
      dataFreshnessSeconds: freshnessSeconds,
      source: focusSource,
    });
  } catch (err) {
    console.error('dashboard.summary error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to load dashboard summary.' } });
  }
});

export { router as dashboardRoutes };
