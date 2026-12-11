// Estimación del mantenimiento real a partir de la media semanal de peso y de lo
// que se comió en esas mismas semanas.
//
//   gasto ≈ kcal promedio por día − (tendencia en kg/semana × 7700 kcal/kg ÷ 7)
//
// Si la media semanal se mantiene estable, el promedio de kcal ya es el
// mantenimiento. Solo se usan semanas completas (la actual queda afuera).

import { addDays, diffDays, type ISODate, startOfWeek, type WeekStart } from "./dates";
import { average, isFasted, type WeightEntry } from "./weight";

export const KCAL_PER_KG = 7700;
/** Por debajo de esta tendencia (kg/semana) consideramos el peso estable. */
export const STABLE_KG_PER_WEEK = 0.1;
export const MIN_WEEKS = 2;
export const MIN_LOGGED_DAYS = 7;

export interface DailyIntake {
  date: ISODate;
  kcal: number;
  entryCount: number;
}

export interface MaintenanceInput {
  weights: readonly WeightEntry[];
  intakes: readonly DailyIntake[];
  today: ISODate;
  weekStartsOn: WeekStart;
  /** Cuántas semanas completas mirar como máximo (por defecto 4). */
  maxWeeks?: number;
}

export type Confidence = "baja" | "media" | "alta";

export type MaintenanceEstimate =
  | {
      status: "insufficient";
      weeksWithWeight: number;
      loggedDays: number;
    }
  | {
      status: "ok";
      /** Mantenimiento estimado (kcal/día). */
      tdee: number;
      /** Promedio de kcal en los días con comidas cargadas. */
      avgIntake: number;
      /** Tendencia de la media semanal (kg por semana; negativo = bajando). */
      slopeKgPerWeek: number;
      stable: boolean;
      confidence: Confidence;
      weeksUsed: number;
      loggedDays: number;
      totalDays: number;
      from: ISODate;
      to: ISODate;
      weeklyAverages: { start: ISODate; average: number; count: number }[];
    };

/** Pendiente por mínimos cuadrados. */
export function linearSlope(points: readonly { x: number; y: number }[]): number {
  const n = points.length;
  if (n < 2) return 0;
  const mx = points.reduce((a, p) => a + p.x, 0) / n;
  const my = points.reduce((a, p) => a + p.y, 0) / n;
  let num = 0;
  let den = 0;
  for (const p of points) {
    num += (p.x - mx) * (p.y - my);
    den += (p.x - mx) ** 2;
  }
  return den === 0 ? 0 : num / den;
}

export function estimateMaintenance(input: MaintenanceInput): MaintenanceEstimate {
  const maxWeeks = input.maxWeeks ?? 4;
  const currentStart = startOfWeek(input.today, input.weekStartsOn);

  const byWeek = new Map<ISODate, number[]>();
  for (const w of input.weights.filter(isFasted)) {
    const start = startOfWeek(w.date, input.weekStartsOn);
    if (start >= currentStart) continue;
    const list = byWeek.get(start) ?? [];
    list.push(w.weightKg);
    byWeek.set(start, list);
  }

  const weeks = [...byWeek.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .slice(-maxWeeks)
    .map(([start, values]) => ({ start, average: average(values) as number, count: values.length }));

  const from = weeks[0]?.start;
  const to = weeks.length ? addDays(weeks[weeks.length - 1].start, 6) : undefined;
  const intakeDays =
    from && to ? input.intakes.filter((d) => d.entryCount > 0 && d.date >= from && d.date <= to) : [];

  if (weeks.length < MIN_WEEKS || intakeDays.length < MIN_LOGGED_DAYS || !from || !to) {
    return { status: "insufficient", weeksWithWeight: weeks.length, loggedDays: intakeDays.length };
  }

  const slopeKgPerWeek = linearSlope(weeks.map((w) => ({ x: diffDays(w.start, from) / 7, y: w.average })));
  const avgIntake = average(intakeDays.map((d) => d.kcal)) as number;
  const tdee = avgIntake - (slopeKgPerWeek * KCAL_PER_KG) / 7;
  const totalDays = diffDays(to, from) + 1;
  const coverage = intakeDays.length / totalDays;

  let confidence: Confidence = "baja";
  if (weeks.length >= 4 && coverage >= 0.8) confidence = "alta";
  else if (weeks.length >= 3 && coverage >= 0.6) confidence = "media";

  return {
    status: "ok",
    tdee,
    avgIntake,
    slopeKgPerWeek,
    stable: Math.abs(slopeKgPerWeek) <= STABLE_KG_PER_WEEK,
    confidence,
    weeksUsed: weeks.length,
    loggedDays: intakeDays.length,
    totalDays,
    from,
    to,
    weeklyAverages: weeks,
  };
}

export type CalorieTarget = "maintain" | "cut-025" | "cut-05";

export const CALORIE_TARGET_LABELS: Record<CalorieTarget, string> = {
  maintain: "Mantener el peso",
  "cut-025": "Bajar ~0,25 kg por semana",
  "cut-05": "Bajar ~0,5 kg por semana",
};

/** kcal diarias sugeridas para un objetivo, redondeadas a 10. */
export function suggestedCalories(tdee: number, target: CalorieTarget): number {
  const weeklyKg = target === "maintain" ? 0 : target === "cut-025" ? 0.25 : 0.5;
  return Math.round((tdee - (weeklyKg * KCAL_PER_KG) / 7) / 10) * 10;
}
