// Quiz de objetivos: de unos pocos datos corporales a las calorías de mantenimiento
// y a una propuesta de macros según el objetivo. Funciones puras (se prueban solas).
//
// Mantenimiento = metabolismo basal (Mifflin-St Jeor) × factor de actividad. Es una
// estimación: la app lo dice y deja ajustar todo a mano antes de guardar.

import type { Macros } from "./nutrition";

export type Sex = "male" | "female";
export type Objective = "lose" | "maintain" | "gain";
export type Pace = "slow" | "steady" | "fast";

export const ACTIVITY_LEVELS = ["sedentary", "light", "moderate", "active", "very-active"] as const;
export type ActivityLevel = (typeof ACTIVITY_LEVELS)[number];

export const ACTIVITY_FACTOR: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  "very-active": 1.9,
};

/** Cuánto se resta o suma al mantenimiento, en % de las kcal. */
export const PACE_PERCENT: Record<Exclude<Objective, "maintain">, Record<Pace, number>> = {
  lose: { slow: 10, steady: 20, fast: 25 },
  gain: { slow: 5, steady: 10, fast: 15 },
};

/** Gramos de proteína por kg de peso según el objetivo. */
export const PROTEIN_PER_KG: Record<Objective, number> = { lose: 2, maintain: 1.8, gain: 1.8 };

/** La proteína no pasa de este % de las kcal (personas con mucho peso o pocas kcal). */
const PROTEIN_MAX_SHARE = 0.35;
/** Grasa: el mayor entre este % de las kcal y 0,6 g por kg (mínimo hormonal razonable). */
const FAT_SHARE = 0.25;
const FAT_MIN_PER_KG = 0.6;
/** Piso de kcal que la app propone sola. */
const MIN_KCAL: Record<Sex, number> = { female: 1200, male: 1500 };

export interface QuizBody {
  sex: Sex;
  age: number;
  heightCm: number;
  weightKg: number;
}

export interface QuizAnswers extends QuizBody {
  activity: ActivityLevel;
  objective: Objective;
  pace: Pace;
}

export const QUIZ_LIMITS = {
  age: { min: 14, max: 90 },
  heightCm: { min: 120, max: 230 },
  weightKg: { min: 30, max: 300 },
} as const;

export function quizBodyValid(b: Partial<QuizBody>): b is QuizBody {
  const within = (v: number | undefined, r: { min: number; max: number }) => v != null && Number.isFinite(v) && v >= r.min && v <= r.max;
  return (
    (b.sex === "male" || b.sex === "female") &&
    within(b.age, QUIZ_LIMITS.age) &&
    within(b.heightCm, QUIZ_LIMITS.heightCm) &&
    within(b.weightKg, QUIZ_LIMITS.weightKg)
  );
}

/** Metabolismo basal (kcal/día), Mifflin-St Jeor. */
export function basalKcal({ sex, age, heightCm, weightKg }: QuizBody): number {
  return 10 * weightKg + 6.25 * heightCm - 5 * age + (sex === "male" ? 5 : -161);
}

const roundTo = (n: number, step: number) => Math.round(n / step) * step;

/** Kcal de mantenimiento, redondeadas a 10. */
export function maintenanceKcal(a: QuizBody & { activity: ActivityLevel }): number {
  return roundTo(basalKcal(a) * ACTIVITY_FACTOR[a.activity], 10);
}

/** Cambio (%) respecto del mantenimiento: negativo para bajar, positivo para subir. */
export function adjustmentPercent(objective: Objective, pace: Pace): number {
  if (objective === "maintain") return 0;
  const pct = PACE_PERCENT[objective][pace];
  return objective === "lose" ? -pct : pct;
}

export interface SuggestedGoal extends Macros {
  maintenanceKcal: number;
  /** % aplicado sobre el mantenimiento (después del piso, puede ser menor al elegido). */
  adjustPct: number;
  /** El objetivo se subió hasta el piso de kcal. */
  raisedToFloor: boolean;
}

/** Reparto de macros para un total de kcal: proteína por kg, grasa mínima, el resto carbos. */
export function suggestMacros(kcal: number, weightKg: number, objective: Objective): Pick<Macros, "proteinG" | "fatG" | "carbsG"> {
  const proteinG = Math.round(Math.min(PROTEIN_PER_KG[objective] * weightKg, (kcal * PROTEIN_MAX_SHARE) / 4));
  const fatG = Math.round(Math.max((kcal * FAT_SHARE) / 9, FAT_MIN_PER_KG * weightKg));
  const carbsG = Math.max(0, Math.round((kcal - proteinG * 4 - fatG * 9) / 4));
  return { proteinG, fatG, carbsG };
}

export function suggestGoal(a: QuizAnswers): SuggestedGoal {
  const maintenance = maintenanceKcal(a);
  const wanted = roundTo(maintenance * (1 + adjustmentPercent(a.objective, a.pace) / 100), 10);
  const floor = MIN_KCAL[a.sex];
  const kcal = Math.max(wanted, a.objective === "lose" ? floor : 0);
  return {
    maintenanceKcal: maintenance,
    kcal,
    adjustPct: maintenance > 0 ? Math.round(((kcal - maintenance) / maintenance) * 100) : 0,
    raisedToFloor: kcal > wanted,
    ...suggestMacros(kcal, a.weightKg, a.objective),
  };
}

/** Gramos por kg de peso (null si no hay un peso válido). */
export function perKg(grams: number, weightKg: number | null | undefined): number | null {
  return weightKg != null && weightKg > 0 ? grams / weightKg : null;
}
