import { get, run } from '../database/query';
import { readSettings, validateAndApplyPatch } from './settings';
import { thresholdsFromSettings, type Thresholds } from '../evaluation/conditionEvaluator';
import { ingestReading, type IngestResult } from './telemetry';
import { SIM_DEVICE_ID, ensureSimulatedDevice, type DeviceRow } from './devices';
import { markDeviceOffline, markDeviceOnline } from './deviceStatus';
import { broadcast } from '../sockets/bus';

export const SCENARIOS = ['NORMAL', 'RAMP_UP', 'WARNING', 'CRITICAL', 'SPIKE', 'RECOVERY'] as const;
export type Scenario = typeof SCENARIOS[number];

interface ReadingRow {
  vibration_value: number;
  condition: string;
  timestamp: string;
}

let timer: NodeJS.Timeout | null = null;
let lastValue = 0;
let disconnected = false;
let lastTickAt: string | null = null;

function readScenario(): Scenario {
  const row = get<{ setting_value: string }>("SELECT setting_value FROM system_settings WHERE setting_key = 'simulationScenario'");
  const raw = row ? row.setting_value : 'NORMAL';
  return (SCENARIOS as readonly string[]).indexOf(raw) !== -1 ? (raw as Scenario) : 'NORMAL';
}

export function setScenario(scenario: Scenario): void {
  run(
    "INSERT INTO system_settings (setting_key, setting_value, updated_at) VALUES ('simulationScenario', ?, ?) ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = excluded.updated_at",
    [scenario, new Date().toISOString()],
  );
}

function latestSimReading(): ReadingRow | null {
  return get<ReadingRow>(
    'SELECT vibration_value, condition, timestamp FROM vibration_readings WHERE device_id = ? ORDER BY timestamp DESC LIMIT 1',
    [SIM_DEVICE_ID],
  );
}

function targetValue(scenario: Scenario, thresholds: Thresholds, current: number): number {
  const span = Math.max(1, thresholds.warning - thresholds.recovery);
  const rand = (min: number, max: number): number => min + Math.random() * (max - min);
  switch (scenario) {
    case 'NORMAL':
      return thresholds.recovery + span * rand(0.2, 0.55);
    case 'RAMP_UP':
      return Math.min(thresholds.fault * 0.95, current + span * 0.18);
    case 'WARNING':
      return thresholds.warning + (thresholds.fault - thresholds.warning) * rand(0.15, 0.35);
    case 'CRITICAL':
      return thresholds.fault + thresholds.fault * 0.08 * rand(0.7, 1.3);
    case 'SPIKE':
      return thresholds.fault * 1.45;
    case 'RECOVERY':
      return thresholds.recovery + span * rand(0.0, 0.3);
    default:
      return thresholds.recovery + span * 0.3;
  }
}

function nextValue(scenario: Scenario, thresholds: Thresholds): number {
  const base = lastValue > 0 ? lastValue : thresholds.recovery + (thresholds.warning - thresholds.recovery) * 0.3;
  const target = targetValue(scenario, thresholds, base);
  if (scenario === 'SPIKE') {
    lastValue = target;
  } else if (scenario === 'RAMP_UP') {
    lastValue = Math.max(base, target);
  } else {
    // Exponential smoothing keeps consecutive samples realistic.
    lastValue = base * 0.55 + target * 0.45;
  }
  return Math.max(0, Math.round(lastValue * 10) / 10);
}

export function simulationTick(explicitValue?: number): IngestResult | null {
  const settings = readSettings();
  if (!settings.simulationEnabled || disconnected) return null;
  const device = ensureSimulatedDevice();
  const thresholds = thresholdsFromSettings(settings);
  const scenario = readScenario();
  const value = explicitValue ?? nextValue(scenario, thresholds);
  lastTickAt = new Date().toISOString();

  const result = ingestReading({
    deviceId: SIM_DEVICE_ID,
    deviceIdentifier: device.device_identifier,
    motorName: device.motor_name || 'Main Test Motor',
    source: 'SIMULATED',
    vibrationValue: value,
    motorStatus: 'RUNNING',
    settings,
  });
  broadcast('simulation:tick', {
    scenario,
    value: result.reading.vibrationValue,
    condition: result.condition,
    timestamp: result.reading.timestamp,
  });
  return result;
}

function schedule(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  const interval = Math.min(60000, Math.max(500, readSettings().simulationIntervalMs));
  timer = setInterval(() => {
    try {
      simulationTick();
    } catch (err) {
      console.error('[simulation] tick error:', err);
    }
  }, interval);
  console.log('[simulation] engine running with interval ' + interval + ' ms');
}

function setSimulationEnabled(enabled: boolean): void {
  const result = validateAndApplyPatch({ simulationEnabled: enabled });
  if (!result.ok) throw new Error(`Unable to ${enabled ? 'enable' : 'disable'} simulation: ${result.message}`);
}

export function startSimulation(scenario: Scenario = 'NORMAL'): void {
  ensureSimulatedDevice();
  setSimulationEnabled(true);
  setScenario(scenario);
  disconnected = false;
  markDeviceOnline(SIM_DEVICE_ID, true);
  const latest = latestSimReading();
  if (latest) lastValue = latest.vibration_value;
  simulationTick();
  schedule();
}

export function stopSimulation(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  setSimulationEnabled(false);
  run("UPDATE devices SET status = 'OFFLINE', updated_at = ? WHERE id = ?", [new Date().toISOString(), SIM_DEVICE_ID]);
  disconnected = false;
  lastValue = 0;
}

export function isSimulationRunning(): boolean {
  return readSettings().simulationEnabled;
}

export function disconnectSimulation(): void {
  disconnected = true;
  markDeviceOffline(SIM_DEVICE_ID, 'Simulated device connection lost.', 'SIMULATED');
}

export function reconnectSimulation(): void {
  disconnected = false;
  ensureSimulatedDevice();
  markDeviceOnline(SIM_DEVICE_ID, true);
  if (isSimulationRunning()) {
    simulationTick();
    schedule();
  }
}

export function simulationStatus() {
  const settings = readSettings();
  const device = ensureSimulatedDevice();
  const reading = latestSimReading();
  return {
    enabled: settings.simulationEnabled,
    running: settings.simulationEnabled && !disconnected,
    disconnected,
    mode: reading ? reading.condition : readScenario(),
    scenario: readScenario(),
    deviceId: device.id,
    deviceIdentifier: device.device_identifier,
    deviceStatus: device.status,
    intervalMs: settings.simulationIntervalMs,
    lastTickAt: lastTickAt || (reading ? reading.timestamp : null),
    availableModes: SCENARIOS,
  };
}

export function resumeIfEnabled(): void {
  if (!isSimulationRunning()) return;
  try {
    schedule();
  } catch (err) {
    console.error('[simulation] failed to resume:', err);
  }
}
