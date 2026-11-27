import { useState } from 'react';
import type { SocialPlatform } from '../growth-contracts.ts';
import { audiencePeriods, type AudiencePoint, type GrowthPeriod } from '../unified-analytics.ts';

export const platformColor: Record<SocialPlatform, string> = {
  YouTube: '#FF0000', TikTok: '#25F4EE', Facebook: '#1877F2', Instagram: '#E1306C',
};
export const amount = (value: number | null | undefined) => value == null ? 'Unavailable' : value.toLocaleString();
export const isoDay = (stamp: number) => new Date(stamp).toISOString().slice(0, 10);
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });

export function PlatformIcon({ platform }: { platform: SocialPlatform }) {
  const path = {
    YouTube: 'M5 5h14a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3Zm5 3.5v7l6-3.5Z',
    TikTok: 'M14 2h3a5 5 0 0 0 5 5v3a8 8 0 0 1-5-1.5V16a6 6 0 1 1-6-6v3a3 3 0 1 0 3 3Z',
    Facebook: 'M13.5 22v-8h3l.5-3.5h-3.5V8c0-1 .4-1.7 1.8-1.7h1.9V3.2A20 20 0 0 0 14.5 3c-3 0-5 1.7-5 4.8v2.7H7V14h2.5v8Z',
    Instagram: 'M8 2h8a6 6 0 0 1 6 6v8a6 6 0 0 1-6 6H8a6 6 0 0 1-6-6V8a6 6 0 0 1 6-6Zm0 2a4 4 0 0 0-4 4v8a4 4 0 0 0 4 4h8a4 4 0 0 0 4-4V8a4 4 0 0 0-4-4ZM12 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm5.5-3a1 1 0 1 1 0 2 1 1 0 1 1 0-2Z',
  }[platform];
  return <span className="ga-platform-icon" style={{ '--platform-color': platformColor[platform] } as React.CSSProperties}>
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" fillRule="evenodd" d={path} /></svg>
  </span>;
}

type Series = { platform: SocialPlatform; label: string; points: AudiencePoint[] };
const observed = (points: AudiencePoint[]) => points.filter((point): point is { observed: number; value: number } => point.value !== null);

export function Sparkline({ points, platform }: { points: AudiencePoint[]; platform: SocialPlatform }) {
  const values = observed(points);
  if (values.length < 2) return null;
  const max = Math.max(...values.map((row) => row.value));
  const min = Math.min(...values.map((row) => row.value));
  const start = values[0].observed;
  const span = Math.max(1, values.at(-1)!.observed - start);
  const path = values.map(({ observed, value }) => [2 + (observed - start) / span * 110, max === min ? 14 : 26 - (value - min) / (max - min) * 24].join(',')).join(' ');
  return <svg className="ga-spark" viewBox="0 0 114 28" aria-label="Observed audience trend" role="img">
    <polyline points={path} fill="none" stroke={platformColor[platform]} strokeWidth="2" vectorEffect="non-scaling-stroke" />
  </svg>;
}

