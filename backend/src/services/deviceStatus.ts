import { get, run } from '../database/query';
import { broadcast } from '../sockets/bus';

interface ActiveOfflineEvent {
  id: number;
}

function resolveOfflineEvent(deviceId: string, nowIso: string): void {
  const active = get<ActiveOfflineEvent>(
    "SELECT id FROM motor_events WHERE device_id = ? AND event_type = 'DEVICE_OFFLINE' AND status = 'ACTIVE' ORDER BY started_at DESC LIMIT 1",
    [deviceId],
  );
  if (!active) return;
  run("UPDATE motor_events SET status = 'RESOLVED', resolved_at = ? WHERE id = ?", [nowIso, active.id]);
  broadcast('event:resolved', { id: active.id, deviceId, eventType: 'DEVICE_OFFLINE' });
}

export function markDeviceOnline(deviceId: string, touchLastSeen = false): void {
  const now = new Date().toISOString();
  if (touchLastSeen) {
    run("UPDATE devices SET status = 'ONLINE', last_seen = ?, updated_at = ? WHERE id = ?", [now, now, deviceId]);
  } else {
    run("UPDATE devices SET status = 'ONLINE', updated_at = ? WHERE id = ?", [now, deviceId]);
  }
  resolveOfflineEvent(deviceId, now);
  broadcast('device:status', { deviceId, status: 'ONLINE' });
}

/**
 * Marks a device offline and opens a DEVICE_OFFLINE event when none is active.
 * Returns the new event id, or null when an event already existed.
 */
export function markDeviceOffline(
  deviceId: string,
  description: string,
  source: 'HARDWARE' | 'SIMULATED',
): number | null {
  const now = new Date().toISOString();
  run("UPDATE devices SET status = 'OFFLINE', updated_at = ? WHERE id = ?", [now, deviceId]);

  const existing = get<ActiveOfflineEvent>(
    "SELECT id FROM motor_events WHERE device_id = ? AND event_type = 'DEVICE_OFFLINE' AND status = 'ACTIVE' ORDER BY started_at DESC LIMIT 1",
    [deviceId],
  );
  broadcast('device:status', { deviceId, status: 'OFFLINE', source });
  if (existing) return null;

  const inserted = run(
    "INSERT INTO motor_events (device_id, event_type, severity, description, status, started_at, source) VALUES (?, 'DEVICE_OFFLINE', 'INFO', ?, 'ACTIVE', ?, ?)",
    [deviceId, description, now, source],
  );
  broadcast('event:new', {
    id: inserted.lastInsertRowid,
    deviceId,
    eventType: 'DEVICE_OFFLINE',
    severity: 'INFO',
    description,
    status: 'ACTIVE',
    source,
    startedAt: now,
  });
  return inserted.lastInsertRowid;
}
