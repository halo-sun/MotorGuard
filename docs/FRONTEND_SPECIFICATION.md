# MotorGuard — Frontend Specification

**Version:** 1.0.0  
**Stack:** React 18, TypeScript 5, Vite 6, Tailwind CSS 3, Recharts 2, TanStack Query 5, Socket.IO client, Lucide icons

---

## 1. Application Navigation

Unauthenticated users see only `/login`. All operational routes are wrapped in a protected layout with a
persistent left sidebar (desktop), a collapsible sheet navigation (mobile), and a top command bar.

| Route | Page | Purpose | Role |
|---|---|---|---|
| `/login` | Sign in | Credential entry, error and loading states | Public |
| `/` | Dashboard | Live condition, metrics, live chart, recent activity | Operator |
| `/analytics` | Vibration analytics | Range-based trends, stats, event markers | Operator |
| `/logs` | Vibration logs | Historical table, filters, pagination, CSV export | Operator |
| `/faults` | Fault monitoring | Active/historical events, acknowledgement | Operator |
| `/telegram` | Alert center | Configuration status, test send, delivery history, retry | Operator (test/retry), Admin (config) |
| `/devices` | Devices | Registration, editing, secret rotation, diagnostics, test telemetry | Operator; Admin for destructive actions |
| `/settings` | Settings | Thresholds, timing, notifications, retention, theme | Operator read, Admin write |
| `/health` | System health | Backend, database, sockets, Telegram, recent errors | Operator |
| `*` | Not found | Recovery link to dashboard | Any |

Global command bar: mode badge (`HARDWARE` / `SIMULATION` / `MIXED`), live-stream status, theme toggle, current
user menu with logout.

## 2. Page Hierarchy

```
App
├── PublicLayout
│   └── LoginPage
└── ProtectedLayout (auth guard + socket provider)
    ├── Sidebar + CommandBar + SimulationDrawer
    └── Outlet
        ├── DashboardPage
        │   ├── SystemStatusStrip
        │   ├── MotorConditionPanel
        │   ├── ThresholdCards
        │   ├── LiveVibrationChart
        │   ├── RecentEventsList
        │   └── RecentTelegramList
        ├── AnalyticsPage
        │   ├── RangeSelector / CustomRangeDialog
        │   ├── StatCards (avg/min/max/peak/count)
        │   ├── VibrationTrendChart (+event markers)
        │   └── SourceFilter / DeviceFilter
        ├── LogsPage
        │   ├── FilterBar (search, date, condition, source, device)
        │   ├── DataTable + Pagination
        │   └── ExportCsvButton
        ├── FaultsPage
        │   ├── ConditionSummary
        │   ├── ActiveEventsTable (acknowledge action)
        │   └── EventHistoryTable
        ├── TelegramPage
        │   ├── ConnectionStatusCard / VerifyButton / TestMessageForm
        │   ├── DeliveryCounters
        │   └── DeliveryLogTable (retry action)
        ├── DevicesPage
        │   ├── DeviceTable
        │   ├── DeviceEditorDialog
        │   ├── SecretRevealDialog (one-time)
        │   ├── DeviceDiagnosticsPanel
        │   └── TestTelemetryForm
        ├── SettingsPage
        │   ├── ThresholdSettingsCard
        │   ├── TimingSettingsCard
        │   ├── NotificationSettingsCard
        │   ├── RetentionCard
        │   └── AppearanceCard
        └── HealthPage
            ├── ServiceStatusGrid
            ├── SocketDiagnostics
            └── RecentErrorsTable
```

## 3. Dashboard Layout

Desktop uses a 12-column grid, 24 px gutters, 8 px spacing base:

