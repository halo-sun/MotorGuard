import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import type { Reading } from '../types';
import { useAuth } from './AuthContext';

export type SocketState = 'connecting' | 'connected' | 'disconnected';

export interface RealtimeEvent {
  type: string;
  payload: unknown;
  at: number;
}

interface RealtimeValue {
  state: SocketState;
  lastEvent: RealtimeEvent | null;
  lastReading: Reading | null;
}

const RealtimeContext = createContext<RealtimeValue>({
  state: 'disconnected',
  lastEvent: null,
  lastReading: null,
});

function mapReading(row: any): Reading {
  return {
    id: Number(row.id),
    deviceId: row.device_id ?? '',
    deviceIdentifier: row.device_identifier ?? '',
    rawAdc: row.raw_adc ?? null,
    vibrationValue: Number(row.vibration_value ?? 0),
    warningThreshold: Number(row.warning_threshold ?? 0),
    faultThreshold: Number(row.fault_threshold ?? 0),
    warningState: Boolean(row.warning_state),
    faultState: Boolean(row.fault_state),
    motorStatus: row.motor_status ?? 'UNKNOWN',
    condition: row.condition ?? 'UNKNOWN',
    source: row.source ?? 'HARDWARE',
    timestamp: row.timestamp ?? new Date().toISOString(),
    edges: row.edges ?? null,
    baseline: row.baseline ?? null,
    deviation: row.deviation ?? null,
    criticalEvents: row.critical_events ?? null,
    calibrationComplete: row.calibration_complete ?? null,
    motorSignal: row.motor_signal ?? null,
    sequence: row.sequence ?? null,
  };
}

/**
 * Subscribes to Supabase Realtime `postgres_changes` for the tables the
 * dashboard reads. Consumers invalidate their React Query caches when
 * `lastEvent` changes, so new telemetry appears without waiting for a poll.
 */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [state, setState] = useState<SocketState>('disconnected');
  const [lastEvent, setLastEvent] = useState<RealtimeEvent | null>(null);
  const [lastReading, setLastReading] = useState<Reading | null>(null);

  useEffect(() => {
    if (!user) {
      setState('disconnected');
      setLastReading(null);
      return;
    }

    setState('connecting');
    const channel = supabase
      .channel('motorguard-changes')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'vibration_readings' },
        (payload) => {
          const reading = mapReading(payload.new);
          setLastReading(reading);
          setLastEvent({ type: 'telemetry:new', payload: reading, at: Date.now() });
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'motor_events' },
        (payload) => setLastEvent({ type: 'events:change', payload, at: Date.now() }),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'devices' },
        (payload) => setLastEvent({ type: 'devices:change', payload, at: Date.now() }),
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') setState('connected');
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') setState('disconnected');
        else setState('connecting');
      });

    return () => {
      void supabase.removeChannel(channel);
      setState('disconnected');
    };
  }, [user]);

  const value = useMemo(() => ({ state, lastEvent, lastReading }), [state, lastEvent, lastReading]);

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime(): RealtimeValue {
  return useContext(RealtimeContext);
}

export function useRealtimeInternal(): RealtimeValue {
  return useContext(RealtimeContext);
}
