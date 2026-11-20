import type {
  DashboardSummary,
  Device,
  EventRecord,
  HealthDetails,
  HealthResponse,
  Paged,
  Reading,
  Settings,
  SimulationStatus,
  Stats,
  TelegramLog,
  TelegramStatus,
  User,
} from '../types';

const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '';
const TOKEN_KEY = 'motorguard.token';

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

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) headers.set('Content-Type', 'application/json');
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  let res: Response;
  try {
    res = await fetch(BASE + path, { ...init, headers });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the MotorGuard backend. Is it running?');
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let json: unknown = null;
  if (text) {
    try { json = JSON.parse(text); } catch { json = null; }
  }
  if (!res.ok) {
    const body = json as { error?: { code?: string; message?: string; details?: Array<{ path: string; message: string }> } } | null;
    throw new ApiError(
      res.status,
      body?.error?.code ?? 'HTTP_' + res.status,
      body?.error?.message ?? `Request failed with status ${res.status}.`,
      body?.error?.details,
    );
  }
  return json as T;
}

function queryString(params: Record<string, string | number | undefined | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

interface RawEvent {
  id: number;
  device_id: string;
  device_identifier?: string;
  deviceIdentifier?: string;
  event_type: string;
  severity: string;
  description: string;
  vibration_value: number | null;
  threshold_value: number | null;
  status: string;
  started_at: string;
  resolved_at: string | null;
  acknowledged_at: string | null;
  acknowledged_by: string | null;
  source: string;
}

function mapEvent(raw: RawEvent): EventRecord {
  return {
    id: raw.id,
    deviceId: raw.device_id,
    deviceIdentifier: raw.deviceIdentifier || raw.device_identifier || '',
    eventType: raw.event_type as EventRecord['eventType'],
    severity: raw.severity as EventRecord['severity'],
    description: raw.description,
    vibrationValue: raw.vibration_value,
    thresholdValue: raw.threshold_value,
    status: raw.status as EventRecord['status'],
    startedAt: raw.started_at,
    resolvedAt: raw.resolved_at,
    acknowledgedAt: raw.acknowledged_at,
    acknowledgedBy: raw.acknowledged_by,
    source: raw.source as EventRecord['source'],
  };
}

export const api = {
  async login(username: string, password: string): Promise<{ token: string; user: User }> {
    const res = await request<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    setToken(res.token);
    return res;
  },
  me: () => request<{ user: User }>('/api/auth/me'),
  logout: () => request<void>('/api/auth/logout', { method: 'POST' }),

  dashboard: () => request<DashboardSummary>('/api/dashboard/summary'),

  latestReading: (params: { deviceId?: string; source?: string } = {}) =>
    request<{ reading: Reading | null }>('/api/telemetry/latest' + queryString(params)),
  history: (params: { from?: string; to?: string; limit?: number; deviceId?: string; source?: string } = {}) =>
    request<{ items: Reading[]; count: number; from: string; to: string; limit: number }>('/api/telemetry/history' + queryString(params)),
  stats: (params: { from?: string; to?: string; deviceId?: string; source?: string } = {}) =>
    request<Stats>('/api/telemetry/stats' + queryString(params)),

  devices: () => request<{ items: Device[]; total: number }>('/api/devices'),
  device: (id: string) => request<{ device: Device; lastReading: Reading | null; activeEvents: EventRecord[] }>(`/api/devices/${encodeURIComponent(id)}`),
  createDevice: (body: { deviceName: string; deviceIdentifier: string; motorName?: string; firmwareVersion?: string }) =>
    request<{ device: Device; deviceSecret?: string }>('/api/devices', { method: 'POST', body: JSON.stringify(body) }),
  updateDevice: (id: string, body: { deviceName?: string; motorName?: string; firmwareVersion?: string; deviceIdentifier?: string }) =>
    request<{ device: Device }>(`/api/devices/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteDevice: (id: string) => request<void>(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  rotateSecret: (id: string) => request<{ deviceSecret: string }>(`/api/devices/${encodeURIComponent(id)}/rotate-secret`, { method: 'POST' }),
  testTelemetry: (id: string, body: { vibrationValue?: number; motorStatus?: string }) =>
    request<{ condition: string; reading: Reading }>(`/api/devices/${encodeURIComponent(id)}/test-telemetry`, { method: 'POST', body: JSON.stringify(body) }),
  diagnostics: (id: string) => request<Record<string, unknown>>(`/api/devices/${encodeURIComponent(id)}/diagnostics`),

  events: (params: { status?: string; severity?: string; eventType?: string; deviceId?: string; from?: string; to?: string; limit?: number; offset?: number } = {}) =>
    request<{ items: RawEvent[]; total: number; limit: number; offset: number }>('/api/events' + queryString(params))
      .then((r) => ({ ...r, items: r.items.map(mapEvent) }) as Paged<EventRecord>),
  acknowledgeEvent: (id: number) => request<{ event: RawEvent }>(`/api/events/${id}/acknowledge`, { method: 'POST' }).then((r) => mapEvent(r.event)),
  resolveEvent: (id: number, note?: string) =>
    request<{ event: RawEvent }>(`/api/events/${id}/resolve`, { method: 'POST', body: JSON.stringify({ note }) }).then((r) => mapEvent(r.event)),

  telegramStatus: () => request<TelegramStatus>('/api/telegram/status'),
  telegramLogs: (params: { status?: string; type?: string; deviceId?: string; limit?: number; offset?: number } = {}) =>
    request<Paged<TelegramLog>>('/api/telegram/logs' + queryString(params)),
  telegramTest: () => request<{ ok: boolean; log: TelegramLog }>('/api/telegram/test', { method: 'POST' }),
  telegramVerify: () => request<{ ok: boolean; botName?: string; botUsername?: string; error?: string }>('/api/telegram/verify', { method: 'POST' }),
  telegramRetry: (id: number) => request<{ log: TelegramLog }>(`/api/telegram/retry/${id}`, { method: 'POST' }),

  settings: () => request<{ settings: Settings; thresholdScope: string; notes: Record<string, string> }>('/api/settings'),
  updateSettings: (patch: Partial<Settings>) => request<{ settings: Settings }>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),

  health: () => request<HealthResponse>('/api/health'),
  healthDetails: () => request<HealthDetails>('/api/health/details'),

  simulationStatus: () => request<SimulationStatus>('/api/simulation/status'),
  simulationStart: (mode: string) => request<SimulationStatus>('/api/simulation/start', { method: 'POST', body: JSON.stringify({ mode }) }),
  simulationStop: () => request<SimulationStatus>('/api/simulation/stop', { method: 'POST' }),
  simulationScenario: (mode: string) => request<SimulationStatus>('/api/simulation/scenario', { method: 'POST', body: JSON.stringify({ mode }) }),
  simulationDisconnect: () => request<SimulationStatus>('/api/simulation/disconnect', { method: 'POST' }),
  simulationReconnect: () => request<SimulationStatus>('/api/simulation/reconnect', { method: 'POST' }),
  simulationStep: (vibrationValue?: number) =>
    request<SimulationStatus & { lastResult: unknown }>('/api/simulation/step', { method: 'POST', body: JSON.stringify(vibrationValue === undefined ? {} : { vibrationValue }) }),

  async exportCsv(kind: 'telemetry' | 'events', params: Record<string, string | undefined>): Promise<Blob> {
    const token = getToken();
    const res = await fetch(BASE + `/api/export/${kind}.csv` + queryString(params), {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, 'EXPORT_FAILED', 'Export failed.');
    return res.blob();
  },
};
