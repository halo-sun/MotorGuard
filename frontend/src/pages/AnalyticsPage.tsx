import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDownRight, ArrowUpRight, Minus, TrendingUp } from 'lucide-react';
import { api } from '../lib/api';
import { useRealtimeRefresh } from '../hooks/useRealtimeRefresh';
import { VibrationChart } from '../components/VibrationChart';
import { ErrorNote, PageHeader, Panel, PanelHeader, Select, Spinner, StatCard } from '../components/ui';
import { formatNumber } from '../lib/utils';

const RANGES = [
  { id: '5m', label: 'Last 5 minutes', ms: 5 * 60 * 1000, limit: 600 },
  { id: '15m', label: 'Last 15 minutes', ms: 15 * 60 * 1000, limit: 800 },
  { id: '1h', label: 'Last hour', ms: 60 * 60 * 1000, limit: 2000 },
  { id: '24h', label: 'Last 24 hours', ms: 24 * 60 * 60 * 1000, limit: 5000 },
] as const;

export function AnalyticsPage() {
  const [rangeId, setRangeId] = useState<string>('15m');
  const [source, setSource] = useState('');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  useRealtimeRefresh([['analytics']]);

  const range = RANGES.find((r) => r.id === rangeId);
  const { from, to } = useMemo(() => {
    if (rangeId === 'custom' && customFrom && customTo) {
      return { from: new Date(customFrom).toISOString(), to: new Date(customTo).toISOString() };
    }
    const end = new Date();
    const start = new Date(end.getTime() - (range?.ms ?? 15 * 60 * 1000));
    return { from: start.toISOString(), to: end.toISOString() };
  }, [rangeId, customFrom, customTo, range]);

  const params = { from, to, source: source || undefined };

  const historyQuery = useQuery({
    queryKey: ['analytics', 'history', rangeId, source, from, to],
    queryFn: () => api.history({ ...params, limit: range?.limit ?? 1000 }),
    refetchInterval: 5000,
  });
  const statsQuery = useQuery({
    queryKey: ['analytics', 'stats', rangeId, source, from, to],
    queryFn: () => api.stats(params),
    refetchInterval: 5000,
  });

  const readings = historyQuery.data?.items ?? [];
  const stats = statsQuery.data;

  const trend = useMemo(() => {
    if (readings.length < 4) return { label: 'Insufficient data', dir: 'flat' as const };
    const half = Math.floor(readings.length / 2);
    const first = readings.slice(0, half).reduce((a, r) => a + r.vibrationValue, 0) / half;
    const second = readings.slice(half).reduce((a, r) => a + r.vibrationValue, 0) / (readings.length - half);
    const delta = second - first;
    const threshold = Math.max(1, first * 0.02);
    if (delta > threshold) return { label: `Rising (+${formatNumber(delta, 1)})`, dir: 'up' as const };
    if (delta < -threshold) return { label: `Falling (${formatNumber(delta, 1)})`, dir: 'down' as const };
    return { label: 'Stable', dir: 'flat' as const };
  }, [readings]);

  const warning = readings[0]?.warningThreshold ?? 1800;
  const fault = readings[0]?.faultThreshold ?? 2800;

  return (
    <div className="space-y-4">
      <PageHeader title="Vibration analytics" description="Historical vibration behaviour in relative units with threshold context." />

      <div className="flex flex-wrap items-end gap-2">
        <label className="block">
          <span className="label mb-1 block">Time range</span>
          <Select value={rangeId} onChange={(e) => setRangeId(e.target.value)} className="w-52">
            {RANGES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            <option value="custom">Custom range</option>
          </Select>
        </label>
        <label className="block">
          <span className="label mb-1 block">Telemetry source</span>
          <Select value={source} onChange={(e) => setSource(e.target.value)} className="w-40">
            <option value="">All sources</option>
            <option value="HARDWARE">Hardware</option>
            <option value="SIMULATED">Simulated</option>
          </Select>
        </label>
        {rangeId === 'custom' ? (
          <>
            <label className="block">
              <span className="label mb-1 block">From</span>
              <input type="datetime-local" className="field w-52" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
            </label>
            <label className="block">
              <span className="label mb-1 block">To</span>
              <input type="datetime-local" className="field w-52" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
            </label>
          </>
        ) : null}
        <span className="ml-auto inline-flex items-center gap-1.5 text-2xs text-muted">
          {historyQuery.isFetching ? <Spinner className="h-3 w-3" /> : null}
          {readings.length} samples
        </span>
      </div>

      {historyQuery.error || statsQuery.error ? (
        <ErrorNote message="Unable to load analytics data." onRetry={() => { historyQuery.refetch(); statsQuery.refetch(); }} />
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Average vibration" value={formatNumber(stats?.average ?? null, 1)} hint="mean over range" tone="accent" />
        <StatCard label="Minimum" value={formatNumber(stats?.min ?? null, 1)} hint="lowest sample" />
        <StatCard label="Maximum / peak" value={formatNumber(stats?.peak ?? stats?.max ?? null, 1)} hint="highest sample" tone={(stats?.peak ?? 0) >= fault ? 'critical' : (stats?.peak ?? 0) >= warning ? 'warning' : 'neutral'} />
        <StatCard
          label="Trend"
          value={
            <span className="inline-flex items-center gap-1.5 text-base">
              {trend.dir === 'up' ? <ArrowUpRight size={16} className="text-warning" /> : trend.dir === 'down' ? <ArrowDownRight size={16} className="text-normal" /> : <Minus size={16} className="text-muted" />}
              {trend.label}
            </span>
          }
          hint="second half vs first half of range"
          icon={<TrendingUp size={15} />}
        />
      </div>

      <Panel>
        <PanelHeader
          title="Vibration history"
          subtitle={`${formatNumber(stats?.warningCount ?? 0)} warning samples · ${formatNumber(stats?.criticalCount ?? 0)} critical samples`}
        />
        <div className="px-2 pb-2 pt-3">
          <VibrationChart readings={readings} warning={warning} fault={fault} height={340} />
        </div>
      </Panel>

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Samples in range" value={formatNumber(stats?.count ?? readings.length)} />
        <StatCard label="Warning samples" value={formatNumber(stats?.warningCount ?? 0)} tone="warning" />
        <StatCard label="Critical samples" value={formatNumber(stats?.criticalCount ?? 0)} tone="critical" />
      </div>

      <p className="text-2xs leading-relaxed text-muted">
        Vibration values are ADC-derived relative units. They are not mm/s, mm/s² or g until the analog
        conditioning stage has been calibrated against a reference accelerometer.
      </p>
    </div>
  );
}
