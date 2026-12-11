// Seguimiento de progreso: medidas (cintura), fuerza (1RM estimado) y el resumen
// semanal que cruza peso, cintura, fuerza y comida. Todo puro: lo usan la app, la
// API y el MCP.

import { addDays, type ISODate, startOfWeek, type WeekStart } from "./dates";
import { average, isFasted, type WeightEntry } from "./weight";

// ---------------------------------------------------------------------------
// Medidas
// ---------------------------------------------------------------------------

export const MEASURE_TYPES = ["waist", "chest", "arm", "thigh", "hips", "neck"] as const;
export type MeasureType = (typeof MEASURE_TYPES)[number];
/** La cintura es la medida principal; el resto se carga desde "Más medidas". */
export const EXTRA_MEASURE_TYPES = MEASURE_TYPES.filter((t) => t !== "waist") as readonly MeasureType[];

export interface MeasurementEntry {
  date: ISODate;
  type: MeasureType;
  valueCm: number;
  note?: string | null;
}

/** Umbrales de "igual": ±0,2 kg de media semanal y ±0,3 cm de cintura. */
export const WEIGHT_SAME_KG = 0.2;
export const WAIST_SAME_CM = 0.3;

export type Direction = "down" | "same" | "up";

export function direction(change: number, tolerance: number): Direction {
  if (change < -tolerance) return "down";
  if (change > tolerance) return "up";
  return "same";
}

/**
 * Lectura rápida de una semana contra la anterior, cruzando peso y cintura:
 *  baja/baja → grasa · sube o igual / baja o igual → agua o músculo ·
 *  sube/sube → grasa que sube · baja/sube → medición dudosa.
 * Las combinaciones que la tabla no cubre (peso baja con cintura igual, cintura que
 * sube con peso igual, todo igual) tienen una lectura neutra.
 */
export type ProgressReading = "fat_loss" | "water_or_muscle" | "fat_gain" | "doubtful" | "weight_down" | "waist_up" | "steady";

export function progressReading(weightChangeKg: number, waistChangeCm: number): ProgressReading {
  const w = direction(weightChangeKg, WEIGHT_SAME_KG);
  const c = direction(waistChangeCm, WAIST_SAME_CM);
  if (w === "down" && c === "down") return "fat_loss";
  if (w === "down" && c === "up") return "doubtful";
  if (w === "up" && c === "up") return "fat_gain";
  if (w === "down") return "weight_down";
  if (c === "up") return "waist_up";
  if (w === "same" && c === "same") return "steady";
  return "water_or_muscle";
}

export interface WeeklyMeasure {
  weekStart: ISODate;
  type: MeasureType;
  /** Última medida de la semana. */
  lastCm: number;
  lastDate: ISODate;
  /** Contra la última medida de la semana anterior con datos; null si no hay. */
  changeCm: number | null;
  /** La semana comparada es justo la anterior. */
  previousIsAdjacent: boolean;
}

/** Última medida de cada semana y su diferencia con la semana anterior que tenga datos. */
export function weeklyMeasures(
  entries: readonly MeasurementEntry[],
  weekStartsOn: WeekStart,
  type?: MeasureType,
): WeeklyMeasure[] {
  const out: WeeklyMeasure[] = [];
  const types = type ? [type] : MEASURE_TYPES;
  for (const t of types) {
    const byWeek = new Map<ISODate, MeasurementEntry>();
    for (const e of entries) {
      if (e.type !== t) continue;
      const week = startOfWeek(e.date, weekStartsOn);
      const prev = byWeek.get(week);
      if (!prev || e.date > prev.date) byWeek.set(week, e);
    }
    const weeks = [...byWeek.keys()].sort();
    let previous: { week: ISODate; value: number } | null = null;
    for (const week of weeks) {
      const e = byWeek.get(week)!;
      out.push({
        weekStart: week,
        type: t,
        lastCm: e.valueCm,
        lastDate: e.date,
        changeCm: previous ? round(e.valueCm - previous.value, 1) : null,
        previousIsAdjacent: previous != null && addDays(previous.week, 7) === week,
      });
      previous = { week, value: e.valueCm };
    }
  }
  return out.sort((a, b) => a.weekStart.localeCompare(b.weekStart) || a.type.localeCompare(b.type));
}

