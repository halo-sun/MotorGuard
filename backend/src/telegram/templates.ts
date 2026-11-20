export interface TelegramMessage {
  notificationType: 'WARNING' | 'CRITICAL' | 'RECOVERY' | 'DEVICE_OFFLINE' | 'TEST';
  text: string;
}

type Value = string | number;

function render(value: Value): string {
  return typeof value === 'number' ? value.toFixed(1) : String(value);
}

export function buildWarningMessage(deviceIdentifier: string, motorName: string, vibrationValue: Value, warningThreshold: Value, timestamp: string): TelegramMessage {
  return {
    notificationType: 'WARNING',
    text: [
      '⚠️ MOTORGUARD WARNING',
      '',
      `Motor: ${motorName}`,
      `Device: ${deviceIdentifier}`,
      `Vibration: ${render(vibrationValue)}`,
      `Warning Threshold: ${warningThreshold}`,
      'Status: WARNING',
      `Time: ${formatTimestamp(timestamp)} UTC`,
      '',
      'Please inspect the motor.',
    ].join('\n'),
  };
}

export function buildCriticalMessage(deviceIdentifier: string, motorName: string, vibrationValue: Value, faultThreshold: Value, timestamp: string): TelegramMessage {
  return {
    notificationType: 'CRITICAL',
    text: [
      '🚨 MOTORGUARD CRITICAL FAULT',
      '',
      `Motor: ${motorName}`,
      `Device: ${deviceIdentifier}`,
      `Vibration: ${render(vibrationValue)}`,
      `Critical Threshold: ${faultThreshold}`,
      'Status: CRITICAL',
      `Time: ${formatTimestamp(timestamp)} UTC`,
      '',
      'Immediate inspection recommended.',
    ].join('\n'),
  };
}

export function buildRecoveryMessage(deviceIdentifier: string, motorName: string, previousCondition: string, vibrationValue: Value, recoveryThreshold: Value, timestamp: string): TelegramMessage {
  return {
    notificationType: 'RECOVERY',
    text: [
      '✅ MOTORGUARD RECOVERY',
      '',
      `Motor: ${motorName}`,
      `Device: ${deviceIdentifier}`,
      'Condition: NORMAL',
      `Previous event: ${previousCondition}`,
      `Vibration: ${render(vibrationValue)}`,
      `Recovery Threshold: ${recoveryThreshold}`,
      `Time: ${formatTimestamp(timestamp)} UTC`,
      '',
      'The vibration level has returned below the configured recovery threshold.',
    ].join('\n'),
  };
}

export function buildDeviceOfflineMessage(deviceIdentifier: string, lastSeen: string, offlineTimeoutSeconds: Value, timestamp: string): TelegramMessage {
  return {
    notificationType: 'DEVICE_OFFLINE',
    text: [
      '📡 MOTORGUARD DEVICE OFFLINE',
      '',
      `Device: ${deviceIdentifier}`,
      `Last seen: ${formatTimestamp(lastSeen)} UTC`,
      `Offline timeout: ${offlineTimeoutSeconds} s`,
      '',
      'No telemetry or heartbeat received. Active motor faults are retained.',
      '',
      `Time: ${formatTimestamp(timestamp)} UTC`,
    ].join('\n'),
  };
}

export function buildTestMessage(timestamp: string): TelegramMessage {
  return {
    notificationType: 'TEST',
    text: [
      '✅ MOTORGUARD TEST NOTIFICATION',
      '',
      'Telegram integration is configured correctly.',
      `Sent at: ${formatTimestamp(timestamp)} UTC`,
    ].join('\n'),
  };
}

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toISOString().replace(/\.000Z$/, '').replace('T', ' ');
}
