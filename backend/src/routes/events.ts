import { Router } from 'express';
import { get, all, run } from '../database/query';
import { jwtAuth } from '../middleware/auth';
import { q } from '../utils/query';
import { findDevicesByReference } from '../services/devices';

const router = Router();

const EVENT_SELECT = `SELECT e.id, e.device_id, d.device_identifier, e.event_type, e.severity, e.description,
  e.vibration_value, e.threshold_value, e.status, e.started_at, e.resolved_at,
  e.acknowledged_at, e.acknowledged_by, e.source, e.last_notified_at
  FROM motor_events e LEFT JOIN devices d ON d.id = e.device_id`;

interface EventRow {
  device_id: string;
  device_identifier: string | null;
  [key: string]: unknown;
}

function eventDto(row: EventRow) {
  return { ...row, deviceIdentifier: row.device_identifier || '' };
}

function parseId(value: string): number | null {
  const id = parseInt(value, 10);
  return Number.isFinite(id) ? id : null;
}

router.get('/', jwtAuth, (req, res) => {
  try {
    const status = q(req, 'status');
    const severity = q(req, 'severity');
    const eventType = q(req, 'eventType');
    const deviceId = q(req, 'deviceId');
    const from = q(req, 'from');
    const to = q(req, 'to');
    const limit = Math.min(Math.max(1, parseInt(q(req, 'limit', '50'), 10) || 50), 500);
    const offset = Math.max(0, parseInt(q(req, 'offset', '0'), 10) || 0);

    const conditions: string[] = [];
    const params: unknown[] = [];
    if (status) { conditions.push('e.status = ?'); params.push(status); }
    if (severity) { conditions.push('e.severity = ?'); params.push(severity); }
    if (eventType) { conditions.push('e.event_type = ?'); params.push(eventType); }
    if (deviceId) {
      const devices = findDevicesByReference(deviceId);
      if (!devices.length) return res.json({ items: [], total: 0, limit, offset });
      conditions.push('e.device_id IN (' + devices.map(() => '?').join(',') + ')');
      params.push(...devices.map((d) => d.id));
    }
    if (from && Number.isFinite(new Date(from).getTime())) { conditions.push('e.started_at >= ?'); params.push(from); }
    if (to && Number.isFinite(new Date(to).getTime())) { conditions.push('e.started_at <= ?'); params.push(to); }

    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
    const total = get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM motor_events e ${where}`, params)?.cnt ?? 0;
    const items = all<EventRow>(`${EVENT_SELECT} ${where} ORDER BY e.started_at DESC LIMIT ? OFFSET ?`, [...params, limit, offset]);
    res.json({ items: items.map(eventDto), total, limit, offset });
  } catch (err) {
    console.error('events.list error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to list events.' } });
  }
});

router.get('/:eventId', jwtAuth, (req, res) => {
  try {
    const eventId = parseId(req.params.eventId);
    if (eventId === null) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'eventId must be an integer.' } });
    const event = get<EventRow>(`${EVENT_SELECT} WHERE e.id = ?`, [eventId]);
    if (!event) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Event not found.' } });
    res.json({ event: eventDto(event) });
  } catch (err) {
    console.error('events.get error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to get event.' } });
  }
});

router.post('/:eventId/acknowledge', jwtAuth, (req, res) => {
  try {
    const eventId = parseId(req.params.eventId);
    if (eventId === null) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'eventId must be an integer.' } });
    const event = get<{ status: string }>('SELECT id, status FROM motor_events WHERE id = ?', [eventId]);
    if (!event) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Event not found.' } });
    if (event.status === 'RESOLVED') {
      return res.status(409).json({ error: { code: 'EVENT_ALREADY_RESOLVED', message: 'Cannot acknowledge a resolved event.' } });
    }
    run("UPDATE motor_events SET status = 'ACKNOWLEDGED', acknowledged_at = ?, acknowledged_by = ? WHERE id = ?", [
      new Date().toISOString(),
      req.user?.username ?? null,
      eventId,
    ]);
    const updated = get<EventRow>(`${EVENT_SELECT} WHERE e.id = ?`, [eventId]);
    res.json({ event: updated ? eventDto(updated) : null });
  } catch (err) {
    console.error('events.acknowledge error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to acknowledge event.' } });
  }
});

router.post('/:eventId/resolve', jwtAuth, (req, res) => {
  try {
    const eventId = parseId(req.params.eventId);
    if (eventId === null) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'eventId must be an integer.' } });
    const event = get<{ status: string; description: string }>('SELECT id, status, description FROM motor_events WHERE id = ?', [eventId]);
    if (!event) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Event not found.' } });
    if (event.status === 'RESOLVED') {
      return res.status(409).json({ error: { code: 'EVENT_ALREADY_RESOLVED', message: 'Event is already resolved.' } });
    }
    const note = (req.body || {}).note;
    const description = note ? event.description + (event.description ? ' — ' : '') + note : event.description;
    run("UPDATE motor_events SET status = 'RESOLVED', resolved_at = ?, description = ? WHERE id = ?", [
      new Date().toISOString(),
      description,
      eventId,
    ]);
    const updated = get<EventRow>(`${EVENT_SELECT} WHERE e.id = ?`, [eventId]);
    res.json({ event: updated ? eventDto(updated) : null });
  } catch (err) {
    console.error('events.resolve error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to resolve event.' } });
  }
});

export { router as eventsRoutes };