```
┌──────────────────────────────────────────────────────────────────────────┐
│ Command bar: mode badge · live status · device selector · theme · user   │
├──────────────────────────────────────────────────────────────────────────┤
│ System status strip (6 compact tiles: backend, DB, links, Telegram, …)   │
├───────────────────────────────┬──────────────────────────────────────────┤
│ MotorConditionPanel (4 cols)  │ LiveVibrationChart (8 cols, 320px tall)  │
│ Current intensity + thresholds│ threshold lines, area series, live ticks │
├───────────────┬───────────────┼──────────────────────────────────────────┤
│ Metric tiles (readings,       │ Recent events (ACTIVE first, then latest)│
│ warnings, criticals)          │                                          │
├───────────────────────────────┴──────────────────────────────────────────┤
│ Recent Telegram alerts (delivery status + timestamp)                     │
└──────────────────────────────────────────────────────────────────────────┘
```

Tablet collapses to a single 8-column flow with the condition panel above the chart. Mobile stacks every card
full-width; the chart keeps a 260 px minimum height and horizontally scrollable time axis.

## 4. Component Architecture

```
src/
  components/
    ui/            Button, Card, Badge, Input, Select, Switch, Table,
                   Dialog, Tooltip, Skeleton, EmptyState, Toast, Tabs
    layout/        AppLayout, Sidebar, CommandBar, MobileNav, PageHeader
    dashboard/     SystemStatusStrip, MotorConditionPanel, MetricTile,
                   LiveVibrationChart, RecentEventsList, RecentTelegramList
    charts/        VibrationChart, ThresholdLegend, EventMarkerLayer,
                   ChartTooltip, RangeSelector
    telemetry/     ConditionBadge, SourceBadge, DeviceStatusDot, LiveIndicator
    devices/       DeviceTable, DeviceEditorDialog, SecretRevealDialog,
                   DiagnosticsPanel, TestTelemetryForm
    events/        EventRow, EventStatusBadge, AcknowledgeButton
    telegram/      TelegramConfigCard, DeliveryTable, RetryButton, TestMessageForm
    common/        ConfirmDialog, CopyableValue, RelativeTime, ProtectedAction
  contexts/        AuthContext, ThemeContext, RealtimeContext, SimulationContext
  hooks/           useAuth, useSocketEvent, useTelemetry, useSummary,
                   useDevices, useEvents, useSettings, useTelegram, useSimulation
  services/        api.ts (typed fetch client), sockets.ts, csv.ts
  pages/           Login, Dashboard, Analytics, Logs, Faults, Telegram,
                   Devices, Settings, Health, NotFound
  types/           api.ts (DTOs mirroring backend), domain.ts
  utils/           format.ts, status.ts, cn.ts, queryKeys.ts
  styles/          index.css (tokens, base, components)
```

**State ownership**

- Server state: TanStack Query (`staleTime` 5–15 s; polling fallback 10 s).
- Realtime deltas: `RealtimeContext` receives socket events and updates the query cache + a short live buffer.
- Auth: `AuthContext` holds the JWT and user; token persisted in `localStorage` under `motorguard.token`.
- Theme: `ThemeContext` writes `data-theme="dark|light"` on `<html>` and persists the choice.
- Simulation state: derived from `/api/simulation/status` + `simulation:status` socket events.

## 5. UI/UX Principles

1. **Industrial, not decorative.** Density over whitespace; no hero sections or marketing copy inside the app.
2. **One glance, one answer.** The condition panel dominates. A user must know NORMAL/WARNING/CRITICAL/
   OFFLINE/UNKNOWN without reading numbers.
3. **Honest data.** Every value carries provenance (HARDWARE/SIMULATED) and freshness. Stale data is dimmed and
   labelled, never presented as live.
4. **Numbers are comparable.** Tabular numerals, fixed decimals for relative units, thresholds adjacent to the
   current value.
5. **No dead controls.** Every button performs a real API action with loading, success and error feedback.
6. **Reversible by default.** Destructive actions (delete device, rotate secret) require explicit confirmation
   and explain consequences.
7. **Progressive disclosure.** Diagnostics and raw payloads are available but collapsed.

