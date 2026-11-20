import { all, run } from '../database/query';

export interface Settings {
  warningThreshold: number;
  faultThreshold: number;
  recoveryThreshold: number;
  telemetryIntervalMs: number;
  simulationIntervalMs: number;
  offlineTimeoutSeconds: number;
  telegramEnabled: boolean;
  telegramCooldownSeconds: number;
  telegramNotifyRecovery: boolean;
  telegramNotifyDeviceOffline: boolean;
  telegramNotifySimulated: boolean;
  retentionDays: number;
  simulationEnabled: boolean;
}

export type SettingsPatch = Partial<Settings>;

export const DEFAULT_SETTINGS: Settings = {
  warningThreshold: 1800,
  faultThreshold: 2800,
  recoveryThreshold: 1700,
  telemetryIntervalMs: 2000,
  simulationIntervalMs: 2000,
  offlineTimeoutSeconds: 60,
  telegramEnabled: false,
  telegramCooldownSeconds: 300,
  telegramNotifyRecovery: true,
  telegramNotifyDeviceOffline: true,
  telegramNotifySimulated: false,
  retentionDays: 30,
  simulationEnabled: false,
};

const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as Array<keyof Settings>;

interface NumericRule {
  key: keyof Settings;
  min: number;
  max: number;
  integer?: boolean;
}

const NUMERIC_RULES: NumericRule[] = [
  { key: 'warningThreshold', min: 0, max: 65535 },
  { key: 'faultThreshold', min: 1, max: 65535 },
  { key: 'recoveryThreshold', min: 0, max: 65535 },
  { key: 'telemetryIntervalMs', min: 500, max: 60000, integer: true },
  { key: 'simulationIntervalMs', min: 500, max: 60000, integer: true },
  { key: 'offlineTimeoutSeconds', min: 15, max: 3600, integer: true },
  { key: 'telegramCooldownSeconds', min: 0, max: 3600, integer: true },
  { key: 'retentionDays', min: 1, max: 365, integer: true },
];

interface SettingRow {
  setting_key: string;
  setting_value: string;
}

export function readSettings(): Settings {
  const rows = all<SettingRow>('SELECT setting_key, setting_value FROM system_settings');
  const stored = new Map(rows.map((r) => [r.setting_key, r.setting_value]));
  const settings: Settings = { ...DEFAULT_SETTINGS };
  const mutable = settings as unknown as Record<string, unknown>;

  for (const key of SETTING_KEYS) {
    const raw = stored.get(key);
    if (raw === undefined || raw === '') continue;
    const fallback = DEFAULT_SETTINGS[key];
    if (typeof fallback === 'boolean') {
      mutable[key] = raw === 'true';
    } else {
      const n = Number(raw);
      if (Number.isFinite(n)) mutable[key] = n;
    }
  }
  return settings;
}

export interface ValidationDetail {
  path: string;
  message: string;
}

export type PatchResult =
  | { ok: true; settings: Settings }
  | { ok: false; code: string; message: string; details: ValidationDetail[] };

function coerceBoolean(value: unknown): boolean {
  return value === true || value === 1 || value === 'true' || value === '1';
}

export function validateAndApplyPatch(patch: SettingsPatch): PatchResult {
  const unknown = Object.keys(patch).filter((key) => !(key in DEFAULT_SETTINGS));
  if (unknown.length) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Unknown setting keys provided.',
      details: unknown.map((key) => ({ path: key, message: `Unknown setting key '${key}'.` })),
    };
  }

  const next: Settings = { ...readSettings() };
  const changed: Array<keyof Settings> = [];
  const mutable = next as unknown as Record<string, unknown>;
  const details: ValidationDetail[] = [];

  for (const key of SETTING_KEYS) {
    if (patch[key] === undefined) continue;
    const fallback = DEFAULT_SETTINGS[key];
    const value = patch[key];

    if (typeof fallback === 'boolean') {
      mutable[key] = coerceBoolean(value);
      changed.push(key);
      continue;
    }
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n)) {
      details.push({ path: key, message: `${key} must be a finite number.` });
      continue;
    }
    mutable[key] = n;
    changed.push(key);
  }

  for (const rule of NUMERIC_RULES) {
    if (!changed.includes(rule.key)) continue;
    const n = next[rule.key] as number;
    if (n < rule.min || n > rule.max || (rule.integer && !Number.isInteger(n))) {
      details.push({
        path: rule.key,
        message: `${rule.key} must be ${rule.integer ? 'an integer ' : ''}between ${rule.min} and ${rule.max}.`,
      });
    }
  }

  if (!(next.recoveryThreshold >= 0 && next.recoveryThreshold < next.warningThreshold && next.warningThreshold < next.faultThreshold)) {
    details.push({
      path: 'recoveryThreshold',
      message: `recoveryThreshold (${next.recoveryThreshold}) must be >= 0 and less than warningThreshold (${next.warningThreshold}).`,
    });
    details.push({
      path: 'warningThreshold',
      message: `warningThreshold (${next.warningThreshold}) must be greater than recoveryThreshold (${next.recoveryThreshold}) and less than faultThreshold (${next.faultThreshold}).`,
    });
  }

  if (details.length) {
    return { ok: false, code: 'INVALID_SETTINGS', message: 'Invalid settings provided.', details };
  }

  const now = new Date().toISOString();
  for (const key of changed) {
    run(
      "UPDATE system_settings SET setting_value = ?, updated_at = ? WHERE setting_key = ?",
      [String(next[key]), now, key],
    );
  }
  return { ok: true, settings: readSettings() };
}
