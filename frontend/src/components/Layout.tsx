import { useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  Activity, AlertTriangle, Bell, Cpu, Gauge, LayoutDashboard, LogOut, Menu, Moon, ScrollText,
  ServerCog, Settings as SettingsIcon, Sun, Wifi, WifiOff, X, FlaskConical,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useRealtime } from '../contexts/RealtimeContext';
import { useTheme } from '../contexts/ThemeContext';
import { useSimulationEngine } from '../hooks/useSimulationEngine';
import { cn } from '../lib/utils';

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/analytics', label: 'Vibration Analytics', icon: Activity },
  { to: '/logs', label: 'Vibration Logs', icon: ScrollText },
  { to: '/faults', label: 'Fault Monitoring', icon: AlertTriangle },
  { to: '/telegram', label: 'Telegram Alerts', icon: Bell },
  { to: '/devices', label: 'ESP32 Devices', icon: Cpu },
  { to: '/settings', label: 'System Settings', icon: SettingsIcon },
  { to: '/health', label: 'System Health', icon: ServerCog },
];

const TITLES: Record<string, string> = {
  '/': 'Operations Dashboard',
  '/analytics': 'Vibration Analytics',
  '/logs': 'Vibration Logs',
  '/faults': 'Motor Fault Monitoring',
  '/telegram': 'Telegram Alert Center',
  '/devices': 'ESP32 Device Management',
  '/settings': 'System Settings',
  '/health': 'System Health',
};

export function Layout({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const { state } = useRealtime();
  const { theme, setTheme, resolved } = useTheme();
  useSimulationEngine();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const title = TITLES[location.pathname] ?? 'MotorGuard';

  return (
    <div className="flex min-h-screen bg-bg">
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-line bg-bg transition-transform lg:static lg:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        {/* M tricolor brand stripe */}
        <div className="m-stripe h-1 w-full shrink-0" aria-hidden />

        <div className="flex h-[68px] items-center justify-between border-b border-line px-5">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center border border-line bg-panel text-ink">
              <Gauge size={17} strokeWidth={1.6} />
            </span>
            <div>
              <div className="text-[13px] font-bold uppercase tracking-[0.22em] text-ink">MotorGuard</div>
              <div className="mt-1 text-[8px] font-normal uppercase tracking-[0.32em] text-muted">Condition Monitoring</div>
            </div>
          </div>
          <button type="button" onClick={() => setMobileOpen(false)} className="text-muted hover:text-ink lg:hidden" aria-label="Close navigation">
            <X size={18} />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto py-4" aria-label="Main navigation">
          {NAV.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-3 border-l-2 px-5 py-2.5 text-[10px] font-bold uppercase tracking-[0.14em] transition-colors',
                    isActive
                      ? 'border-ink bg-panel text-ink'
                      : 'border-transparent text-muted hover:border-line hover:bg-panelAlt hover:text-ink',
                  )
                }
              >
                <Icon size={15} strokeWidth={1.6} />
                {item.label}
              </NavLink>
            );
          })}
        </nav>

        <div className="border-t border-line px-5 py-4">
          <div className="mb-3 flex items-center justify-between text-[9px] font-bold uppercase tracking-[0.16em] text-muted">
            <span className="inline-flex items-center gap-2">
              {state === 'connected' ? <Wifi size={12} className="text-normal" /> : <WifiOff size={12} className="text-warning" />}
              {state === 'connected' ? 'Realtime linked' : state === 'connecting' ? 'Connecting' : 'Realtime offline'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-xs font-normal text-ink">{user?.username}</div>
              <div className="mt-0.5 text-[9px] uppercase tracking-[0.2em] text-muted">{user?.role}</div>
            </div>
            <button
              type="button"
              onClick={logout}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-line text-muted transition-colors hover:border-ink hover:text-ink"
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut size={14} />
            </button>
          </div>
        </div>
      </aside>

      {mobileOpen ? <div className="fixed inset-0 z-30 bg-black/70 lg:hidden" onClick={() => setMobileOpen(false)} /> : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-line bg-bg/95 px-5 backdrop-blur sm:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" onClick={() => setMobileOpen(true)} className="text-muted hover:text-ink lg:hidden" aria-label="Open navigation">
              <Menu size={18} />
            </button>
            <div className="truncate text-[11px] font-bold uppercase tracking-[0.18em] text-ink">{title}</div>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden items-center gap-2 border border-line px-2.5 py-1.5 text-[9px] font-bold uppercase tracking-[0.14em] text-muted sm:inline-flex">
              <FlaskConical size={12} />
              Simulation-safe
            </span>
            <button
              type="button"
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-line text-muted transition-colors hover:border-ink hover:text-ink"
              aria-label={resolved === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={resolved === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {resolved === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            </button>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-5 py-6 sm:px-8 sm:py-8">{children}</main>
        <footer className="border-t border-line px-5 py-5 text-[9px] font-light uppercase tracking-[0.14em] text-muted sm:px-8">
          MotorGuard v1.0 · Vibration values are relative units (ADC-derived) until physical calibration is performed.
        </footer>
      </div>
    </div>
  );
}
