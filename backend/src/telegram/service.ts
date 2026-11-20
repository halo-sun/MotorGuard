import { get, all, run } from '../database/query';
import type { Settings } from '../services/settings';
import {
  buildWarningMessage,
  buildCriticalMessage,
  buildRecoveryMessage,
  buildDeviceOfflineMessage,
  buildTestMessage,
} from './templates';

const MAX_ATTEMPTS = 3;
const RETRY_BACKOFF_SECONDS = [30, 90, 180];

function telegramBaseUrl(): string {
  return (process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '');
}
function botToken(): string | null { return process.env.TELEGRAM_BOT_TOKEN || null; }
function chatId(): string | null { return process.env.TELEGRAM_CHAT_ID || null; }
export function isConfigured(): boolean { return Boolean(botToken() && chatId()); }

function nowIso(): string { return new Date().toISOString(); }

function sanitizeTelegramError(raw: string | null | undefined): string {
  if (!raw) return 'Telegram API error';
  return raw.replace(/\/bot[a-zA-Z0-9_:-]+/g, '/bot<TOKEN>');
}

export function maskRecipient(recipient?: string | null): string {
  const value = recipient || chatId();
  if (!value) return '***';
  if (value.startsWith('@')) return value.slice(0, 2) + '***';
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return '***';
  const digits = String(numeric);
  return digits.length <= 4 ? '***' : '***' + digits.slice(-4);
}

