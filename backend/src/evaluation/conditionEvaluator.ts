export type Condition = 'NORMAL' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';

export interface Thresholds {
  warning: number;
  fault: number;
  recovery: number;
}

interface ThresholdSource {
  warningThreshold: number;
  faultThreshold: number;
  recoveryThreshold: number;
}

export function thresholdsFromSettings(settings: ThresholdSource): Thresholds {
  return {
    warning: settings.warningThreshold,
    fault: settings.faultThreshold,
    recovery: settings.recoveryThreshold,
  };
}

/**
 * Threshold-based state machine with hysteresis.
 *
 * - CRITICAL takes priority whenever the fault threshold is reached.
 * - Falling back into the warning band downgrades CRITICAL to WARNING.
 * - Recovery to NORMAL requires dropping to or below the recovery threshold,
 *   so values between recovery and warning keep the previous state.
 */
export function evaluateCondition(value: number, thresholds: Thresholds, previousCondition: Condition): Condition {
  const { warning, fault, recovery } = thresholds;
  if (value >= fault) return 'CRITICAL';
  if (value >= warning) return 'WARNING';
  if (value <= recovery) return 'NORMAL';
  if (previousCondition === 'WARNING' || previousCondition === 'CRITICAL') return previousCondition;
  return 'NORMAL';
}

export function conditionFromReading(readingCondition: unknown, fallback: Condition = 'UNKNOWN'): Condition {
  if (readingCondition === 'NORMAL' || readingCondition === 'WARNING' || readingCondition === 'CRITICAL') return readingCondition;
  return fallback;
}
