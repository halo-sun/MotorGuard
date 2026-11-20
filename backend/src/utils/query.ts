import type { Request } from 'express';

export function q(req: Request, name: string, fallback = ''): string {
  const v = req.query[name];
  if (v == null) return fallback;
  if (Array.isArray(v)) return v.length ? String(v[0] ?? '') : fallback;
  return String(v);
}