async function sendTelegramMessage(text: string): Promise<{ ok: boolean; error?: string }> {
  const token = botToken();
  const chat = chatId();
  if (!token || !chat) return { ok: false, error: 'Telegram bot token or chat id is missing.' };
  try {
    const res = await fetch(`${telegramBaseUrl()}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
    });
    const bodyText = await res.text().catch(() => '');
    if (!res.ok) return { ok: false, error: sanitizeTelegramError(bodyText || 'HTTP ' + res.status) };
    let json: any;
    try {
      json = JSON.parse(bodyText);
    } catch {
      return { ok: false, error: 'Invalid response from Telegram.' };
    }
    if (!json || !json.ok) return { ok: false, error: sanitizeTelegramError(json?.description || 'Telegram API error') };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: 'Network error: ' + (err instanceof Error ? err.message : String(err)) };
  }
}

export interface TelegramLogRow {
  id: number;
  device_id: string | null;
  event_id: number | null;
  notification_type: string;
  message: string;
  recipient: string | null;
  delivery_status: string;
  error_message: string | null;
  attempts: number;
  sent_at: string | null;
  next_retry_at: string | null;
  created_at: string;
  source: string;
}

type NotificationType = 'WARNING' | 'CRITICAL' | 'RECOVERY' | 'DEVICE_OFFLINE' | 'TEST';

interface NotificationParams {
  deviceId: string | null;
  eventId: number | null;
  notificationType: NotificationType;
  deviceIdentifier: string;
  motorName: string;
  vibrationValue: string | number | null;
  thresholdValue: number | null;
  previousCondition: string | null;
  source: 'HARDWARE' | 'SIMULATED';
  settings: Settings;
}

interface InsertParams {
  deviceId: string | null;
  eventId: number | null;
  notificationType: NotificationType;
  message: string;
  source: string;
}

const cooldownIndex = new Map<string, number>();

function cooldownKey(deviceId: string | null, type: string): string {
  return (deviceId || '__null__') + '|' + type;
}

function checkCooldown(deviceId: string | null, type: string, cooldownSeconds: number): boolean {
  if (cooldownSeconds <= 0) return true;
  const key = cooldownKey(deviceId, type);
  const lastSentAt = cooldownIndex.get(key);
  if (lastSentAt !== undefined) return (Date.now() - lastSentAt) / 1000 >= cooldownSeconds;

  const recent = get<TelegramLogRow>(
    "SELECT sent_at, created_at FROM telegram_logs WHERE device_id = ? AND notification_type = ? AND delivery_status IN ('SENT','PENDING') ORDER BY sent_at DESC, created_at DESC LIMIT 1",
    [deviceId, type],
  );
  if (!recent) return true;
  const recentMs = new Date(recent.sent_at || recent.created_at).getTime();
  if ((Date.now() - recentMs) / 1000 < cooldownSeconds) {
    cooldownIndex.set(key, recentMs);
    return false;
  }
  return true;
}

function rememberSent(row: TelegramLogRow): void {
  if (row.delivery_status !== 'SENT' && row.delivery_status !== 'PENDING') return;
  const ts = new Date(row.sent_at || row.created_at).getTime();
  cooldownIndex.set(cooldownKey(row.device_id, row.notification_type), ts);
}

function insertLog(params: InsertParams): TelegramLogRow {
  const created = nowIso();
  const recipient = maskRecipient(chatId());
  const inserted = run(
    "INSERT INTO telegram_logs (device_id, event_id, notification_type, message, recipient, delivery_status, attempts, created_at, source) VALUES (?, ?, ?, ?, ?, 'PENDING', 0, ?, ?)",
    [params.deviceId, params.eventId, params.notificationType, params.message, recipient, created, params.source],
  );
  const row = get<TelegramLogRow>('SELECT * FROM telegram_logs WHERE id = ?', [inserted.lastInsertRowid]);
  if (!row) throw new Error('Telegram log insert failed.');
  return row;
}

function skipLog(params: InsertParams, reason: string): TelegramLogRow {
  const log = insertLog(params);
  run("UPDATE telegram_logs SET delivery_status = 'SKIPPED', error_message = ? WHERE id = ?", [reason, log.id]);
  return { ...log, delivery_status: 'SKIPPED', error_message: reason };
}

async function dispatch(log: TelegramLogRow, attempts: number): Promise<TelegramLogRow> {
  const result = await sendTelegramMessage(log.message);
  if (result.ok) {
    const sentAt = nowIso();
    run("UPDATE telegram_logs SET delivery_status = 'SENT', attempts = ?, sent_at = ?, error_message = NULL, next_retry_at = NULL WHERE id = ?", [attempts, sentAt, log.id]);
    const updated = { ...log, delivery_status: 'SENT', attempts, sent_at: sentAt, error_message: null, next_retry_at: null };
    rememberSent(updated);
    return get<TelegramLogRow>('SELECT * FROM telegram_logs WHERE id = ?', [log.id]) ?? updated;
  }

  const error = sanitizeTelegramError(result.error);
  const nextRetry = attempts >= MAX_ATTEMPTS
    ? null
    : new Date(Date.now() + (RETRY_BACKOFF_SECONDS[attempts - 1] ?? 300) * 1000).toISOString();
  run("UPDATE telegram_logs SET delivery_status = 'FAILED', attempts = ?, error_message = ?, next_retry_at = ? WHERE id = ?", [attempts, error, nextRetry, log.id]);
  const updated = { ...log, delivery_status: 'FAILED', attempts, error_message: error, next_retry_at: nextRetry };
  rememberSent(updated);
  return get<TelegramLogRow>('SELECT * FROM telegram_logs WHERE id = ?', [log.id]) ?? updated;
}

export function buildMessage(
  type: string,
  deviceIdentifier: string,
  motorName: string,
  vibrationValue: string | number | null,
  thresholdValue: number | null,
  previousCondition: string | null,
  timestamp: string,
) {
  switch (type) {
    case 'WARNING': return buildWarningMessage(deviceIdentifier, motorName, vibrationValue ?? '', thresholdValue ?? 0, timestamp);
    case 'CRITICAL': return buildCriticalMessage(deviceIdentifier, motorName, vibrationValue ?? '', thresholdValue ?? 0, timestamp);
    case 'RECOVERY': return buildRecoveryMessage(deviceIdentifier, motorName, previousCondition || 'CRITICAL', vibrationValue ?? '', thresholdValue ?? 0, timestamp);
    case 'DEVICE_OFFLINE': return buildDeviceOfflineMessage(deviceIdentifier, vibrationValue ? String(vibrationValue) : timestamp, thresholdValue ?? 60, timestamp);
    case 'TEST': return buildTestMessage(timestamp);
    default: return { notificationType: 'TEST' as const, text: type + ': ' + deviceIdentifier };
  }
}

export async function sendNotification(params: NotificationParams): Promise<TelegramLogRow> {
  const message = buildMessage(
    params.notificationType,
    params.deviceIdentifier,
    params.motorName,
    params.vibrationValue,
    params.thresholdValue,
    params.previousCondition,
    nowIso(),
  ).text;

  const insert: InsertParams = {
    deviceId: params.deviceId,
    eventId: params.eventId,
    notificationType: params.notificationType,
    message,
    source: params.source,
  };

  const settings = params.settings;
  if (!settings.telegramEnabled || !isConfigured()) return skipLog(insert, 'not_configured');
  if (params.source === 'SIMULATED' && !settings.telegramNotifySimulated) return skipLog(insert, 'simulation_not_allowed');

  const cooldownSeconds = params.notificationType === 'DEVICE_OFFLINE'
    ? Math.max(1, Math.min(settings.offlineTimeoutSeconds, settings.telegramCooldownSeconds))
    : settings.telegramCooldownSeconds;
  if (!checkCooldown(params.deviceId, params.notificationType, cooldownSeconds)) return skipLog(insert, 'cooldown');

  return dispatch(insertLog(insert), 1);
}

export async function retryDue(): Promise<Array<{ id: number; status: string }>> {
  const due = all<TelegramLogRow>(
    "SELECT * FROM telegram_logs WHERE delivery_status = 'FAILED' AND (next_retry_at IS NULL OR next_retry_at <= ?) ORDER BY created_at ASC LIMIT 50",
    [nowIso()],
  );
  const results: Array<{ id: number; status: string }> = [];
  for (const row of due) {
    if (row.attempts >= MAX_ATTEMPTS) {
      run("UPDATE telegram_logs SET error_message = 'max_retries_exceeded', next_retry_at = NULL WHERE id = ?", [row.id]);
      results.push({ id: row.id, status: 'exhausted' });
      continue;
    }
    const updated = await dispatch(row, row.attempts + 1);
    results.push({ id: row.id, status: updated.delivery_status === 'SENT' ? 'retried' : 'still_failed' });
  }
  return results;
}

export async function retryLog(id: number): Promise<TelegramLogRow | null> {
  const row = get<TelegramLogRow>('SELECT * FROM telegram_logs WHERE id = ?', [id]);
  if (!row) return null;
  if (row.delivery_status !== 'FAILED') return row;
  return dispatch(row, row.attempts + 1);
}

export async function deliveryCounts() {
  const rows = all<{ delivery_status: string; n: number }>('SELECT delivery_status, COUNT(*) AS n FROM telegram_logs GROUP BY delivery_status');
  const counts = new Map(rows.map((r) => [r.delivery_status, r.n]));
  return {
    sent: counts.get('SENT') || 0,
    failed: counts.get('FAILED') || 0,
    pending: counts.get('PENDING') || 0,
    skipped: counts.get('SKIPPED') || 0,
  };
}
