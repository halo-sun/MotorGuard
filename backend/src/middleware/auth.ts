import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { verifyJwt, type JwtUser } from '../auth/jwt';
import { verifyDeviceSecret } from '../auth/device-secret';
import { get } from '../database/query';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: JwtUser;
      deviceId?: string;
      deviceIdentifier?: string;
      deviceSource?: 'HARDWARE' | 'SIMULATED';
    }
  }
}

interface DeviceRow {
  id: string;
  device_identifier: string;
  source: 'HARDWARE' | 'SIMULATED';
}

export function jwtAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers['authorization'];
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authorization header missing or malformed. Expected: Bearer <token>' } });
    return;
  }
  const payload = verifyJwt(authHeader.slice(7));
  if (!payload) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Invalid or expired token.' } });
    return;
  }
  req.user = payload;
  next();
}

export function requireRole(...allowed: Array<'ADMIN' | 'OPERATOR'>): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = req.user;
    if (!user) { res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } }); return; }
    if (allowed.indexOf(user.role) === -1) { res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Insufficient role for this endpoint.' } }); return; }
    next();
  };
}

function attachDevice(req: Request, row: DeviceRow): void {
  req.deviceId = row.id;
  req.deviceIdentifier = row.device_identifier;
  req.deviceSource = row.source;
}

export function deviceAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers['authorization'];
  const headerSecret = req.headers['x-device-secret'];
  const deviceSecret = typeof headerSecret === 'string' ? headerSecret : '';

  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const payload = verifyJwt(authHeader.slice(7));
    if (!payload) { res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Invalid or expired token.' } }); return; }
    req.user = payload;
    const deviceId = req.params.deviceId;
    if (!deviceId) { res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'deviceId is required in the URL path.' } }); return; }
    const row = get<DeviceRow>('SELECT id, device_identifier, source FROM devices WHERE id = ?', [deviceId]);
    if (!row) { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Device not found.' } }); return; }
    attachDevice(req, row);
    next();
    return;
  }

  if (deviceSecret) {
    const v = verifyDeviceSecret(deviceSecret);
    if (!v.valid || !v.deviceId) { res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Invalid device secret.' } }); return; }
    const row = get<DeviceRow>('SELECT id, device_identifier, source FROM devices WHERE id = ?', [v.deviceId]);
    if (!row) { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Device not found.' } }); return; }
    const pathDeviceId = req.params.deviceId;
    // The path may address the device by internal id or by its public identifier.
    if (pathDeviceId && pathDeviceId !== row.id && pathDeviceId !== row.device_identifier) {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Device secret does not match the device in the URL.' } });
      return;
    }
    attachDevice(req, row);
    next();
    return;
  }

  res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required. Provide either a Bearer token or X-Device-Secret header.' } });
}
