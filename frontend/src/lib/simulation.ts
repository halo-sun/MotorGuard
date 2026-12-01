import { supabase } from './supabase';
import type { Condition } from '../types';

export type Scenario = 'NORMAL' | 'RAMP_UP' | 'WARNING' | 'CRITICAL' | 'SPIKE' | 'RECOVERY';

export interface Thresholds {
  warning: number;
  fault: number;
  recovery: number;
}

export interface EngineDevice {
  id: string;
  deviceIdentifier: string;
  source: string;
}

const DEVICE_COLUMNS = 'id, device_identifier, source';

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const jitter = (spread: number) => (Math.random() - 0.5) * 2 * spread;

/**
 * Next synthetic vibration value for a scenario, in the same relative units as
 * the ADC-derived hardware readings. Stateful scenarios read `prev`.
 */
export function nextVibrationValue(scenario: Scenario, prev: number, thresholds: Thresholds): number {
  const { warning, fault, recovery } = thresholds;
  const base = recovery * 0.65;

  switch (scenario) {
    case 'RAMP_UP':
      return Math.round(clamp(prev + 140 + jitter(40), 0, fault * 1.3));
    case 'WARNING':
      return Math.round(warning + warning * 0.08 + jitter(90));
    case 'CRITICAL':
      return Math.round(fault + fault * 0.12 + jitter(140));
    case 'SPIKE':
      return Math.round(prev > fault ? Math.max(base, prev - 650) : fault * 1.3 + jitter(120));
    case 'RECOVERY':
      return Math.round(Math.max(base, prev - 480 + jitter(60)));
    case 'NORMAL':
    default:
      return Math.round(base + jitter(70));
  }
}

/**
 * Threshold evaluation with hysteresis: a value that has fallen below `recovery`
 * returns to NORMAL, otherwise the previous state is retained.
 */
export function evaluateCondition(value: number, prev: Condition, thresholds: Thresholds): Condition {
  if (value >= thresholds.fault) return 'CRITICAL';
  if (value >= thresholds.warning) return 'WARNING';
  if (value <= thresholds.recovery) return 'NORMAL';
  return prev === 'UNKNOWN' ? 'NORMAL' : prev;
}

function mapDevice(row: { id: string; device_identifier: string | null; source: string | null }): EngineDevice {
  return {
    id: row.id,
    deviceIdentifier: row.device_identifier ?? '',
    source: row.source ?? 'SIMULATED',
  };
}

/**
 * Pick the device that simulated telemetry belongs to, creating a dedicated
 * SIMULATED device when none exists. Creating a device is ADMIN-only under RLS,
 * so an OPERATOR falls back to whichever device already exists.
 */
export async function resolveSimulationDevice(createIfMissing = true): Promise<EngineDevice | null> {
  const simulated = await supabase
    .from('devices')
    .select(DEVICE_COLUMNS)
    .eq('source', 'SIMULATED')
    .order('created_at', { ascending: true })
    .limit(1);

  if (simulated.data?.[0]) return mapDevice(simulated.data[0]);
  if (!createIfMissing) return null;

  const created = await supabase
    .from('devices')
    .insert({
      device_name: 'Simulated Motor',
      device_identifier: 'SIM-001',
      status: 'ONLINE',
      firmware_version: 'sim-1.0',
      motor_name: 'Main Test Motor',
      source: 'SIMULATED',
    })
    .select(DEVICE_COLUMNS)
    .single();

  if (!created.error && created.data) return mapDevice(created.data);

  const fallback = await supabase
    .from('devices')
    .select(DEVICE_COLUMNS)
    .order('created_at', { ascending: true })
    .limit(1);

  return fallback.data?.[0] ? mapDevice(fallback.data[0]) : null;
}

/** Last condition recorded for a device, so the engine resumes with hysteresis intact. */
export async function latestSimulatedCondition(deviceId: string): Promise<Condition> {
  const { data } = await supabase
    .from('vibration_readings')
    .select('condition')
    .eq('device_id', deviceId)
    .order('timestamp', { ascending: false })
    .limit(1);

  const condition = data?.[0]?.condition;
  return condition === 'WARNING' || condition === 'CRITICAL' || condition === 'NORMAL' ? condition : 'NORMAL';
}

