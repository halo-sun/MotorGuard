import { CheckCircle2, ShieldCheck } from 'lucide-react';
import type { EventRecord } from '../types';
import { Button, EmptyState } from './ui';
import { ConditionBadge } from './ConditionBadge';
import { formatDateTime, formatNumber, severityClasses } from '../lib/utils';
import { cn } from '../lib/utils';

export function EventList({
  events,
  compact,
  onAcknowledge,
  onResolve,
  busyId,
}: {
  events: EventRecord[];
  compact?: boolean;
  onAcknowledge?: (id: number) => void;
  onResolve?: (id: number) => void;
  busyId?: number | null;
}) {
  if (!events.length) {
    return <EmptyState title="No motor events" description="Warnings and faults appear here when vibration crosses a configured threshold." />;
  }

  return (
    <ul className="divide-y divide-line">
      {events.map((event) => (
        <li key={event.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={cn('inline-flex rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide', severityClasses(event.severity))}>
                {event.eventType}
              </span>
              <span className="text-2xs text-muted">{event.deviceIdentifier || event.deviceId}</span>
              <span className="text-2xs text-muted">·</span>
              <span className="text-2xs text-muted">{formatDateTime(event.startedAt)}</span>
              <span className="text-2xs text-muted">· {event.status}</span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-ink/90">{event.description}</p>
            {!compact ? (
              <div className="mt-1 flex flex-wrap gap-3 text-2xs text-muted">
                <span>Vibration: <span className="font-mono text-ink/80">{formatNumber(event.vibrationValue, 1)}</span></span>
                <span>Threshold: <span className="font-mono text-ink/80">{formatNumber(event.thresholdValue, 0)}</span></span>
                {event.resolvedAt ? <span>Resolved: {formatDateTime(event.resolvedAt)}</span> : null}
                {event.acknowledgedBy ? <span>Acknowledged by {event.acknowledgedBy}</span> : null}
              </div>
            ) : null}
          </div>
          {(onAcknowledge || onResolve) && event.status !== 'RESOLVED' ? (
            <div className="flex shrink-0 gap-1.5">
              {onAcknowledge && event.status === 'ACTIVE' ? (
                <Button size="sm" variant="secondary" disabled={busyId === event.id} onClick={() => onAcknowledge(event.id)}>
                  <ShieldCheck size={12} /> Acknowledge
                </Button>
              ) : null}
              {onResolve ? (
                <Button size="sm" variant="ghost" disabled={busyId === event.id} onClick={() => onResolve(event.id)}>
                  <CheckCircle2 size={12} /> Resolve
                </Button>
              ) : null}
            </div>
          ) : event.status === 'RESOLVED' ? (
            <ConditionBadge condition="NORMAL" className="shrink-0" />
          ) : null}
        </li>
      ))}
    </ul>
  );
}