## 6. Responsive Design Requirements

| Breakpoint | Width | Behaviour |
|---|---|---|
| `sm` | < 640 px | Single column; sidebar becomes overlay; tables become horizontally scrollable with sticky first column; dialogs full-screen |
| `md` | 640–1023 px | Two-column metric grids; condensed command bar; chart 280 px |
| `lg` | 1024–1439 px | Sidebar visible (240 px); 12-column dashboard |
| `xl` | ≥ 1440 px | Max content width 1600 px; larger chart (360 px); side-by-side analytics panels |

Requirements: no horizontal page scroll at 360 px; tap targets ≥ 40×40 px; charts use `ResponsiveContainer`;
tables always expose critical columns first (timestamp, value, condition).

## 7. Theme and Design System

Tokens are CSS custom properties on `:root[data-theme="dark"]` and `[data-theme="light"]`, consumed by Tailwind
via `theme.extend.colors`.

### Color tokens (dark default)

| Token | Dark value | Light value | Usage |
|---|---|---|---|
| `--bg` | `#0b0f14` | `#f5f7fa` | App background |
| `--surface` | `#121820` | `#ffffff` | Cards |
| `--surface-2` | `#172029` | `#eef2f6` | Table headers, inputs |
| `--border` | `#232d38` | `#d8e0e8` | Dividers, card borders |
| `--text` | `#e6edf3` | `#0f1720` | Primary text |
| `--muted` | `#8b9aab` | `#5b6b7b` | Secondary text, axes |
| `--accent` | `#38bdf8` | `#0284c7` | Focus, links, selection |
| `--normal` | `#34d399` | `#047857` | NORMAL status |
| `--warning` | `#fbbf24` | `#b45309` | WARNING status |
| `--critical` | `#f87171` | `#b91c1c` | CRITICAL status |
| `--offline` | `#94a3b8` | `#64748b` | OFFLINE / UNKNOWN |
| `--telegram` | `#2aabee` | `#0b7fc2` | Telegram accents |

Status colors are never the only signal: badges include text and an icon (`CheckCircle2`, `AlertTriangle`,
`OctagonAlert`, `WifiOff`, `HelpCircle`).

### Typography

| Role | Size / line-height | Weight | Notes |
|---|---|---|---|
| Page title | 20 / 28 | 600 | `tracking-tight` |
| Section title | 14 / 20 | 600 | uppercase optional, `letter-spacing .02em` |
| Body | 13 / 20 | 400 | Dense operator console baseline |
| Metric value | 30 / 36 | 600 | Tabular numerals |
| Small/meta | 11 / 16 | 500 | Labels, timestamps |
| Mono | 12 / 18 | 400 | Identifiers, secrets, JSON |

Font stack: `ui-sans-serif, "Segoe UI", Inter, system-ui, sans-serif`; mono: `ui-monospace, "Cascadia Code",
Consolas, monospace`. No webfont download is required, so the console works offline on a LAN.

### Spacing, radius, elevation

- Spacing scale: 4 px base (`1, 2, 3, 4, 6, 8, 12`, i.e. 4–48 px).
- Radius: `6px` controls, `10px` cards, `999px` pills. Avoid inflated rounding.
- Elevation: one soft shadow for dialogs only; cards rely on 1 px borders.
- Motion: 120–180 ms ease-out for hover/expand; no ambient animation except the live pulse dot.

### Component variants

| Component | Variants | Sizes |
|---|---|---|
| Button | primary, secondary, ghost, danger, success | sm, md, icon |
| Badge | normal, warning, critical, offline, info, simulated, hardware | — |
| Card | default, inset (surface-2), alert (4 px left border in status color) | — |
| Input/Select | default, invalid (red border + helper) | sm, md |
| Table | compact rows 36 px, sticky header | — |
| Dialog | default, destructive confirm | sm, md, lg |

### Chart styling

