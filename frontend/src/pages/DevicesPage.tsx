import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, KeyRound, Pencil, Plus, Radio, Stethoscope, Trash2, Zap } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useRealtimeRefresh } from '../hooks/useRealtimeRefresh';
import { ConditionBadge, SourceBadge } from '../components/ConditionBadge';
import { Button, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Panel, PanelHeader, Spinner } from '../components/ui';
import { cn, formatDateTime, formatNumber, relativeTime } from '../lib/utils';
import type { Device } from '../types';

interface Diagnostics {
  connected: boolean;
  lastSeenAgeSeconds: number;
  offlineTimeoutSeconds: number;
  readingsLast24h: number;
  eventsLast24h: number;
  activeEvents: number;
  lastReading: { rawAdc: number | null; vibrationValue: number; condition: string; timestamp: string } | null;
  checks: Array<{ name: string; status: 'ok' | 'warn' | 'error'; detail: string }>;
}

export function DevicesPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [editDevice, setEditDevice] = useState<Device | null>(null);
  const [deleteDevice, setDeleteDevice] = useState<Device | null>(null);
  const [testDevice, setTestDevice] = useState<Device | null>(null);
  const [diagDevice, setDiagDevice] = useState<Device | null>(null);
  const [testValue, setTestValue] = useState('');
  const [form, setForm] = useState({ deviceName: '', deviceIdentifier: '', motorName: 'Main Test Motor', firmwareVersion: '1.0.0' });
  const [editForm, setEditForm] = useState({ deviceName: '', motorName: '', firmwareVersion: '' });

  useRealtimeRefresh([['devices']]);

  const devicesQuery = useQuery({ queryKey: ['devices'], queryFn: api.devices, refetchInterval: 10000 });
  const diagnosticsQuery = useQuery({
    queryKey: ['devices', 'diagnostics', diagDevice?.id],
    queryFn: () => api.diagnostics(diagDevice!.id) as unknown as Promise<Diagnostics>,
    enabled: Boolean(diagDevice),
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['devices'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const onError = (err: unknown, fallback: string) => setError(err instanceof ApiError ? err.message : fallback);

  const create = useMutation({
    mutationFn: api.createDevice,
    onSuccess: (res) => {
      setCreateOpen(false);
      setSecret(res.deviceSecret ?? null);
      setForm({ deviceName: '', deviceIdentifier: '', motorName: 'Main Test Motor', firmwareVersion: '1.0.0' });
      setError(null);
      refresh();
    },
    onError: (err) => onError(err, 'Failed to create device.'),
  });

  const update = useMutation({
    mutationFn: () => api.updateDevice(editDevice!.id, editForm),
    onSuccess: () => { setEditDevice(null); setError(null); refresh(); },
    onError: (err) => onError(err, 'Failed to update device.'),
  });

  const rotate = useMutation({
    mutationFn: (id: string) => api.rotateSecret(id),
    onSuccess: (res) => { setSecret((res as { deviceSecret?: string }).deviceSecret ?? null); setError(null); refresh(); },
    onError: (err) => onError(err, 'Failed to rotate secret.'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.deleteDevice(id),
    onSuccess: () => { setDeleteDevice(null); setError(null); refresh(); },
    onError: (err) => onError(err, 'Failed to delete device.'),
  });

  const test = useMutation({
    mutationFn: () => api.testTelemetry(testDevice!.id, testValue.trim() ? { vibrationValue: Number(testValue) } : {}),
    onSuccess: () => { setTestDevice(null); setTestValue(''); setError(null); refresh(); },
    onError: (err) => onError(err, 'Test telemetry failed.'),
  });

  const isAdmin = user?.role === 'ADMIN';
  const devices = devicesQuery.data?.items ?? [];

  return (
    <div className="space-y-4">
      <PageHeader
        title="ESP32 device management"
        description="Registration, credentials, connectivity diagnostics and threshold context."
        actions={
          <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)} disabled={!isAdmin}>
            <Plus size={13} /> Register device
          </Button>
        }
      />

      {error ? <ErrorNote message={error} /> : null}
      {!isAdmin ? (
        <div className="rounded border border-line bg-panelAlt px-3 py-2 text-2xs text-muted">
          Operators can inspect devices and inject test telemetry. Registration, secret rotation and removal require an administrator.
        </div>
      ) : null}

      {devicesQuery.error ? <ErrorNote message="Unable to load devices." onRetry={() => devicesQuery.refetch()} /> : null}

      <Panel>
        <PanelHeader title="Registered devices" subtitle="A device is ONLINE only while telemetry or heartbeats arrive within the offline timeout." />
        {devicesQuery.isLoading ? (
          <div className="flex justify-center py-10"><Spinner /></div>
        ) : devices.length === 0 ? (
          <EmptyState title="No devices registered" description="Register an ESP32 to receive hardware telemetry, or use the simulated bench device." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse">
              <thead className="border-b border-line bg-panelAlt/60">
                <tr>
                  <th className="th">Device</th>
                  <th className="th">Identifier</th>
                  <th className="th">Status</th>
                  <th className="th">Source</th>
                  <th className="th">Last seen</th>
                  <th className="th">Firmware</th>
                  <th className="th">Wi-Fi</th>
                  <th className="th text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {devices.map((device) => (
                  <tr key={device.id} className="hover:bg-panelAlt/50">
                    <td className="td">
                      <div className="text-xs font-medium">{device.deviceName}</div>
                      <div className="text-2xs text-muted">{device.motorName}</div>
                    </td>
                    <td className="td font-mono text-2xs">{device.deviceIdentifier}</td>
                    <td className="td">
                      <span className={cn('inline-flex items-center gap-1.5 text-2xs font-semibold uppercase', device.status === 'ONLINE' ? 'text-normal' : 'text-muted')}>
                        <span className={cn('h-1.5 w-1.5 rounded-full', device.status === 'ONLINE' ? 'bg-normal' : 'bg-muted')} />
                        {device.status}
                      </span>
                    </td>
                    <td className="td"><SourceBadge source={device.source} /></td>
                    <td className="td text-2xs">
                      {device.lastSeen ? <>{formatDateTime(device.lastSeen)}<div className="text-muted">{relativeTime(device.lastSeen)}</div></> : <span className="text-muted">never</span>}
                    </td>
                    <td className="td font-mono text-2xs">{device.firmwareVersion || '—'}</td>
                    <td className="td font-mono text-2xs">{device.wifiRssi !== null ? `${device.wifiRssi} dBm` : '—'}</td>
                    <td className="td">
                      <div className="flex flex-wrap justify-end gap-1">
                        <Button size="sm" variant="ghost" title="Inject test telemetry" onClick={() => { setTestDevice(device); setTestValue(''); }}>
                          <Zap size={12} />
                        </Button>
                        <Button size="sm" variant="ghost" title="Diagnostics" onClick={() => setDiagDevice(device)}>
                          <Stethoscope size={12} />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          title="Edit device"
                          onClick={() => {
                            setEditDevice(device);
                            setEditForm({ deviceName: device.deviceName, motorName: device.motorName, firmwareVersion: device.firmwareVersion });
                          }}
                        >
                          <Pencil size={12} />
                        </Button>
                        <Button size="sm" variant="ghost" title="Rotate secret" disabled={!isAdmin} onClick={() => rotate.mutate(device.id)}>
                          <KeyRound size={12} />
                        </Button>
                        <Button size="sm" variant="ghost" title="Remove device" disabled={!isAdmin} onClick={() => setDeleteDevice(device)}>
                          <Trash2 size={12} />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className="grid gap-3 sm:grid-cols-3">
        <Panel className="px-4 py-3">
          <div className="label">Telemetry endpoint</div>
          <div className="mt-1 break-all font-mono text-2xs text-ink">POST /api/devices/&lt;deviceId&gt;/telemetry</div>
          <div className="mt-1 text-2xs text-muted">Header: <span className="font-mono">X-Device-Secret</span></div>
        </Panel>
        <Panel className="px-4 py-3">
          <div className="label">Heartbeat endpoint</div>
          <div className="mt-1 break-all font-mono text-2xs text-ink">POST /api/devices/&lt;deviceId&gt;/heartbeat</div>
          <div className="mt-1 text-2xs text-muted">Keeps the device ONLINE without a reading</div>
        </Panel>
        <Panel className="px-4 py-3">
          <div className="label">Comparator inputs</div>
          <div className="mt-1 text-2xs leading-relaxed text-muted">
            LM393 outputs are open-collector. Use pull-ups and a level shifter — never wire 5&nbsp;V directly to ESP32 GPIOs.
          </div>
        </Panel>
      </div>

      <Modal
        open={createOpen}
        title="Register ESP32 device"
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button variant="primary" disabled={create.isPending || !form.deviceName || !form.deviceIdentifier} onClick={() => create.mutate(form)}>
              {create.isPending ? 'Creating…' : 'Create device'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Device name" hint="Human-readable label, e.g. Bench Motor A">
            <Input value={form.deviceName} onChange={(e) => setForm({ ...form, deviceName: e.target.value })} />
          </Field>
          <Field label="Device identifier" hint="Must match ^[A-Za-z0-9._-]{3,64}$ — used in the telemetry path">
            <Input value={form.deviceIdentifier} onChange={(e) => setForm({ ...form, deviceIdentifier: e.target.value })} placeholder="MOTORGUARD-ESP32-002" />
          </Field>
          <Field label="Motor name">
            <Input value={form.motorName} onChange={(e) => setForm({ ...form, motorName: e.target.value })} />
          </Field>
          <Field label="Firmware version">
            <Input value={form.firmwareVersion} onChange={(e) => setForm({ ...form, firmwareVersion: e.target.value })} />
          </Field>
        </div>
      </Modal>

      <Modal
        open={Boolean(secret)}
        title="Device secret — copy it now"
        onClose={() => setSecret(null)}
        footer={<Button variant="primary" onClick={() => setSecret(null)}>I stored the secret</Button>}
      >
        <p className="mb-2 text-xs text-muted">
          This secret is shown once and cannot be retrieved later. Put it in the ESP32 <span className="font-mono">secrets.h</span> and send it as the <span className="font-mono">X-Device-Secret</span> header.
        </p>
        <div className="flex items-center gap-2 rounded border border-line bg-panelAlt px-3 py-2">
          <code className="min-w-0 flex-1 break-all font-mono text-xs text-accent">{secret}</code>
          <Button size="sm" variant="ghost" onClick={() => { if (secret) navigator.clipboard.writeText(secret); }}>
            <Copy size={12} /> Copy
          </Button>
        </div>
      </Modal>

      <Modal
        open={Boolean(editDevice)}
        title={`Edit ${editDevice?.deviceIdentifier ?? ''}`}
        onClose={() => setEditDevice(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditDevice(null)}>Cancel</Button>
            <Button variant="primary" disabled={update.isPending} onClick={() => update.mutate()}>Save changes</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Device name">
            <Input value={editForm.deviceName} onChange={(e) => setEditForm({ ...editForm, deviceName: e.target.value })} />
          </Field>
          <Field label="Motor name">
            <Input value={editForm.motorName} onChange={(e) => setEditForm({ ...editForm, motorName: e.target.value })} />
          </Field>
          <Field label="Firmware version">
            <Input value={editForm.firmwareVersion} onChange={(e) => setEditForm({ ...editForm, firmwareVersion: e.target.value })} />
          </Field>
        </div>
      </Modal>

      <Modal
        open={Boolean(testDevice)}
        title="Inject test telemetry"
        onClose={() => setTestDevice(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setTestDevice(null)}>Cancel</Button>
            <Button variant="primary" disabled={test.isPending} onClick={() => test.mutate()}>
              <Radio size={13} /> Send reading
            </Button>
          </>
        }
      >
        <p className="mb-3 text-xs text-muted">
          Creates a real reading through the ingestion pipeline for <span className="font-mono">{testDevice?.deviceIdentifier}</span>, labelled with its configured source. Leave blank to send a slightly elevated value.
        </p>
        <Field label="Vibration value (relative units)">
          <Input type="number" min={0} value={testValue} onChange={(e) => setTestValue(e.target.value)} placeholder="e.g. 2900" />
        </Field>
      </Modal>

      <Modal
        open={Boolean(diagDevice)}
        title={`Diagnostics — ${diagDevice?.deviceIdentifier ?? ''}`}
        onClose={() => setDiagDevice(null)}
        footer={<Button variant="secondary" onClick={() => setDiagDevice(null)}>Close</Button>}
      >
        {diagnosticsQuery.isLoading ? (
          <div className="flex justify-center py-6"><Spinner /></div>
        ) : diagnosticsQuery.data ? (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <Info label="Connected" value={diagnosticsQuery.data.connected ? 'yes' : 'no'} />
              <Info label="Last contact" value={`${diagnosticsQuery.data.lastSeenAgeSeconds}s ago`} />
              <Info label="Readings 24h" value={formatNumber(diagnosticsQuery.data.readingsLast24h)} />
              <Info label="Events 24h" value={formatNumber(diagnosticsQuery.data.eventsLast24h)} />
            </div>
            {diagnosticsQuery.data.lastReading ? (
              <div className="rounded border border-line bg-panelAlt px-3 py-2">
                <div className="label">Last reading</div>
                <div className="mt-1 flex items-center gap-2 font-mono text-2xs">
                  {formatNumber(diagnosticsQuery.data.lastReading.vibrationValue, 1)}
                  <ConditionBadge condition={diagnosticsQuery.data.lastReading.condition} />
                </div>
              </div>
            ) : null}
            <ul className="divide-y divide-line rounded border border-line">
              {diagnosticsQuery.data.checks.map((check) => (
                <li key={check.name} className="flex items-start justify-between gap-3 px-3 py-2">
                  <div>
                    <div className="text-ink">{check.name}</div>
                    <div className="text-2xs text-muted">{check.detail}</div>
                  </div>
                  <span className={cn('text-2xs font-semibold uppercase', check.status === 'ok' ? 'text-normal' : 'text-warning')}>{check.status}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <ErrorNote message="Diagnostics unavailable." onRetry={() => diagnosticsQuery.refetch()} />
        )}
      </Modal>

      <Modal
        open={Boolean(deleteDevice)}
        title="Remove device"
        onClose={() => setDeleteDevice(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteDevice(null)}>Cancel</Button>
            <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate(deleteDevice!.id)}>
              Delete permanently
            </Button>
          </>
        }
      >
        <p className="text-xs leading-relaxed text-muted">
          Deleting <span className="font-mono text-ink">{deleteDevice?.deviceIdentifier}</span> removes the device and its readings and motor events. Telegram logs are retained without the device reference. This cannot be undone.
        </p>
      </Modal>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-line bg-panelAlt px-2.5 py-2">
      <div className="text-[10px] uppercase tracking-wider text-muted">{label}</div>
      <div className="mt-0.5 font-mono text-2xs text-ink">{value}</div>
    </div>
  );
}
