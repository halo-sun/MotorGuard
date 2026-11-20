import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Download, Search } from 'lucide-react';
import { api } from '../lib/api';
import { useRealtimeRefresh } from '../hooks/useRealtimeRefresh';
import { ConditionBadge, SourceBadge } from '../components/ConditionBadge';
import { Button, EmptyState, ErrorNote, Input, PageHeader, Panel, Select, Spinner } from '../components/ui';
import { downloadBlob, formatDateTime, formatNumber, relativeTime } from '../lib/utils';

const PAGE_SIZE = 25;

export function LogsPage() {
  const [range, setRange] = useState('60');
  const [source, setSource] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [condition, setCondition] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [sortDesc, setSortDesc] = useState(true);
  const [exporting, setExporting] = useState(false);

  useRealtimeRefresh([['logs']]);

  const from = useMemo(() => new Date(Date.now() - Number(range) * 60 * 1000).toISOString(), [range]);
  const to = useMemo(() => new Date().toISOString(), [range]);

  const devicesQuery = useQuery({ queryKey: ['devices'], queryFn: api.devices });
  const logsQuery = useQuery({
    queryKey: ['logs', range, source, deviceId, from, to],
    queryFn: () => api.history({ from, to, limit: 5000, source: source || undefined, deviceId: deviceId || undefined }),
    refetchInterval: 10000,
  });

  const rows = useMemo(() => {
    const items = [...(logsQuery.data?.items ?? [])];
    const filtered = items.filter((r) => {
      if (condition && r.condition !== condition) return false;
      if (search) {
        const term = search.toLowerCase();
        if (!r.deviceIdentifier.toLowerCase().includes(term) && !String(r.vibrationValue).includes(term)) return false;
      }
      return true;
    });
    filtered.sort((a, b) => (sortDesc ? new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime() : new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()));
    return filtered;
  }, [logsQuery.data, condition, search, sortDesc]);

  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = rows.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

  async function exportCsv() {
    setExporting(true);
    try {
      const blob = await api.exportCsv('telemetry', { from, to, deviceId: deviceId || undefined, source: source || undefined });
      downloadBlob(`motorguard-telemetry-${new Date().toISOString().slice(0, 10)}.csv`, blob);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Vibration logs"
        description="Persisted telemetry history with filtering, sorting and CSV export."
        actions={
          <Button variant="secondary" size="sm" onClick={exportCsv} disabled={exporting}>
            <Download size={13} /> {exporting ? 'Preparing…' : 'Export CSV'}
          </Button>
        }
      />

      <div className="flex flex-wrap items-end gap-2">
        <label className="block">
          <span className="label mb-1 block">Range</span>
          <Select value={range} onChange={(e) => { setRange(e.target.value); setPage(0); }} className="w-36">
            <option value="15">15 minutes</option>
            <option value="60">1 hour</option>
            <option value="360">6 hours</option>
            <option value="1440">24 hours</option>
            <option value="10080">7 days</option>
          </Select>
        </label>
        <label className="block">
          <span className="label mb-1 block">Device</span>
          <Select value={deviceId} onChange={(e) => { setDeviceId(e.target.value); setPage(0); }} className="w-56">
            <option value="">All devices</option>
            {(devicesQuery.data?.items ?? []).map((d) => (
              <option key={d.id} value={d.id}>{d.deviceIdentifier} ({d.source})</option>
            ))}
          </Select>
        </label>
        <label className="block">
          <span className="label mb-1 block">Source</span>
          <Select value={source} onChange={(e) => { setSource(e.target.value); setPage(0); }} className="w-36">
            <option value="">All</option>
            <option value="HARDWARE">Hardware</option>
            <option value="SIMULATED">Simulated</option>
          </Select>
        </label>
        <label className="block">
          <span className="label mb-1 block">Condition</span>
          <Select value={condition} onChange={(e) => { setCondition(e.target.value); setPage(0); }} className="w-36">
            <option value="">All</option>
            <option value="NORMAL">Normal</option>
            <option value="WARNING">Warning</option>
            <option value="CRITICAL">Critical</option>
          </Select>
        </label>
        <label className="block min-w-[180px] flex-1">
          <span className="label mb-1 block">Search</span>
          <div className="relative">
            <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <Input className="pl-8" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} placeholder="Device ID or value" />
          </div>
        </label>
        <span className="inline-flex items-center gap-1.5 pb-2 text-2xs text-muted">
          {logsQuery.isFetching ? <Spinner className="h-3 w-3" /> : null}
          {rows.length} rows
        </span>
      </div>

      {logsQuery.error ? <ErrorNote message="Unable to load telemetry history." onRetry={() => logsQuery.refetch()} /> : null}

      <Panel>
        {current.length === 0 ? (
          <EmptyState
            title="No readings match these filters"
            description="Start the simulation engine or send telemetry from an ESP32 to populate the log."
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] border-collapse">
                <thead className="border-b border-line bg-panelAlt/60">
                  <tr>
                    <th className="th">
                      <button type="button" className="inline-flex items-center gap-1 hover:text-ink" onClick={() => setSortDesc((v) => !v)}>
                        Timestamp {sortDesc ? <ArrowDown size={11} /> : <ArrowUp size={11} />}
                      </button>
                    </th>
                    <th className="th">Device</th>
                    <th className="th text-right">Raw ADC</th>
                    <th className="th text-right">Vibration</th>
                    <th className="th text-right">Warning</th>
                    <th className="th text-right">Fault</th>
                    <th className="th">Condition</th>
                    <th className="th">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {current.map((row) => (
                    <tr key={`${row.id}-${row.timestamp}-${row.deviceId}`} className="hover:bg-panelAlt/50">
                      <td className="td whitespace-nowrap">
                        <div>{formatDateTime(row.timestamp)}</div>
                        <div className="text-2xs text-muted">{relativeTime(row.timestamp)}</div>
                      </td>
                      <td className="td font-mono text-2xs">{row.deviceIdentifier || row.deviceId}</td>
                      <td className="td text-right font-mono text-2xs">{formatNumber(row.rawAdc)}</td>
                      <td className="td text-right font-mono">{formatNumber(row.vibrationValue, 1)}</td>
                      <td className="td text-right font-mono text-2xs text-muted">{formatNumber(row.warningThreshold)}</td>
                      <td className="td text-right font-mono text-2xs text-muted">{formatNumber(row.faultThreshold)}</td>
                      <td className="td"><ConditionBadge condition={row.condition} /></td>
                      <td className="td"><SourceBadge source={row.source} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2 text-2xs text-muted">
              <span>Page {page + 1} of {pageCount}</span>
              <div className="flex gap-1.5">
                <Button size="sm" variant="ghost" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>Previous</Button>
                <Button size="sm" variant="ghost" disabled={page >= pageCount - 1} onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}>Next</Button>
              </div>
            </div>
          </>
        )}
      </Panel>
    </div>
  );
}
