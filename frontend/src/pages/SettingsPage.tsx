import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Info, Save } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useTheme, type ThemeMode } from '../contexts/ThemeContext';
import { Button, ErrorNote, Field, Input, PageHeader, Panel, PanelHeader, Spinner, Toggle } from '../components/ui';
import { cn } from '../lib/utils';
import type { Settings } from '../types';

const THEMES: Array<{ id: ThemeMode; label: string }> = [
  { id: 'dark', label: 'Dark (default)' },
  { id: 'light', label: 'Light' },
  { id: 'system', label: 'System' },
];

export function SettingsPage() {
  const { user } = useAuth();
  const { theme, setTheme } = useTheme();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const settingsQuery = useQuery({ queryKey: ['settings'], queryFn: api.settings });

  useEffect(() => {
    if (settingsQuery.data && !draft) setDraft(settingsQuery.data.settings);
  }, [settingsQuery.data, draft]);

  const save = useMutation({
    mutationFn: (patch: Partial<Settings>) => api.updateSettings(patch),
    onSuccess: (res) => {
      setDraft(res.settings);
      setSaved(true);
      setError(null);
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => {
      setSaved(false);
      setError(err instanceof ApiError ? [err.message, ...(err.details ?? []).map((d) => d.path + ': ' + d.message)].join(' · ') : 'Failed to save settings.');
    },
  });

  if (settingsQuery.isLoading || !draft) {
    return <div className="flex h-64 items-center justify-center"><Spinner className="h-6 w-6" /></div>;
  }

  if (settingsQuery.error) {
    return <ErrorNote message="Unable to load settings." onRetry={() => settingsQuery.refetch()} />;
  }

  const isAdmin = user?.role === 'ADMIN';
  const setNum = (key: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const n = Number(e.target.value);
    setDraft({ ...draft, [key]: Number.isFinite(n) ? n : 0 });
    setSaved(false);
  };
  const setBool = (key: keyof Settings) => (v: boolean) => { setDraft({ ...draft, [key]: v }); setSaved(false); };

  const thresholdsValid = draft.recoveryThreshold < draft.warningThreshold && draft.warningThreshold < draft.faultThreshold;

  return (
    <div className="space-y-4">
      <PageHeader
        title="System settings"
        description="Backend alert thresholds, sampling cadence, retention and notification policy."
        actions={
          <div className="flex items-center gap-2">
            {saved ? <span className="text-2xs text-normal">Saved</span> : null}
            <Button
              size="sm"
              variant="primary"
              disabled={!isAdmin || save.isPending || !thresholdsValid}
              onClick={() => save.mutate(draft)}
            >
              <Save size={13} /> {save.isPending ? 'Saving…' : 'Save settings'}
            </Button>
          </div>
        }
      />

      {error ? <ErrorNote message={error} /> : null}
      {!isAdmin ? (
        <div className="rounded border border-line bg-panelAlt px-3 py-2 text-2xs text-muted">
          Settings are read-only for the OPERATOR role. Sign in as an administrator to change configuration.
        </div>
      ) : null}

      <Panel>
        <PanelHeader
          title="Data source mode"
          subtitle="Choose whether the dashboard shows live ESP32 telemetry or the simulated bench."
        />
        <div className="flex flex-wrap gap-1.5 px-4 pt-4">
          {(['REALTIME', 'SIMULATION'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              disabled={!isAdmin}
              onClick={() => { setDraft({ ...draft, dataMode: mode }); setSaved(false); }}
              className={cn(
                'rounded border px-3 py-2 text-xs transition-colors disabled:opacity-50',
                draft.dataMode === mode
                  ? 'border-accent/60 bg-accent/15 text-accent'
                  : 'border-line bg-panelAlt text-muted hover:text-ink',
              )}
            >
              {mode === 'REALTIME' ? 'Real-time data (ESP32)' : 'Simulation data'}
            </button>
          ))}
        </div>
        <div className="mx-4 mb-4 mt-3 rounded border border-line bg-panelAlt px-3 py-2 text-2xs leading-relaxed text-muted">
          {draft.dataMode === 'SIMULATION'
            ? 'The dashboard, charts and events show the simulated bench, and every page is labelled as simulated so it cannot be mistaken for hardware data.'
            : 'The dashboard shows only telemetry reported by the physical ESP32. The simulation bench is hidden.'}
          {' Save settings to apply the switch.'}
        </div>
      </Panel>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel>
          <PanelHeader title="Vibration thresholds" subtitle="These are backend alert thresholds in relative units." />
          <div className="grid gap-3 px-4 py-4 sm:grid-cols-3">
            <Field label="Recovery" hint="Must be below warning">
              <Input type="number" min={0} value={draft.recoveryThreshold} onChange={setNum('recoveryThreshold')} disabled={!isAdmin} />
            </Field>
            <Field label="Warning" hint="Enter the warning band">
              <Input type="number" min={0} value={draft.warningThreshold} onChange={setNum('warningThreshold')} disabled={!isAdmin} />
            </Field>
            <Field label="Critical fault" hint="Highest severity">
              <Input type="number" min={0} value={draft.faultThreshold} onChange={setNum('faultThreshold')} disabled={!isAdmin} />
            </Field>
          </div>
          {!thresholdsValid ? (
            <div className="mx-4 mb-4 rounded border border-critical/40 bg-critical/10 px-3 py-2 text-2xs text-critical">
              Invalid ordering: recovery &lt; warning &lt; critical fault is required.
            </div>
          ) : null}
          <div className="mx-4 mb-4 flex items-start gap-2 rounded border border-line bg-panelAlt px-3 py-2 text-2xs leading-relaxed text-muted">
            <Info size={13} className="mt-0.5 shrink-0" />
            <span>
              These backend thresholds are independent of the physical LM393 comparator trip points, which are set with
              the RV1/RV2 potentiometers. Changing them here does not reprogram the hardware.
            </span>
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="Sampling and retention" subtitle="Applies to device cadence guidance and stored history." />
          <div className="grid gap-3 px-4 py-4 sm:grid-cols-2">
            <Field label="Telemetry interval (ms)" hint="500 – 60000">
              <Input type="number" min={500} max={60000} step={100} value={draft.telemetryIntervalMs} onChange={setNum('telemetryIntervalMs')} disabled={!isAdmin} />
            </Field>
            <Field label="Simulation interval (ms)" hint="500 – 60000">
              <Input type="number" min={500} max={60000} step={100} value={draft.simulationIntervalMs} onChange={setNum('simulationIntervalMs')} disabled={!isAdmin} />
            </Field>
            <Field label="Offline timeout (s)" hint="15 – 3600">
              <Input type="number" min={15} max={3600} value={draft.offlineTimeoutSeconds} onChange={setNum('offlineTimeoutSeconds')} disabled={!isAdmin} />
            </Field>
            <Field label="Retention (days)" hint="1 – 365">
              <Input type="number" min={1} max={365} value={draft.retentionDays} onChange={setNum('retentionDays')} disabled={!isAdmin} />
            </Field>
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="Telegram notifications" subtitle="Delivery also requires TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID." />
          <div className="divide-y divide-line px-4 py-2">
            <Toggle label="Enable Telegram alerts" description="Master switch for outbound notifications." checked={draft.telegramEnabled} onChange={setBool('telegramEnabled')} disabled={!isAdmin} />
            <Toggle label="Recovery notifications" description="Send when vibration returns to normal." checked={draft.telegramNotifyRecovery} onChange={setBool('telegramNotifyRecovery')} disabled={!isAdmin} />
            <Toggle label="Device offline notifications" description="Send when an ESP32 stops reporting." checked={draft.telegramNotifyDeviceOffline} onChange={setBool('telegramNotifyDeviceOffline')} disabled={!isAdmin} />
            <Toggle label="Send simulated alerts" description="Allow simulated events to notify. Off by default to avoid false alarms." checked={draft.telegramNotifySimulated} onChange={setBool('telegramNotifySimulated')} disabled={!isAdmin} />
            <div className="py-3">
              <Field label="Cooldown between alerts (s)" hint="0 – 3600 · repeated identical alerts are suppressed during this window">
                <Input type="number" min={0} max={3600} value={draft.telegramCooldownSeconds} onChange={setNum('telegramCooldownSeconds')} disabled={!isAdmin} />
              </Field>
            </div>
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="Interface theme" subtitle="Stored in this browser. Dark is the default." />
          <div className="flex flex-wrap gap-1.5 px-4 py-4">
            {THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTheme(t.id)}
                className={cn(
                  'rounded border px-3 py-2 text-xs transition-colors',
                  theme === t.id ? 'border-accent/60 bg-accent/15 text-accent' : 'border-line bg-panelAlt text-muted hover:text-ink',
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="mx-4 mb-4 rounded border border-line bg-panelAlt px-3 py-2 text-2xs leading-relaxed text-muted">
            Settings saved here are persisted in Supabase. Devices must still be flashed with the matching GPIO map and
            comparator thresholds.
          </div>
        </Panel>
      </div>
    </div>
  );
}
