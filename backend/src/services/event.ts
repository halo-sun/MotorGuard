import { readSettings } from './settings';
import { all, run } from '../database/query';
import { sendNotification, retryDue } from '../telegram/service';
import { markDeviceOffline, markDeviceOnline } from './deviceStatus';

interface DeviceRow {
  id: string;
  device_identifier: string;
  motor_name: string;
  source: 'HARDWARE' | 'SIMULATED';
  status: 'ONLINE' | 'OFFLINE';
  last_seen: string | null;
}

export interface OfflineOutcome {
  devicesMarkedOffline: string[];
  devicesWentOnline: string[];
}

export function evaluateOfflineTransitions(): OfflineOutcome {
  const settings = readSettings();
  const devices = all<DeviceRow>('SELECT id, device_identifier, motor_name, source, status, last_seen FROM devices');
  const offlineTimeoutMs = settings.offlineTimeoutSeconds * 1000;
  const devicesMarkedOffline: string[] = [];
  const devicesWentOnline: string[] = [];

  for (const device of devices) {
    const lastSeenMs = device.last_seen ? new Date(device.last_seen).getTime() : 0;
    const recentlyContacted = Date.now() - lastSeenMs <= offlineTimeoutMs;

    if (recentlyContacted) {
      if (device.status !== 'ONLINE') {
        markDeviceOnline(device.id);
        devicesWentOnline.push(device.id);
      }
      continue;
    }

    // Only hardware devices open offline events; the simulation controls its
    // own connect/disconnect transitions.
    if (device.status !== 'ONLINE' || device.source !== 'HARDWARE') continue;

    const eventId = markDeviceOffline(
      device.id,
      `No telemetry received within ${settings.offlineTimeoutSeconds} s.`,
      'HARDWARE',
    );
    devicesMarkedOffline.push(device.id);

    if (eventId && settings.telegramEnabled && settings.telegramNotifyDeviceOffline) {
      void sendNotification({
        deviceId: device.id,
        eventId,
        notificationType: 'DEVICE_OFFLINE',
        deviceIdentifier: device.device_identifier,
        motorName: device.motor_name || 'Main Test Motor',
        vibrationValue: device.last_seen || new Date().toISOString(),
        thresholdValue: settings.offlineTimeoutSeconds,
        previousCondition: null,
        source: 'HARDWARE',
        settings,
      }).catch((err) => console.error('[monitor] failed to send DEVICE_OFFLINE notification for ' + device.id + ':', err));
    }
  }

  return { devicesMarkedOffline, devicesWentOnline };
}

export async function runTelegramRetries(): Promise<number> {
  try {
    const results = await retryDue();
    return results.length;
  } catch (err) {
    console.error('[monitor] telegram retry error:', err);
    return 0;
  }
}

export function pruneOldData(): void {
  const settings = readSettings();
  if (settings.retentionDays <= 0) return;
  const readingCutoff = new Date();
  readingCutoff.setDate(readingCutoff.getDate() - settings.retentionDays);
  const logsCutoff = new Date();
  logsCutoff.setDate(logsCutoff.getDate() - Math.min(settings.retentionDays, 30));
  try {
    run('DELETE FROM vibration_readings WHERE timestamp < ?', [readingCutoff.toISOString()]);
    run('DELETE FROM system_logs WHERE created_at < ?', [logsCutoff.toISOString()]);
  } catch (err) {
    console.error('[monitor] prune error:', err);
  }
}
