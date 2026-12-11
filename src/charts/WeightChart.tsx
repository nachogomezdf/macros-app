// Peso: pesajes diarios como puntos (gris) y media semanal como línea (tinta).
// Un solo eje. Tocar o pasar el dedo muestra el día más cercano.

import { useId, useMemo, useState } from "react";
import type { WeightDTO } from "../../shared/api";
import { addDays, diffDays, type ISODate } from "../../shared/dates";
import { fmtDayMonth, fmtKg, fmtNum, fmtShortDate } from "../lib/format";
import { useWidth } from "./useWidth";
import { tr } from "../lib/i18n";

export interface WeeklyPoint {
  start: ISODate;
  average: number;
  /** Fecha promedio de los pesajes de esa semana (dónde se dibuja el punto). */
  x: number;
}

function niceStep(range: number): number {
  if (range <= 1.5) return 0.5;
  if (range <= 4) return 1;
  if (range <= 10) return 2;
  if (range <= 25) return 5;
  return 10;
}

export function WeightChart({
  entries,
  weekly,
  from,
  to,
}: {
  entries: WeightDTO[];
  weekly: WeeklyPoint[];
  from: ISODate;
  to: ISODate;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<WeightDTO | null>(null);
  const gradient = useId();

  const height = 236;
  const m = { top: 14, right: 46, bottom: 26, left: 38 };
  const plotW = Math.max(0, width - m.left - m.right);
  const plotH = height - m.top - m.bottom;
  const span = Math.max(1, diffDays(to, from));

  const scale = useMemo(() => {
    const values = [...entries.map((e) => e.weightKg), ...weekly.map((w) => w.average)];
    if (values.length === 0) return null;
    let lo = Math.min(...values);
    let hi = Math.max(...values);
    const pad = Math.max(0.3, (hi - lo) * 0.12);
    lo -= pad;
    hi += pad;
    const step = niceStep(hi - lo);
    lo = Math.floor(lo / step) * step;
    hi = Math.ceil(hi / step) * step;
    const ticks: number[] = [];
    for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(Math.round(v * 100) / 100);
    return { lo, hi, ticks };
  }, [entries, weekly]);

  const x = (date: ISODate) => m.left + (diffDays(date, from) / span) * plotW;
  const xDay = (day: number) => m.left + (day / span) * plotW;
  const y = (v: number) => (scale ? m.top + (1 - (v - scale.lo) / (scale.hi - scale.lo)) * plotH : 0);

  const xTicks = useMemo(() => {
    const n = span <= 10 ? 2 : 3;
    return Array.from({ length: n + 1 }, (_, i) => Math.round((span * i) / n));
  }, [span]);

  const weekPath = smoothPath(weekly.map((w) => [xDay(w.x), y(w.average)]));
  const lastWeek = weekly.at(-1);
  const firstWeek = weekly[0];
  const areaPath =
    weekly.length > 1 && lastWeek && firstWeek
      ? `${weekPath} L${xDay(lastWeek.x).toFixed(1)},${m.top + plotH} L${xDay(firstWeek.x).toFixed(1)},${m.top + plotH} Z`
      : "";
  const activeWeek = active ? weekForDate(weekly, active.date, from) : null;

  function pick(clientX: number, rect: DOMRect) {
    if (entries.length === 0) return;
    const px = clientX - rect.left;
    let best = entries[0];
    let bestDist = Infinity;
    for (const e of entries) {
      const d = Math.abs(x(e.date) - px);
      if (d < bestDist) {
        best = e;
        bestDist = d;
      }
    }
    setActive(best);
  }

  const tooltipLeft = active ? Math.min(Math.max(x(active.date) - 80, 0), Math.max(0, width - 160)) : 0;

  return (
    <div ref={ref} className="relative select-none">
      {width > 0 && scale && (
        <svg
          width={width}
          height={height}
          className="block touch-pan-y"
          role="img"
          aria-label={tr("Gráfico de peso: pesajes diarios y media semanal", "Weight chart: daily weigh-ins and weekly average")}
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
              <stop offset="0" style={{ stopColor: "var(--accent-text)", stopOpacity: 0.3 }} />
              <stop offset="1" style={{ stopColor: "var(--accent-text)", stopOpacity: 0 }} />
            </linearGradient>
          </defs>
          {scale.ticks.map((t) => (
            <g key={t}>
              <line
                x1={m.left}
                x2={m.left + plotW}
                y1={Math.round(y(t)) + 0.5}
                y2={Math.round(y(t)) + 0.5}
                stroke="var(--grid)"
                strokeWidth={1}
                strokeDasharray="2 5"
              />
              <text x={m.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fontWeight={500} fill="var(--muted)" className="tabular">
                {fmtNum(t)}
              </text>
            </g>
          ))}
          {xTicks.map((d, i) => (
            <text
              key={d}
              x={xDay(d)}
              y={height - 6}
              fontSize={11}
              fontWeight={500}
              fill="var(--muted)"
              textAnchor={i === 0 ? "start" : i === xTicks.length - 1 ? "end" : "middle"}
            >
              {fmtDayMonth(addDays(from, d))}
            </text>
          ))}

          {areaPath && <path d={areaPath} fill={`url(#${gradient})`} className="fade-in" style={{ animationDuration: "900ms" }} />}

          {active && (
            <line
              x1={x(active.date)}
              x2={x(active.date)}
              y1={m.top}
              y2={m.top + plotH}
              stroke="var(--ink-2)"
              strokeWidth={1}
              strokeDasharray="3 4"
            />
          )}

          {entries.map((e) => {
            const on = active?.date === e.date;
            return (
              <circle
                key={e.date}
                cx={x(e.date)}
                cy={y(e.weightKg)}
                r={on ? 6 : 3}
                fill={on ? "var(--ink)" : e.fasted === false ? "none" : "var(--muted)"}
                opacity={on ? 1 : 0.55}
                stroke={on ? "var(--surface)" : e.fasted === false ? "var(--muted)" : "none"}
                strokeWidth={e.fasted === false && !on ? 1.5 : 2}
                style={{ transition: "r 260ms var(--spring-bouncy)" }}
              />
            );
          })}

          {/* Halo de la línea: un trazo ancho y tenue por debajo (sin filtros). */}
          {weekly.length > 1 && (
            <path d={weekPath} fill="none" stroke="var(--accent-text)" strokeWidth={10} strokeLinejoin="round" strokeLinecap="round" opacity={0.14} className="fade-in" />
          )}
          {weekly.length > 1 && (
            <path
              key={weekPath}
              d={weekPath}
              pathLength={1}
              fill="none"
              stroke="var(--accent-text)"
              strokeWidth={3}
              strokeLinejoin="round"
              strokeLinecap="round"
              className="line-draw"
            />
          )}
          {weekly.slice(0, -1).map((w) => (
            <circle key={w.start} cx={xDay(w.x)} cy={y(w.average)} r={3.5} fill="var(--surface)" stroke="var(--accent-text)" strokeWidth={2} />
          ))}
          {lastWeek && (
            <>
              <circle cx={xDay(lastWeek.x)} cy={y(lastWeek.average)} r={11} fill="var(--accent-text)" opacity={0.2} className="pop-in" style={{ transformOrigin: `${xDay(lastWeek.x)}px ${y(lastWeek.average)}px` }} />
              <circle cx={xDay(lastWeek.x)} cy={y(lastWeek.average)} r={5.5} fill="var(--accent-text)" stroke="var(--surface)" strokeWidth={2.5} />
              <text
                x={xDay(lastWeek.x) + 12}
                y={y(lastWeek.average)}
                dy="0.34em"
                fontSize={13}
                fontWeight={700}
                fill="var(--ink)"
                className="font-display tabular"
              >
                {fmtNum(Math.round(lastWeek.average * 10) / 10)}
              </text>
            </>
          )}
        </svg>
      )}
      {active && (
        <div
          className="glass pointer-events-none absolute top-0 w-40 rounded-2xl px-3 py-2 text-xs"
          style={{ left: tooltipLeft }}
          role="status"
        >
          <p className="font-medium text-ink-2">{fmtShortDate(active.date)}</p>
          <p className="tabular">
            <span className="font-display text-base font-bold">{fmtKg(active.weightKg)} kg</span>
            {active.note ? <span className="text-ink-2"> · {active.note}</span> : null}
            {active.fasted === false ? <span className="text-ink-2"> · {tr("fuera de la media", "not in average")}</span> : null}
          </p>
          {activeWeek && <p className="text-ink-2 tabular">
              {tr("Media semana", "Week average")}: {fmtKg(activeWeek.average)}
            </p>}
        </div>
      )}
    </div>
  );
}

/** Curva suave que pasa por todos los puntos (Catmull-Rom a Bézier, sin rebotes fuertes). */
function smoothPath(points: number[][]): string {
  if (points.length === 0) return "";
  const f = (n: number) => n.toFixed(1);
  let d = `M${f(points[0][0])},${f(points[0][1])}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const t = 0.18;
    d += ` C${f(p1[0] + (p2[0] - p0[0]) * t)},${f(p1[1] + (p2[1] - p0[1]) * t)} ${f(p2[0] - (p3[0] - p1[0]) * t)},${f(p2[1] - (p3[1] - p1[1]) * t)} ${f(p2[0])},${f(p2[1])}`;
  }
  return d;
}

function weekForDate(weekly: WeeklyPoint[], date: ISODate, from: ISODate): WeeklyPoint | null {
  const day = diffDays(date, from);
  for (const w of weekly) {
    const start = diffDays(w.start, from);
    if (day >= start && day < start + 7) return w;
  }
  return null;
}

export function WeightLegend() {
  return (
    <div className="flex items-center gap-4 text-xs text-ink-2">
      <span className="inline-flex items-center gap-1.5">
        <span className="inline-block size-2 rounded-full bg-muted opacity-70" aria-hidden />
        {tr("Pesaje diario", "Daily weigh-in")}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="inline-block size-2 rounded-full border-[1.5px] border-muted opacity-70" aria-hidden />
        {tr("No en ayunas", "Not fasted")}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="inline-block h-[3px] w-4 rounded-full bg-accent-text" aria-hidden />
        {tr("Media semanal", "Weekly average")}
      </span>
    </div>
  );
}
