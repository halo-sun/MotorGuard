import crypto from 'node:crypto';
import { get } from '../database/query';

const pepper: string = (() => {
  const jwt = process.env.JWT_SECRET || '';
  return crypto.createHash('sha256').update(jwt).digest('hex').slice(0, 16);
})();

export function hashSecret(secret: string): string {
  return crypto.createHash('sha256').update(secret + pepper).digest('hex');
}

export function generateDeviceSecret(): { raw: string; hash: string } {
  const raw = crypto.randomBytes(24).toString('base64url');
  return { raw, hash: hashSecret(raw) };
}

export interface DeviceSecretResult {
  valid: boolean;
  deviceId?: string;
}

export function verifyDeviceSecret(secret: string): DeviceSecretResult {
  if (!secret || typeof secret !== 'string') return { valid: false };
  const targetHash = hashSecret(secret);
  const row = get<{ id: string }>('SELECT id FROM devices WHERE device_secret_hash = ?', [targetHash]);
  if (!row) return { valid: false };
  return { valid: true, deviceId: row.id };
}
