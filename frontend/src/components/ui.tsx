import { cn } from '../lib/utils';
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';

export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cn('panel', className)}>{children}</section>;
}

export function PanelHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-4">
      <div>
        <h2 className="text-[12px] font-bold uppercase tracking-[0.14em] text-ink">{title}</h2>
        {subtitle ? <p className="mt-1 text-2xs font-light leading-relaxed text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'warning';
type ButtonSize = 'sm' | 'md';

const buttonVariants: Record<ButtonVariant, string> = {
  primary: 'border border-ink bg-ink text-bg hover:bg-ink/85 hover:border-ink/85',
  secondary: 'border border-line bg-panel text-ink hover:border-ink/70 hover:bg-panelAlt',
  ghost: 'border border-transparent bg-transparent text-muted hover:border-line hover:text-ink',
  danger: 'border border-critical/60 bg-transparent text-critical hover:bg-critical hover:text-ink',
  warning: 'border border-warning/60 bg-transparent text-warning hover:bg-warning hover:text-bg',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return (
    <button
      {...props}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-none text-[11px] font-bold uppercase tracking-[0.14em] transition-colors focus-ring disabled:cursor-not-allowed disabled:opacity-40',
        size === 'sm' ? 'h-9 px-3' : 'h-12 px-6',
        buttonVariants[variant],
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Badge({ children, className, dot }: { children: ReactNode; className?: string; dot?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 border px-2 py-1 text-[10px] font-bold uppercase tracking-[0.12em]', className)}>
      {dot ? <span className={cn('h-1.5 w-1.5 rounded-full', dot)} /> : null}
      {children}
    </span>
  );
}

export function StatCard({
  label,
  value,
  hint,
  tone,
  icon,
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: 'normal' | 'warning' | 'critical' | 'accent' | 'neutral';
  icon?: ReactNode;
  className?: string;
}) {
  const toneClass =
    tone === 'normal' ? 'text-normal' :
    tone === 'warning' ? 'text-warning' :
    tone === 'critical' ? 'text-critical' :
    tone === 'accent' ? 'text-ink' :
    'text-ink';
  return (
    <div className={cn('border border-line bg-panelAlt px-5 py-4', className)}>
      <div className="flex items-start justify-between gap-2">
        <span className="label">{label}</span>
        {icon ? <span className="text-muted">{icon}</span> : null}
      </div>
      <div className={cn('mt-4 text-[26px] font-bold leading-none tracking-tight tabular-nums', toneClass)}>{value}</div>
      {hint ? <div className="mt-2 text-2xs font-light leading-relaxed text-muted">{hint}</div> : null}
    </div>
  );
}

export function Field({ label, hint, error, children, className }: { label: string; hint?: string; error?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn('block space-y-2', className)}>
      <span className="label">{label}</span>
      {children}
      {error ? <span className="block text-2xs font-light text-critical">{error}</span> : hint ? <span className="block text-2xs font-light text-muted">{hint}</span> : null}
    </label>
  );
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn('field', className)} />;
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...props} className={cn('field appearance-none', className)}>
      {children}
    </select>
  );
}

export function Toggle({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string; disabled?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div>
        <div className="text-sm font-normal text-ink">{label}</div>
        {description ? <div className="mt-0.5 text-2xs font-light text-muted">{description}</div> : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors focus-ring disabled:opacity-40',
          checked ? 'border-ink bg-ink' : 'border-line bg-panel',
        )}
      >
        <span className={cn('absolute top-0.5 h-3.5 w-3.5 rounded-full bg-bg transition-transform', checked ? 'translate-x-[18px]' : 'translate-x-0.5')} />
      </button>
    </div>
  );
}

export function Modal({ open, title, children, onClose, footer }: { open: boolean; title: string; children: ReactNode; onClose: () => void; footer?: ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onMouseDown={onClose}>
      <div className="w-full max-w-lg border border-line bg-bg" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <header className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 className="text-[12px] font-bold uppercase tracking-[0.14em]">{title}</h2>
          <button type="button" onClick={onClose} className="text-muted hover:text-ink" aria-label="Close dialog">✕</button>
        </header>
        <div className="max-h-[70vh] overflow-y-auto px-5 py-5">{children}</div>
        {footer ? <footer className="flex justify-end gap-2 border-t border-line px-5 py-4">{footer}</footer> : null}
      </div>
    </div>
  );
}

export function EmptyState({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
      <div className="text-[12px] font-bold uppercase tracking-[0.14em] text-ink">{title}</div>
      {description ? <div className="max-w-md text-xs font-light leading-relaxed text-muted">{description}</div> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <span className={cn('inline-block h-4 w-4 animate-spin rounded-full border-2 border-line border-t-ink', className)} aria-label="Loading" />;
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
      <div>
        <h1 className="display text-[26px] text-ink sm:text-[32px]">{title}</h1>
        {description ? <p className="mt-2 max-w-2xl text-xs font-light leading-relaxed text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border border-critical/60 bg-critical/10 px-4 py-3 text-xs font-light text-critical">
      <span>{message}</span>
      {onRetry ? <Button size="sm" variant="ghost" onClick={onRetry}>Retry</Button> : null}
    </div>
  );
}
