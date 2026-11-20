import { describe, expect, it } from 'vitest';
import { evaluateCondition, conditionFromReading, thresholdsFromSettings } from '../src/evaluation/conditionEvaluator';

const thresholds = { warning: 1800, fault: 2800, recovery: 1700 };

describe('evaluateCondition', () => {
  it('reports NORMAL below the recovery threshold', () => {
    expect(evaluateCondition(1000, thresholds, 'NORMAL')).toBe('NORMAL');
  });

  it('reports WARNING inside the warning band', () => {
    expect(evaluateCondition(1800, thresholds, 'NORMAL')).toBe('WARNING');
    expect(evaluateCondition(2200, thresholds, 'NORMAL')).toBe('WARNING');
  });

  it('gives CRITICAL priority over WARNING', () => {
    expect(evaluateCondition(2800, thresholds, 'WARNING')).toBe('CRITICAL');
    expect(evaluateCondition(5000, thresholds, 'NORMAL')).toBe('CRITICAL');
  });

  it('keeps WARNING between recovery and warning thresholds (hysteresis)', () => {
    expect(evaluateCondition(1750, thresholds, 'WARNING')).toBe('WARNING');
    expect(evaluateCondition(1750, thresholds, 'NORMAL')).toBe('NORMAL');
  });

  it('downgrades CRITICAL to WARNING inside the warning band', () => {
    expect(evaluateCondition(2000, thresholds, 'CRITICAL')).toBe('WARNING');
  });

  it('does not drop out of CRITICAL until recovery is reached', () => {
    expect(evaluateCondition(1750, thresholds, 'CRITICAL')).toBe('CRITICAL');
    expect(evaluateCondition(1650, thresholds, 'CRITICAL')).toBe('NORMAL');
  });
});

describe('conditionFromReading', () => {
  it('passes through valid stored conditions', () => {
    expect(conditionFromReading('WARNING')).toBe('WARNING');
    expect(conditionFromReading('CRITICAL')).toBe('CRITICAL');
  });

  it('falls back for unknown values', () => {
    expect(conditionFromReading('BROKEN')).toBe('UNKNOWN');
    expect(conditionFromReading(null, 'NORMAL')).toBe('NORMAL');
  });
});

describe('thresholdsFromSettings', () => {
  it('maps settings to thresholds', () => {
    expect(thresholdsFromSettings({ warningThreshold: 2000, faultThreshold: 3000, recoveryThreshold: 1900 })).toEqual({
      warning: 2000,
      fault: 3000,
      recovery: 1900,
    });
  });
});
