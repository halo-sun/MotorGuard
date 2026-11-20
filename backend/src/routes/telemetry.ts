import { Router, type Request } from 'express';
import { get, all, run } from '../database/query';
import { deviceAuth, jwtAuth } from '../middleware/auth';
import { q } from '../utils/query';
import { readSettings } from '../services/settings';
import { thresholdsFromSettings } from '../evaluation/conditionEvaluator';
import { ingestReading } from '../services/telemetry';
import { markDeviceOnline } from '../services/deviceStatus';
import { findDevicesByReference } from '../services/devices';

const router = Router();

const TELEMETRY_FIELDS = [
  'deviceId', 'timestamp', 'rawAdc', 'vibrationValue', 'warningThreshold', 'faultThreshold',
  'warningState', 'faultState', 'motorStatus', 'firmwareVersion', 'wifiRssi',
];

const READING_SELECT =
  'SELECT r.id, r.device_id, d.device_identifier, r.raw_adc, r.vibration_value, r.warning_threshold, r.fault_threshold, r.warning_state, r.fault_state, r.motor_status, r.condition, r.source, r.timestamp FROM vibration_readings r JOIN devices d ON d.id = r.device_id';

interface ReadingRow {
  id: number;
  device_id: string;
  device_identifier: string;
  raw_adc: number | null;
  vibration_value: number;
  warning_threshold: number;
  fault_threshold: number;
  warning_state: number;
  fault_state: number;
  motor_status: string;
  condition: string;
  source: string;
  timestamp: string;
}

function readingDto(row: ReadingRow) {
  return {
    id: row.id,
    deviceId: row.device_id,
    deviceIdentifier: row.device_identifier,
    rawAdc: row.raw_adc,
    vibrationValue: row.vibration_value,
    warningThreshold: row.warning_threshold,
    faultThreshold: row.fault_threshold,
    warningState: Boolean(row.warning_state),
    faultState: Boolean(row.fault_state),
    motorStatus: row.motor_status,
    condition: row.condition,
    source: row.source,
    timestamp: row.timestamp,
  };
}

/** Device and source filters shared by latest, history, stats and export. */
function readingScope(req: Request): { clauses: string[]; params: unknown[] } {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const deviceId = q(req, 'deviceId');
  const deviceIdentifier = q(req, 'deviceIdentifier');
  const source = q(req, 'source');
  if (deviceId) { clauses.push('r.device_id = ?'); params.push(deviceId); }
  if (deviceIdentifier) { clauses.push('d.device_identifier = ?'); params.push(deviceIdentifier); }
  if (source) { clauses.push('r.source = ?'); params.push(source); }
  return { clauses, params };
}

function readRange(req: Request, defaultWindowMs: number): { from: string; to: string; valid: boolean } {
  const from = q(req, 'from', new Date(Date.now() - defaultWindowMs).toISOString());
  const to = q(req, 'to', new Date().toISOString());
  const fromMs = new Date(from).getTime();
  const toMs = new Date(to).getTime();
  return { from, to, valid: Number.isFinite(fromMs) && Number.isFinite(toMs) && fromMs <= toMs };
}

router.post('/devices/:deviceId/telemetry', deviceAuth, (req, res) => {
  try {
    const deviceId = req.deviceId as string;
    const deviceIdentifier = req.deviceIdentifier as string;
    const device = get<{ motor_name: string }>('SELECT motor_name FROM devices WHERE id = ?', [deviceId]);
    if (!device) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Device not found.' } });

    const body = (req.body || {}) as Record<string, unknown>;
    const unknownKeys = Object.keys(body).filter((k) => TELEMETRY_FIELDS.indexOf(k) === -1);
    if (unknownKeys.length) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Unknown fields: ' + unknownKeys.join(', '),
          details: unknownKeys.map((k) => ({ path: k, message: 'Unknown field.' })),
        },
      });
    }
    if (typeof body.deviceId === 'string' && body.deviceId !== deviceIdentifier) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'deviceId does not match the authenticated device.' } });
    }

    const vibrationValue = body.vibrationValue === undefined || body.vibrationValue === null ? null : Number(body.vibrationValue);
    if (vibrationValue === null || !Number.isFinite(vibrationValue) || vibrationValue < 0 || vibrationValue > 100000) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'vibrationValue is required and must be a non-negative finite number.',
          details: [{ path: 'vibrationValue', message: 'Expected non-negative number.' }],
        },
      });
    }
    const rawAdc = body.rawAdc === undefined ? Math.round(vibrationValue) : Number(body.rawAdc);
    if (!Number.isInteger(rawAdc) || rawAdc < 0 || rawAdc > 65535) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'rawAdc must be an integer between 0 and 65535.',
          details: [{ path: 'rawAdc', message: 'Expected integer 0..65535.' }],
        },
      });
    }

    let timestamp = new Date().toISOString();
    if (typeof body.timestamp === 'string') {
      const parsed = new Date(body.timestamp);
      if (Number.isFinite(parsed.getTime()) && parsed.getTime() <= Date.now() + 60000) timestamp = parsed.toISOString();
    }
    const wifiRssi = body.wifiRssi === undefined ? undefined : Number(body.wifiRssi);

    const result = ingestReading({
      deviceId,
      deviceIdentifier,
      motorName: device.motor_name || 'Main Test Motor',
      source: req.deviceSource ?? 'HARDWARE',
      vibrationValue,
      rawAdc,
      motorStatus: body.motorStatus === 'RUNNING' || body.motorStatus === 'STOPPED' ? body.motorStatus : 'UNKNOWN',
      warningState: body.warningState === true,
      faultState: body.faultState === true,
      timestamp,
      firmwareVersion: typeof body.firmwareVersion === 'string' ? body.firmwareVersion : undefined,
      wifiRssi: wifiRssi !== undefined && Number.isFinite(wifiRssi) ? wifiRssi : undefined,
    });

    res.json({
      status: 'ok',
      reading: result.reading,
      condition: result.condition,
      previousCondition: result.previousCondition,
      eventsCreated: result.eventsCreated,
      eventsResolved: result.eventsResolved,
      thresholds: result.thresholds,
      nextIntervalMs: result.nextIntervalMs,
    });
  } catch (err) {
    console.error('telemetry.ingest error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to ingest telemetry.' } });
  }
});

