import { Router } from 'express';
import { get, all } from '../database/query';
import { jwtAuth, requireRole } from '../middleware/auth';
import { isConfigured, maskRecipient, sendNotification, retryLog, deliveryCounts, type TelegramLogRow } from '../telegram/service';
import { q } from '../utils/query';
import { readSettings } from '../services/settings';
import { SIM_DEVICE_ID, getDevice, findDevicesByReference } from '../services/devices';

const router = Router();

function logDto(row: TelegramLogRow & { device_identifier?: string | null }) {
  return {
    id: row.id,
    deviceId: row.device_id,
    deviceIdentifier: row.device_identifier || '',
    eventId: row.event_id,
    notificationType: row.notification_type,
    message: row.message,
    recipient: maskRecipient(row.recipient),
    deliveryStatus: row.delivery_status,
    errorMessage: row.error_message,
    attempts: row.attempts,
    sentAt: row.sent_at,
    createdAt: row.created_at,
    source: row.source,
  };
}

router.get('/status', jwtAuth, async (_req, res) => {
  try {
    const settings = readSettings();
    const configured = isConfigured();
    const counts = await deliveryCounts();
    const lastSuccess = get<TelegramLogRow>("SELECT * FROM telegram_logs WHERE delivery_status = 'SENT' ORDER BY sent_at DESC LIMIT 1");
    const lastFailure = get<TelegramLogRow>("SELECT * FROM telegram_logs WHERE delivery_status = 'FAILED' ORDER BY created_at DESC LIMIT 1");
    const last7Days = all<{ notification_type: string; n: number }>(
      "SELECT notification_type, COUNT(*) AS n FROM telegram_logs WHERE source = 'HARDWARE' AND created_at >= datetime('now', '-7 days') GROUP BY notification_type",
    );
    const byType = new Map(last7Days.map((r) => [r.notification_type, r.n]));
    res.json({
      enabled: settings.telegramEnabled && configured,
      configured,
      chatIdMasked: maskRecipient(process.env.TELEGRAM_CHAT_ID || null),
      cooldownSeconds: settings.telegramCooldownSeconds,
      notify: {
        recovery: settings.telegramNotifyRecovery,
        offline: settings.telegramNotifyDeviceOffline,
        simulated: settings.telegramNotifySimulated,
      },
      lastSuccessAt: lastSuccess?.sent_at ?? null,
      lastFailureAt: lastFailure?.created_at ?? null,
      lastFailureReason: lastFailure?.error_message ?? null,
      counts,
      last7Days: {
        warning: byType.get('WARNING') || 0,
        critical: byType.get('CRITICAL') || 0,
        recovery: byType.get('RECOVERY') || 0,
        offline: byType.get('DEVICE_OFFLINE') || 0,
        test: byType.get('TEST') || 0,
      },
    });
  } catch (err) {
    console.error('telegram.status error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to load telegram status.' } });
  }
});

router.get('/logs', jwtAuth, (req, res) => {
  try {
    const conditions: string[] = [];
    const params: unknown[] = [];

    const status = q(req, 'status');
    if (status) { conditions.push('t.delivery_status = ?'); params.push(status); }
    const type = q(req, 'type');
    if (type) { conditions.push('t.notification_type = ?'); params.push(type); }

    const deviceId = q(req, 'deviceId');
    if (deviceId) {
      const device = findDevicesByReference(deviceId)[0];
      if (!device) return res.json({ items: [], total: 0, limit: 0, offset: 0 });
      conditions.push('t.device_id = ?');
      params.push(device.id);
    }

    const limit = Math.min(Math.max(1, parseInt(q(req, 'limit', '50'), 10) || 50), 500);
    const offset = Math.max(0, parseInt(q(req, 'offset', '0'), 10) || 0);
    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
    const total = get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM telegram_logs t ${where}`, params)?.cnt ?? 0;
    const rows = all<TelegramLogRow & { device_identifier: string | null }>(
      `SELECT t.*, d.device_identifier FROM telegram_logs t LEFT JOIN devices d ON d.id = t.device_id ${where} ORDER BY t.created_at DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    );
    res.json({ items: rows.map(logDto), total, limit, offset });
  } catch (err) {
    console.error('telegram.logs error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to load telegram logs.' } });
  }
});

router.post('/test', jwtAuth, requireRole('ADMIN', 'OPERATOR'), async (_req, res) => {
  try {
    if (!isConfigured()) {
      return res.status(422).json({ error: { code: 'TELEGRAM_NOT_CONFIGURED', message: 'Telegram bot token and chat id are not configured.' } });
    }
    const device = getDevice(SIM_DEVICE_ID);
    const log = await sendNotification({
      deviceId: device ? device.id : null,
      eventId: null,
      notificationType: 'TEST',
      deviceIdentifier: device ? device.device_identifier : SIM_DEVICE_ID,
      motorName: device ? device.motor_name : 'Main Test Motor',
      vibrationValue: null,
      thresholdValue: null,
      previousCondition: null,
      source: device ? device.source : 'SIMULATED',
      settings: readSettings(),
    });
    res.json({ ok: log.delivery_status === 'SENT', log: logDto(log) });
  } catch (err) {
    console.error('telegram.test error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to send test notification.' } });
  }
});

router.post('/verify', jwtAuth, async (_req, res) => {
  try {
    if (!isConfigured()) return res.json({ ok: false, error: 'Not configured' });
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const baseUrl = (process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '');
    try {
      const response = await fetch(`${baseUrl}/bot${token}/getMe`);
      const text = await response.text().catch(() => '');
      const sanitize = (value: string) => value.replace(/\/bot[a-zA-Z0-9_:-]+/g, '/bot<TOKEN>');
      if (!response.ok) return res.json({ ok: false, error: sanitize(text) || 'HTTP ' + response.status });
      const json = JSON.parse(text) as any;
      if (!json.ok) return res.json({ ok: false, error: sanitize(json.description || 'Telegram API error') });
      return res.json({ ok: true, botName: json.result?.first_name || '', botUsername: json.result?.username || '' });
    } catch (err) {
      return res.json({ ok: false, error: 'Network error: ' + (err instanceof Error ? err.message : String(err)) });
    }
  } catch (err) {
    console.error('telegram.verify error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to verify telegram bot.' } });
  }
});

router.post('/retry/:id', jwtAuth, requireRole('ADMIN', 'OPERATOR'), async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'id must be an integer.' } });
    const existing = get<{ delivery_status: string }>('SELECT delivery_status FROM telegram_logs WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Telegram log not found.' } });
    if (existing.delivery_status !== 'FAILED') {
      return res.status(409).json({ error: { code: 'INVALID_STATE', message: 'Only failed deliveries can be retried.' } });
    }
    const log = await retryLog(id);
    res.json({ ok: log?.delivery_status === 'SENT', log: log ? logDto(log) : null });
  } catch (err) {
    console.error('telegram.retry error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to retry telegram delivery.' } });
  }
});

export { router as telegramRoutes };
