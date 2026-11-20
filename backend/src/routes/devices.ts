import { Router, type Response } from 'express';
import crypto from 'node:crypto';
import { get, all, run } from '../database/query';
import { jwtAuth, requireRole } from '../middleware/auth';
import { generateDeviceSecret } from '../auth/device-secret';
import { readSettings } from '../services/settings';
import { thresholdsFromSettings } from '../evaluation/conditionEvaluator';
import { ingestReading } from '../services/telemetry';
import { deviceDto, getDevice, listDevices } from '../services/devices';

const router = Router();
const IDENTIFIER_RE = /^[A-Za-z0-9._-]{3,64}$/;

function fail(res: Response, status: number, code: string, message: string): void {
  res.status(status).json({ error: { code, message } });
}

function invalidIdentifier(identifier: unknown): string | null {
  return typeof identifier === 'string' && IDENTIFIER_RE.test(identifier)
    ? null
    : 'deviceIdentifier must match ^[A-Za-z0-9._-]{3,64}$.';
}

router.get('/', jwtAuth, (_req, res) => {
  try {
    const devices = listDevices();
    res.json({ items: devices.map(deviceDto), total: devices.length });
  } catch (err) {
    console.error('devices.list error:', err);
    fail(res, 500, 'INTERNAL_ERROR', 'Failed to list devices.');
  }
});

router.post('/', jwtAuth, requireRole('ADMIN'), (req, res) => {
  try {
    const { deviceName, deviceIdentifier, motorName, firmwareVersion } = req.body || {};
    if (!deviceName || !deviceIdentifier) {
      return fail(res, 400, 'VALIDATION_ERROR', 'deviceName and deviceIdentifier are required.');
    }
    const invalid = invalidIdentifier(deviceIdentifier);
    if (invalid) return fail(res, 400, 'VALIDATION_ERROR', invalid);
    if (get('SELECT id FROM devices WHERE device_identifier = ?', [deviceIdentifier])) {
      return fail(res, 409, 'CONFLICT', 'A device with that identifier already exists.');
    }
    const { raw: rawSecret, hash: secretHash } = generateDeviceSecret();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    run(
      "INSERT INTO devices (id, device_name, device_identifier, device_secret_hash, status, firmware_version, motor_name, source, created_at, updated_at) VALUES (?, ?, ?, ?, 'OFFLINE', ?, ?, 'HARDWARE', ?, ?)",
      [id, deviceName, deviceIdentifier, secretHash, firmwareVersion || '1.0.0', motorName || 'Main Test Motor', now, now],
    );
    const created = getDevice(id);
    res.status(201).json({
      device: created ? deviceDto(created) : null,
      deviceSecret: rawSecret,
      warning: 'Store this secret now. It cannot be retrieved again. Update the ESP32 secrets.h file.',
    });
  } catch (err) {
    console.error('devices.create error:', err);
    fail(res, 500, 'INTERNAL_ERROR', 'Failed to create device.');
  }
});

