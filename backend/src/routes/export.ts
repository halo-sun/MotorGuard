import { Router, type Response } from 'express';
import { all } from '../database/query';
import { jwtAuth } from '../middleware/auth';
import { q } from '../utils/query';
import { findDevicesByReference } from '../services/devices';

const router = Router();

function csvCell(value: unknown): string {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s) || /^[=+\-@\t]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function sendCsv(res: Response, prefix: string, headers: string[], rows: unknown[][]): void {
  const csv = [headers.join(','), ...rows.map((row) => row.map(csvCell).join(','))].join('\n') + '\n';
  const date = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${prefix}-${date}.csv"`);
  res.send(csv);
}

function parseRange(req: Parameters<typeof q>[0], defaultWindowMs: number) {
  const from = q(req, 'from', new Date(Date.now() - defaultWindowMs).toISOString());
  const to = q(req, 'to', new Date().toISOString());
  const fromMs = new Date(from).getTime();
  const toMs = new Date(to).getTime();
  return { from, to, valid: Number.isFinite(fromMs) && Number.isFinite(toMs) && fromMs <= toMs };
}

const TELEMETRY_HEADERS = [
  'timestamp', 'device_identifier', 'raw_adc', 'vibration_value', 'warning_threshold',
  'fault_threshold', 'warning_state', 'fault_state', 'motor_status', 'condition', 'source',
];

router.get('/telemetry.csv', jwtAuth, (req, res) => {
  try {
    const { from, to, valid } = parseRange(req, 24 * 60 * 60 * 1000);
    if (!valid) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid time range.' } });

    const reference = q(req, 'deviceId') || q(req, 'deviceIdentifier');
    const device = reference ? findDevicesByReference(reference)[0] : null;
    if (reference && !device) return sendCsv(res, 'motorguard-telemetry', TELEMETRY_HEADERS, []);

    const clauses = ['r.timestamp >= ?', 'r.timestamp <= ?'];
    const params: unknown[] = [from, to];
    if (device) { clauses.push('r.device_id = ?'); params.push(device.id); }
    const source = q(req, 'source');
    if (source) { clauses.push('r.source = ?'); params.push(source); }
    const limit = Math.min(Math.max(1, parseInt(q(req, 'limit', '5000'), 10) || 5000), 50000);

    const rows = all(
      `SELECT r.timestamp, d.device_identifier, r.raw_adc, r.vibration_value, r.warning_threshold,
        r.fault_threshold, r.warning_state, r.fault_state, r.motor_status, r.condition, r.source
       FROM vibration_readings r LEFT JOIN devices d ON d.id = r.device_id
       WHERE ${clauses.join(' AND ')} ORDER BY r.timestamp DESC LIMIT ?`,
      [...params, limit],
    );
    sendCsv(
      res,
      'motorguard-telemetry',
      TELEMETRY_HEADERS,
      rows.map((row: Record<string, unknown>) => TELEMETRY_HEADERS.map((h) => row[h])),
    );
  } catch (err) {
    console.error('export.telemetry error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to export telemetry.' } });
  }
});

const EVENT_HEADERS = [
  'id', 'device_identifier', 'event_type', 'severity', 'description', 'vibration_value',
  'threshold_value', 'status', 'started_at', 'resolved_at', 'acknowledged_at', 'source',
];

router.get('/events.csv', jwtAuth, (req, res) => {
  try {
    const conditions: string[] = [];
    const params: unknown[] = [];

    const status = q(req, 'status');
    if (status) { conditions.push('e.status = ?'); params.push(status); }
    const severity = q(req, 'severity');
    if (severity) { conditions.push('e.severity = ?'); params.push(severity); }
    const eventType = q(req, 'eventType');
    if (eventType) { conditions.push('e.event_type = ?'); params.push(eventType); }

    const reference = q(req, 'deviceId') || q(req, 'deviceIdentifier');
    if (reference) {
      const device = findDevicesByReference(reference)[0];
      if (!device) return sendCsv(res, 'motorguard-events', EVENT_HEADERS, []);
      conditions.push('e.device_id = ?');
      params.push(device.id);
    }

    const from = q(req, 'from');
    if (from && Number.isFinite(new Date(from).getTime())) { conditions.push('e.started_at >= ?'); params.push(from); }
    const to = q(req, 'to');
    if (to && Number.isFinite(new Date(to).getTime())) { conditions.push('e.started_at <= ?'); params.push(to); }

    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
    const rows = all(
      `SELECT e.id, d.device_identifier, e.event_type, e.severity, e.description, e.vibration_value,
        e.threshold_value, e.status, e.started_at, e.resolved_at, e.acknowledged_at, e.source
       FROM motor_events e LEFT JOIN devices d ON d.id = e.device_id ${where} ORDER BY e.started_at DESC`,
      params,
    );
    sendCsv(
      res,
      'motorguard-events',
      EVENT_HEADERS,
      rows.map((row: Record<string, unknown>) => EVENT_HEADERS.map((h) => row[h])),
    );
  } catch (err) {
    console.error('export.events error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to export events.' } });
  }
});

export { router as exportRoutes };
