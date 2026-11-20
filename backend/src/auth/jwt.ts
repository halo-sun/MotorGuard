import { sign, verify, type SignOptions } from 'jsonwebtoken';

const SECRET: string = process.env.JWT_SECRET ?? '';

export interface JwtUser {
  id: string;
  username: string;
  role: 'ADMIN' | 'OPERATOR';
}

export function assertJwtSecret(): void {
  if (!SECRET || SECRET.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters.');
  }
}

export function signJwt(payload: JwtUser, expiresIn: SignOptions['expiresIn'] = '12h'): string {
  assertJwtSecret();
  return sign({ id: payload.id, username: payload.username, role: payload.role }, SECRET, {
    algorithm: 'HS256',
    expiresIn,
  });
}

export function verifyJwt(token: string): JwtUser | null {
  if (!SECRET || SECRET.length < 32) return null;
  try {
    const decoded = verify(token, SECRET, { algorithms: ['HS256'] });
    if (!decoded || typeof decoded === 'string') return null;
    const { id, username, role } = decoded as Record<string, unknown>;
    if (typeof id !== 'string' || typeof username !== 'string') return null;
    if (role !== 'ADMIN' && role !== 'OPERATOR') return null;
    return { id, username, role };
  } catch {
    return null;
  }
}
