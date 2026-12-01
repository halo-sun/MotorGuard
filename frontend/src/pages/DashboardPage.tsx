import { useQuery } from '@tanstack/react-query';
import { Activity, AlertOctagon, AlertTriangle, Bell, Cpu, Database, Gauge, Radio, Signal } from 'lucide-react';
import { api } from '../lib/api';
import { useRealtimeRefresh } from '../hooks/useRealtimeRefresh';
import { VibrationChart } from '../components/VibrationChart';
import { ConditionBadge, SourceBadge } from '../components/ConditionBadge';
import { EventList } from '../components/EventList';
import { SimulationPanel } from '../components/SimulationPanel';
import { EmptyState, ErrorNote, PageHeader, Panel, PanelHeader, Spinner, StatCard } from '../components/ui';
import { cn, conditionClasses, conditionDot, conditionTone, formatDateTime, formatNumber, relativeTime, statusClasses } from '../lib/utils';


export function DashboardPage() {
  useRealtimeRefresh([['dashboard'], ['readings'], ['history'], ['events'], ['simulation']]);

  const summaryQuery = useQuery({ queryKey: ['dashboard'], queryFn: api.dashboard, refetchInterval: 5000 });
  const summary = summaryQuery.data;

  const readingsQuery = useQuery({
    queryKey: ['readings', 'dashboard', summary?.device.id, summary?.source],
    queryFn: () =>
      api.readings({
        from: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
        limit: 200,
        deviceId: summary?.device.id,
        source: summary?.source,
      }),
    enabled: Boolean(summary?.device.id),
    refetchInterval: 5000,
  });

  const thresholds = summary?.thresholds ?? { warning: 1800, fault: 2800, recovery: 1700 };
  const readings = readingsQuery.data ?? [];

  if (summaryQuery.isLoading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  if (summaryQuery.error || !summary) {
    return (
      <ErrorNote
        message={summaryQuery.error instanceof Error ? summaryQuery.error.message : 'Dashboard data is unavailable.'}
        onRetry={() => summaryQuery.refetch()}
      />
    );
  }

  // Connectivity is derived server-side from the newest reading, so a stale device
  // can never keep showing a live-looking condition.
  const condition = summary.device.status === 'OFFLINE' ? 'OFFLINE' : summary.condition;
  const tone = conditionTone(condition);
  const latest = summary.latestReading;
  const stale = summary.dataFreshnessSeconds > summary.offlineTimeoutSeconds;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Operations dashboard"
        description="Live motor condition, vibration intensity and alerting state."
        actions={
          <div className="flex items-center gap-2">
            {summary.source === 'SIMULATED' ? (
              <span className="inline-flex items-center gap-1.5 rounded border border-accent/50 bg-accent/10 px-2 py-1 text-2xs font-semibold uppercase tracking-wide text-accent">
                <Radio size={12} /> Simulation data
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded border border-normal/50 bg-normal/10 px-2 py-1 text-2xs font-semibold uppercase tracking-wide text-normal">
                <Radio size={12} /> Real-time data
              </span>
            )}
            <span className="text-2xs text-muted">updated {relativeTime(summary.generatedAt)}</span>
          </div>
        }
      />

      {summary.source === 'SIMULATED' ? (
        <div className="rounded border border-accent/40 bg-accent/5 px-3 py-2 text-2xs text-accent">
          Simulation mode — every reading, chart and event on this page comes from the simulated bench, never from the ESP32. Switch to real-time data in System settings.
        </div>
      ) : (
        <div className="rounded border border-normal/40 bg-normal/5 px-3 py-2 text-2xs text-normal">
          Real-time mode — this page shows telemetry reported by the physical ESP32 only.
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Motor condition"
          value={<span className="inline-flex items-center gap-2"><span className={cn('h-2.5 w-2.5 rounded-full', conditionDot[tone])} />{tone}</span>}
          tone={tone === 'NORMAL' ? 'normal' : tone === 'WARNING' ? 'warning' : tone === 'CRITICAL' ? 'critical' : 'neutral'}
          hint={latest ? `Motor ${latest.motorStatus.toLowerCase()} · ${formatDateTime(latest.timestamp)}` : 'No telemetry received yet'}
          icon={<Gauge size={15} />}
        />
        <StatCard
          label="Vibration intensity"
          value={latest ? `${formatNumber(latest.vibrationValue, 1)}` : '—'}
          hint="relative units (ADC-derived)"
          tone="accent"
          icon={<Activity size={15} />}
        />
        <StatCard
          label="Warning / fault threshold"
          value={<span className="text-sm"><span className="text-warning">{formatNumber(thresholds.warning)}</span><span className="text-muted"> / </span><span className="text-critical">{formatNumber(thresholds.fault)}</span></span>}
          hint={`Recovery at ${formatNumber(thresholds.recovery)}`}
          icon={<Signal size={15} />}
        />
        <StatCard
          label="ESP32 connectivity"
          value={summary.device.status}
          tone={summary.device.status === 'ONLINE' ? 'normal' : 'neutral'}
          hint={
            !summary.device.lastSeen
              ? 'No telemetry received yet'
              : stale
                ? `No valid data for ${summary.dataFreshnessSeconds}s`
                : `last seen ${relativeTime(summary.device.lastSeen)}`
          }
          icon={<Cpu size={15} />}
        />
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <Panel className="lg:col-span-2">
          <PanelHeader
            title="Live vibration trend"
            subtitle="Last 15 minutes · warning and fault thresholds overlaid"
            actions={
              <div className="flex items-center gap-2 text-2xs text-muted">
                <span className="inline-flex items-center gap-1"><span className="h-0.5 w-4 bg-accent" /> vibration</span>
                <span className="inline-flex items-center gap-1"><span className="h-0.5 w-4 bg-warning" /> warning</span>
                <span className="inline-flex items-center gap-1"><span className="h-0.5 w-4 bg-critical" /> fault</span>
                {readingsQuery.isFetching ? <Spinner className="h-3 w-3" /> : null}
              </div>
            }
          />
          <div className="px-2 pb-2 pt-3">
            <VibrationChart
              readings={readings}
              warning={thresholds.warning}
              fault={thresholds.fault}
              recovery={thresholds.recovery}
              live
            />
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="Motor condition panel" subtitle="Fault state takes priority over warning." />
          <div className="space-y-4 px-4 py-4">
            <div className={cn('rounded border px-3 py-4 text-center', conditionClasses[tone])}>
              <div className="text-2xs uppercase tracking-widest opacity-80">Current state</div>
              <div className="mt-1 text-xl font-semibold tracking-tight">{tone}</div>
              <div className="mt-1 font-mono text-2xs opacity-80">
                {latest ? `${formatNumber(latest.vibrationValue, 1)} rel. units` : 'awaiting telemetry'}
              </div>
            </div>
            <dl className="space-y-2 text-xs">
              <Row label="Device" value={summary.device.deviceIdentifier} mono />
              <Row label="Motor" value={summary.device.motorName || '—'} />
              <Row label="Source" value={<SourceBadge source={summary.device.source} />} />
              <Row label="Last telemetry" value={latest ? `${relativeTime(latest.timestamp)}` : 'never'} />
              <Row label="Firmware" value={summary.device.firmwareVersion || '—'} mono />
              <Row label="Wi-Fi RSSI" value={summary.device.wifiRssi !== null ? `${summary.device.wifiRssi} dBm` : '—'} mono />
            </dl>
            {stale ? (
              <div className="rounded border border-warning/40 bg-warning/10 px-2.5 py-2 text-2xs text-warning">
                Telemetry is older than the {summary.offlineTimeoutSeconds}s offline timeout. Active faults are retained until recovery is detected.
              </div>
            ) : null}
          </div>
        </Panel>
      </div>

      {summary.dataMode === 'SIMULATION' ? <SimulationPanel /> : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Total readings" value={formatNumber(summary.counters.readings)} hint="persisted samples" icon={<Database size={15} />} />
        <StatCard label="Active warnings" value={formatNumber(summary.counters.warningEvents)} tone={summary.counters.warningEvents ? 'warning' : 'neutral'} hint="warning events" icon={<AlertTriangle size={15} />} />
        <StatCard label="Active critical faults" value={formatNumber(summary.counters.criticalEvents)} tone={summary.counters.criticalEvents ? 'critical' : 'neutral'} hint="critical events" icon={<AlertOctagon size={15} />} />
        <StatCard
          label="Telegram alerts"
          value={summary.telegram.enabled ? 'Enabled' : summary.telegram.configured ? 'Configured, disabled' : 'Not configured'}
          tone={summary.telegram.enabled ? 'normal' : 'neutral'}
          hint={`${summary.counters.telegramSent} sent · ${summary.counters.telegramFailed} failed`}
          icon={<Bell size={15} />}
        />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel>
          <PanelHeader title="Recent motor events" subtitle="Newest transitions across all devices" />
          <EventList events={summary.recentEvents} compact />
        </Panel>

        <Panel>
          <PanelHeader title="Recent Telegram alerts" subtitle="Delivery history is stored even when disabled" />
          {summary.recentTelegramLogs.length === 0 ? (
            <EmptyState title="No notifications yet" description="Alerts appear here after warning, critical, recovery or offline transitions." />
          ) : (
            <ul className="divide-y divide-line">
              {summary.recentTelegramLogs.map((log) => (
                <li key={log.id} className="flex items-start justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={cn('rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide', statusClasses(log.deliveryStatus))}>
                        {log.deliveryStatus}
                      </span>
                      <span className="text-2xs text-muted">{log.notificationType}</span>
                      <SourceBadge source={log.source} />
                    </div>
                    <div className="mt-1 truncate text-2xs text-muted">
                      {log.message.split('\n')[0]}
                    </div>
                  </div>
                  <span className="shrink-0 text-2xs text-muted">{relativeTime(log.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-line/60 pb-1.5 last:border-0">
      <dt className="text-muted">{label}</dt>
      <dd className={cn('truncate text-ink/90', mono && 'font-mono text-2xs')}>{value}</dd>
    </div>
  );
}
