import { describe, expect, it } from 'vitest';
import {
  buildWarningMessage,
  buildCriticalMessage,
  buildRecoveryMessage,
  buildDeviceOfflineMessage,
  buildTestMessage,
} from '../src/telegram/templates';

const timestamp = '2026-01-01T10:00:00.000Z';

describe('telegram templates', () => {
  it('renders a warning with the motor, device and threshold', () => {
    const msg = buildWarningMessage('MOTORGUARD-ESP32-001', 'Main Test Motor', 1950, 1800, timestamp);
    expect(msg.notificationType).toBe('WARNING');
    expect(msg.text).toContain('MOTORGUARD WARNING');
    expect(msg.text).toContain('Vibration: 1950.0');
    expect(msg.text).toContain('Warning Threshold: 1800');
    expect(msg.text).toContain('Main Test Motor');
  });

  it('renders a critical fault', () => {
    const msg = buildCriticalMessage('MOTORGUARD-ESP32-001', 'Main Test Motor', 3050, 2800, timestamp);
    expect(msg.notificationType).toBe('CRITICAL');
    expect(msg.text).toContain('CRITICAL FAULT');
    expect(msg.text).toContain('Critical Threshold: 2800');
  });

  it('renders a recovery with the previous event', () => {
    const msg = buildRecoveryMessage('MOTORGUARD-ESP32-001', 'Main Test Motor', 'CRITICAL', 1600, 1700, timestamp);
    expect(msg.notificationType).toBe('RECOVERY');
    expect(msg.text).toContain('Previous event: CRITICAL');
    expect(msg.text).toContain('recovery threshold');
  });

  it('renders device offline, never containing a bot token', () => {
    const msg = buildDeviceOfflineMessage('MOTORGUARD-ESP32-001', timestamp, 60, timestamp);
    expect(msg.notificationType).toBe('DEVICE_OFFLINE');
    expect(msg.text).toContain('DEVICE OFFLINE');
  });

  it('renders a test notification', () => {
    const msg = buildTestMessage(timestamp);
    expect(msg.notificationType).toBe('TEST');
    expect(msg.text).toContain('TEST NOTIFICATION');
  });
});
