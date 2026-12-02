import { useEffect, useRef } from 'react';
import { api } from '../lib/api';
import {
  latestSimulatedCondition,
  nextVibrationValue,
  resolveSimulationDevice,
  runSimulationTick,
  type EngineDevice,
  type Scenario,
  type Thresholds,
} from '../lib/simulation';
import type { Condition } from '../types';

const LEADER_KEY = 'motorguard.simulation.leader';
const LOOP_DELAY_MS = 1500;
const LEADER_TTL_MS = 4000;
const SETTINGS_TTL_MS = 15000;
const SWEEP_INTERVAL_MS = 60000;

/**
 * Runs the simulation engine while `simulationEnabled` is true, writing
 * synthetic readings and fault/recovery events into Supabase, and forwards every
 * WARNING / CRITICAL / RECOVERY transition to the Telegram dispatcher. The
 * offline sweep runs on a slower cadence and covers hardware devices too.
 *
 * The engine lives in the browser because the Express backend is gone; a
 * localStorage lease stops two open tabs from generating duplicate samples (and
 * from sending duplicate alerts).
 */
export function useSimulationEngine(): void {
  const valueRef = useRef(1200);
  const conditionRef = useRef<Condition>('UNKNOWN');
  const lastTickRef = useRef(0);
  const deviceRef = useRef<EngineDevice | null>(null);
  const thresholdsRef = useRef<Thresholds>({ warning: 1800, fault: 2800, recovery: 1700 });
  const intervalRef = useRef(2000);
  const settingsAtRef = useRef(0);
  const claimRef = useRef(0);
  const sweepAtRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let timer = 0;

    const claimLeadership = () => {
      const now = Date.now();
      const stored = Number(localStorage.getItem(LEADER_KEY) ?? 0);
      if (claimRef.current && now - claimRef.current < LEADER_TTL_MS) {
        claimRef.current = now;
        localStorage.setItem(LEADER_KEY, String(now));
        return true;
      }
      if (!stored || now - stored > LEADER_TTL_MS) {
        claimRef.current = now;
        localStorage.setItem(LEADER_KEY, String(now));
        return true;
      }
      return false;
    };

    const tick = async () => {
      if (!claimLeadership()) return;

      const status = await api.simulationStatus();

      // Offline detection also covers an ESP32 that stopped reporting while
      // real-time mode is active, so it does not wait for the simulation bench.
      if (Date.now() - sweepAtRef.current > SWEEP_INTERVAL_MS) {
        sweepAtRef.current = Date.now();
        void api.telegramSweep();
      }

      if (!status.enabled || status.disconnected) return;
      // In real-time mode the bench must stay silent so hardware data is never mixed in.
      if (status.dataMode && status.dataMode !== 'SIMULATION') return;

      if (Date.now() - settingsAtRef.current > SETTINGS_TTL_MS) {
        try {
          const { settings } = await api.settings();
          thresholdsRef.current = {
            warning: settings.warningThreshold,
            fault: settings.faultThreshold,
            recovery: settings.recoveryThreshold,
          };
          intervalRef.current = Math.max(500, settings.simulationIntervalMs || 2000);
          settingsAtRef.current = Date.now();
        } catch {
          // Keep the previous thresholds if settings cannot be read.
        }
      }

      if (Date.now() - lastTickRef.current < intervalRef.current) return;

      if (!deviceRef.current) deviceRef.current = await resolveSimulationDevice(true);
      const device = deviceRef.current;
      if (!device) return;

      const scenario = (status.scenario || status.mode || 'NORMAL') as Scenario;
      const prevCondition =
        conditionRef.current === 'UNKNOWN' ? await latestSimulatedCondition(device.id) : conditionRef.current;

      const result = await runSimulationTick({
        device,
        value: nextVibrationValue(scenario, valueRef.current, thresholdsRef.current),
        thresholds: thresholdsRef.current,
        prevCondition,
        scenario,
      });

      valueRef.current = result.value;
      conditionRef.current = result.condition;
      lastTickRef.current = Date.now();

      if (result.transition) {
        const thresholds = thresholdsRef.current;
        void api.telegramDispatch({
          eventType: result.transition,
          deviceId: device.id,
          deviceIdentifier: device.deviceIdentifier,
          vibrationValue: result.value,
          thresholdValue:
            result.transition === 'CRITICAL'
              ? thresholds.fault
              : result.transition === 'WARNING'
                ? thresholds.warning
                : thresholds.recovery,
          source: 'SIMULATED',
        });
      }
    };

    const loop = async () => {
      if (cancelled) return;
      try {
        await tick();
      } catch (err) {
        console.warn('[simulation] tick failed', err);
      }
      if (!cancelled) timer = window.setTimeout(loop, LOOP_DELAY_MS);
    };

    void loop();

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);
}