export function AudienceChart({ series, period }: { series: Series[]; period: GrowthPeriod }) {
  const [hidden, setHidden] = useState<SocialPlatform[]>([]);
  const [active, setActive] = useState<{ platform: SocialPlatform; date: string; value: number }>();
  const rows = series.map((entry) => ({ ...entry, points: observed(audiencePeriods(entry.points, period).map(({ last }) => last)) }));
  const visible = rows.filter((row) => !hidden.includes(row.platform));
  const points = visible.flatMap((row) => row.points);
  const values = points.map(({ value }) => value);
  const dates = points.map(({ observed }) => observed);
  const from = dates.length ? Math.min(...dates) : 0;
  const to = dates.length ? Math.max(...dates) : 0;
  const ymax = Math.max(1, ...values);
  const width = 720;
  const left = 64;
  const right = 705;
  const top = 12;
  const bottom = 174;
  const x = (stamp: number) => from === to ? (left + right) / 2 : left + (stamp - from) / (to - from) * (right - left);
  const y = (value: number) => bottom - value / ymax * (bottom - top);
  const ticks = [0, .25, .5, .75, 1];
  const dateTicks = points.length && from !== to ? [from, from + (to - from) / 2, to] : points.length ? [from] : [];
  return <>
    <div className="ga-chart-caption" aria-live="polite">{active
      ? `${active.platform} · ${active.date} · ${amount(active.value)}`
      : 'Provider-reported totals at observed dates'}</div>
    <svg className="ga-chart" viewBox={`0 0 ${width} 202`} role="group" aria-label="Audience history line chart">
      {ticks.map((tick) => <g key={tick}>
        <line x1={left} x2={right} y1={y(tick * ymax)} y2={y(tick * ymax)} stroke="#29384D" />
        {points.length > 0 && <text x={left - 10} y={y(tick * ymax)} dy=".35em" textAnchor="end">{compact.format(tick * ymax)}</text>}
      </g>)}
      {dateTicks.map((date) => <text key={date} x={x(date)} y={196} textAnchor={date === from && from !== to ? 'start' : date === to && from !== to ? 'end' : 'middle'}>
        {isoDay(date)}
      </text>)}
      {visible.map(({ platform, points: values }) => <g key={platform}>
        {values.length > 1 && <polyline fill="none" stroke={platformColor[platform]} strokeWidth="2" vectorEffect="non-scaling-stroke"
          points={values.map((point) => [x(point.observed), y(point.value)].join(',')).join(' ')} />}
        {values.map(({ observed, value }) => {
          const detail = { platform, date: isoDay(observed), value };
          return <circle key={observed} cx={x(observed)} cy={y(value)} r="5" vectorEffect="non-scaling-stroke"
            fill={platformColor[platform]} stroke="#0B1120" strokeWidth="1.5" tabIndex={0} aria-label={`${platform} ${detail.date} ${amount(value)}`}
            onMouseEnter={() => setActive(detail)} onMouseLeave={() => setActive(undefined)}
            onFocus={() => setActive(detail)} onBlur={() => setActive(undefined)}><title>{platform} · {detail.date} · {amount(value)}</title></circle>;
        })}
      </g>)}
      {!points.length && <text x="385" y="96" textAnchor="middle" className="ga-chart-empty">Insufficient History</text>}
    </svg>
    <div className="ga-legend" aria-label="Chart series">
      {rows.map(({ platform, label }) => <button type="button" key={platform} aria-pressed={!hidden.includes(platform)}
        title={label}
        onClick={() => {
          setActive(undefined);
          setHidden((current) => current.includes(platform) ? current.filter((value) => value !== platform) : [...current, platform]);
        }}><i style={{ background: platformColor[platform] }} />{platform}</button>)}
    </div>
  </>;
}

export function ComparisonChart({ entries }: { entries: { platform: SocialPlatform; total?: number | null; net?: number }[] }) {
  const [metric, setMetric] = useState<'total' | 'net'>('total');
  const max = Math.max(1, ...entries.map((entry) => Math.abs(entry[metric] ?? 0)));
  return <>
    <label className="ga-comparison-control">Compare <select value={metric} onChange={(event) => setMetric(event.target.value as 'total' | 'net')}>
      <option value="total">Audience totals</option><option value="net">Net follower change</option>
    </select></label>
    <div className="ga-bars">{entries.map((entry) => {
      const value = entry[metric];
      return <div className="ga-bar-row" key={entry.platform}>
        <span>{entry.platform}</span><strong>{value == null ? 'Unavailable' : (metric === 'net' && value > 0 ? '+' : '') + amount(value)}</strong>
        <div className="ga-bar-track" aria-hidden="true">
          {value != null && <i style={{ width: Math.max(value === 0 ? 1 : 2, Math.abs(value) / max * 100) + '%',
            background: value < 0 ? '#EF4444' : platformColor[entry.platform] }} />}
        </div>
      </div>;
    })}</div>
    <p className="ga-muted">{metric === 'total' ? 'Reported followers and subscribers may overlap across platforms.' :
      'Net follows compares measured account totals. YouTube-derived changes are unavailable.'}</p>
  </>;
}
