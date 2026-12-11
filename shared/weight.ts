// Registro de peso: medias semanales, diferencia contra la semana anterior y
// marcas de días (registrado / faltó / pendiente) para el modo "todos los días".

import { addDays, diffDays, type ISODate, startOfWeek, type WeekStart } from "./dates";

export type WeighMode = "free" | "daily";

export interface WeightEntry {
  date: ISODate;
  weightKg: number;
  note?: string | null;
  /** En ayunas (por defecto sí). Solo los pesajes en ayunas entran en medias y tendencias. */
  fasted?: boolean;
}

export function isFasted(e: Pick<WeightEntry, "fasted">): boolean {
  return e.fasted !== false;
}

/**
 * logged: hay registro · missed: se esperaba y no hay · pending: hoy, todavía sin registro
 * future: día que no llegó · off: no se espera registro (modo libre o antes de activar el diario)
 */
export type DayMark = "logged" | "missed" | "pending" | "future" | "off";

export interface WeekDay {
  date: ISODate;
  mark: DayMark;
  weightKg: number | null;
}

export interface WeightWeek {
  start: ISODate;
  end: ISODate;
  /** Registros de la semana, del más viejo al más nuevo. */
  entries: WeightEntry[];
  average: number | null;
  min: number | null;
  max: number | null;
  /** Diferencia de la media contra la semana anterior con registros. */
  change: number | null;
  previousStart: ISODate | null;
  /** true si la semana anterior con registros es justo la anterior. */
  previousIsAdjacent: boolean;
  days: WeekDay[];
  missedCount: number;
  isCurrent: boolean;
}

export interface WeightHistoryOptions {
  today: ISODate;
  weekStartsOn: WeekStart;
  mode: WeighMode;
  /** Desde cuándo rige el modo diario (para no marcar faltas anteriores). */
  dailySince: ISODate | null;
}

export function average(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function dayMark(date: ISODate, entry: WeightEntry | undefined, opts: WeightHistoryOptions): DayMark {
  if (entry) return "logged";
  if (date > opts.today) return "future";
  const expected = opts.mode === "daily" && opts.dailySince != null && date >= opts.dailySince;
  if (!expected) return "off";
  return date === opts.today ? "pending" : "missed";
}

/**
 * Agrupa los registros por semana. Devuelve todas las semanas desde la primera con
 * datos (o desde que se activó el modo diario) hasta la actual, de la más nueva a la
 * más vieja. Las semanas vacías se incluyen para poder mostrar faltas.
 */
export function buildWeightWeeks(entries: readonly WeightEntry[], opts: WeightHistoryOptions): WeightWeek[] {
  const byDate = new Map<ISODate, WeightEntry>();
  for (const e of entries) byDate.set(e.date, e);

  const dates = [...byDate.keys()].sort();
  const firstCandidates = [dates[0], opts.mode === "daily" ? opts.dailySince : null].filter(
    (d): d is ISODate => d != null && d <= opts.today,
  );
  if (firstCandidates.length === 0) return [];
  const first = firstCandidates.sort()[0];

  const currentStart = startOfWeek(opts.today, opts.weekStartsOn);
  const weeks: WeightWeek[] = [];
  let previousWithData: WeightWeek | null = null;

  for (let start = startOfWeek(first, opts.weekStartsOn); start <= currentStart; start = addDays(start, 7)) {
    const end = addDays(start, 6);
    const days: WeekDay[] = [];
    const weekEntries: WeightEntry[] = [];
    for (let i = 0; i < 7; i++) {
      const date = addDays(start, i);
      const entry = byDate.get(date);
      if (entry) weekEntries.push(entry);
      days.push({ date, mark: dayMark(date, entry, opts), weightKg: entry?.weightKg ?? null });
    }
    const weights = weekEntries.filter(isFasted).map((e) => e.weightKg);
    const avg = average(weights);
    const week: WeightWeek = {
      start,
      end,
      entries: weekEntries,
      average: avg,
      min: weights.length ? Math.min(...weights) : null,
      max: weights.length ? Math.max(...weights) : null,
      change: avg != null && previousWithData?.average != null ? avg - previousWithData.average : null,
      previousStart: avg != null ? (previousWithData?.start ?? null) : null,
      previousIsAdjacent: avg != null && previousWithData != null && diffDays(start, previousWithData.start) === 7,
      days,
      missedCount: days.filter((d) => d.mark === "missed").length,
      isCurrent: start === currentStart,
    };
    weeks.push(week);
    if (avg != null) previousWithData = week;
  }

  return weeks.reverse();
}

/** Último registro (por fecha). */
export function latestEntry(entries: readonly WeightEntry[]): WeightEntry | null {
  let latest: WeightEntry | null = null;
  for (const e of entries) if (!latest || e.date > latest.date) latest = e;
  return latest;
}

/** Racha de días seguidos con registro, terminando hoy o ayer. */
export function currentStreak(entries: readonly WeightEntry[], today: ISODate): number {
  const dates = new Set(entries.map((e) => e.date));
  let day = dates.has(today) ? today : addDays(today, -1);
  let streak = 0;
  while (dates.has(day)) {
    streak += 1;
    day = addDays(day, -1);
  }
  return streak;
}

/**
 * Peso con el que se mide un día: el último registro hasta ese día. Si el día es
 * anterior al primer registro, el más viejo que haya. null si no hay ninguno.
 */
export function weightForDate(entries: readonly WeightEntry[], date: ISODate): WeightEntry | null {
  // Se prefieren los pesajes en ayunas; si no hay ninguno, vale cualquiera.
  const fasted = entries.filter(isFasted);
  const pool = fasted.length > 0 ? fasted : entries;
  let before: WeightEntry | null = null;
  let first: WeightEntry | null = null;
  for (const e of pool) {
    if (e.date <= date && (!before || e.date > before.date)) before = e;
    if (!first || e.date < first.date) first = e;
  }
  return before ?? first;
}
