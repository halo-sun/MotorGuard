/**
 * Vercel serverless function — the only place the Telegram bot token lives.
 *
 * The browser never receives TELEGRAM_BOT_TOKEN. The site calls this endpoint
 * with its Supabase access token; the function checks the caller is an ADMIN,
 * applies the notification policy stored in `system_settings`, and talks to
 * api.telegram.org on the server.
 *
 * Environment variables (Vercel → Project → Settings → Environment Variables):
 *   TELEGRAM_BOT_TOKEN   token from @BotFather
 *   TELEGRAM_CHAT_ID     chat/channel that should receive the alerts
 *   SUPABASE_URL / VITE_SUPABASE_URL
 *   SUPABASE_ANON_KEY / VITE_SUPABASE_ANON_KEY
 *
 * Actions (POST JSON):
 *   { "action": "status" }                 -> { ok, configured, chatIdMasked }        (no auth)
 *   { "action": "verify" }                 -> { ok, botName, botUsername }            (ADMIN)
 *   { "action": "send", "text": "..." }    -> { ok, messageId }                       (ADMIN)
 *   { "action": "dispatch", "event": {…} } -> { ok, delivered, skipped, reason }      (ADMIN)
 *   { "action": "sweep" }                  -> { ok, checked, delivered, skipped }     (ADMIN)
 *
 * `dispatch` is what turns a WARNING / CRITICAL / RECOVERY / DEVICE_OFFLINE event
 * into a notification: it honours the master switch, the per-type toggles, the
 * simulated-data switch and the cooldown, then records every outcome in
 * `telegram_logs` (SENT, FAILED or SKIPPED with the reason).
 */

const SUPABASE_URL =
  process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://ljvwijsvutoizclneygn.supabase.co';
// Publishable key: safe to ship, it only identifies the project.
const SUPABASE_ANON_KEY =
  process.env.SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_skHIWSNcEMikSjv8SMuf0w_VQULv2dT';

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const CHAT_ID = process.env.TELEGRAM_CHAT_ID || '';
const TELEGRAM_API = 'https://api.telegram.org';
const REQUEST_TIMEOUT_MS = 10000;

const CONFIGURED = Boolean(BOT_TOKEN && CHAT_ID);
const NOT_CONFIGURED_ERROR =
  'Telegram is not configured on the server. Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in Vercel and redeploy.';

type AlertType = 'WARNING' | 'CRITICAL' | 'RECOVERY' | 'DEVICE_OFFLINE';
const ALERT_TYPES: AlertType[] = ['WARNING', 'CRITICAL', 'RECOVERY', 'DEVICE_OFFLINE'];

interface DispatchEvent {
  eventType: AlertType;
  deviceId: string | null;
  deviceIdentifier: string;
  vibrationValue: number | null;
  thresholdValue: number | null;
  lastSeenAgeSeconds: number | null;
  source: 'HARDWARE' | 'SIMULATED';
}

interface AlertConfig {
  enabled: boolean;
  cooldownSeconds: number;
  offlineTimeoutSeconds: number;
  notifyRecovery: boolean;
  notifyOffline: boolean;
  notifySimulated: boolean;
}

interface DispatchResult {
  delivered: boolean;
  skipped: boolean;
  reason: string;
}

function maskChatId(chatId: string): string {
  if (!chatId) return '—';
  return `***${chatId.slice(-4)}`;
}

/** `setting_value` is jsonb, so a stored flag can be `true` or `"true"`. */
function readFlag(value: unknown): boolean {
  return value === true || String(value ?? '').replace(/^"|"$/g, '').toLowerCase() === 'true';
}

function readNumber(value: unknown, fallback: number): number {
  const parsed = Number(String(value ?? '').replace(/^"|"$/g, ''));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Unknown error';
}

interface Caller {
  app_metadata?: { role?: string };
  user_metadata?: { role?: string };
  email?: string;
}

function bearerToken(authorization: string | undefined): string {
  if (!authorization || !authorization.startsWith('Bearer ')) return '';
  return authorization.slice('Bearer '.length).trim();
}

async function getCaller(accessToken: string): Promise<Caller | null> {
  if (!accessToken) return null;

  try {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!response.ok) return null;
    return (await response.json()) as Caller;
  } catch {
    return null;
  }
}

async function supabaseRest<T>(path: string, accessToken: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...((init?.headers as Record<string, string> | undefined) ?? {}),
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(
      `Supabase ${response.status} on ${path.split('?')[0]}${detail ? `: ${detail.slice(0, 180)}` : ''}`,
    );
  }

  if (response.status === 204) return undefined as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

