import { useMemo, useRef, useState } from 'react';
import { locale } from '../i18n.ts';

export interface Series { label: string; points: { t: number; v: number | null }[]; color?: string; unit?: string; format?: (v: number) => string }

/**
 * Small dependency-free time series chart. Gaps (null) break the line.
 * `max` fixes the y-axis (e.g. 100 for percentages).
 */
export function LineChart({ series, height = 180, max, from, to }: { series: Series[]; height?: number; max?: number; from?: number; to?: number }) {
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const W = 1000, H = height, PAD = 4;
  const all = series.flatMap((s) => s.points);
  const t0 = from ?? Math.min(...all.map((p) => p.t));
  const t1 = to ?? Math.max(...all.map((p) => p.t));
  const vmax = max ?? Math.max(1, ...all.map((p) => p.v ?? 0)) * 1.15;
  const x = (t: number) => (t1 > t0 ? ((t - t0) / (t1 - t0)) * W : 0);
  const y = (v: number) => H - PAD - (v / vmax) * (H - PAD * 2);

  const paths = useMemo(() => series.map((s) => {
    let d = '', area = '', open = false, start = 0;
    for (const p of s.points) {
      if (p.v == null) { if (open) area += `L${x(start)},${H}Z`; open = false; continue; }
      const px = x(p.t), py = y(p.v);
      if (!open) { d += `M${px},${py}`; area += `M${px},${H}L${px},${py}`; open = true; start = p.t; }
      else { d += `L${px},${py}`; area += `L${px},${py}`; }
      start = p.t;
    }
    if (open) area += `L${x(start)},${H}Z`;
    return { d, area };
  }), [series, t0, t1, vmax, H]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!all.length) return <div className="chart-empty" style={{ height }}>No data yet</div>;
  const hoverT = hover == null ? null : t0 + (hover / W) * (t1 - t0);
  const nearest = (s: Series) => {
    if (hoverT == null) return null;
    let best: { t: number; v: number | null } | null = null;
    for (const p of s.points) if (!best || Math.abs(p.t - hoverT) < Math.abs(best.t - hoverT)) best = p;
    return best;
  };
  const ticks = [0.5, 1].map((f) => vmax * f / 1.15);

  return (
    <div className="chart" style={{ height }}>
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height={H}
        onMouseMove={(e) => { const r = ref.current!.getBoundingClientRect(); setHover(((e.clientX - r.left) / r.width) * W); }}
        onMouseLeave={() => setHover(null)}>
        {ticks.map((v) => <line key={v} x1={0} x2={W} y1={y(v)} y2={y(v)} className="chart-grid" />)}
        {paths.map((p, i) => (
          <g key={i} style={{ color: series[i].color ?? 'var(--accent)' }}>
            <path d={p.area} className="chart-area" />
            <path d={p.d} className="chart-line" />
          </g>
        ))}
        {hover != null && <line x1={hover} x2={hover} y1={0} y2={H} className="chart-cursor" />}
      </svg>
      <div className="chart-axis"><span>{fmtT(t0, t1 - t0)}</span><span>{fmtT(t1, t1 - t0)}</span></div>
      {hoverT != null && (
        <div className="chart-tip" style={{ left: `${Math.min(80, Math.max(0, (hover! / W) * 100))}%` }}>
          <div className="dim">{new Date(hoverT).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>
          {series.map((s) => { const p = nearest(s); return <div key={s.label}><span className="chart-sw" style={{ background: s.color ?? 'var(--accent)' }} />{s.label}: <b>{p?.v == null ? '-' : s.format ? s.format(p.v) : `${Math.round(p.v * 10) / 10}${s.unit ?? ''}`}</b></div>; })}
        </div>
      )}
    </div>
  );
}

const fmtT = (t: number, span: number) => new Date(t).toLocaleString(locale, span > 2 * 86_400_000 ? { day: 'numeric', month: 'short' } : { hour: '2-digit', minute: '2-digit' });

/** Tiny line, no axes. */
export function Sparkline({ values, width = 90, height = 22 }: { values: (number | null)[]; width?: number; height?: number }) {
  const v = values.filter((x): x is number => x != null);
  if (v.length < 2) return <svg width={width} height={height} />;
  const max = Math.max(...v) * 1.1 || 1;
  const step = width / (values.length - 1);
  let d = '';
  values.forEach((val, i) => { if (val == null) return; d += `${d ? 'L' : 'M'}${(i * step).toFixed(1)},${(height - (val / max) * (height - 2) - 1).toFixed(1)}`; });
  return <svg width={width} height={height} className="sparkline"><path d={d} /></svg>;
}

/** Row of small bars, one per check (newest right). */
export function Beats({ list, slots = 40 }: { list: { status: number }[]; slots?: number }) {
  const pad = Math.max(0, slots - list.length);
  return (
    <span className="beats">
      {Array.from({ length: pad }, (_, i) => <i key={`p${i}`} className="none" />)}
      {list.slice(-slots).map((b, i) => <i key={i} className={b.status === 1 ? 'up' : b.status === 0 ? 'down' : b.status === 3 ? 'warn' : 'pending'} />)}
    </span>
  );
}

/** 90 day uptime strip from daily aggregates. */
export function DayBars({ days, total = 90 }: { days: { day: string; up: number; down: number }[]; total?: number }) {
  const map = new Map(days.map((d) => [d.day, d]));
  const cells = Array.from({ length: total }, (_, i) => {
    const day = new Date(Date.now() - (total - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    const d = map.get(day);
    const r = d && d.up + d.down ? d.up / (d.up + d.down) : null;
    return { day, r };
  });
  return (
    <div className="daybars">
      {cells.map((c) => <i key={c.day} title={`${c.day}: ${c.r == null ? 'no data' : `${(c.r * 100).toFixed(2)}%`}`} className={c.r == null ? 'none' : c.r >= 0.999 ? 'up' : c.r >= 0.95 ? 'warn' : 'down'} />)}
    </div>
  );
}