// ---------------------------------------------------------------------------
// Fuerza
// ---------------------------------------------------------------------------

export interface LiftEntry {
  date: ISODate;
  exerciseId: string;
  weightKg: number;
  reps: number;
  rir?: number | null;
}

/** 1RM estimado (Epley), sin redondear: weightKg × (1 + reps / 30). */
export function epley(weightKg: number, reps: number): number {
  return weightKg * (1 + reps / 30);
}

/** Redondea a 0,5 kg, que es lo que se muestra. */
export function roundHalf(value: number): number {
  return Math.round(value * 2) / 2;
}

export function e1rm(weightKg: number, reps: number): number {
  return roundHalf(epley(weightKg, reps));
}

export interface WeeklyBestLift {
  weekStart: ISODate;
  exerciseId: string;
  /** La serie de la semana con mayor 1RM estimado. */
  best: LiftEntry;
  e1rmKg: number;
}

/** Mejor serie (mayor 1RM estimado) de cada semana, por ejercicio. */
export function weeklyBestLifts(lifts: readonly LiftEntry[], weekStartsOn: WeekStart): WeeklyBestLift[] {
  const best = new Map<string, { lift: LiftEntry; raw: number; weekStart: ISODate }>();
  for (const l of lifts) {
    const weekStart = startOfWeek(l.date, weekStartsOn);
    const key = `${weekStart}|${l.exerciseId}`;
    const raw = epley(l.weightKg, l.reps);
    const prev = best.get(key);
    if (!prev || raw > prev.raw || (raw === prev.raw && l.date > prev.lift.date)) best.set(key, { lift: l, raw, weekStart });
  }
  return [...best.values()]
    .map(({ lift, raw, weekStart }) => ({ weekStart, exerciseId: lift.exerciseId, best: lift, e1rmKg: roundHalf(raw) }))
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart) || a.exerciseId.localeCompare(b.exerciseId));
}

export interface ExerciseStrength {
  /** Última serie registrada del ejercicio. */
  latest: LiftEntry;
  e1rmKg: number;
  /** 1RM estimado de hace 4 semanas (la mejor serie hasta esa fecha dentro de la ventana), o null. */
  e1rmFourWeeksAgoKg: number | null;
  /** Diferencia contra hace 4 semanas; null si no hay con qué comparar. */
  changeKg: number | null;
}

/**
 * Estado de un ejercicio: última serie, su 1RM estimado y la diferencia contra "hace 4
 * semanas" (la serie más cercana a esa fecha, dentro de ±7 días; si no hay, la más
 * vieja de las 4 a 5 semanas previas).
 */
export function exerciseStrength(lifts: readonly LiftEntry[]): ExerciseStrength | null {
  if (lifts.length === 0) return null;
  const sorted = [...lifts].sort((a, b) => a.date.localeCompare(b.date));
  const latest = sorted[sorted.length - 1];
  const target = addDays(latest.date, -28);
  let reference: LiftEntry | null = null;
  let bestGap = Infinity;
  for (const l of sorted) {
    if (l.date >= latest.date) continue;
    const gap = Math.abs(daysBetween(l.date, target));
    if (gap <= 7 && gap < bestGap) {
      reference = l;
      bestGap = gap;
    }
  }
  const now = e1rm(latest.weightKg, latest.reps);
  const before = reference ? e1rm(reference.weightKg, reference.reps) : null;
  return {
    latest,
    e1rmKg: now,
    e1rmFourWeeksAgoKg: before,
    changeKg: before != null ? round(now - before, 1) : null,
  };
}

function daysBetween(a: ISODate, b: ISODate): number {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
}

// ---------------------------------------------------------------------------
// Resumen semanal
// ---------------------------------------------------------------------------

export interface SummaryDay {
  date: ISODate;
  kcal: number;
  proteinG: number;
  entryCount: number;
}

export interface SummaryExercise {
  id: string;
  name: string;
  isKey: boolean;
}

export interface ProgressSummaryInput {
  today: ISODate;
  weekStartsOn: WeekStart;
  /** Cuántas semanas incluir, contando la actual (1 a 26). */
  weeks: number;
  weights: readonly WeightEntry[];
  measurements: readonly MeasurementEntry[];
  lifts: readonly LiftEntry[];
  exercises: readonly SummaryExercise[];
  days: readonly SummaryDay[];
  photos: readonly { date: ISODate }[];
}

