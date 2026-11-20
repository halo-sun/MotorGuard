import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FlaskConical, Play, RotateCcw, Square, WifiOff, Zap } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { Button, ErrorNote, Panel, PanelHeader, Spinner } from './ui';
import { SourceBadge } from './ConditionBadge';
import { cn, relativeTime } from '../lib/utils';
import { useAuth } from '../contexts/AuthContext';

const MODES = ['NORMAL', 'RAMP_UP', 'WARNING', 'CRITICAL', 'SPIKE', 'RECOVERY'] as const;

const MODE_LABEL: Record<string, string> = {
  NORMAL: 'Normal',
  RAMP_UP: 'Ramp up',
  WARNING: 'Warning',
  CRITICAL: 'Critical',
  SPIKE: 'Spike',
  RECOVERY: 'Recovery',
};

export function SimulationPanel() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const statusQuery = useQuery({ queryKey: ['simulation', 'status'], queryFn: api.simulationStatus, refetchInterval: 5000 });
  const status = statusQuery.data;

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['simulation'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    queryClient.invalidateQueries({ queryKey: ['history'] });
    queryClient.invalidateQueries({ queryKey: ['events'] });
  };

  const run = useMutation({
    mutationFn: async (action: () => Promise<unknown>) => action(),
    onSuccess: () => { setError(null); refresh(); },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Simulation action failed.'),
  });

  const isAdmin = user?.role === 'ADMIN';
  const running = Boolean(status?.running);

  return (
    <Panel>
      <PanelHeader
        title="Simulation bench"
        subtitle="Synthetic readings are labelled SIMULATED and run through the real event pipeline."
        actions={
          <span className="inline-flex items-center gap-1.5 text-2xs text-muted">
            <FlaskConical size={12} />
            {running ? 'Engine running' : 'Idle'}
            {statusQuery.isFetching ? <Spinner className="h-3 w-3" /> : null}
          </span>
        }
      />
      <div className="space-y-3 px-4 py-3">
        {error ? <ErrorNote message={error} /> : null}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={running ? 'secondary' : 'primary'}
            disabled={!isAdmin || run.isPending}
            onClick={() => run.mutate(() => api.simulationStart(status?.scenario ?? 'NORMAL'))}
          >
            <Play size={12} /> {running ? 'Restart' : 'Start simulation'}
          </Button>
          <Button size="sm" variant="danger" disabled={!isAdmin || !running || run.isPending} onClick={() => run.mutate(api.simulationStop)}>
            <Square size={12} /> Stop
          </Button>
          <Button size="sm" variant="secondary" disabled={!running || run.isPending} onClick={() => run.mutate(api.simulationDisconnect)}>
            <WifiOff size={12} /> Disconnect
          </Button>
          <Button size="sm" variant="secondary" disabled={!running || run.isPending} onClick={() => run.mutate(api.simulationReconnect)}>
            <RotateCcw size={12} /> Reconnect
          </Button>
          <Button size="sm" variant="ghost" disabled={!running || run.isPending} onClick={() => run.mutate(() => api.simulationStep())}>
            <Zap size={12} /> Inject reading
          </Button>
          <span className="ml-auto inline-flex items-center gap-2 text-2xs text-muted">
            <SourceBadge source="SIMULATED" />
            last tick {relativeTime(status?.lastTickAt ?? null)}
          </span>
        </div>

        <div>
          <div className="label mb-1.5">Scenario</div>
          <div className="flex flex-wrap gap-1.5">
            {MODES.map((mode) => {
              const active = status?.scenario === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  disabled={run.isPending}
                  onClick={() => run.mutate(() => api.simulationScenario(mode))}
                  className={cn(
                    'rounded border px-2.5 py-1 text-2xs font-medium transition-colors disabled:opacity-50',
                    active ? 'border-accent/60 bg-accent/15 text-accent' : 'border-line bg-panelAlt text-muted hover:text-ink',
                  )}
                >
                  {MODE_LABEL[mode] ?? mode}
                </button>
              );
            })}
          </div>
          {!isAdmin ? (
            <p className="mt-2 text-2xs text-muted">Starting and stopping the engine requires the ADMIN role; operators can change scenarios.</p>
          ) : null}
        </div>
      </div>
    </Panel>
  );
}
