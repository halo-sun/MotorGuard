import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export type Condition = 'NORMAL' | 'WARNING' | 'CRITICAL' | 'UNKNOWN' | 'OFFLINE';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function formatNumber(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return value.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

export function formatTime(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return '—';
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function relativeTime(value: string | null | undefined): string {
  if (!value) return 'never';
  const ms = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(ms)) return 'never';
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export const conditionClasses: Record<Condition, string> = {
  NORMAL: 'text-normal border-normal/40 bg-normal/10',
  WARNING: 'text-warning border-warning/40 bg-warning/10',
  CRITICAL: 'text-critical border-critical/40 bg-critical/10',
  UNKNOWN: 'text-muted border-line bg-panelAlt',
  OFFLINE: 'text-muted border-line bg-panelAlt',
};

export const conditionDot: Record<Condition, string> = {
  NORMAL: 'bg-normal',
  WARNING: 'bg-warning',
  CRITICAL: 'bg-critical',
  UNKNOWN: 'bg-muted',
  OFFLINE: 'bg-muted',
};

export function conditionTone(condition: string | null | undefined): Condition {
  if (condition === 'NORMAL' || condition === 'WARNING' || condition === 'CRITICAL' || condition === 'OFFLINE') return condition;
  return 'UNKNOWN';
}

export function severityClasses(severity: string): string {
  if (severity === 'CRITICAL') return 'text-critical border-critical/40 bg-critical/10';
  if (severity === 'WARNING') return 'text-warning border-warning/40 bg-warning/10';
  return 'text-muted border-line bg-panelAlt';
}

export function statusClasses(status: string): string {
  if (status === 'SENT') return 'text-normal border-normal/40 bg-normal/10';
  if (status === 'FAILED') return 'text-critical border-critical/40 bg-critical/10';
  if (status === 'PENDING') return 'text-warning border-warning/40 bg-warning/10';
  return 'text-muted border-line bg-panelAlt';
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