router.get('/:deviceId', jwtAuth, (req, res) => {
  try {
    const device = getDevice(req.params.deviceId);
    if (!device) return fail(res, 404, 'NOT_FOUND', 'Device not found.');
    const latestReading = get(
      'SELECT raw_adc, vibration_value, warning_threshold, fault_threshold, warning_state, fault_state, motor_status, condition, source, timestamp FROM vibration_readings WHERE device_id = ? ORDER BY timestamp DESC LIMIT 1',
      [device.id],
    );
    const activeEvents = all(
      "SELECT id, event_type, severity, description, vibration_value, threshold_value, status, started_at, last_notified_at FROM motor_events WHERE device_id = ? AND status IN ('ACTIVE','ACKNOWLEDGED') ORDER BY started_at DESC LIMIT 5",
      [device.id],
    );
    res.json({
      device: deviceDto(device),
      lastReading: latestReading
        ? {
            id: 0,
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
      activeEvents,
    });
  } catch (err) {
    console.error('devices.get error:', err);
    fail(res, 500, 'INTERNAL_ERROR', 'Failed to get device.');
  }
});

router.put('/:deviceId', jwtAuth, (req, res) => {
  try {
    const deviceId = req.params.deviceId;
    const { deviceName, motorName, firmwareVersion, deviceIdentifier } = req.body || {};
    if (deviceIdentifier && req.user?.role !== 'ADMIN') {
      return fail(res, 403, 'FORBIDDEN', 'Only administrators can change the device identifier.');
    }
    if (!deviceName && !motorName && firmwareVersion === undefined && !deviceIdentifier) {
      return fail(res, 400, 'VALIDATION_ERROR', 'At least one field to update is required.');
    }
    if (deviceIdentifier) {
      const invalid = invalidIdentifier(deviceIdentifier);
      if (invalid) return fail(res, 400, 'VALIDATION_ERROR', invalid);
      if (get('SELECT id FROM devices WHERE device_identifier = ? AND id != ?', [deviceIdentifier, deviceId])) {
        return fail(res, 409, 'CONFLICT', 'Another device already uses that identifier.');
      }
    }

    const sets: string[] = [];
    const params: unknown[] = [];
    if (deviceName) { sets.push('device_name = ?'); params.push(deviceName); }
    if (motorName) { sets.push('motor_name = ?'); params.push(motorName); }
    if (firmwareVersion !== undefined && firmwareVersion !== null) { sets.push('firmware_version = ?'); params.push(firmwareVersion); }
    if (deviceIdentifier) { sets.push('device_identifier = ?'); params.push(deviceIdentifier); }
    sets.push('updated_at = ?');
    params.push(new Date().toISOString(), deviceId);
    run(`UPDATE devices SET ${sets.join(', ')} WHERE id = ?`, params);

    const updated = getDevice(deviceId);
    if (!updated) return fail(res, 404, 'NOT_FOUND', 'Device not found.');
    res.json({ device: deviceDto(updated) });
  } catch (err) {
    console.error('devices.update error:', err);
    fail(res, 500, 'INTERNAL_ERROR', 'Failed to update device.');
  }
});

router.delete('/:deviceId', jwtAuth, requireRole('ADMIN'), (req, res) => {
  try {
    const deviceId = req.params.deviceId;
    const device = getDevice(deviceId);
    if (device && device.source === 'SIMULATED' && readSettings().simulationEnabled) {
      return fail(res, 409, 'CONFLICT', 'Cannot delete the simulation device while simulation is running.');
    }
    run('DELETE FROM vibration_readings WHERE device_id = ?', [deviceId]);
    run('DELETE FROM motor_events WHERE device_id = ?', [deviceId]);
    run('UPDATE telegram_logs SET device_id = NULL WHERE device_id = ?', [deviceId]);
    run('DELETE FROM devices WHERE id = ?', [deviceId]);
    res.status(204).send();
  } catch (err) {
    console.error('devices.delete error:', err);
    fail(res, 500, 'INTERNAL_ERROR', 'Failed to delete device.');
  }
});

router.post('/:deviceId/rotate-secret', jwtAuth, requireRole('ADMIN'), (req, res) => {
  try {
    const deviceId = req.params.deviceId;
    if (!getDevice(deviceId)) return fail(res, 404, 'NOT_FOUND', 'Device not found.');
    const { raw: rawSecret, hash: secretHash } = generateDeviceSecret();
    run('UPDATE devices SET device_secret_hash = ?, updated_at = ? WHERE id = ?', [secretHash, new Date().toISOString(), deviceId]);
    const device = getDevice(deviceId);
    res.json({
      device: device ? deviceDto(device) : null,
      deviceSecret: rawSecret,
      warning: 'Old secret stops working immediately. Update the ESP32 secrets.h file.',
    });
  } catch (err) {
    console.error('devices.rotateSecret error:', err);
    fail(res, 500, 'INTERNAL_ERROR', 'Failed to rotate device secret.');
  }
});

router.post('/:deviceId/test-telemetry', jwtAuth, (req, res) => {
  try {
    const device = getDevice(req.params.deviceId);
    if (!device) return fail(res, 404, 'NOT_FOUND', 'Device not found.');

    const settings = readSettings();
    const thresholds = thresholdsFromSettings(settings);
    const body = req.body || {};
    const requested = body.vibrationValue === undefined || body.vibrationValue === null ? null : Number(body.vibrationValue);
    let vibrationValue: number;
    if (requested !== null && Number.isFinite(requested) && requested >= 0) {
      vibrationValue = requested;
    } else {
      const last = get<{ vibration_value: number }>('SELECT vibration_value FROM vibration_readings WHERE device_id = ? ORDER BY timestamp DESC LIMIT 1', [device.id]);
      const base = last ? last.vibration_value : thresholds.recovery;
      vibrationValue = base + (thresholds.warning - thresholds.recovery) * 0.15;
    }

    const result = ingestReading({
      deviceId: device.id,
      deviceIdentifier: device.device_identifier,
      motorName: device.motor_name || 'Main Test Motor',
      source: device.source,
      vibrationValue,
      rawAdc: body.rawAdc !== undefined && Number.isFinite(Number(body.rawAdc)) ? Number(body.rawAdc) : Math.round(vibrationValue),
      motorStatus: body.motorStatus === 'RUNNING' || body.motorStatus === 'STOPPED' ? body.motorStatus : 'UNKNOWN',
      warningState: body.warningState === true,
      faultState: body.faultState === true,
      timestamp: new Date().toISOString(),
      settings,
    });
    res.json({
      reading: result.reading,
      condition: result.condition,
      previousCondition: result.previousCondition,
      eventsCreated: result.eventsCreated,
      eventsResolved: result.eventsResolved,
      thresholds: result.thresholds,
      nextIntervalMs: result.nextIntervalMs,
    });
  } catch (err) {
    console.error('devices.testTelemetry error:', err);
    fail(res, 500, 'INTERNAL_ERROR', 'Failed to inject test telemetry.');
  }
});

router.get('/:deviceId/diagnostics', jwtAuth, (req, res) => {
  try {
    const device = getDevice(req.params.deviceId);
    if (!device) return fail(res, 404, 'NOT_FOUND', 'Device not found.');

    const settings = readSettings();
    const lastSeenMs = device.last_seen ? new Date(device.last_seen).getTime() : 0;
    const lastSeenAgeSeconds = Math.max(0, Math.round((Date.now() - lastSeenMs) / 1000));
    const connected = device.status === 'ONLINE' && lastSeenAgeSeconds <= settings.offlineTimeoutSeconds;
    const readingsLast24h = get<{ n: number }>("SELECT COUNT(*) AS n FROM vibration_readings WHERE device_id = ? AND timestamp >= datetime('now', '-1 day')", [device.id])?.n || 0;
    const eventsLast24h = get<{ n: number }>("SELECT COUNT(*) AS n FROM motor_events WHERE device_id = ? AND started_at >= datetime('now', '-1 day')", [device.id])?.n || 0;
    const activeEvents = get<{ n: number }>("SELECT COUNT(*) AS n FROM motor_events WHERE device_id = ? AND status IN ('ACTIVE','ACKNOWLEDGED')", [device.id])?.n || 0;
    const lastReading = get(
      'SELECT raw_adc, vibration_value, condition, timestamp FROM vibration_readings WHERE device_id = ? ORDER BY timestamp DESC LIMIT 1',
      [device.id],
    );

    res.json({
      device: deviceDto(device),
      connected,
      lastSeenAgeSeconds,
      offlineTimeoutSeconds: settings.offlineTimeoutSeconds,
      readingsLast24h,
      eventsLast24h,
      activeEvents,
      lastReading: lastReading
        ? { rawAdc: lastReading.raw_adc, vibrationValue: lastReading.vibration_value, condition: lastReading.condition, timestamp: lastReading.timestamp }
        : null,
      checks: [
        { name: 'Authentication', status: 'ok', detail: 'Device secret configured.' },
        { name: 'Connectivity', status: connected ? 'ok' : 'warn', detail: connected ? `Contact ${lastSeenAgeSeconds} s ago` : `No contact for ${lastSeenAgeSeconds} s` },
        { name: 'Telemetry flow', status: readingsLast24h > 0 ? 'ok' : 'warn', detail: `${readingsLast24h} readings in the last 24 hours` },
        {
          name: 'Threshold sanity',
          status: settings.recoveryThreshold < settings.warningThreshold && settings.warningThreshold < settings.faultThreshold ? 'ok' : 'warn',
          detail: `Recovery ${settings.recoveryThreshold} < Warning ${settings.warningThreshold} < Fault ${settings.faultThreshold}`,
        },
      ],
    });
  } catch (err) {
    console.error('devices.diagnostics error:', err);
    fail(res, 500, 'INTERNAL_ERROR', 'Failed to load diagnostics.');
  }
});

export { router as devicesRoutes };
