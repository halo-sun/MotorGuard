import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, RefreshCw, Send, ShieldCheck, TriangleAlert } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useRealtimeRefresh } from '../hooks/useRealtimeRefresh';
import { Badge, Button, EmptyState, ErrorNote, PageHeader, Panel, PanelHeader, Select, Spinner, StatCard } from '../components/ui';
import { SourceBadge } from '../components/ConditionBadge';
import { cn, formatDateTime, relativeTime, statusClasses } from '../lib/utils';

export function TelegramPage() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [page, setPage] = useState(0);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  useRealtimeRefresh([['telegram']]);

  const statusQuery = useQuery({ queryKey: ['telegram', 'status'], queryFn: api.telegramStatus, refetchInterval: 10000 });
  const logsQuery = useQuery({
    queryKey: ['telegram', 'logs', statusFilter, typeFilter, page],
    queryFn: () => api.telegramLogs({ status: statusFilter || undefined, type: typeFilter || undefined, limit: 25, offset: page * 25 }),
    refetchInterval: 10000,
  });

  const status = statusQuery.data;
  const logs = logsQuery.data;

  const test = useMutation({
    mutationFn: api.telegramTest,
    onSuccess: (res) => {
      setMessage({ ok: res.ok, text: res.ok ? 'Test notification delivered.' : `Test notification could not be delivered (${res.log.deliveryStatus}).` });
      queryClient.invalidateQueries({ queryKey: ['telegram'] });
    },
    onError: (err) => setMessage({ ok: false, text: err instanceof ApiError ? err.message : 'Test failed.' }),
  });

  const verify = useMutation({
    mutationFn: api.telegramVerify,
    onSuccess: (res) => setMessage({
      ok: res.ok,
      text: res.ok ? `Bot verified: ${res.botName ?? ''} ${res.botUsername ? '(@' + res.botUsername + ')' : ''}`.trim() : `Verification failed: ${res.error ?? 'unknown error'}`,
    }),
    onError: (err) => setMessage({ ok: false, text: err instanceof ApiError ? err.message : 'Verification failed.' }),
  });

  const retry = useMutation({
    mutationFn: api.telegramRetry,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['telegram'] });
    },
    onError: (err) => setMessage({ ok: false, text: err instanceof ApiError ? err.message : 'Retry failed.' }),
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Telegram alert center"
        description="Bot configuration, delivery status and notification history."
        actions={
          <div className="flex gap-1.5">
            <Button size="sm" variant="secondary" onClick={() => verify.mutate()} disabled={verify.isPending}>
              <ShieldCheck size={13} /> Verify bot
            </Button>
            <Button size="sm" variant="primary" onClick={() => test.mutate()} disabled={test.isPending || !status?.configured}>
              <Send size={13} /> Send test
            </Button>
          </div>
        }
      />

      {message ? (
        <div className={cn('rounded border px-3 py-2 text-xs', message.ok ? 'border-normal/40 bg-normal/10 text-normal' : 'border-warning/40 bg-warning/10 text-warning')}>
          {message.text}
        </div>
      ) : null}

      {!status?.configured ? (
        <div className="rounded border border-line bg-panelAlt px-3 py-2 text-2xs leading-relaxed text-muted">
          Telegram is not configured. Set <span className="font-mono text-ink">TELEGRAM_BOT_TOKEN</span> and{' '}
          <span className="font-mono text-ink">TELEGRAM_CHAT_ID</span> in Vercel → Project → Settings →
          Environment Variables, redeploy, then enable alerts in System Settings. The token stays on the server and is
          never returned to the browser.
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Bot status"
          value={status?.configured ? (status.enabled ? 'Enabled' : 'Configured') : 'Not configured'}
          tone={status?.configured ? (status.enabled ? 'normal' : 'warning') : 'neutral'}
          hint={status ? `chat ${status.chatIdMasked}` : undefined}
          icon={<BellRing size={15} />}
        />
        <StatCard label="Sent" value={status?.counts.sent ?? 0} tone="normal" hint={status?.lastSuccessAt ? relativeTime(status.lastSuccessAt) : 'no deliveries yet'} />
        <StatCard label="Failed" value={status?.counts.failed ?? 0} tone={status && status.counts.failed > 0 ? 'critical' : 'neutral'} hint={status?.lastFailureAt ? relativeTime(status.lastFailureAt) : 'none'} />
        <StatCard label="Skipped / pending" value={`${status?.counts.skipped ?? 0} / ${status?.counts.pending ?? 0}`} hint={`cooldown ${status?.cooldownSeconds ?? 0}s`} />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Panel>
          <PanelHeader title="Notification policy" subtitle="Only state transitions trigger alerts" />
          <dl className="divide-y divide-line text-xs">
            {[
              ['Recovery notifications', status?.notify.recovery],
              ['Device offline notifications', status?.notify.offline],
              ['Simulated data notifications', status?.notify.simulated],
            ].map(([label, enabled]) => (
              <div key={String(label)} className="flex items-center justify-between px-4 py-2">
                <dt className="text-muted">{label}</dt>
                <dd>
                  <Badge className={enabled ? 'border-normal/40 bg-normal/10 text-normal' : 'border-line bg-panelAlt text-muted'}>
                    {enabled ? 'on' : 'off'}
                  </Badge>
                </dd>
              </div>
            ))}
          </dl>
        </Panel>
        <Panel>
          <PanelHeader title="Last 7 days" subtitle="Hardware-generated notifications" />
          <div className="grid grid-cols-5 divide-x divide-line text-center">
            {[
              ['Warning', status?.last7Days.warning ?? 0],
              ['Critical', status?.last7Days.critical ?? 0],
              ['Recovery', status?.last7Days.recovery ?? 0],
              ['Offline', status?.last7Days.offline ?? 0],
              ['Test', status?.last7Days.test ?? 0],
            ].map(([label, value]) => (
              <div key={String(label)} className="px-2 py-3">
                <div className="font-mono text-sm">{value}</div>
                <div className="mt-0.5 text-[10px] uppercase tracking-wider text-muted">{label}</div>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      {status?.lastFailureReason ? (
        <div className="flex items-start gap-2 rounded border border-critical/40 bg-critical/10 px-3 py-2 text-2xs text-critical">
          <TriangleAlert size={13} className="mt-0.5 shrink-0" />
          <span>Last failure: {status.lastFailureReason}</span>
        </div>
      ) : null}

      <Panel>
        <PanelHeader
          title="Notification history"
          subtitle="Delivery logs include skipped notifications and their reason"
          actions={
            <div className="flex items-center gap-1.5">
              <Select value={typeFilter} onChange={(e) => { setTypeFilter(e.target.value); setPage(0); }} className="w-32 py-1 text-2xs">
                <option value="">All types</option>
                <option value="WARNING">Warning</option>
                <option value="CRITICAL">Critical</option>
                <option value="RECOVERY">Recovery</option>
                <option value="DEVICE_OFFLINE">Offline</option>
                <option value="TEST">Test</option>
              </Select>
              <Select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(0); }} className="w-32 py-1 text-2xs">
                <option value="">All statuses</option>
                <option value="SENT">Sent</option>
                <option value="FAILED">Failed</option>
                <option value="SKIPPED">Skipped</option>
                <option value="PENDING">Pending</option>
              </Select>
              {logsQuery.isFetching ? <Spinner className="h-3 w-3" /> : null}
            </div>
          }
        />
        {logsQuery.error ? <ErrorNote message="Unable to load notification logs." onRetry={() => logsQuery.refetch()} /> : null}
        {logs?.items.length === 0 ? (
          <EmptyState title="No notification logs" description="Alerts triggered by motor events will appear here with their delivery outcome." />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] border-collapse">
                <thead className="border-b border-line bg-panelAlt/60">
                  <tr>
                    <th className="th">Created</th>
                    <th className="th">Type</th>
                    <th className="th">Status</th>
                    <th className="th">Device</th>
                    <th className="th">Recipient</th>
                    <th className="th">Detail</th>
                    <th className="th" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {logs?.items.map((log) => (
                    <tr key={log.id} className="hover:bg-panelAlt/50">
                      <td className="td whitespace-nowrap">
                        <div>{formatDateTime(log.createdAt)}</div>
                        <div className="text-2xs text-muted">{log.sentAt ? `sent ${relativeTime(log.sentAt)}` : `attempts ${log.attempts}`}</div>
                      </td>
                      <td className="td">
                        <div className="flex items-center gap-1.5">
                          <span className="text-2xs font-semibold uppercase tracking-wide">{log.notificationType}</span>
                          <SourceBadge source={log.source} />
                        </div>
                      </td>
                      <td className="td">
                        <span className={cn('rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide', statusClasses(log.deliveryStatus))}>
                          {log.deliveryStatus}
                        </span>
                      </td>
                      <td className="td font-mono text-2xs">{log.deviceIdentifier || '—'}</td>
                      <td className="td font-mono text-2xs">{log.recipient}</td>
                      <td className="td max-w-[280px]">
                        <div className="truncate text-2xs text-muted">{log.errorMessage ? log.errorMessage : log.message.split('\n')[0]}</div>
                      </td>
                      <td className="td text-right">
                        {log.deliveryStatus === 'FAILED' ? (
                          <Button size="sm" variant="ghost" onClick={() => retry.mutate(log.id)} disabled={retry.isPending}>
                            <RefreshCw size={12} /> Retry
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between border-t border-line px-3 py-2 text-2xs text-muted">
              <span>{logs?.total ?? 0} logs</span>
              <div className="flex gap-1.5">
                <Button size="sm" variant="ghost" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>Previous</Button>
                <Button size="sm" variant="ghost" disabled={(logs?.items.length ?? 0) < 25} onClick={() => setPage((p) => p + 1)}>Next</Button>
              </div>
            </div>
          </>
        )}
      </Panel>
    </div>
  );
}