export interface ProgressSummaryWeek {
  weekStart: ISODate;
  /** La semana todavía no terminó. */
  current: boolean;
  /** Media de los pesajes en ayunas (los demás quedan afuera). */
  weightAvgKg: number | null;
  /** Pesajes en ayunas usados en la media. */
  weighIns: number;
  /** Pesajes de la semana que no son en ayunas y quedaron afuera. */
  excludedWeighIns: number;
  waistCm: number | null;
  waistChangeCm: number | null;
  weightChangeKg: number | null;
  reading: ProgressReading | null;
  /** Promedio de los días con comidas cargadas. */
  kcalAvg: number | null;
  proteinAvgG: number | null;
  loggedDays: number;
  keyLifts: { exercise: string; e1rmKg: number }[];
  photos: number;
  photoDates: ISODate[];
}

export function buildProgressSummary(input: ProgressSummaryInput): ProgressSummaryWeek[] {
  const n = Math.min(26, Math.max(1, Math.floor(input.weeks)));
  const currentStart = startOfWeek(input.today, input.weekStartsOn);
  const starts = Array.from({ length: n }, (_, i) => addDays(currentStart, -7 * (n - 1 - i)));
  const weekOf = (date: ISODate) => startOfWeek(date, input.weekStartsOn);

  // Para el cambio de la primera semana pedida hace falta la anterior con datos: se
  // calcula sobre todo el historial y después se recorta.
  const weightByWeek = new Map<ISODate, number[]>();
  const nonFastedByWeek = new Map<ISODate, number>();
  for (const w of input.weights) {
    const k = weekOf(w.date);
    if (isFasted(w)) weightByWeek.set(k, [...(weightByWeek.get(k) ?? []), w.weightKg]);
    else nonFastedByWeek.set(k, (nonFastedByWeek.get(k) ?? 0) + 1);
  }
  const weightAvgs = new Map<ISODate, number>();
  for (const [k, v] of weightByWeek) weightAvgs.set(k, average(v)!);
  const orderedWeightWeeks = [...weightAvgs.keys()].sort();

  const waist = new Map(weeklyMeasures(input.measurements, input.weekStartsOn, "waist").map((m) => [m.weekStart, m]));
  const bests = weeklyBestLifts(input.lifts, input.weekStartsOn);
  const keyIds = new Map(input.exercises.filter((e) => e.isKey).map((e) => [e.id, e.name]));

  return starts.map((weekStart) => {
    const avg = weightAvgs.get(weekStart) ?? null;
    let weightChange: number | null = null;
    if (avg != null) {
      const prevWeek = [...orderedWeightWeeks].reverse().find((k) => k < weekStart);
      if (prevWeek) weightChange = round(avg - weightAvgs.get(prevWeek)!, 2);
    }
    const w = waist.get(weekStart);
    const logged = input.days.filter((d) => weekOf(d.date) === weekStart && d.entryCount > 0);
    const photos = input.photos.filter((p) => weekOf(p.date) === weekStart).map((p) => p.date).sort();
    return {
      weekStart,
      current: weekStart === currentStart,
      weightAvgKg: avg != null ? round(avg, 2) : null,
      weighIns: weightByWeek.get(weekStart)?.length ?? 0,
      excludedWeighIns: nonFastedByWeek.get(weekStart) ?? 0,
      waistCm: w?.lastCm ?? null,
      waistChangeCm: w?.changeCm ?? null,
      weightChangeKg: weightChange,
      reading: weightChange != null && w?.changeCm != null ? progressReading(weightChange, w.changeCm) : null,
      kcalAvg: logged.length ? Math.round(logged.reduce((a, d) => a + d.kcal, 0) / logged.length) : null,
      proteinAvgG: logged.length ? Math.round(logged.reduce((a, d) => a + d.proteinG, 0) / logged.length) : null,
      loggedDays: logged.length,
      keyLifts: bests
        .filter((b) => b.weekStart === weekStart && keyIds.has(b.exerciseId))
        .map((b) => ({ exercise: keyIds.get(b.exerciseId)!, e1rmKg: b.e1rmKg })),
      photos: photos.length,
      photoDates: photos,
    };
  });
}

function round(value: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}
