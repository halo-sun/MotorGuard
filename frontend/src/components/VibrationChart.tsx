import { useMemo } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { Reading } from '../types';
import { formatTime } from '../lib/utils';

interface Props {
  readings: Reading[];
  warning: number;
  fault: number;
  recovery?: number;
  height?: number;
  live?: boolean;
}

interface Point {
  t: string;
  label: string;
  value: number;
  condition: string;
}

function ChartTooltip({ active, payload }: { active?: boolean; payload?: Array<{ payload: Point }> }) {
  if (!active || !payload || payload.length === 0) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded border border-line bg-panel px-2.5 py-1.5 text-2xs shadow-panel">
      <div className="font-mono text-ink">{p.value.toFixed(1)} <span className="text-muted">rel. units</span></div>
      <div className="text-muted">{formatTime(p.t)}</div>
      <div className="text-muted">{p.condition}</div>
    </div>
  );
}

export function VibrationChart({ readings, warning, fault, recovery, height = 280, live }: Props) {
  const data: Point[] = useMemo(
    () => readings.map((r) => ({ t: r.timestamp, label: formatTime(r.timestamp), value: r.vibrationValue, condition: r.condition })),
    [readings],
  );

  if (data.length === 0) {
    return (
      <div className="flex h-[240px] items-center justify-center text-xs text-muted">
        No vibration readings in this range yet.
      </div>
    );
  }

  const maxValue = Math.max(fault * 1.2, ...data.map((d) => d.value));
  const domainMax = Math.ceil(maxValue / 100) * 100;

  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
          <defs>
            <linearGradient id="vibrationFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgb(var(--mg-accent))" stopOpacity={0.35} />
              <stop offset="100%" stopColor="rgb(var(--mg-accent))" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="rgb(var(--mg-line))" strokeOpacity={0.5} vertical={false} />
          <XAxis
            dataKey="label"
            minTickGap={40}
            tick={{ fill: 'rgb(var(--mg-muted))', fontSize: 10 }}
            tickLine={false}
            axisLine={{ stroke: 'rgb(var(--mg-line))' }}
          />
          <YAxis
            domain={[0, domainMax]}
            tick={{ fill: 'rgb(var(--mg-muted))', fontSize: 10 }}
            tickLine={false}
            axisLine={false}
            width={48}
          />
          <Tooltip content={<ChartTooltip />} cursor={{ stroke: 'rgb(var(--mg-muted))', strokeDasharray: '3 3' }} />
          <ReferenceLine y={fault} stroke="rgb(var(--mg-critical))" strokeDasharray="6 4" label={{ value: 'Fault', fill: 'rgb(var(--mg-critical))', fontSize: 10, position: 'insideTopRight' }} />
          <ReferenceLine y={warning} stroke="rgb(var(--mg-warning))" strokeDasharray="6 4" label={{ value: 'Warning', fill: 'rgb(var(--mg-warning))', fontSize: 10, position: 'insideTopRight' }} />
          {recovery !== undefined ? (
            <ReferenceLine y={recovery} stroke="rgb(var(--mg-normal))" strokeDasharray="2 6" label={{ value: 'Recovery', fill: 'rgb(var(--mg-normal))', fontSize: 10, position: 'insideBottomRight' }} />
          ) : null}
          <Area
            type="monotone"
            dataKey="value"
            stroke="rgb(var(--mg-accent))"
            strokeWidth={1.8}
            fill="url(#vibrationFill)"
            isAnimationActive={!live}
            dot={false}
            activeDot={{ r: 3, fill: 'rgb(var(--mg-accent))' }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
