import { Router } from 'express';
import { get, all } from '../database/query';
import { jwtAuth } from '../middleware/auth';
import { isConfigured } from '../telegram/service';
import { readSettings } from '../services/settings';
import { isSimulationRunning } from '../services/simulation';
import { connectedClients } from '../sockets/bus';

const router = Router();

router.get('/health', (_req, res) => {
  let dbStatus: 'ok' | 'error' = 'ok';
  let dbError: string | null = null;
  try {
    get('SELECT 1 AS one');
  } catch (err) {
    dbStatus = 'error';
    dbError = err instanceof Error ? err.message : String(err);
  }
  const devices = get<{ total: number; online: number; offline: number }>(
    "SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'ONLINE' THEN 1 ELSE 0 END) AS online, SUM(CASE WHEN status = 'OFFLINE' THEN 1 ELSE 0 END) AS offline FROM devices",
  );
  const settings = readSettings();
  res.json({
    status: dbStatus === 'ok' ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    version: '1.0.0',
    database: { status: dbStatus, error: dbError },
    socket: { connectedClients: connectedClients() },
    devices: { total: devices?.total ?? 0, online: devices?.online ?? 0, offline: devices?.offline ?? 0 },
    telegram: { enabled: settings.telegramEnabled, configured: isConfigured() },
    simulation: { running: isSimulationRunning() },
  });
});

router.get('/health/details', jwtAuth, (_req, res) => {
  try {
    const settings = readSettings();
    const services = [
      { name: 'API', status: 'ok', detail: 'Responding' },
      { name: 'Database', status: 'ok', detail: 'WAL mode' },
      { name: 'Telegram', status: isConfigured() ? (settings.telegramEnabled ? 'ok' : 'warn') : 'warn', detail: isConfigured() ? 'Configured' : 'Not configured' },
      { name: 'Socket.IO', status: 'ok', detail: `${connectedClients()} client(s) connected` },
      { name: 'Monitor', status: 'ok', detail: 'Tick loop active' },
    ];
    const recentErrors = all("SELECT id, level, message, context, created_at FROM system_logs WHERE level = 'error' ORDER BY created_at DESC LIMIT 10");
    const deviceComms = all("SELECT id, level, message, context, created_at FROM system_logs WHERE level = 'warn' AND (message LIKE '%authentication failed%' OR message LIKE '%connectivity%') ORDER BY created_at DESC LIMIT 10");
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const readingsLast24h = get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM vibration_readings WHERE timestamp >= ?', [dayAgo])?.cnt ?? 0;
    const eventsLast24h = get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM motor_events WHERE started_at >= ?', [dayAgo])?.cnt ?? 0;
    const failedDeliveries = get<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM telegram_logs WHERE delivery_status = 'FAILED'")?.cnt ?? 0;
    res.json({ services, recentErrors, deviceComms, counts: { readingsLast24h, eventsLast24h, failedDeliveries } });
  } catch (err) {
    console.error('health.details error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Health diagnostics unavailable.' } });
  }
});

export { router as healthRoutes };