async function loadConfig(accessToken: string): Promise<AlertConfig> {
  const rows = await supabaseRest<Array<{ setting_key: string; setting_value: unknown }>>(
    'system_settings?select=setting_key,setting_value',
    accessToken,
  );

  const map = new Map(rows.map((row) => [row.setting_key, row.setting_value]));

  return {
    enabled: readFlag(map.get('telegramEnabled')),
    cooldownSeconds: Math.max(0, readNumber(map.get('telegramCooldownSeconds'), 300)),
    offlineTimeoutSeconds: Math.max(1, readNumber(map.get('offlineTimeoutSeconds'), 60)),
    notifyRecovery: readFlag(map.get('telegramNotifyRecovery')),
    notifyOffline: readFlag(map.get('telegramNotifyDeviceOffline')),
    notifySimulated: readFlag(map.get('telegramNotifySimulated')),
  };
}

async function telegram(
  path: string,
  init?: RequestInit,
): Promise<{ ok: boolean; status: number; result?: any; description?: string }> {
  const response = await fetch(`${TELEGRAM_API}/bot${BOT_TOKEN}/${path}`, {
    ...init,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body: any = await response.json().catch(() => ({}));
  return {
    ok: response.ok && body?.ok === true,
    status: response.status,
    result: body?.result,
    description: body?.description,
  };
}

function readBody(req: any): Record<string, any> {
  const raw = req?.body;
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }
  return raw;
}

function parseEvent(raw: unknown): DispatchEvent | null {
  const event = raw as Partial<DispatchEvent> | undefined;
  if (!event) return null;

  const eventType = String(event.eventType ?? '').toUpperCase();
  if (!ALERT_TYPES.includes(eventType as AlertType)) return null;

  const toNumber = (value: unknown): number | null => {
    if (value === null || value === undefined || value === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };

  return {
    eventType: eventType as AlertType,
    deviceId: event.deviceId ? String(event.deviceId) : null,
    deviceIdentifier: event.deviceIdentifier ? String(event.deviceIdentifier) : '',
    vibrationValue: toNumber(event.vibrationValue),
    thresholdValue: toNumber(event.thresholdValue),
    lastSeenAgeSeconds: toNumber(event.lastSeenAgeSeconds),
    source: event.source === 'SIMULATED' ? 'SIMULATED' : 'HARDWARE',
  };
}

function buildMessage(event: DispatchEvent): string {
  const device = event.deviceIdentifier || 'unregistered device';
  const origin =
    event.source === 'SIMULATED'
      ? 'Source: SIMULATED (simulation bench — not hardware telemetry)'
      : 'Source: ESP32 hardware';
  const time = `Time: ${new Date().toISOString()}`;
  const value = event.vibrationValue === null ? '—' : `${Math.round(event.vibrationValue)} relative units`;
  const threshold = event.thresholdValue === null ? '—' : String(Math.round(event.thresholdValue));

  switch (event.eventType) {
    case 'WARNING':
      return [
        'MotorGuard WARNING',
        `Device: ${device}`,
        `Vibration: ${value}`,
        `Warning threshold: ${threshold}`,
        origin,
        time,
      ].join('\n');
    case 'CRITICAL':
      return [
        'MotorGuard CRITICAL',
        `Device: ${device}`,
        `Vibration: ${value}`,
        `Critical fault threshold: ${threshold}`,
        origin,
        time,
      ].join('\n');
    case 'RECOVERY':
      return [
        'MotorGuard recovered',
        `Device: ${device}`,
        `Vibration: ${value}`,
        `Recovery threshold: ${threshold}`,
        'Vibration is back in the normal band.',
        origin,
        time,
      ].join('\n');
    case 'DEVICE_OFFLINE':
    default: {
      const age = event.lastSeenAgeSeconds === null ? '—' : `${Math.round(event.lastSeenAgeSeconds)}s ago`;
      return [
        'MotorGuard device offline',
        `Device: ${device}`,
        `Last reading: ${age}`,
        `Offline timeout: ${threshold}s`,
        origin,
        time,
      ].join('\n');
    }
  }
}

interface LogInput {
  notificationType: AlertType | 'TEST';
  deviceId: string | null;
  deviceIdentifier: string;
  message: string;
  deliveryStatus: 'SENT' | 'FAILED' | 'SKIPPED';
  errorMessage?: string | null;
  source: 'HARDWARE' | 'SIMULATED';
  sentAt?: string | null;
}

async function writeLog(accessToken: string, log: LogInput): Promise<void> {
  try {
    await supabaseRest('telegram_logs', accessToken, {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        device_id: log.deviceId || null,
        device_identifier: log.deviceIdentifier || 'SYSTEM',
        notification_type: log.notificationType,
        message: log.message,
        recipient: CHAT_ID ? maskChatId(CHAT_ID) : 'not configured',
        delivery_status: log.deliveryStatus,
        error_message: log.errorMessage ?? null,
        attempts: log.deliveryStatus === 'SKIPPED' ? 0 : 1,
        sent_at: log.sentAt ?? null,
        source: log.source,
      }),
    });
  } catch (err) {
    // A logging failure must never hide the delivery outcome.
    console.error('[telegram] could not store the notification log', errorMessage(err));
  }
}

