import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Gauge, LockKeyhole, User } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { Button } from '../components/ui';

export function LoginPage() {
  const { login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(username.trim(), password, remember);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen grid-cols-1 bg-bg lg:grid-cols-[1.05fr_1fr]">
      {/* Photographic hero band */}
      <div className="relative hidden overflow-hidden border-r border-line lg:block">
        <img
          src="/images/hero-motor.jpg"
          alt=""
          className="absolute inset-0 h-full w-full object-cover opacity-70"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black via-black/70 to-black/20" aria-hidden />
        <div className="m-stripe absolute inset-x-0 top-0 h-1" aria-hidden />
        <div className="relative flex h-full flex-col justify-between p-10 xl:p-14">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center border border-ink/40 bg-black/30 text-ink">
              <Gauge size={20} strokeWidth={1.5} />
            </span>
            <div>
              <div className="text-[15px] font-bold uppercase tracking-[0.32em] text-ink">MotorGuard</div>
              <div className="mt-1.5 text-[8px] font-normal uppercase tracking-[0.42em] text-muted">Condition Monitoring</div>
            </div>
          </div>

          <div className="mt-16">
            <h1 className="display max-w-xl text-[52px] text-ink xl:text-[68px]">
              Motor reliability,<br />engineered.
            </h1>
            <p className="mt-7 max-w-md text-sm font-light leading-relaxed text-[#bbbbbb]">
              ESP32 telemetry, persistent vibration history, motor condition events and Telegram
              alerts in one operations console. Values stay in relative units until the analog
              front end is calibrated.
            </p>
          </div>

          <dl className="grid max-w-xl grid-cols-3 border-t border-white/15">
            {[
              { k: 'Ingest', v: 'HTTP / ESP32' },
              { k: 'Updates', v: 'Socket.IO' },
              { k: 'Alerts', v: 'Telegram Bot' },
            ].map((item) => (
              <div key={item.k} className="border-r border-white/10 py-5 pr-4 last:border-0">
                <dt className="text-[9px] font-bold uppercase tracking-[0.18em] text-muted">{item.k}</dt>
                <dd className="mt-2 text-xs font-light text-ink">{item.v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>

      {/* Sign-in form */}
      <div className="flex items-center justify-center px-5 py-14 sm:px-10">
        <form onSubmit={onSubmit} className="w-full max-w-sm">
          <div className="m-stripe mb-8 h-1 w-16 lg:hidden" aria-hidden />
          <div className="mb-10 flex items-start justify-between gap-4">
            <div>
              <h2 className="display text-[34px] text-ink">Sign in</h2>
              <p className="mt-2 text-[11px] font-light uppercase tracking-[0.18em] text-muted">Operations console</p>
            </div>
            <span className="mt-2 text-[9px] font-bold uppercase tracking-[0.2em] text-muted">v1.0</span>
          </div>

          <div className="space-y-6">
            <div className="space-y-2">
              <label htmlFor="username" className="label">Username</label>
              <div className="relative">
                <User size={15} strokeWidth={1.6} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  id="username"
                  className="field pl-11"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="admin"
                  required
                  autoFocus
                />
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="password" className="label">Password</label>
              <div className="relative">
                <LockKeyhole size={15} strokeWidth={1.6} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  id="password"
                  className="field pl-11 pr-12"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  title={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-0 top-0 flex h-12 w-12 items-center justify-center text-muted transition-colors hover:text-ink focus-ring"
                >
                  {showPassword ? <EyeOff size={16} strokeWidth={1.6} /> : <Eye size={16} strokeWidth={1.6} />}
                </button>
              </div>
              <p className="text-[10px] font-light text-muted">
                Use the eye icon to reveal what you are typing.
              </p>
            </div>
          </div>

          <label className="mt-6 flex cursor-pointer select-none items-center gap-2.5 text-[11px] font-light text-muted">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="h-3.5 w-3.5 cursor-pointer accent-[rgb(var(--mg-ink))]"
            />
            Keep me signed in on this device
          </label>

          {error ? (
            <div className="mt-5 border border-critical/60 bg-critical/10 px-4 py-3 text-xs font-light text-critical" role="alert">
              {error}
            </div>
          ) : null}

          <Button type="submit" variant="primary" className="mt-7 w-full" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
          </Button>

          <p className="mt-7 border-t border-line pt-4 text-[10px] font-light leading-relaxed text-muted">
            Accounts are provisioned by the system administrator. Passwords are stored as scrypt
            hashes and are never returned by the API.
          </p>
        </form>
      </div>
    </div>
  );
}
