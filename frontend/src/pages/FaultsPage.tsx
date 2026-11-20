import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertOctagon, AlertTriangle, ShieldCheck } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useRealtimeRefresh } from '../hooks/useRealtimeRefresh';
import { EventList } from '../components/EventList';
import { ErrorNote, PageHeader, Panel, PanelHeader, Spinner, StatCard } from '../components/ui';
import { cn } from '../lib/utils';

const TABS = [
  { id: 'active', label: 'Active' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'all', label: 'All events' },
] as const;

export function FaultsPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<string>('active');
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  useRealtimeRefresh([['faults']]);

  const eventsQuery = useQuery({
    queryKey: ['faults', 'events'],
    queryFn: () => api.events({ limit: 300 }),
    refetchInterval: 8000,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['faults'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    queryClient.invalidateQueries({ queryKey: ['history'] });
  };

  const acknowledge = useMutation({
    mutationFn: (id: number) => { setBusyId(id); return api.acknowledgeEvent(id); },
    onSuccess: () => { setError(null); refresh(); },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Acknowledge failed.'),
    onSettled: () => setBusyId(null),
  });

  const resolve = useMutation({
    mutationFn: (id: number) => { setBusyId(id); return api.resolveEvent(id); },
    onSuccess: () => { setError(null); refresh(); },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Resolve failed.'),
    onSettled: () => setBusyId(null),
  });

  const all = eventsQuery.data?.items ?? [];
  const activeFaults = all.filter((e) => (e.eventType === 'WARNING' || e.eventType === 'CRITICAL') && e.status !== 'RESOLVED');
  const activeCritical = activeFaults.filter((e) => e.eventType === 'CRITICAL');
  const resolved = all.filter((e) => e.status === 'RESOLVED');

  const visible = useMemo(() => {
    if (tab === 'active') return all.filter((e) => e.status !== 'RESOLVED');
    if (tab === 'resolved') return resolved;
    return all;
  }, [tab, all, resolved]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Motor fault monitoring"
        description="Threshold events, acknowledgement workflow and recovery tracking."
      />

      {error ? <ErrorNote message={error} /> : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Active faults" value={activeFaults.length} tone={activeFaults.length ? 'warning' : 'neutral'} icon={<AlertTriangle size={15} />} hint="warning + critical" />
        <StatCard label="Critical faults" value={activeCritical.length} tone={activeCritical.length ? 'critical' : 'neutral'} icon={<AlertOctagon size={15} />} hint="fault state has priority" />
        <StatCard label="Resolved events" value={resolved.length} tone="normal" icon={<ShieldCheck size={15} />} hint="recovery detected" />
      </div>

      <div className="rounded border border-line bg-panelAlt/60 px-3 py-2 text-2xs leading-relaxed text-muted">
        A device going offline does not resolve an active vibration fault. Faults are resolved only
        when telemetry falls to or below the configured recovery threshold, or when an operator
        confirms recovery.
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cn(
              'rounded border px-2.5 py-1 text-2xs font-medium transition-colors',
              tab === t.id ? 'border-accent/60 bg-accent/15 text-accent' : 'border-line bg-panelAlt text-muted hover:text-ink',
            )}
          >
            {t.label}
          </button>
        ))}
        <span className="ml-auto inline-flex items-center gap-1.5 text-2xs text-muted">
          {eventsQuery.isFetching ? <Spinner className="h-3 w-3" /> : null}
          {visible.length} events
        </span>
      </div>

      <Panel>
        <PanelHeader
          title={tab === 'active' ? 'Active and acknowledged events' : tab === 'resolved' ? 'Resolved events' : 'All motor events'}
          subtitle="Newest first · acknowledge to take ownership without closing the fault"
        />
        {eventsQuery.isLoading ? (
          <div className="flex justify-center py-10"><Spinner /></div>
        ) : (
          <EventList
            events={visible}
            busyId={busyId}
            onAcknowledge={(id) => acknowledge.mutate(id)}
            onResolve={(id) => resolve.mutate(id)}
          />
        )}
      </Panel>
    </div>
  );
}