export interface TickResult {
  value: number;
  condition: Condition;
  transition: 'WARNING' | 'CRITICAL' | 'RECOVERY' | null;
}

/**
 * Persist one synthetic sample, and a motor event when the condition changes.
 * Mirrors what the removed Express simulation service did.
 */
export async function runSimulationTick(input: {
  device: EngineDevice;
  value: number;
  thresholds: Thresholds;
  prevCondition: Condition;
  scenario: Scenario;
}): Promise<TickResult> {
  const now = new Date().toISOString();
  const value = Math.round(input.value);
  const condition = evaluateCondition(value, input.prevCondition, input.thresholds);

  const transition: TickResult['transition'] =
    condition === input.prevCondition
      ? null
      : condition === 'CRITICAL'
        ? 'CRITICAL'
        : condition === 'WARNING'
          ? 'WARNING'
          : condition === 'NORMAL'
            ? 'RECOVERY'
            : null;

  const { error } = await supabase.from('vibration_readings').insert({
    device_id: input.device.id,
    device_identifier: input.device.deviceIdentifier,
    raw_adc: value,
    vibration_value: value,
    warning_threshold: input.thresholds.warning,
    fault_threshold: input.thresholds.fault,
    warning_state: condition === 'WARNING' || condition === 'CRITICAL',
    fault_state: condition === 'CRITICAL',
    motor_status: condition === 'CRITICAL' ? 'FAULT' : condition === 'WARNING' ? 'WARNING' : 'RUNNING',
    condition,
    source: 'SIMULATED',
    timestamp: now,
  });

  if (error) throw new Error(error.message || 'Failed to insert simulated reading.');

  if (transition) {
    const thresholdValue =
      transition === 'CRITICAL'
        ? input.thresholds.fault
        : transition === 'RECOVERY'
          ? input.thresholds.recovery
          : input.thresholds.warning;

    const description =
      transition === 'RECOVERY'
        ? `Simulated vibration recovered to ${value} (at or below ${input.thresholds.recovery}).`
        : `Simulated vibration ${value} crossed the ${transition === 'CRITICAL' ? 'fault' : 'warning'} threshold (${thresholdValue}).`;

    await supabase.from('motor_events').insert({
      device_id: input.device.id,
      device_identifier: input.device.deviceIdentifier,
      event_type: transition,
      severity: transition === 'RECOVERY' ? 'INFO' : transition === 'CRITICAL' ? 'CRITICAL' : 'WARNING',
      description,
      vibration_value: value,
      threshold_value: thresholdValue,
      status: transition === 'RECOVERY' ? 'RESOLVED' : 'ACTIVE',
      started_at: now,
      resolved_at: transition === 'RECOVERY' ? now : null,
      source: 'SIMULATED',
      raw_adc: value,
      warning_threshold: input.thresholds.warning,
      fault_threshold: input.thresholds.fault,
      warning_state: condition === 'WARNING' || condition === 'CRITICAL',
      fault_state: condition === 'CRITICAL',
      motor_status: condition === 'CRITICAL' ? 'FAULT' : condition === 'WARNING' ? 'WARNING' : 'RUNNING',
      condition,
      timestamp: now,
    });

    // Close the events this one supersedes.
    if (transition === 'RECOVERY') {
      await supabase
        .from('motor_events')
        .update({ status: 'RESOLVED', resolved_at: now })
        .eq('device_id', input.device.id)
        .eq('status', 'ACTIVE');
    } else if (transition === 'CRITICAL') {
      await supabase
        .from('motor_events')
        .update({ status: 'RESOLVED', resolved_at: now })
        .eq('device_id', input.device.id)
        .eq('status', 'ACTIVE')
        .eq('event_type', 'WARNING');
    }
  }

  try {
    // Only ADMIN may update devices under RLS; an OPERATOR's failure is harmless.
    await supabase.from('devices').update({ status: 'ONLINE', last_seen: now }).eq('id', input.device.id);
  } catch {
    /* ignore */
  }

  return { value, condition, transition };
}