- Background transparent over `--surface`; grid `--border` at 1 px, dashed for vertical time gridlines.
- Vibration series: accent line 1.5 px with 10 % opacity fill gradient (single subtle gradient allowed).
- Warning threshold line: amber dashed 1 px, label `WARNING 1800` right-aligned.
- Fault threshold line: red dashed 1 px, label `FAULT 2800`.
- Recovery threshold: muted dotted line, only on analytics.
- Axes: 11 px muted labels; Y domain padded 10 % above max(faultThreshold, peak); no chart junk.
- Tooltip: surface card, threshold-relative classification color, timestamp in local time with seconds.
- Event markers: vertical 1 px reference lines, amber/red, with a legend; capped at 40 markers per view.
- Empty chart: dashed baseline with "No telemetry in this range" and next-step hint.

## 8. Loading, Empty, Error and Disconnected States

| State | Presentation |
|---|---|
| Initial page load | Skeleton blocks preserving final layout; no spinner-only screens |
| Query refetch | Subtle top progress bar; existing data stays visible |
| Empty (no readings) | `EmptyState` with icon, "No telemetry yet", hint to start simulation or check device |
| Empty (filtered) | "No results for these filters" + Reset filters button |
| Error fetching | Alert card with message, request id if provided, Retry button |
| Offline device | Grey condition panel, last-seen relative time, "Device is not reporting" banner |
| Stale data (> 3× interval) | Values dimmed, `STALE` chip, last-updated emphasised |
| Socket disconnected | Amber banner "Live stream reconnecting…" + polling fallback indicator |
| Unauthorized (401) | Redirect to login with "Session expired" notice |
| Forbidden (403) | Inline permission notice; action hidden or disabled with tooltip |
| Simulation active | Persistent violet `SIMULATION` badge in command bar and on every simulated reading |

## 9. Interaction Requirements

- Login: Enter submits; disabled submit while pending; invalid credentials show a non-enumerating error.
- Device selector in command bar scopes dashboard and analytics; selection persists in the URL (`?device=`).
- Range selector: segmented control for presets; custom range opens a dialog with two datetime inputs and
  validation (`from < to`, max span 31 days).
- Acknowledge: optimistic disabled state, then server truth; errors restore the button and toast the reason.
- Retry delivery: per-row button, disabled while in flight, refreshes the row.
- Secret rotation: confirmation dialog warns that the current firmware will stop authenticating; the new secret
  is shown once in a copyable mono block with an explicit "I have stored this" dismissal.
- Delete device: type-the-identifier confirmation for destructive clarity.
- Settings: dirty-state bar with Save/Discard; client-side validation mirrors server rules; server errors map to
  fields.
- CSV export: fetches with auth headers, triggers a Blob download, toasts row count.
- Simulation drawer: scenario buttons, start/stop, disconnect/reconnect, and a warning that simulated data is
  stored and clearly labelled.
- Keyboard: `/` focuses the logs search field; `Esc` closes dialogs; all interactive elements reachable by Tab.

## 10. Accessibility Requirements

- Landmarks: `<nav>`, `<main>`, `<header>`; skip-to-content link.
- Every input has a `<label>`; icon-only buttons have `aria-label`; dialogs use `role="dialog"`,
  `aria-modal="true"`, labelled by their title, with focus trap and focus return.
- Status badges expose text (not color alone) and live regions announce new CRITICAL events politely
  (`aria-live="polite"`, no repeated spam).
- Contrast ≥ 4.5:1 for body text, ≥ 3:1 for large text and UI borders in both themes.
- Focus ring: 2 px `--accent` outline with 2 px offset; never removed.
- Charts: each chart has a `<figcaption>` summary and an accessible table fallback of the last 20 points
  (visually hidden but screen-reader available).
- Respect `prefers-reduced-motion`; disable non-essential transitions.
- Touch targets ≥ 40 px; no hover-only actions.
