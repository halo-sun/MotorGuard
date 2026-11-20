import { useQuery } from '@tanstack/react-query';
import { Activity, Database, RadioTower, ServerCog, Wifi } from 'lucide-react';
import { api } from '../lib/api';
import { useRealtime } from '../contexts/RealtimeContext';
import { ErrorNote, PageHeader, Panel, PanelHeader, Spinner, StatCard } from '../components/ui';
import { cn, formatDateTime, formatNumber, relativeTime } from '../lib/utils';

function statusColor(status: string): string {
  if (status === 'ok') return 'text-normal border-normal/40 bg-normal/10';
  if (status === 'warn') return 'text-warning border-warning/40 bg-warning/10';
  return 'text-critical border-critical/40 bg-critical/10';
}

export function HealthPage() {
  const { state } = useRealtime();
  const healthQuery = useQuery({ queryKey: ['health'], queryFn: api.health, refetchInterval: 8000 });
  const detailsQuery = useQuery({ queryKey: ['health', 'details'], queryFn: api.healthDetails, refetchInterval: 15000 });

  const health = healthQuery.data;
  const details = detailsQuery.data;

  if (healthQuery.error) {
    return <ErrorNote message="Health endpoint unreachable. The backend may be down." onRetry={() => healthQuery.refetch()} />;
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="System health"
        description="Backend, database, realtime link, device connectivity and delivery diagnostics."
        actions={healthQuery.isFetching ? <Spinner className="h-3 w-3" /> : null}
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Backend"
          value={health?.status ?? '—'}
          tone={health?.status === 'ok' ? 'normal' : 'warning'}
          hint={health ? `uptime ${Math.floor(health.uptimeSeconds / 60)}m · v${health.version}` : undefined}
          icon={<ServerCog size={15} />}
        />
        <StatCard
          label="Database"
          value={health?.database.status ?? '—'}
          tone={health?.database.status === 'ok' ? 'normal' : 'critical'}
          hint={health?.database.error ?? 'SQLite · WAL mode'}
          icon={<Database size={15} />}
        />
        <StatCard
          label="Realtime link"
          value={state === 'connected' ? 'connected' : state === 'connecting' ? 'connecting' : 'disconnected'}
          tone={state === 'connected' ? 'normal' : 'warning'}
          hint={`${health?.socket.connectedClients ?? 0} dashboard client(s)`}
          icon={<Wifi size={15} />}
        />
        <StatCard
          label="ESP32 connectivity"
          value={`${health?.devices.online ?? 0}/${health?.devices.total ?? 0}`}
          tone={(health?.devices.online ?? 0) > 0 ? 'normal' : 'neutral'}
          hint={`${health?.devices.offline ?? 0} offline`}
          icon={<RadioTower size={15} />}
        />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel>
          <PanelHeader title="Service checks" subtitle="Derived from live backend probes" />
          {detailsQuery.isLoading ? (
            <div className="flex justify-center py-8"><Spinner /></div>
          ) : (
            <ul className="divide-y divide-line">
              {(details?.services ?? []).map((service) => (
                <li key={service.name} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div>
                    <div className="text-xs text-ink">{service.name}</div>
                    <div className="text-2xs text-muted">{service.detail}</div>
                  </div>
                  <span className={cn('rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase', statusColor(service.status))}>
                    {service.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel>
          <PanelHeader title="Last 24 hours" subtitle="Ingestion and delivery counters" />
          <div className="grid grid-cols-3 divide-x divide-line text-center">
            <div className="px-2 py-5">
              <div className="font-mono text-lg">{formatNumber(details?.counts.readingsLast24h ?? 0)}</div>
              <div className="mt-1 text-[10px] uppercase tracking-wider text-muted">Readings</div>
            </div>
            <div className="px-2 py-5">
              <div className="font-mono text-lg">{formatNumber(details?.counts.eventsLast24h ?? 0)}</div>
              <div className="mt-1 text-[10px] uppercase tracking-wider text-muted">Events</div>
            </div>
            <div className="px-2 py-5">
              <div className="font-mono text-lg">{formatNumber(details?.counts.failedDeliveries ?? 0)}</div>
              <div className="mt-1 text-[10px] uppercase tracking-wider text-muted">Failed alerts</div>
            </div>
          </div>
          <div className="border-t border-line px-4 py-3 text-2xs text-muted">
            <div className="flex items-center justify-between">
              <span>Telegram</span>
              <span className="font-mono">{health?.telegram.configured ? (health.telegram.enabled ? 'enabled' : 'configured') : 'not configured'}</span>
            </div>
            <div className="mt-1 flex items-center justify-between">
              <span>Simulation engine</span>
              <span className="font-mono">{health?.simulation.running ? 'running' : 'idle'}</span>
            </div>
            <div className="mt-1 flex items-center justify-between">
              <span>Server time</span>
              <span className="font-mono">{health ? formatDateTime(health.timestamp) : '—'}</span>
            </div>
          </div>
        </Panel>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel>
          <PanelHeader title="Recent server errors" subtitle="From the system log table" />
          {details?.recentErrors.length ? (
            <ul className="divide-y divide-line">
              {details.recentErrors.map((row) => (
                <li key={row.id} className="px-4 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded border border-critical/40 bg-critical/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-critical">{row.level}</span>
                    <span className="text-2xs text-muted">{relativeTime(row.created_at)}</span>
                  </div>
                  <div className="mt-1 text-2xs text-ink/90">{row.message}</div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="px-4 py-8 text-center text-2xs text-muted">
              <Activity size={16} className="mx-auto mb-2 text-muted" />
              No server errors recorded.
            </div>
          )}
        </Panel>

        <Panel>
          <PanelHeader title="Device communication issues" subtitle="Authentication failures and connectivity warnings" />
          {details?.deviceComms.length ? (
            <ul className="divide-y divide-line">
              {details.deviceComms.map((row) => (
                <li key={row.id} className="px-4 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded border border-warning/40 bg-warning/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-warning">{row.level}</span>
                    <span className="text-2xs text-muted">{relativeTime(row.created_at)}</span>
                  </div>
                  <div className="mt-1 text-2xs text-ink/90">{row.message}</div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="px-4 py-8 text-center text-2xs text-muted">
              <RadioTower size={16} className="mx-auto mb-2 text-muted" />
              No device communication issues recorded.
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