router.post('/devices/:deviceId/heartbeat', deviceAuth, (req, res) => {
  try {
    const deviceId = req.deviceId as string;
    markDeviceOnline(deviceId, true);
    const settings = readSettings();
    res.json({
      status: 'ok',
      serverTime: new Date().toISOString(),
      offlineTimeoutSeconds: settings.offlineTimeoutSeconds,
      thresholds: thresholdsFromSettings(settings),
    });
  } catch (err) {
    console.error('telemetry.heartbeat error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to process heartbeat.' } });
  }
});

router.get('/telemetry/latest', jwtAuth, (req, res) => {
  try {
    const { clauses, params } = readingScope(req);
    const reference = q(req, 'deviceId') || q(req, 'deviceIdentifier');
    if (reference && !findDevicesByReference(reference).length) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Device not found.' } });
    }
    const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
    const row = get<ReadingRow>(`${READING_SELECT} ${where} ORDER BY r.timestamp DESC LIMIT 1`, params);
    res.json({ reading: row ? readingDto(row) : null });
  } catch (err) {
    console.error('telemetry.latest error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to load latest reading.' } });
  }
});

router.get('/telemetry/history', jwtAuth, (req, res) => {
  try {
    const { from, to, valid } = readRange(req, 15 * 60 * 1000);
    if (!valid) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid time range: from must be before to.' } });
    }
    const scope = readingScope(req);
    const clauses = ['r.timestamp >= ?', 'r.timestamp <= ?', ...scope.clauses];
    const params = [from, to, ...scope.params];
    const limit = Math.min(Math.max(1, parseInt(q(req, 'limit', '500'), 10) || 500), 5000);
    const rows = all<ReadingRow>(
      `${READING_SELECT} WHERE ${clauses.join(' AND ')} ORDER BY r.timestamp DESC LIMIT ?`,
      [...params, limit],
    );
    const items = rows.reverse().map(readingDto);
    res.json({ items, count: items.length, from, to, limit });
  } catch (err) {
    console.error('telemetry.history error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to load telemetry history.' } });
  }
});

router.get('/telemetry/stats', jwtAuth, (req, res) => {
  try {
    const { from, to, valid } = readRange(req, 15 * 60 * 1000);
    if (!valid) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid time range: from must be before to.' } });
    }
    const scope = readingScope(req);
    const clauses = ['r.timestamp >= ?', 'r.timestamp <= ?', ...scope.clauses];
    const params = [from, to, ...scope.params];
    const row = get<Record<string, number | null>>(
      `SELECT COUNT(*) AS count, AVG(r.vibration_value) AS average, MIN(r.vibration_value) AS min, MAX(r.vibration_value) AS max,
        SUM(CASE WHEN r.condition = 'WARNING' THEN 1 ELSE 0 END) AS warningCount,
        SUM(CASE WHEN r.condition = 'CRITICAL' THEN 1 ELSE 0 END) AS criticalCount
       FROM vibration_readings r JOIN devices d ON d.id = r.device_id WHERE ${clauses.join(' AND ')}`,
      params,
    );
    res.json({
      count: row?.count ?? 0,
      average: row?.average ?? null,
      min: row?.min ?? null,
      max: row?.max ?? null,
      peak: row?.max ?? null,
      warningCount: row?.warningCount ?? 0,
      criticalCount: row?.criticalCount ?? 0,
      from,
      to,
    });
  } catch (err) {
    console.error('telemetry.stats error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to compute telemetry stats.' } });
  }
});

export { router as telemetryRoutes };