/** True when a SENT notification of this type was logged inside the cooldown. */
async function inCooldown(
  accessToken: string,
  deviceIdentifier: string,
  notificationType: AlertType,
  cooldownSeconds: number,
): Promise<boolean> {
  if (cooldownSeconds <= 0) return false;

  const since = new Date(Date.now() - cooldownSeconds * 1000).toISOString();
  const rows = await supabaseRest<Array<{ created_at: string }>>(
    `telegram_logs?select=created_at&device_identifier=eq.${encodeURIComponent(deviceIdentifier)}` +
      `&notification_type=eq.${notificationType}&delivery_status=eq.SENT` +
      `&created_at=gte.${encodeURIComponent(since)}&limit=1`,
    accessToken,
  );

  return rows.length > 0;
}

async function sendMessage(text: string): Promise<{ ok: boolean; messageId: number | null; error: string }> {
  const sent = await telegram('sendMessage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: CHAT_ID, text, disable_web_page_preview: true }),
  });

  return {
    ok: sent.ok,
    messageId: sent.result?.message_id ?? null,
    error: sent.ok ? '' : sent.description || `Telegram delivery failed (${sent.status}).`,
  };
}

async function dispatchAlert(
  accessToken: string,
  event: DispatchEvent,
  config?: AlertConfig,
): Promise<DispatchResult> {
  const policy = config ?? (await loadConfig(accessToken));
  const message = buildMessage(event);

  const record = (status: LogInput['deliveryStatus'], reason: string, sentAt?: string | null) =>
    writeLog(accessToken, {
      notificationType: event.eventType,
      deviceId: event.deviceId,
      deviceIdentifier: event.deviceIdentifier || 'SYSTEM',
      message,
      deliveryStatus: status,
      errorMessage: status === 'FAILED' || status === 'SKIPPED' ? reason : null,
      source: event.source,
      sentAt: sentAt ?? null,
    });

  const skip = async (reason: string): Promise<DispatchResult> => {
    await record('SKIPPED', reason);
    return { delivered: false, skipped: true, reason };
  };

  if (!CONFIGURED) return skip(NOT_CONFIGURED_ERROR);
  if (!policy.enabled) return skip('Telegram alerts are disabled in System settings.');
  if (event.source === 'SIMULATED' && !policy.notifySimulated) {
    return skip('Send simulated alerts is disabled in System settings.');
  }
  if (event.eventType === 'RECOVERY' && !policy.notifyRecovery) {
    return skip('Recovery notifications are disabled in System settings.');
  }
  if (event.eventType === 'DEVICE_OFFLINE' && !policy.notifyOffline) {
    return skip('Device offline notifications are disabled in System settings.');
  }

  try {
    if (
      await inCooldown(
        accessToken,
        event.deviceIdentifier || 'SYSTEM',
        event.eventType,
        policy.cooldownSeconds,
      )
    ) {
      return skip(
        `Cooldown of ${policy.cooldownSeconds}s has not elapsed since the last ${event.eventType} notification.`,
      );
    }
  } catch (err) {
    // Never hold back a real alert because the cooldown lookup failed.
    console.warn('[telegram] cooldown lookup failed', errorMessage(err));
  }

  const sent = await sendMessage(message);
  if (!sent.ok) {
    await record('FAILED', sent.error);
    return { delivered: false, skipped: false, reason: sent.error };
  }

  await record('SENT', '', new Date().toISOString());
  return { delivered: true, skipped: false, reason: '' };
}

/**
 * One DEVICE_OFFLINE notification per outage: the newest stored reading is the
 * outage watermark, and any SENT offline log at or after it means it was already
 * announced (so a device that stays down is not reported every sweep).
 */
