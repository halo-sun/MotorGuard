import { conditionClasses, conditionDot, conditionTone } from '../lib/utils';
import { cn } from '../lib/utils';
import type { Condition } from '../types';

export function ConditionBadge({ condition, className }: { condition: Condition | string | null | undefined; className?: string }) {
  const tone = conditionTone(condition);
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-2xs font-semibold uppercase tracking-wide', conditionClasses[tone], className)}>
      <span className={cn('h-1.5 w-1.5 rounded-full', conditionDot[tone])} />
      {tone}
    </span>
  );
}

export function SourceBadge({ source }: { source: 'HARDWARE' | 'SIMULATED' | string }) {
  const simulated = source === 'SIMULATED';
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
        simulated ? 'border-accent/40 bg-accent/10 text-accent' : 'border-line bg-panelAlt text-muted',
      )}
    >
      {simulated ? 'Simulated' : 'Hardware'}
    </span>
  );
}
