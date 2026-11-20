import { describe, expect, it } from 'vitest';
import { conditionTone, formatNumber, relativeTime, severityClasses, statusClasses } from './utils';

describe('formatNumber', () => {
  it('formats finite numbers', () => {
    expect(formatNumber(1234.56, 1)).toBe('1,234.6');
  });

  it('returns a dash for missing or invalid values', () => {
    expect(formatNumber(null)).toBe('—');
    expect(formatNumber(Number.NaN)).toBe('—');
  });
});

describe('conditionTone', () => {
  it('keeps known conditions and falls back to UNKNOWN', () => {
    expect(conditionTone('CRITICAL')).toBe('CRITICAL');
    expect(conditionTone('OFFLINE')).toBe('OFFLINE');
    expect(conditionTone('nonsense')).toBe('UNKNOWN');
    expect(conditionTone(null)).toBe('UNKNOWN');
  });
});

describe('severity and status classes', () => {
  it('uses critical styling for critical severity', () => {
    expect(severityClasses('CRITICAL')).toContain('text-critical');
    expect(statusClasses('SENT')).toContain('text-normal');
    expect(statusClasses('FAILED')).toContain('text-critical');
  });
});

describe('relativeTime', () => {
  it('describes recent timestamps', () => {
    const now = new Date(Date.now() - 5000).toISOString();
    expect(relativeTime(now)).toMatch(/s ago$/);
    expect(relativeTime(null)).toBe('never');
  });
});