async function sweepOfflineDevices(
  accessToken: string,
): Promise<{ checked: number; delivered: number; skipped: number }> {
  const config = await loadConfig(accessToken);
  const devices = await supabaseRest<Array<{ id: string; device_identifier: string | null; source: string | null }>>(
    'devices?select=id,device_identifier,source&order=created_at.asc',
    accessToken,
  );

  let delivered = 0;
  let skipped = 0;

  await Promise.all(
    devices.map(async (device) => {
      const readings = await supabaseRest<Array<{ timestamp: string }>>(
        `vibration_readings?select=timestamp&device_id=eq.${encodeURIComponent(device.id)}` +
          '&order=timestamp.desc&limit=1',
        accessToken,
      );

      const newest = readings[0]?.timestamp;
      // A device that never reported has no outage to announce yet.
      if (!newest) return;

      const ageSeconds = (Date.now() - new Date(newest).getTime()) / 1000;
      if (ageSeconds <= config.offlineTimeoutSeconds) return;

      const alreadyAnnounced = await supabaseRest<Array<{ id: number }>>(
        `telegram_logs?select=id&device_id=eq.${encodeURIComponent(device.id)}` +
          '&notification_type=eq.DEVICE_OFFLINE&delivery_status=eq.SENT' +
          `&created_at=gte.${encodeURIComponent(newest)}&limit=1`,
        accessToken,
      );
      if (alreadyAnnounced.length > 0) return;

      const result = await dispatchAlert(
        accessToken,
        {
          eventType: 'DEVICE_OFFLINE',
          deviceId: device.id,
          deviceIdentifier: device.device_identifier ?? '',
          vibrationValue: null,
          thresholdValue: config.offlineTimeoutSeconds,
          lastSeenAgeSeconds: Math.round(ageSeconds),
          source: device.source === 'SIMULATED' ? 'SIMULATED' : 'HARDWARE',
        },
        config,
      );

      if (result.delivered) delivered += 1;
      else skipped += 1;
    }),
  );

  return { checked: devices.length, delivered, skipped };
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Use POST.' });
    return;
  }

  const body = readBody(req);
  const action = String(body.action ?? '');

  if (action === 'status') {
    res.status(200).json({ ok: true, configured: CONFIGURED, chatIdMasked: maskChatId(CHAT_ID) });
    return;
  }

  const accessToken = bearerToken(req.headers?.authorization);
  const caller = await getCaller(accessToken);
  if (!caller) {
    res.status(401).json({ ok: false, error: 'Sign in again to use Telegram notifications.' });
    return;
  }

  const role = caller.app_metadata?.role ?? caller.user_metadata?.role;
  if (role !== 'ADMIN') {
    res.status(403).json({ ok: false, error: 'Only administrators can send Telegram notifications.' });
    return;
  }

  if (action === 'verify') {
    if (!CONFIGURED) {
      res.status(503).json({ ok: false, error: NOT_CONFIGURED_ERROR });
      return;
    }
    const me = await telegram('getMe');
    if (!me.ok) {
      res.status(502).json({ ok: false, error: me.description || `Telegram rejected the bot token (${me.status}).` });
      return;
    }
    res.status(200).json({
      ok: true,
      botName: me.result?.first_name ?? '',
      botUsername: me.result?.username ?? '',
      chatIdMasked: maskChatId(CHAT_ID),
    });
    return;
  }

  if (action === 'send') {
    if (!CONFIGURED) {
      res.status(503).json({ ok: false, error: NOT_CONFIGURED_ERROR });
      return;
    }
    const text = String(body.text ?? '').trim();
    if (!text) {
      res.status(400).json({ ok: false, error: 'Message text is required.' });
      return;
    }
    const sent = await sendMessage(text);
    if (!sent.ok) {
      res.status(502).json({ ok: false, error: sent.error });
      return;
    }
    res.status(200).json({ ok: true, messageId: sent.messageId });
    return;
  }

  if (action === 'dispatch') {
    const event = parseEvent(body.event);
    if (!event) {
      res.status(400).json({ ok: false, error: 'An event with a known eventType is required.' });
      return;
    }
    try {
      const result = await dispatchAlert(accessToken, event);
      res.status(200).json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: errorMessage(err) });
    }
    return;
  }

  if (action === 'sweep') {
    try {
      const result = await sweepOfflineDevices(accessToken);
      res.status(200).json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: errorMessage(err) });
    }
    return;
  }

  res.status(400).json({ ok: false, error: `Unknown action "${action}".` });
}
