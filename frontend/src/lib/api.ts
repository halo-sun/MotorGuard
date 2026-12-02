import type {
  DashboardSummary,
  DataMode,
  Device,
  Diagnostics,
  EventRecord,
  HealthDetails,
  HealthResponse,
  Paged,
  Reading,
  RawEvent,
  Settings,
  SimulationStatus,
  Source,
  Stats,
  TelegramLog,
  TelegramStatus,
  User,
} from '../types';

// Supabase client — initialized in supabase.ts via createClient()
import { supabase } from './supabase';
import {
  latestSimulatedCondition,
  nextVibrationValue,
  resolveSimulationDevice,
  runSimulationTick,
  type Scenario,
} from './simulation';

export class ApiError extends Error {
  status: number;
  code: string;
  details?: Array<{ path: string; message: string }>;

  constructor(status: number, code: string, message: string, details?: Array<{ path: string; message: string }>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// ============================================================================
// Connectivity helpers
//
// The ESP32 writes telemetry straight to Supabase, so `devices.status` and
// `devices.last_seen` are never updated. Online/offline is therefore derived
// from the newest stored reading for a device.
// ============================================================================

const DEFAULT_OFFLINE_TIMEOUT_SECONDS = 60;

/**
 * `system_settings.setting_value` is jsonb: a value saved from the settings page
 * is the JSON string "true", while a seeded row can be the JSON boolean true
 * (or a number). Normalize both shapes, otherwise a stored "on" reads as off.
 */
const asFlag = (value: unknown): boolean =>
  value === true || String(value ?? '').replace(/^"|"$/g, '').toLowerCase() === 'true';

const asNumber = (value: unknown, fallback: number): number => {
  const parsed = Number(String(value ?? '').replace(/^"|"$/g, ''));
  return Number.isFinite(parsed) ? parsed : fallback;
};

const asText = (value: unknown): string => String(value ?? '').replace(/^"|"$/g, '');

async function getOfflineTimeoutSeconds(): Promise<number> {
  const { data } = await supabase
    .from('system_settings')
    .select('setting_value')
    .eq('setting_key', 'offlineTimeoutSeconds')
    .maybeSingle();

  const value = asNumber((data as { setting_value?: unknown } | null)?.setting_value, 0);
  return value > 0 ? value : DEFAULT_OFFLINE_TIMEOUT_SECONDS;
}

/** Newest reading timestamp per device id, from vibration_readings. */
async function newestTelemetryTimestamps(deviceIds: string[]): Promise<Map<string, string>> {
  const newest = new Map<string, string>();

  await Promise.all(
    deviceIds.filter(Boolean).map(async (id) => {
      const { data } = await supabase
        .from('vibration_readings')
        .select('timestamp')
        .eq('device_id', id)
        .order('timestamp', { ascending: false })
        .limit(1);
      const timestamp = data?.[0]?.timestamp;
      if (timestamp) newest.set(id, timestamp);
    }),
  );

  return newest;
}

function statusFromTelemetry(
  timestamp: string | undefined,
  offlineTimeoutSeconds: number,
): 'ONLINE' | 'OFFLINE' {
  if (!timestamp) return 'OFFLINE';
  const ageSeconds = (Date.now() - new Date(timestamp).getTime()) / 1000;
  return ageSeconds <= offlineTimeoutSeconds ? 'ONLINE' : 'OFFLINE';
}

// ============================================================================
// Telegram bot
//
// The bot token must never reach the browser, so every Bot API call goes
// through the Vercel function in api/telegram.ts. That function verifies the
// Supabase access token and requires the ADMIN role.
// ============================================================================

const TELEGRAM_ENDPOINT = '/api/telegram';

interface TelegramBotStatus {
  configured: boolean;
  chatIdMasked: string;
}

async function callTelegram<T = Record<string, unknown>>(payload: Record<string, unknown>): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const accessToken = data.session?.access_token;

  let response: Response;
  try {
    response = await fetch(TELEGRAM_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new ApiError(
      0,
      'TELEGRAM_UNREACHABLE',
      'Telegram endpoint unreachable. It is a Vercel function: use the deployed site or `vercel dev`.',
    );
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    throw new ApiError(
      502,
      'TELEGRAM_UNAVAILABLE',
      'Telegram endpoint is not available on this host. Use the deployed site or `vercel dev`.',
    );
  }

  const body: any = await response.json().catch(() => ({}));
  if (!response.ok || body?.ok === false) {
    throw new ApiError(
      response.status || 500,
      'TELEGRAM_ERROR',
      body?.error || `Telegram request failed (${response.status}).`,
    );
  }
  return body as T;
}

let telegramBotCache: { at: number; value: TelegramBotStatus } | null = null;

async function telegramBotStatus(force = false): Promise<TelegramBotStatus> {
  if (!force && telegramBotCache && Date.now() - telegramBotCache.at < 30000) {
    return telegramBotCache.value;
  }

  try {
    const value = await callTelegram<TelegramBotStatus>({ action: 'status' });
    telegramBotCache = { at: Date.now(), value };
    return value;
  } catch {
    return { configured: false, chatIdMasked: '—' };
  }
}

function mapTelegramLog(raw: any): TelegramLog {
  return {
    id: raw.id,
    deviceId: raw.device_id,
    deviceIdentifier: raw.devices?.device_identifier || raw.device_identifier || '',
    eventId: raw.event_id,
    notificationType: raw.notification_type,
    message: raw.message,
    recipient: raw.recipient,
    deliveryStatus: raw.delivery_status,
    errorMessage: raw.error_message,
    attempts: raw.attempts,
    sentAt: raw.sent_at,
    createdAt: raw.created_at,
    source: raw.source as TelegramLog['source'],
  };
}

export interface TelegramAlert {
  eventType: 'WARNING' | 'CRITICAL' | 'RECOVERY' | 'DEVICE_OFFLINE';
  deviceId?: string | null;
  deviceIdentifier?: string;
  vibrationValue?: number | null;
  thresholdValue?: number | null;
  lastSeenAgeSeconds?: number | null;
  source: Source;
}

export interface TelegramDispatchResult {
  delivered: boolean;
  skipped: boolean;
  reason: string;
}

// ============================================================================
// Single `api` object exported for the frontend.
// Each method uses the Supabase SDK. Import pattern: import { api } from '../lib/api'
// ============================================================================

export const api = {
  // ========================================================================
  // Auth
  // ========================================================================

  login: async (username: string, password: string): Promise<{ token: string; user: User }> => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: username,
      password,
    });
    if (error) throw new ApiError(401, 'AUTH_ERROR', error.message || 'Login failed.');
    if (!data?.session?.access_token) throw new ApiError(401, 'AUTH_ERROR', 'No access token.');
    return { token: data.session.access_token, user: { id: data.user.id, username: data.user.email ?? data.user.id, role: (data.user.app_metadata?.role ?? data.user.user_metadata?.role ?? 'OPERATOR') as 'ADMIN' | 'OPERATOR', createdAt: new Date().toISOString() } as User };
  },

  me: async (): Promise<{ user: User }> => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data?.user) throw new ApiError(401, 'UNAUTHORIZED', 'No user signed in.');
    const u = data.user;
    // Map Supabase User (id, email, app_metadata, user_metadata) to MotorGuard User
    const createdAt = u.user_metadata?.createdAt ?? u.app_metadata?.createdAt ?? new Date().toISOString();
    return {
      user: {
        id: u.id,
        username: u.email ?? u.id,
        role: (u.app_metadata?.role ?? u.user_metadata?.role ?? 'OPERATOR') as 'ADMIN' | 'OPERATOR',
        createdAt,
      },
    };
  },

  logout: async (): Promise<void> => {
    await supabase.auth.signOut();
    localStorage.removeItem('motorguard.token');
  },

  // ========================================================================
  // Dashboard
  // ========================================================================

  dashboard: async (): Promise<DashboardSummary> => {
    // 1. Get latest device + reading + events
    const { data: deviceData, error: devError } = await supabase
      .from('devices')
      .select('*')
      .order('created_at', { ascending: false });

    if (devError) throw new ApiError(500, 'DASHBOARD_ERROR', devError.message || 'Failed to load dashboard.');

    // 2. System settings
    const { data: settingsData, error: setError } = await supabase
      .from('system_settings')
      .select('setting_key, setting_value');

    if (setError) throw new ApiError(500, 'DASHBOARD_ERROR', setError.message || 'Failed to load settings.');

    const settingsObj = settingsData?.reduce((acc: any, curr: any) => {
      acc[curr.setting_key] = curr.setting_value;
      return acc;
    }, {} as Record<string, string>) || {};

    // 3. Select the device that matches the active data mode
    const offlineTimeoutSeconds = asNumber(settingsObj.offlineTimeoutSeconds, 60);
    const dataMode: DataMode = asText(settingsObj.dataMode) === 'SIMULATION' ? 'SIMULATION' : 'REALTIME';
    const preferredSource: Source = dataMode === 'SIMULATION' ? 'SIMULATED' : 'HARDWARE';
    const devices = deviceData ?? [];
    const simDevice = devices.find((d: any) => d.source === preferredSource) || devices[0] || {
      id: '',
      device_name: '',
      device_identifier: '',
      status: 'OFFLINE',
      source: 'HARDWARE',
    };

    // 4. Thresholds from settings
    const thresholds = {
      warning: asNumber(settingsObj.warningThreshold, 1800),
      fault: asNumber(settingsObj.faultThreshold, 2800),
      recovery: asNumber(settingsObj.recoveryThreshold, 1700),
    };

    // 5. Condition evaluation (hysteresis logic)
    const evaluateCondition = (value: number, prev: 'NORMAL' | 'WARNING' | 'CRITICAL'): 'NORMAL' | 'WARNING' | 'CRITICAL' => {
      const { warning, fault, recovery } = thresholds;
      if (value >= fault) return 'CRITICAL';
      if (value >= warning) return 'WARNING';
      if (value <= recovery) return 'NORMAL';
      return prev; // hysteresis
    };

    // 5b. Connectivity is derived from telemetry, not from devices.status:
    //     the ESP32 writes readings straight to Supabase and never touches the
    //     devices row, so status/last_seen there stay stale forever.
    const newestTelemetryByDevice = await newestTelemetryTimestamps(
      devices.map((d: any) => d.id).filter(Boolean),
    );

    const isDeviceOnline = (deviceId: string): boolean =>
      statusFromTelemetry(newestTelemetryByDevice.get(deviceId), offlineTimeoutSeconds) === 'ONLINE';

    // 6. Latest reading for the selected device (one row, newest first)
    const latestReadingObj = simDevice.id
      ? ((await supabase
          .from('vibration_readings')
          .select('*')
          .eq('device_id', simDevice.id)
          .eq('source', simDevice.source)
          .order('timestamp', { ascending: false })
          .limit(1)).data?.[0] ?? null)
      : null;
    const mapCondition = (c: string | null): 'NORMAL' | 'WARNING' | 'CRITICAL' | 'UNKNOWN' => {
      if (!c) return 'UNKNOWN';
      if (c === 'NORMAL' || c === 'WARNING' || c === 'CRITICAL') return c as any;
      return 'UNKNOWN';
    };

    let condition: 'NORMAL' | 'WARNING' | 'CRITICAL' | 'UNKNOWN' = 'UNKNOWN';
    if (latestReadingObj) {
      const vibValue = Number(latestReadingObj.vibration_value);
      condition = evaluateCondition(vibValue, 'NORMAL') as any;
    }

    // 7. Device DTO — status and lastSeen both come from the newest reading
    const deviceDto = (d: any): Device => ({
      id: d.id,
      deviceName: d.device_name || '—',
      deviceIdentifier: d.device_identifier || '—',
      status: isDeviceOnline(d.id) ? 'ONLINE' : 'OFFLINE',
      firmwareVersion: d.firmware_version || '—',
      lastSeen: newestTelemetryByDevice.get(d.id) || '',
      wifiRssi: d.wifi_rssi ?? null,
      motorName: d.motor_name || 'Main Test Motor',
      source: d.source as 'HARDWARE' | 'SIMULATED',
      secretConfigured: false,
      deviceSecret: d.device_secret || '',
      createdAt: d.created_at || '',
      updatedAt: d.updated_at || '',
    });

    // 8. Active events count
    const { count: activeEventsCount, error: evtError } = await supabase
      .from('motor_events')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'ACTIVE');

    if (evtError) throw new ApiError(500, 'DASHBOARD_ERROR', evtError.message || 'Failed to count events.');

    const [{ count: warningEventCount }, { count: criticalEventCount }] = await Promise.all([
      supabase.from('motor_events').select('*', { count: 'exact', head: true }).eq('status', 'ACTIVE').eq('event_type', 'WARNING'),
      supabase.from('motor_events').select('*', { count: 'exact', head: true }).eq('status', 'ACTIVE').eq('event_type', 'CRITICAL'),
    ]);

    // 9. Recent events (last 8)
    const { data: recentEvents, error: recentEventsError } = await supabase
      .from('motor_events')
      .select(`
        *,
        devices!inner(device_identifier)
      `)
      .order('started_at', { ascending: false })
      .limit(8);

    if (recentEventsError) throw new ApiError(500, 'DASHBOARD_ERROR', recentEventsError.message || 'Failed to load recent events.');

    // 10. Map events
    const mapEvent = (e: any) => ({
      id: e.id,
      deviceId: e.device_id,
      deviceIdentifier: e.devices?.device_identifier || e.device_identifier || '',
      eventType: e.event_type as EventRecord['eventType'],
      severity: e.severity as EventRecord['severity'],
      description: e.description,
      vibrationValue: e.vibration_value,
      thresholdValue: e.threshold_value,
      status: e.status as EventRecord['status'],
      startedAt: e.started_at,
      resolvedAt: e.resolved_at,
      acknowledgedAt: e.acknowledged_at,
      acknowledgedBy: e.acknowledged_by,
      source: e.source as EventRecord['source'],
    });

    const mappedRecentEvents = (recentEvents ?? []).map(mapEvent);

    // 11. Telegram status — the bot credentials live in the Vercel function
    const telegramEnabled = asFlag(settingsObj.telegramEnabled);
    const telegramBot = await telegramBotStatus();

    // 12. Readings count
    const { count: readingsCount, error: readError } = await supabase
      .from('vibration_readings')
      .select('*', { count: 'exact', head: true });

    if (readError) throw new ApiError(500, 'DASHBOARD_ERROR', readError.message || 'Failed to count readings.');

    return {
      generatedAt: new Date().toISOString(),
      system: { api: 'online', database: 'supabase', mode: simDevice.source as 'HARDWARE' | 'SIMULATED', socketClients: 0 },
      device: deviceDto(simDevice),
      condition,
      latestReading: latestReadingObj
        ? {
            id: 0,
            deviceId: simDevice.id,
            deviceIdentifier: simDevice.device_identifier || '',
            rawAdc: latestReadingObj.raw_adc ?? 0,
            vibrationValue: latestReadingObj.vibration_value ?? 0,
            warningThreshold: thresholds.warning,
            faultThreshold: thresholds.fault,
            warningState: !!latestReadingObj.warning_state,
            faultState: !!latestReadingObj.fault_state,
            motorStatus: latestReadingObj.motor_status || 'UNKNOWN',
            condition: mapCondition(latestReadingObj.condition),
            source: latestReadingObj.source || simDevice.source,
            timestamp: latestReadingObj.timestamp,
          }
        : null,
      thresholds,
      counters: {
        readings: readingsCount ?? 0,
        warningEvents: warningEventCount ?? 0,
        criticalEvents: criticalEventCount ?? 0,
        activeEvents: activeEventsCount ?? 0,
        telegramSent: 0,
        telegramFailed: 0,
      },
      devices: {
        total: devices.length,
        online: devices.filter((d: any) => isDeviceOnline(d.id)).length,
        offline: devices.filter((d: any) => !isDeviceOnline(d.id)).length,
      },
      telegram: {
        enabled: telegramEnabled,
        configured: telegramBot.configured,
        lastDelivery: null,
      },
      simulation: { running: asFlag(settingsObj.simulationEnabled), mode: asText(settingsObj.simulationMode) || 'NORMAL' },
      recentEvents: mappedRecentEvents,
      recentTelegramLogs: [],
      offlineTimeoutSeconds,
      dataFreshnessSeconds: latestReadingObj?.timestamp
        ? Math.max(0, Math.round((Date.now() - new Date(latestReadingObj.timestamp).getTime()) / 1000))
        : Infinity,
      source: simDevice.source as 'HARDWARE' | 'SIMULATED',
      dataMode,
    };
  },

  // ========================================================================
  // Readings — stored telemetry samples for charts
  // ========================================================================

  readings: async (params: {
    from?: string;
    to?: string;
    limit?: number;
    source?: Source;
    deviceId?: string;
  }): Promise<Reading[]> => {
    let query = supabase.from('vibration_readings').select('*');

    if (params.deviceId) query = query.eq('device_id', params.deviceId);
    if (params.source) query = query.eq('source', params.source);
    if (params.from) query = query.gte('timestamp', params.from);
    if (params.to) query = query.lte('timestamp', params.to);

    const { data, error } = (await query
      .order('timestamp', { ascending: false })
      .limit(params.limit ?? 200)) as { data: any[] | null; error: any };

    if (error) throw new ApiError(500, 'READINGS_ERROR', error.message || 'Failed to load readings.');

    const mapReading = (raw: any): Reading => ({
      id: Number(raw.id),
      deviceId: raw.device_id ?? '',
      deviceIdentifier: raw.device_identifier ?? '',
      rawAdc: raw.raw_adc ?? null,
      vibrationValue: Number(raw.vibration_value ?? 0),
      warningThreshold: Number(raw.warning_threshold ?? 0),
      faultThreshold: Number(raw.fault_threshold ?? 0),
      warningState: Boolean(raw.warning_state),
      faultState: Boolean(raw.fault_state),
      motorStatus: raw.motor_status ?? 'UNKNOWN',
      condition: raw.condition ?? 'UNKNOWN',
      source: raw.source ?? 'HARDWARE',
      timestamp: raw.timestamp ?? new Date().toISOString(),
      edges: raw.edges ?? null,
      baseline: raw.baseline === null || raw.baseline === undefined ? null : Number(raw.baseline),
      deviation: raw.deviation === null || raw.deviation === undefined ? null : Number(raw.deviation),
      criticalEvents: raw.critical_events ?? null,
      calibrationComplete: raw.calibration_complete ?? null,
      motorSignal: raw.motor_signal ?? null,
      sequence: raw.sequence ?? null,
    });

    // Newest-first for the LIMIT window, then chronological for charting.
    return (data ?? []).map(mapReading).reverse();
  },

  // ========================================================================
  // History — consolidated history/events listing
  // ========================================================================

  history: async (params: { from?: string; to?: string; limit?: number; source?: string; deviceId?: string }): Promise<{ items: RawEvent[]; total: number }> => {
    let query = supabase.from('motor_events').select('*, devices!inner(device_identifier)', { count: 'exact' });

    if (params.deviceId) query = query.eq('device_id', params.deviceId);
    if (params.from) query = query.gte('started_at', params.from);
    if (params.to) query = query.lte('started_at', params.to);
    if (params.source) query = query.eq('source', params.source);

    const { data, error } = (await query.order('started_at', { ascending: false })) as { data: any; error: any };
    if (error) throw new ApiError(500, 'EVENTS_ERROR', error.message || 'Failed to list history.');

    const mapEvent = (raw: any) => ({
      id: raw.id,
      deviceId: raw.device_id || raw.device_identifier || '',
      deviceIdentifier: raw.devices?.device_identifier || raw.device_identifier || '',
      eventType: raw.event_type as RawEvent['eventType'],
      severity: raw.severity as RawEvent['severity'],
      description: raw.description,
      vibrationValue: Number(raw.vibration_value) || 0,
      thresholdValue: raw.threshold_value ?? 0,
      status: raw.status as RawEvent['status'],
      startedAt: raw.started_at,
      resolvedAt: raw.resolved_at,
      acknowledgedAt: raw.acknowledged_at,
      acknowledgedBy: raw.acknowledged_by,
      source: raw.source as RawEvent['source'],
      rawAdc: raw.raw_adc ?? 0,
      warningThreshold: raw.warning_threshold ?? 1800,
      faultThreshold: raw.fault_threshold ?? 2800,
      warningState: !!raw.warning_state,
      faultState: !!raw.fault_state,
      motorStatus: raw.motor_status || 'UNKNOWN',
      condition: raw.condition || 'NORMAL',
      timestamp: raw.timestamp || raw.started_at,
    });
    const mappedItems = (data ?? []).map(mapEvent);
    return { items: mappedItems, total: mappedItems.length };
  },

  // ========================================================================
  // Stats
  // ========================================================================

  stats: async (params: { from?: string; to?: string }): Promise<Stats> => {
    // Basic stats from motor_events and vibration_readings
    const [{ count: eventCount }, { count: readingCount }] = await Promise.all([
      supabase.from('motor_events').select('*', { count: 'exact', head: true }),
      supabase.from('vibration_readings').select('*', { count: 'exact', head: true }),
    ]);

    return {
      count: eventCount ?? 0,
      average: null,
      min: null,
      max: null,
      peak: null,
      warningCount: 0,
      criticalCount: 0,
      from: params.from ?? '',
      to: params.to ?? '',
    };
  },

  // ========================================================================
  // Devices
  // ========================================================================

  devices: async (): Promise<{ items: Device[]; total: number }> => {
    const { data, error, count } = await supabase.from('devices').select('*', { count: 'exact' });
    if (error) throw new ApiError(500, 'DEVICES_ERROR', error.message || 'Failed to load devices.');

    const rows = data ?? [];
    const offlineTimeoutSeconds = await getOfflineTimeoutSeconds();
    const newestTelemetryByDevice = await newestTelemetryTimestamps(rows.map((d: any) => d.id));

    const mapDevice = (d: any): Device => ({
      id: d.id,
      deviceName: d.device_name || '—',
      deviceIdentifier: d.device_identifier || '—',
      // Connectivity comes from telemetry, not from the devices row.
      status: statusFromTelemetry(newestTelemetryByDevice.get(d.id), offlineTimeoutSeconds),
      firmwareVersion: d.firmware_version || '—',
      lastSeen: newestTelemetryByDevice.get(d.id) || '',
      wifiRssi: d.wifi_rssi ?? null,
      motorName: d.motor_name || 'Main Test Motor',
      source: d.source as 'HARDWARE' | 'SIMULATED',
      secretConfigured: false,
      deviceSecret: d.device_secret || '',
      createdAt: d.created_at || '',
      updatedAt: d.updated_at || '',
    });
    return { items: rows.map(mapDevice), total: count ?? 0 };
  },

  device: async (id: string): Promise<{ device: Device; lastReading: Reading | null; activeEvents: EventRecord[] }> => {
    // Get device
    const { data: deviceData, error: devError } = await supabase.from('devices').select('*').eq('id', id).single();
    if (devError || !deviceData) throw new ApiError(404, 'NOT_FOUND', 'Device not found.');
    // Get latest reading
    const { data: latestReading, error: readError } = await supabase
      .from('vibration_readings')
      .select('*')
      .eq('device_id', id)
      .order('timestamp', { ascending: false })
      .limit(1)
      .single();

    if (readError) throw new ApiError(500, 'READING_ERROR', readError.message || 'Failed to load latest reading.');

    // Get active events
    const { data: eventsData, error: evtError } = await supabase
      .from('motor_events')
      .select(`
        *,
        devices!inner(device_identifier)
      `)
      .eq('device_id', id)
      .eq('status', 'ACTIVE');

    if (evtError) throw new ApiError(500, 'EVENTS_ERROR', evtError.message || 'Failed to load events.');

    const mapEvent = (e: any): EventRecord => ({
      id: e.id,
      deviceId: e.device_id,
      deviceIdentifier: e.devices?.device_identifier || e.device_identifier || '',
      eventType: e.event_type as EventRecord['eventType'],
      severity: e.severity as EventRecord['severity'],
      description: e.description,
      vibrationValue: e.vibration_value,
      thresholdValue: e.threshold_value,
      status: e.status as EventRecord['status'],
      startedAt: e.started_at,
      resolvedAt: e.resolved_at,
      acknowledgedAt: e.acknowledged_at,
      acknowledgedBy: e.acknowledged_by,
      source: e.source as EventRecord['source'],
    });

    const mapReading = (r: any): Reading => ({
      id: r.id,
      deviceId: r.device_id,
      deviceIdentifier: r.device_identifier || '',
      rawAdc: r.raw_adc ?? null,
      vibrationValue: r.vibration_value ?? 0,
      warningThreshold: 1800,
      faultThreshold: 2800,
      warningState: !!r.warning_state,
      faultState: !!r.fault_state,
      motorStatus: r.motor_status || 'UNKNOWN',
      condition: mapCondition(r.condition),
      source: r.source as 'HARDWARE' | 'SIMULATED',
      timestamp: r.timestamp,
    });

    // Helper thresholds
    const thresholds = { warning: 1800, fault: 2800, recovery: 1700 };
    const mapCondition = (c: string | null): 'NORMAL' | 'WARNING' | 'CRITICAL' | 'UNKNOWN' => {
      if (!c) return 'UNKNOWN';
      if (c === 'NORMAL' || c === 'WARNING' || c === 'CRITICAL') return c as any;
      return 'UNKNOWN';
    };

    const device: Device = {
      id: deviceData.id,
      deviceName: deviceData.device_name || '—',
      deviceIdentifier: deviceData.device_identifier || '—',
      status: deviceData.status || 'OFFLINE',
      firmwareVersion: deviceData.firmware_version || '—',
      lastSeen: deviceData.last_seen || '',
      wifiRssi: deviceData.wifi_rssi ?? null,
      motorName: deviceData.motor_name || 'Main Test Motor',
      source: deviceData.source as 'HARDWARE' | 'SIMULATED',
      secretConfigured: false,
      deviceSecret: deviceData.device_secret || '',
      createdAt: deviceData.created_at || '',
      updatedAt: deviceData.updated_at || '',
    };

    const lastReading: Reading | null = latestReading
      ? {
          id: latestReading.id,
          deviceId: latestReading.device_id,
          deviceIdentifier: latestReading.device_identifier || '',
          rawAdc: latestReading.raw_adc ?? null,
          vibrationValue: latestReading.vibration_value ?? 0,
          warningThreshold: thresholds.warning,
          faultThreshold: thresholds.fault,
          warningState: !!latestReading.warning_state,
          faultState: !!latestReading.fault_state,
          motorStatus: latestReading.motor_status || 'UNKNOWN',
          condition: mapCondition(latestReading.condition),
          source: latestReading.source || 'HARDWARE',
          timestamp: latestReading.timestamp,
        }
      : null;

    const activeEvents: EventRecord[] = (eventsData ?? []).map(mapEvent);

    return { device, lastReading, activeEvents };
  },

  // ========================================================================
  // Device CRUD mutations
  // ========================================================================

  createDevice: async (device: { deviceName: string; deviceIdentifier: string; motorName: string; firmwareVersion: string }): Promise<Device> => {
    // Map the form's camelCase fields onto the snake_case table columns.
    const payload = {
      device_name: device.deviceName,
      device_identifier: device.deviceIdentifier,
      motor_name: device.motorName || 'Main Test Motor',
      firmware_version: device.firmwareVersion || null,
      status: 'OFFLINE',
      source: 'HARDWARE',
    };
    const { data, error } = (await supabase.from('devices').insert([payload]).select('*').single()) as { data: { id: string; device_name: string; device_identifier: string; status: string; firmware_version: string; last_seen: string; wifi_rssi: number | null; motor_name: string; source: 'HARDWARE' | 'SIMULATED'; created_at: string; updated_at: string } | null; error: any };
    if (error) throw new ApiError(500, 'DEVICES_ERROR', error.message || 'Failed to create device.');
    if (!data) throw new ApiError(500, 'DEVICES_ERROR', 'Device creation returned no data.');
    return {
      id: data.id,
      deviceName: data.device_name || '—',
      deviceIdentifier: data.device_identifier || '—',
      status: (data.status || 'OFFLINE') as 'ONLINE' | 'OFFLINE',
      firmwareVersion: data.firmware_version || '—',
      lastSeen: data.last_seen || '',
      wifiRssi: data.wifi_rssi ?? null,
      motorName: data.motor_name || 'Main Test Motor',
      source: data.source as 'HARDWARE' | 'SIMULATED',
      secretConfigured: false,
      deviceSecret: (data as any).device_secret || '',
      createdAt: data.created_at || '',
      updatedAt: data.updated_at || '',
    };
  },

  updateDevice: async (id: string, device: { deviceName?: string; deviceIdentifier?: string; motorName?: string; firmwareVersion?: string }): Promise<Device> => {
    // Map the form's camelCase fields onto the snake_case table columns.
    const payload: Record<string, unknown> = {};
    if (device.deviceName !== undefined) payload.device_name = device.deviceName;
    if (device.deviceIdentifier !== undefined) payload.device_identifier = device.deviceIdentifier;
    if (device.motorName !== undefined) payload.motor_name = device.motorName;
    if (device.firmwareVersion !== undefined) payload.firmware_version = device.firmwareVersion;

    const { data, error } = (await supabase.from('devices').update(payload).eq('id', id).select('*').single()) as { data: { id: string; device_name: string; device_identifier: string; status: string; firmware_version: string; last_seen: string; wifi_rssi: number | null; motor_name: string; source: 'HARDWARE' | 'SIMULATED'; created_at: string; updated_at: string } | null; error: any };
    if (error) throw new ApiError(500, 'DEVICES_ERROR', error.message || 'Failed to update device.');
    if (!data) throw new ApiError(500, 'DEVICES_ERROR', 'Device update returned no data.');
    return {
      id: data.id,
      deviceName: data.device_name || '—',
      deviceIdentifier: data.device_identifier || '—',
      status: (data.status || 'OFFLINE') as 'ONLINE' | 'OFFLINE',
      firmwareVersion: data.firmware_version || '—',
      lastSeen: data.last_seen || '',
      wifiRssi: data.wifi_rssi ?? null,
      motorName: data.motor_name || 'Main Test Motor',
      source: data.source as 'HARDWARE' | 'SIMULATED',
      secretConfigured: false,
      createdAt: data.created_at || '',
      updatedAt: data.updated_at || '',
    };
  },

  rotateSecret: async (id: string): Promise<Device> => {
    const { data, error } = (await supabase.from('devices').update({ secret_rotated_at: new Date().toISOString() }).eq('id', id).select('*').single()) as { data: { id: string; device_name: string; device_identifier: string; status: string; firmware_version: string; last_seen: string; wifi_rssi: number | null; motor_name: string; source: 'HARDWARE' | 'SIMULATED'; created_at: string; updated_at: string } | null; error: any };
    if (error) throw new ApiError(500, 'DEVICES_ERROR', error.message || 'Failed to rotate secret.');
    if (!data) throw new ApiError(500, 'DEVICES_ERROR', 'Device rotate returned no data.');
    return {
      id: data.id,
      deviceName: data.device_name || '—',
      deviceIdentifier: data.device_identifier || '—',
      status: (data.status || 'OFFLINE') as 'ONLINE' | 'OFFLINE',
      firmwareVersion: data.firmware_version || '—',
      lastSeen: data.last_seen || '',
      wifiRssi: data.wifi_rssi ?? null,
      motorName: data.motor_name || 'Main Test Motor',
      source: data.source as 'HARDWARE' | 'SIMULATED',
      secretConfigured: true,
      deviceSecret: (data as any).device_secret || '',
      createdAt: data.created_at || '',
      updatedAt: data.updated_at || '',
    };
  },

  diagnostics: async (id: string): Promise<Diagnostics> => {
    const { data: deviceRow, error } = (await supabase.from('devices').select('*').eq('id', id).maybeSingle()) as {
      data: any;
      error: any;
    };
    if (error) throw new ApiError(500, 'DEVICES_ERROR', error.message || 'Failed to load diagnostics.');
    if (!deviceRow) throw new ApiError(404, 'NOT_FOUND', 'Device not found.');

    const offlineTimeoutSeconds = await getOfflineTimeoutSeconds();
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const [latestRes, readings24hRes, events24hRes, activeEventsRes] = await Promise.all([
      supabase
        .from('vibration_readings')
        .select('*')
        .eq('device_id', id)
        .order('timestamp', { ascending: false })
        .limit(1),
      supabase
        .from('vibration_readings')
        .select('*', { count: 'exact', head: true })
        .eq('device_id', id)
        .gte('timestamp', since24h),
      supabase
        .from('motor_events')
        .select('*', { count: 'exact', head: true })
        .eq('device_id', id)
        .gte('started_at', since24h),
      supabase
        .from('motor_events')
        .select('*', { count: 'exact', head: true })
        .eq('device_id', id)
        .eq('status', 'ACTIVE'),
    ]);

    const latest = latestRes.data?.[0] ?? null;
    const lastSeen = latest?.timestamp ?? null;
    const lastSeenAgeSeconds = lastSeen
      ? Math.max(0, Math.round((Date.now() - new Date(lastSeen).getTime()) / 1000))
      : null;
    const connected = statusFromTelemetry(lastSeen ?? undefined, offlineTimeoutSeconds) === 'ONLINE';

    const vibrationValue = Number(latest?.vibration_value ?? 0);
    const condition = (() => {
      const raw = latest?.condition;
      if (raw === 'NORMAL' || raw === 'WARNING' || raw === 'CRITICAL') return raw;
      return 'UNKNOWN';
    })();

    const activeEvents = activeEventsRes.count ?? 0;
    const readingsLast24h = readings24hRes.count ?? 0;
    const eventsLast24h = events24hRes.count ?? 0;

    return {
      id: String(deviceRow.id),
      deviceIdentifier: deviceRow.device_identifier || '',
      connected,
      lastSeenAgeSeconds,
      offlineTimeoutSeconds,
      readingsLast24h,
      eventsLast24h,
      activeEvents,
      lastReading: latest
        ? { rawAdc: latest.raw_adc ?? null, vibrationValue, condition, timestamp: latest.timestamp }
        : null,
      checks: [
        {
          name: 'Telemetry freshness',
          status: connected ? 'ok' : 'error',
          detail:
            lastSeenAgeSeconds === null
              ? 'No readings stored for this device yet'
              : `Newest reading ${lastSeenAgeSeconds}s ago · offline timeout ${offlineTimeoutSeconds}s`,
        },
        {
          name: 'Last reading condition',
          status: !latest ? 'warn' : condition === 'CRITICAL' ? 'warn' : 'ok',
          detail: latest
            ? `${condition} at ${vibrationValue.toFixed(1)} relative units`
            : 'Waiting for the first reading',
        },
        {
          name: 'Stored device status',
          status: 'ok',
          detail: `Ignored — connectivity is derived from readings, not the devices.status column`,
        },
        {
          name: 'Unresolved events',
          status: activeEvents > 0 ? 'warn' : 'ok',
          detail: `${activeEvents} active event${activeEvents === 1 ? '' : 's'}`,
        },
      ],
    };
  },

  deleteDevice: async (id: string): Promise<void> => {
    const { error } = await supabase.from('devices').delete().eq('id', id);
    if (error) throw new ApiError(500, 'DEVICES_ERROR', error.message || 'Failed to delete device.');
  },

  // ========================================================================
  // Test telemetry
  // ========================================================================

  testTelemetry: async (deviceId: string, data: { vibrationValue: number }): Promise<{ ok: boolean }> => {
    // Insert a test vibration reading
    const { error } = await supabase.from('vibration_readings').insert({
      device_id: deviceId,
      raw_adc: data.vibrationValue,
      vibration_value: data.vibrationValue,
      source: 'SIMULATED',
    });

    if (error) throw new ApiError(500, 'TELEMETRY_ERROR', error.message || 'Failed to log test telemetry.');

    return { ok: true };
  },

  // ========================================================================
  // Events
  // ========================================================================

  events: async (params: {
    status?: string;
    severity?: string;
    eventType?: string;
    deviceId?: string;
    from?: string;
    to?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<{ items: RawEvent[]; total: number; limit: number; offset: number }> => {
    let query = supabase.from('motor_events').select('*, devices!inner(device_identifier)', { count: 'exact' });

    if (params.deviceId) query = query.eq('device_id', params.deviceId);
    if (params.status) query = query.eq('status', params.status);
    if (params.severity) query = query.eq('severity', params.severity);
    if (params.eventType) query = query.eq('event_type', params.eventType);
    if (params.from) query = query.gte('started_at', params.from);
    if (params.to) query = query.lte('started_at', params.to);

    const { data, error, count } = (await query.order('started_at', { ascending: false })) as { data: any; error: any; count: number };
    if (error) throw new ApiError(500, 'EVENTS_ERROR', error.message || 'Failed to list events.');

    const mapEvent = (raw: any) => ({
      id: raw.id,
      deviceId: raw.device_id,
      deviceIdentifier: raw.devices?.device_identifier || raw.device_identifier || '',
      eventType: raw.event_type as RawEvent['eventType'],
      severity: raw.severity as RawEvent['severity'],
      description: raw.description,
      vibrationValue: raw.vibration_value,
      thresholdValue: raw.threshold_value,
      status: raw.status as RawEvent['status'],
      startedAt: raw.started_at,
      resolvedAt: raw.resolved_at,
      acknowledgedAt: raw.acknowledged_at,
      acknowledgedBy: raw.acknowledged_by,
      source: raw.source as RawEvent['source'],
    });

    return {
      items: (data ?? []).map(mapEvent),
      total: count ?? 0,
      limit: params.limit ?? 50,
      offset: params.offset ?? 0,
    };
  },

  // ========================================================================
  // Event mutations: acknowledge & resolve
  // ========================================================================

  acknowledgeEvent: async (id: number): Promise<{ acknowledgedAt: string }> => {
    const { data, error } = (await supabase.from('motor_events').update({ acknowledged_at: new Date().toISOString(), status: 'ACKNOWLEDGED' }).eq('id', id).single()) as { data: any; error: any };
    if (error) throw new ApiError(500, 'EVENTS_ERROR', error.message || 'Failed to acknowledge event.');
    return { acknowledgedAt: data.acknowledged_at };
  },

  resolveEvent: async (id: number): Promise<{ resolvedAt: string }> => {
    const { data, error } = (await supabase.from('motor_events').update({ resolved_at: new Date().toISOString(), status: 'RESOLVED' }).eq('id', id).single()) as { data: any; error: any };
    if (error) throw new ApiError(500, 'EVENTS_ERROR', error.message || 'Failed to resolve event.');
    return { resolvedAt: data.resolved_at };
  },

  // ========================================================================
  // Settings
  // ========================================================================

  settings: async (): Promise<{ settings: Settings; thresholdScope: string; notes: Record<string, string> }> => {
    const { data, error } = (await supabase.from('system_settings').select('setting_key, setting_value')) as { data: any; error: any };
    if (error) throw new ApiError(500, 'SETTINGS_ERROR', error.message || 'Failed to load settings.');


    const obj = data?.reduce((acc: any, curr: any) => {
      acc[curr.setting_key] = curr.setting_value;
      return acc;
    }, {} as Record<string, string>) || {};

    const settings: Settings = {
      warningThreshold: asNumber(obj.warningThreshold, 1800),
      faultThreshold: asNumber(obj.faultThreshold, 2800),
      recoveryThreshold: asNumber(obj.recoveryThreshold, 1700),
      telemetryIntervalMs: asNumber(obj.telemetryIntervalMs, 2000),
      simulationIntervalMs: asNumber(obj.simulationIntervalMs, 2000),
      offlineTimeoutSeconds: asNumber(obj.offlineTimeoutSeconds, 60),
      telegramEnabled: asFlag(obj.telegramEnabled),
      telegramCooldownSeconds: asNumber(obj.telegramCooldownSeconds, 300),
      telegramNotifyRecovery: asFlag(obj.telegramNotifyRecovery),
      telegramNotifyDeviceOffline: asFlag(obj.telegramNotifyDeviceOffline),
      telegramNotifySimulated: asFlag(obj.telegramNotifySimulated),
      retentionDays: asNumber(obj.retentionDays, 30),
      simulationEnabled: asFlag(obj.simulationEnabled),
      dataMode: asText(obj.dataMode) === 'SIMULATION' ? 'SIMULATION' : 'REALTIME',
    };

    return {
      settings,
      thresholdScope: 'recovery < warning < fault',
      notes: {},
    };
  },

  updateSettings: async (patch: Partial<Settings>): Promise<{ settings: Settings }> => {
    const updates: Array<{ setting_key: string; setting_value: string }> = [];

    if (patch.warningThreshold !== undefined) updates.push({ setting_key: 'warningThreshold', setting_value: String(patch.warningThreshold) });
    if (patch.faultThreshold !== undefined) updates.push({ setting_key: 'faultThreshold', setting_value: String(patch.faultThreshold) });
    if (patch.recoveryThreshold !== undefined) updates.push({ setting_key: 'recoveryThreshold', setting_value: String(patch.recoveryThreshold) });
    if (patch.telemetryIntervalMs !== undefined) updates.push({ setting_key: 'telemetryIntervalMs', setting_value: String(patch.telemetryIntervalMs) });
    if (patch.simulationIntervalMs !== undefined) updates.push({ setting_key: 'simulationIntervalMs', setting_value: String(patch.simulationIntervalMs) });
    if (patch.offlineTimeoutSeconds !== undefined) updates.push({ setting_key: 'offlineTimeoutSeconds', setting_value: String(patch.offlineTimeoutSeconds) });
    if (patch.telegramEnabled !== undefined) updates.push({ setting_key: 'telegramEnabled', setting_value: String(patch.telegramEnabled) });
    if (patch.telegramCooldownSeconds !== undefined) updates.push({ setting_key: 'telegramCooldownSeconds', setting_value: String(patch.telegramCooldownSeconds) });
    if (patch.telegramNotifyRecovery !== undefined) updates.push({ setting_key: 'telegramNotifyRecovery', setting_value: String(patch.telegramNotifyRecovery) });
    if (patch.telegramNotifyDeviceOffline !== undefined) updates.push({ setting_key: 'telegramNotifyDeviceOffline', setting_value: String(patch.telegramNotifyDeviceOffline) });
    if (patch.telegramNotifySimulated !== undefined) updates.push({ setting_key: 'telegramNotifySimulated', setting_value: String(patch.telegramNotifySimulated) });
    if (patch.retentionDays !== undefined) updates.push({ setting_key: 'retentionDays', setting_value: String(patch.retentionDays) });
    if (patch.simulationEnabled !== undefined) updates.push({ setting_key: 'simulationEnabled', setting_value: String(patch.simulationEnabled) });
    if (patch.dataMode !== undefined) {
      updates.push({ setting_key: 'dataMode', setting_value: String(patch.dataMode) });
      // Switching to simulation data starts the bench, switching back to real-time
      // stops it, so stored SIMULATED readings always match the active mode.
      if (patch.simulationEnabled === undefined) {
        updates.push({ setting_key: 'simulationEnabled', setting_value: String(patch.dataMode === 'SIMULATION') });
      }
    }

    if (updates.length === 0) {
      throw new ApiError(400, 'SETTINGS_ERROR', 'There is nothing to save.');
    }

    const { error } = await supabase.from('system_settings').upsert(updates);
    if (error) throw new ApiError(500, 'SETTINGS_ERROR', error.message || 'Failed to save settings.');

    return api.settings();
  },

  // ========================================================================
  // Health
  // ========================================================================

  health: async (): Promise<HealthResponse> => {
    const { data, error } = await supabase.from('system_settings').select('*');

    if (error) throw new ApiError(500, 'HEALTH_ERROR', error.message || 'Failed to load health.');

    const obj = data?.reduce((acc: any, curr: any) => {
      acc[curr.setting_key] = curr.setting_value;
      return acc;
    }, {} as Record<string, string>) || {};

    return {
      status: obj.healthStatus || 'ok',
      timestamp: new Date().toISOString(),
      uptimeSeconds: 0,
      version: '1.0.0',
      database: { status: 'ok', error: null },
      socket: { connectedClients: 0 },
      devices: { total: 0, online: 0, offline: 0 },
      telegram: { enabled: asFlag(obj.telegramEnabled), configured: false },
      simulation: { running: asFlag(obj.simulationEnabled) },
    } as HealthResponse;
  },

  healthDetails: async (): Promise<HealthDetails> => {
    const { data, error } = await supabase.from('system_settings').select('*');

    if (error) throw new ApiError(500, 'HEALTH_DETAILS_ERROR', error.message || 'Failed to load health details.');

    const obj = data?.reduce((acc: any, curr: any) => {
      acc[curr.setting_key] = curr.setting_value;
      return acc;
    }, {} as Record<string, string>) || {};

    const services = [
      { name: 'Database', status: 'ok', detail: 'Postgres via Supabase' },
      { name: 'Realtime', status: 'ok', detail: 'Supabase Realtime enabled' },
      { name: 'Telegram', status: asFlag(obj.telegramEnabled) ? 'configured' : 'not configured', detail: 'Bot token ' + (asFlag(obj.telegramEnabled) ? 'set' : 'missing') },
      { name: 'Simulation', status: asFlag(obj.simulationEnabled) ? 'running' : 'idle', detail: 'Scenario: ' + (asText(obj.simulationScenario) || 'NORMAL') },
    ];

    return {
      services,
      recentErrors: [],
      deviceComms: [],
      counts: { readingsLast24h: 0, eventsLast24h: 0, failedDeliveries: 0 },
    } as HealthDetails;
  },

  // ========================================================================
  // Export CSV
  // ========================================================================

  exportCsv: async (kind: 'telemetry' | 'events', params: Record<string, string | undefined>): Promise<Blob> => {
    // Prototype: return empty CSV
    return new Blob(['timestamp,value\n'], { type: 'text/csv' });
  },

  // ========================================================================
  // Telegram
  // ========================================================================

  telegramStatus: async (): Promise<TelegramStatus> => {
    const { data, error } = await supabase
      .from('system_settings')
      .select('setting_key, setting_value')
      .in('setting_key', ['telegramEnabled', 'telegramCooldownSeconds', 'telegramNotifyRecovery', 'telegramNotifyDeviceOffline', 'telegramNotifySimulated']);

    if (error) throw new ApiError(500, 'TELEGRAM_ERROR', error.message || 'Failed to load telegram status.');

    const obj = data?.reduce((acc: any, curr: any) => {
      acc[curr.setting_key] = curr.setting_value;
      return acc;
    }, {} as Record<string, string>) || {};

    // Bot credentials live on the server; this only reports whether they exist.
    const bot = await telegramBotStatus();

    // Last 7 days of notification logs, for the per-type and delivery cards.
    const { data: sevenDayData, error: sevenDayError } = await supabase
      .from('telegram_logs')
      .select('notification_type, delivery_status')
      .gte('created_at', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString());

    if (sevenDayError) throw new ApiError(500, 'TELEGRAM_ERROR', sevenDayError.message || 'Failed to load telegram history.');

    const counts7Days: Record<string, number> = {};
    const deliveryCounts: Record<string, number> = {};
    for (const row of sevenDayData ?? []) {
      counts7Days[row.notification_type] = (counts7Days[row.notification_type] ?? 0) + 1;
      deliveryCounts[row.delivery_status] = (deliveryCounts[row.delivery_status] ?? 0) + 1;
    }

    const { data: lastLog } = (await supabase
      .from('telegram_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()) as { data: any };

    const lastFailed = lastLog?.delivery_status === 'FAILED';

    return {
      enabled: asFlag(obj.telegramEnabled),
      configured: bot.configured,
      chatIdMasked: bot.chatIdMasked,
      cooldownSeconds: asNumber(obj.telegramCooldownSeconds, 300),
      notify: {
        recovery: asFlag(obj.telegramNotifyRecovery),
        offline: asFlag(obj.telegramNotifyDeviceOffline),
        simulated: asFlag(obj.telegramNotifySimulated),
      },
      lastSuccessAt: lastFailed ? null : lastLog?.sent_at ?? null,
      lastFailureAt: lastFailed ? lastLog?.created_at ?? null : null,
      lastFailureReason: lastFailed ? lastLog?.error_message ?? null : null,
      counts: {
        sent: deliveryCounts.SENT ?? 0,
        failed: deliveryCounts.FAILED ?? 0,
        pending: deliveryCounts.PENDING ?? 0,
        skipped: deliveryCounts.SKIPPED ?? 0,
      },
      last7Days: {
        warning: counts7Days['WARNING'] ?? 0,
        critical: counts7Days['CRITICAL'] ?? 0,
        recovery: counts7Days['RECOVERY'] ?? 0,
        offline: counts7Days['DEVICE_OFFLINE'] ?? 0,
        test: counts7Days['TEST'] ?? 0,
      },
    };
  },

  telegramLogs: async (params: {
    status?: string;
    type?: string;
    deviceId?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<Paged<TelegramLog>> => {
    let query = supabase.from('telegram_logs').select('*, devices!inner(device_identifier)', { count: 'exact' });

    if (params.status) query = query.eq('delivery_status', params.status);
    if (params.type) query = query.eq('notification_type', params.type);
    if (params.deviceId) query = query.eq('device_id', params.deviceId);
    if (params.limit) query = query.limit(params.limit);
    const pageSize = params.limit ?? 25;

    const fromIndex = (params.offset ?? 0) * pageSize;
    const toIndex = fromIndex + pageSize;
    const { data, error, count } = (await query.order('created_at', { ascending: false })) as { data: any; error: any; count: number };

    const mapLog = (raw: any): TelegramLog => ({
      id: raw.id,
      deviceId: raw.device_id,
      deviceIdentifier: raw.devices?.device_identifier || raw.device_identifier || '',
      eventId: raw.event_id,
      notificationType: raw.notification_type,
      message: raw.message,
      recipient: raw.recipient,
      deliveryStatus: raw.delivery_status,
      errorMessage: raw.error_message,
      attempts: raw.attempts,
      sentAt: raw.sent_at,
      createdAt: raw.created_at,
      source: raw.source as TelegramLog['source'],
    });

    return {
      items: (data ?? []).map(mapLog),
      total: count ?? 0,
      limit: params.limit ?? 25,
      offset: params.offset ?? 0,
    };
  },

  telegramTest: async (): Promise<{ ok: boolean; log: TelegramLog }> => {
    const bot = await telegramBotStatus(true);

    const { data: deviceRows } = await supabase
      .from('devices')
      .select('id, device_identifier')
      .order('created_at', { ascending: true })
      .limit(1);
    const device = deviceRows?.[0];

    const text = [
      'MotorGuard test notification',
      `Sent ${new Date().toISOString()}`,
      `Device ${device?.device_identifier ?? 'not registered'}`,
      'If you can read this, the bot token and chat id are wired up.',
    ].join('\n');

    let deliveryError: string | null = null;
    let ok = false;
    try {
      await callTelegram({ action: 'send', text });
      ok = true;
    } catch (err) {
      deliveryError = err instanceof Error ? err.message : 'Delivery failed.';
    }

    const { data, error } = (await supabase.from('telegram_logs').insert({
      device_id: device?.id ?? null,
      device_identifier: device?.device_identifier ?? 'SYSTEM',
      notification_type: 'TEST',
      message: text,
      recipient: bot.chatIdMasked || 'not configured',
      delivery_status: ok ? 'SENT' : 'FAILED',
      error_message: deliveryError,
      attempts: 1,
      sent_at: ok ? new Date().toISOString() : null,
      source: 'HARDWARE',
    }).select('*').single()) as { data: any; error: any };

    if (error) throw new ApiError(500, 'TELEGRAM_TEST_ERROR', error.message || 'Test failed.');

    return { ok, log: mapTelegramLog(data) };
  },

  telegramVerify: async (): Promise<{ ok: boolean; botName?: string; botUsername?: string; error?: string }> => {
    try {
      const res = await callTelegram<{ ok: boolean; botName?: string; botUsername?: string }>({ action: 'verify' });
      telegramBotCache = null;
      return { ok: true, botName: res.botName, botUsername: res.botUsername };
    } catch (err) {
      telegramBotCache = null;
      return { ok: false, error: err instanceof Error ? err.message : 'Verification failed.' };
    }
  },

  telegramRetry: async (id: number): Promise<{ log: TelegramLog }> => {
    const { data, error } = (await supabase.from('telegram_logs').select('*').eq('id', id).maybeSingle()) as {
      data: any;
      error: any;
    };
    if (error || !data) throw new ApiError(404, 'NOT_FOUND', 'Telegram log not found.');

    if (data.delivery_status !== 'FAILED') {
      return { log: mapTelegramLog(data) };
    }

    let deliveryError: string | null = null;
    let ok = false;
    try {
      await callTelegram({ action: 'send', text: data.message });
      ok = true;
    } catch (err) {
      deliveryError = err instanceof Error ? err.message : 'Delivery failed.';
    }

    const { data: retryData, error: retryError } = (await supabase.from('telegram_logs').update({
      delivery_status: ok ? 'SENT' : 'FAILED',
      error_message: deliveryError,
      attempts: (data.attempts ?? 0) + 1,
      sent_at: ok ? new Date().toISOString() : null,
    }).eq('id', id).select('*').single()) as { data: any; error: any };

    if (retryError) throw new ApiError(500, 'TELEGRAM_ERROR', retryError.message || 'Retry failed.');

    return { log: mapTelegramLog(retryData) };
  },

  /**
   * Hands one state transition to the server, which applies the notification
   * policy (master switch, per-type toggles, simulated-data switch, cooldown),
   * sends it and records the outcome in `telegram_logs`. The simulation engine
   * calls this after every WARNING / CRITICAL / RECOVERY transition.
   */
  telegramDispatch: async (alert: TelegramAlert): Promise<TelegramDispatchResult> => {
    try {
      const res = await callTelegram<{ delivered?: boolean; skipped?: boolean; reason?: string }>({
        action: 'dispatch',
        event: alert,
      });
      return { delivered: res.delivered === true, skipped: res.skipped === true, reason: res.reason ?? '' };
    } catch (err) {
      return { delivered: false, skipped: false, reason: err instanceof Error ? err.message : 'Dispatch failed.' };
    }
  },

  /**
   * Asks the server which devices crossed the offline timeout and announces
   * each new outage once. Safe to call repeatedly.
   */
  telegramSweep: async (): Promise<{ checked: number; delivered: number; skipped: number }> => {
    try {
      return await callTelegram<{ checked: number; delivered: number; skipped: number }>({ action: 'sweep' });
    } catch {
      return { checked: 0, delivered: 0, skipped: 0 };
    }
  },

  // ========================================================================
  // Simulation
  // ========================================================================

  simulationStatus: async (): Promise<SimulationStatus> => {
    const { data, error } = await supabase
      .from('system_settings')
      .select('setting_key, setting_value')
      .in('setting_key', ['simulationEnabled', 'simulationMode', 'simulationScenario', 'simulationDisconnected', 'simulationIntervalMs', 'dataMode']);

    if (error) throw new ApiError(500, 'SIMULATION_ERROR', error.message || 'Failed to load simulation status.');

    const obj = data?.reduce((acc: any, curr: any) => {
      acc[curr.setting_key] = curr.setting_value;
      return acc;
    }, {} as Record<string, string>) || {};

    const [deviceRes, lastReadingRes] = await Promise.all([
      supabase
        .from('devices')
        .select('id, device_identifier, status')
        .eq('source', 'SIMULATED')
        .order('created_at', { ascending: true })
        .limit(1),
      supabase
        .from('vibration_readings')
        .select('timestamp')
        .eq('source', 'SIMULATED')
        .order('timestamp', { ascending: false })
        .limit(1),
    ]);

    const simDevice = deviceRes.data?.[0];
    const enabled = asFlag(obj.simulationEnabled);
    const availableModes = ['NORMAL', 'RAMP_UP', 'WARNING', 'CRITICAL', 'SPIKE', 'RECOVERY'];

    return {
      enabled,
      running: enabled,
      disconnected: asFlag(obj.simulationDisconnected),
      mode: asText(obj.simulationMode) || 'NORMAL',
      scenario: asText(obj.simulationScenario) || 'NORMAL',
      deviceId: simDevice?.id ?? '',
      deviceIdentifier: simDevice?.device_identifier ?? '',
      deviceStatus: (simDevice?.status as 'ONLINE' | 'OFFLINE') ?? 'OFFLINE',
      intervalMs: asNumber(obj.simulationIntervalMs, 2000),
      lastTickAt: lastReadingRes.data?.[0]?.timestamp ?? null,
      availableModes,
      dataMode: asText(obj.dataMode) === 'SIMULATION' ? 'SIMULATION' : 'REALTIME',
    };
  },

  simulationStart: async (mode: string): Promise<SimulationStatus> => {
    await supabase.from('system_settings').upsert([
      { setting_key: 'simulationEnabled', setting_value: 'true' },
      // Starting the bench means the dashboard must show simulated data.
      { setting_key: 'dataMode', setting_value: 'SIMULATION' },
      { setting_key: 'simulationMode', setting_value: mode },
      { setting_key: 'simulationScenario', setting_value: mode },
      { setting_key: 'simulationDisconnected', setting_value: 'false' },
    ]);
    // Emit a sample straight away so the dashboard reacts before the first tick.
    try {
      await api.simulationStep();
    } catch {
      // The engine loop retries on its own.
    }
    return api.simulationStatus();
  },

  simulationStop: async (): Promise<SimulationStatus> => {
    await supabase.from('system_settings').upsert([
      { setting_key: 'simulationEnabled', setting_value: 'false' },
      { setting_key: 'simulationDisconnected', setting_value: 'false' },
    ]);
    return api.simulationStatus();
  },

  simulationScenario: async (mode: string): Promise<SimulationStatus> => {
    await supabase.from('system_settings').upsert([
      { setting_key: 'simulationScenario', setting_value: mode },
      { setting_key: 'simulationTick', setting_value: new Date().toISOString() },
    ]);
    return api.simulationStatus();
  },

  simulationDisconnect: async (): Promise<SimulationStatus> => {
    await supabase.from('system_settings').upsert({ setting_key: 'simulationDisconnected', setting_value: 'true' });
    return api.simulationStatus();
  },

  simulationReconnect: async (): Promise<SimulationStatus> => {
    await supabase.from('system_settings').upsert({ setting_key: 'simulationDisconnected', setting_value: 'false' });
    return api.simulationStatus();
  },

  simulationStep: async (vibrationValue?: number): Promise<SimulationStatus & { lastResult: unknown }> => {
    const status = await api.simulationStatus();
    const device = await resolveSimulationDevice(true);
    if (!device) {
      throw new ApiError(
        409,
        'SIMULATION_ERROR',
        'No device is available for simulated telemetry (creating one requires the ADMIN role).',
      );
    }

    let thresholds = { warning: 1800, fault: 2800, recovery: 1700 };
    try {
      const { settings } = await api.settings();
      thresholds = {
        warning: settings.warningThreshold,
        fault: settings.faultThreshold,
        recovery: settings.recoveryThreshold,
      };
    } catch {
      // Keep the defaults above.
    }

    const scenario = (status.scenario || status.mode || 'NORMAL') as Scenario;
    const value = vibrationValue ?? nextVibrationValue(scenario, thresholds.recovery * 0.65, thresholds);
    const prevCondition = await latestSimulatedCondition(device.id);
    const lastResult = await runSimulationTick({ device, value, thresholds, prevCondition, scenario });

    return { ...(await api.simulationStatus()), lastResult };
  },
};