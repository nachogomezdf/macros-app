// Línea simple de una sola serie (cintura, 1RM estimado…): puntos tocables, última
// marca etiquetada y un eje con pocas líneas. Un solo eje, igual que el gráfico de peso.

import { useId, useMemo, useState } from "react";
import { addDays, diffDays, type ISODate } from "../../shared/dates";
import { fmtDayMonth, fmtNum, fmtShortDate } from "../lib/format";
import { useWidth } from "./useWidth";

export interface LinePoint {
  date: ISODate;
  value: number;
  /** Texto extra en el cartel al tocar el punto. */
  note?: string | null;
}

function niceStep(range: number): number {
  if (range <= 2) return 0.5;
  if (range <= 5) return 1;
  if (range <= 12) return 2;
  if (range <= 30) return 5;
  if (range <= 80) return 10;
  return 20;
}

export function LineChart({
  points,
  from,
  to,
  unit,
  ariaLabel,
  format = fmtNum,
}: {
  points: LinePoint[];
  from: ISODate;
  to: ISODate;
  unit: string;
  ariaLabel: string;
  format?: (n: number) => string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<LinePoint | null>(null);
  const gradient = useId();

  const height = 200;
  const m = { top: 14, right: 44, bottom: 26, left: 40 };
  const plotW = Math.max(0, width - m.left - m.right);
  const plotH = height - m.top - m.bottom;
  const span = Math.max(1, diffDays(to, from));

  const scale = useMemo(() => {
    if (points.length === 0) return null;
    const values = points.map((p) => p.value);
    let lo = Math.min(...values);
    let hi = Math.max(...values);
    const pad = Math.max(0.5, (hi - lo) * 0.15);
    lo -= pad;
    hi += pad;
    const step = niceStep(hi - lo);
    lo = Math.floor(lo / step) * step;
    hi = Math.ceil(hi / step) * step;
    const ticks: number[] = [];
    for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(Math.round(v * 100) / 100);
    return { lo, hi, ticks };
  }, [points]);

  const x = (date: ISODate) => m.left + (diffDays(date, from) / span) * plotW;
  const y = (v: number) => (scale ? m.top + (1 - (v - scale.lo) / (scale.hi - scale.lo)) * plotH : 0);
  const xTicks = useMemo(() => {
    const n = span <= 10 ? 2 : 3;
    return Array.from({ length: n + 1 }, (_, i) => Math.round((span * i) / n));
  }, [span]);

  const path = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.date).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const last = points.at(-1);
  const first = points[0];
  const area =
    points.length > 1 && last && first ? `${path} L${x(last.date).toFixed(1)},${m.top + plotH} L${x(first.date).toFixed(1)},${m.top + plotH} Z` : "";

  function pick(clientX: number, rect: DOMRect) {
    if (points.length === 0) return;
    const px = clientX - rect.left;
    let best = points[0];
    let bestDist = Infinity;
    for (const p of points) {
      const d = Math.abs(x(p.date) - px);
      if (d < bestDist) {
        best = p;
        bestDist = d;
      }
    }
    setActive(best);
  }

  const tooltipLeft = active ? Math.min(Math.max(x(active.date) - 70, 0), Math.max(0, width - 140)) : 0;

  return (
    <div ref={ref} className="relative select-none">
      {width > 0 && scale && (
        <svg
          width={width}
          height={height}
          className="block touch-pan-y"
          role="img"
          aria-label={ariaLabel}
          onPointerDown={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
          onPointerMove={(e) => {
            if (e.pointerType === "mouse" || e.buttons) pick(e.clientX, e.currentTarget.getBoundingClientRect());
          }}
          onPointerLeave={(e) => {
            if (e.pointerType === "mouse") setActive(null);
          }}
        >
          <defs>
            <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ stopColor: "var(--accent-text)", stopOpacity: 0.28 }} />
              <stop offset="1" style={{ stopColor: "var(--accent-text)", stopOpacity: 0 }} />
            </linearGradient>
          </defs>
          {scale.ticks.map((t) => (
            <g key={t}>
              <line x1={m.left} x2={m.left + plotW} y1={Math.round(y(t)) + 0.5} y2={Math.round(y(t)) + 0.5} stroke="var(--grid)" strokeWidth={1} strokeDasharray="2 5" />
              <text x={m.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fontWeight={500} fill="var(--muted)" className="tabular">
                {fmtNum(t)}
              </text>
            </g>
          ))}
          {xTicks.map((d, i) => (
            <text
              key={d}
              x={m.left + (d / span) * plotW}
              y={height - 6}
              fontSize={11}
              fontWeight={500}
              fill="var(--muted)"
              textAnchor={i === 0 ? "start" : i === xTicks.length - 1 ? "end" : "middle"}
            >
              {fmtDayMonth(addDays(from, d))}
            </text>
          ))}
          {area && <path d={area} fill={`url(#${gradient})`} className="fade-in" style={{ animationDuration: "900ms" }} />}
          {active && <line x1={x(active.date)} x2={x(active.date)} y1={m.top} y2={m.top + plotH} stroke="var(--ink-2)" strokeWidth={1} strokeDasharray="3 4" />}
          {points.length > 1 && (
            <path key={path} d={path} pathLength={1} fill="none" stroke="var(--accent-text)" strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" className="line-draw" />
          )}
          {points.map((p) => {
            const on = active?.date === p.date;
            return (
              <circle
                key={p.date}
                cx={x(p.date)}
                cy={y(p.value)}
                r={on ? 6 : 3.5}
                fill={on ? "var(--ink)" : "var(--surface)"}
                stroke={on ? "var(--surface)" : "var(--accent-text)"}
                strokeWidth={on ? 2 : 2}
                style={{ transition: "r 260ms var(--spring-bouncy)" }}
              />
            );
          })}
          {last && (
            <text x={x(last.date) + 10} y={y(last.value)} dy="0.34em" fontSize={13} fontWeight={700} fill="var(--ink)" className="font-display tabular">
              {format(last.value)}
            </text>
          )}
        </svg>
      )}
      {active && (
        <div className="glass pointer-events-none absolute top-0 w-36 rounded-2xl px-3 py-2 text-xs" style={{ left: tooltipLeft }} role="status">
          <p className="font-medium text-ink-2">{fmtShortDate(active.date)}</p>
          <p className="tabular">
            <span className="font-display text-base font-bold">
              {format(active.value)} {unit}
            </span>
            {active.note ? <span className="block truncate text-ink-2">{active.note}</span> : null}
          </p>
        </div>
      )}
    </div>
  );
}
