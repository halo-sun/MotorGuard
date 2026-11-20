import { all, get, run } from '../database/query';
import { hashSecret } from '../auth/device-secret';

export const SIM_DEVICE_ID = process.env.SIMULATION_DEVICE_ID || 'MOTORGUARD-SIM-001';

export interface DeviceRow {
  id: string;
  device_name: string;
  device_identifier: string;
  device_secret_hash: string;
  status: 'ONLINE' | 'OFFLINE';
  firmware_version: string | null;
  last_seen: string | null;
  source: 'HARDWARE' | 'SIMULATED';
  wifi_rssi: number | null;
  motor_name: string;
  created_at: string;
  updated_at: string;
}

export interface DeviceDto {
  id: string;
  deviceName: string;
  deviceIdentifier: string;
  status: 'ONLINE' | 'OFFLINE';
  firmwareVersion: string;
  lastSeen: string;
  wifiRssi: number | null;
  motorName: string;
  source: 'HARDWARE' | 'SIMULATED';
  secretConfigured: boolean;
  createdAt: string;
  updatedAt: string;
}

export function deviceDto(row: DeviceRow): DeviceDto {
  return {
    id: row.id,
    deviceName: row.device_name,
    deviceIdentifier: row.device_identifier,
    status: row.status,
    firmwareVersion: row.firmware_version || '',
    lastSeen: row.last_seen || '',
    wifiRssi: row.wifi_rssi,
    motorName: row.motor_name,
    source: row.source,
    secretConfigured: true,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getDevice(id: string): DeviceRow | null {
  return get<DeviceRow>('SELECT * FROM devices WHERE id = ?', [id]);
}

/** Devices can be addressed by internal id or by their public identifier. */
export function findDevicesByReference(reference: string): DeviceRow[] {
  return all<DeviceRow>('SELECT * FROM devices WHERE id = ? OR device_identifier = ?', [reference, reference]);
}

export function listDevices(): DeviceRow[] {
  return all<DeviceRow>('SELECT * FROM devices ORDER BY created_at DESC');
}

export function ensureSimulatedDevice(): DeviceRow {
  const existing = getDevice(SIM_DEVICE_ID);
  if (existing) return existing;
  const now = new Date().toISOString();
  run(
    "INSERT INTO devices (id, device_name, device_identifier, device_secret_hash, status, firmware_version, motor_name, source, created_at, updated_at) VALUES (?, 'Simulation Bench Motor', ?, ?, 'OFFLINE', 'sim-1.0.0', 'Main Test Motor', 'SIMULATED', ?, ?)",
    [SIM_DEVICE_ID, SIM_DEVICE_ID, hashSecret('simulated:no-secret'), now, now],
  );
  const created = getDevice(SIM_DEVICE_ID);
  if (!created) throw new Error('Simulation device could not be created.');
  return created;
}
