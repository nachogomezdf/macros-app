// Entrenamiento: qué sesión toca, cómo se compara lo hecho con lo planificado y
// las sugerencias de sobrecarga. Lógica pura (la usan el Worker, la app y las pruebas).

import { addDays, diffDays, type ISODate } from "./dates";
import { e1rm, epley, type LiftEntry, roundHalf, weeklyBestLifts } from "./progress";
import { normalizeName, type ParsedPlan, type PlanDay, type PlanExercise, type PlanTarget, PLAN_WEEKS, totalSets } from "./training-plan";

// ---------------------------------------------------------------------------
// Tipos que viajan por la API
// ---------------------------------------------------------------------------

export type SessionKind = "main" | "extra" | "free";
export type SessionStatus = "planned" | "in_progress" | "done" | "skipped";
export type SetLogRole = "top" | "backoff" | "normal" | "drop";

export interface SetLogDTO {
  id: string;
  sessionId: string;
  /** Clave del ejercicio dentro del plan ("d1.3"); null en sesiones libres. */
  planExerciseKey: string | null;
  exerciseId: string;
  setIndex: number;
  role: SetLogRole;
  weightKg: number;
  reps: number;
  rir: number | null;
  completedAt: number;
  note: string | null;
}

export interface TrainingSessionDTO {
  id: string;
  blockId: string | null;
  planVersionId: string | null;
  kind: SessionKind;
  dayNumber: number | null;
  week: number | null;
  /** Orden dentro del bloque (solo sesiones principales). */
  seq: number | null;
  plannedDate: ISODate | null;
  /** Fecha real en que se hizo (o se empezó). */
  date: ISODate | null;
  status: SessionStatus;
  startedAt: number | null;
  finishedAt: number | null;
  note: string | null;
  sets: SetLogDTO[];
}

export interface TrainingBlockDTO {
  id: string;
  planVersionId: string;
  startDate: ISODate;
  plannedEndDate: ISODate;
  status: "active" | "done";
  cycleOrder: number[];
}

export interface TrainingSettingsDTO {
  driveFileId: string | null;
  sheetName: string | null;
  /** Orden de las sesiones principales de un ciclo (números de DÍA). Vacío = el de por defecto. */
  cycleOrder: number[];
  /** Incremento de mancuernas y aislamiento, en kg. */
  dumbbellIncrementKg: number;
  /** Peso máximo que se puede cargar en la barra. */
  barMaxKg: number;
  lastCheckedAt: number | null;
}

export interface PlanVersionDTO {
  id: string;
  driveFileId: string | null;
  sheetName: string;
  sheetNames: string[];
  phase: string | null;
  title: string | null;
  notes: string | null;
  importedAt: number;
  driveModifiedTime: string | null;
  source: "drive" | "upload";
  plan: ParsedPlan;
}

export interface WeightOverrideDTO {
  exerciseId: string;
  /** [top, volumen] o [peso] para series simples. */
  weightsKg: number[];
  reason: string;
  sourceSessionId: string | null;
  createdAt: number;
}

export interface LastPerformance {
  date: ISODate;
  sets: { role: SetLogRole; weightKg: number; reps: number; rir: number | null }[];
}

// ---------------------------------------------------------------------------
// Días del ciclo
// ---------------------------------------------------------------------------

const LEG_RE = /pierna|leg|cu[aá]drice|isquio|gl[uú]teo/i;

export const isLegDay = (day: Pick<PlanDay, "name" | "subtitle">) => LEG_RE.test(day.name);

/** Días principales: los que no son de cardio ni opcionales. */
export const mainDays = (plan: Pick<ParsedPlan, "days">) => plan.days.filter((d) => !d.isCardio && !d.optional && d.exercises.length > 0);

/** Días de relleno: brazos opcional, cardio. Se ofrecen en los días libres y no bloquean el avance. */
export const fillerDays = (plan: Pick<ParsedPlan, "days">) => plan.days.filter((d) => (d.isCardio || d.optional) && d.exercises.length > 0);

/**
 * Orden por defecto de un ciclo: los días principales por número, empezando por pierna y acomodados para que
 * nunca queden dos de pierna seguidos (tampoco entre el último y el primero del ciclo siguiente).
 */
export function defaultCycleOrder(plan: Pick<ParsedPlan, "days">): number[] {
  const days = mainDays(plan);
  const legs = days.filter(isLegDay);
  const rest = days.filter((d) => !isLegDay(d));
  if (legs.length === 0 || rest.length === 0) return days.map((d) => d.dayNumber);
  const out: number[] = [];
  // Arranca con pierna (descansado para lo más pesado): Pierna A → Torso A → Pierna B → Torso B.
  while (legs.length || rest.length) {
    if (legs.length) out.push(legs.shift()!.dayNumber);
    if (rest.length) out.push(rest.shift()!.dayNumber);
  }
  return out;
}

/** Orden efectivo: el configurado si todos sus días existen, si no el de por defecto. */
export function effectiveCycleOrder(plan: Pick<ParsedPlan, "days">, configured: number[]): number[] {
  const valid = new Set(mainDays(plan).map((d) => d.dayNumber));
  const clean = configured.filter((n) => valid.has(n));
  // Tiene que nombrar cada día principal una vez; si no, el de por defecto.
  return clean.length === valid.size && new Set(clean).size === clean.length ? clean : defaultCycleOrder(plan);
}

/** Desfases de días dentro de una semana para N sesiones (4 → sáb, dom, mar, mié si arranca en sábado). */
export function weekOffsets(n: number): number[] {
  const presets: Record<number, number[]> = { 1: [0], 2: [0, 3], 3: [0, 2, 4], 4: [0, 1, 3, 4], 5: [0, 1, 2, 4, 5], 6: [0, 1, 2, 3, 4, 5], 7: [0, 1, 2, 3, 4, 5, 6] };
  return presets[n] ?? Array.from({ length: n }, (_, i) => Math.floor((i * 7) / n));
}

export interface BlockSlot {
  seq: number;
  week: number;
  dayNumber: number;
  plannedDate: ISODate;
}

/** Las sesiones principales de un bloque de 4 semanas, con su fecha guía. */
export function blockSlots(startDate: ISODate, cycleOrder: number[], plannedDates?: ISODate[]): BlockSlot[] {
  const offsets = weekOffsets(cycleOrder.length);
  const out: BlockSlot[] = [];
  for (let w = 0; w < PLAN_WEEKS; w++)
    cycleOrder.forEach((dayNumber, i) => {
      const seq = w * cycleOrder.length + i;
      out.push({ seq, week: w + 1, dayNumber, plannedDate: plannedDates?.[seq] ?? addDays(startDate, w * 7 + offsets[i]) });
    });
  return out;
}

// ---------------------------------------------------------------------------
// Qué sesión toca
// ---------------------------------------------------------------------------

export interface NextSession {
  session: TrainingSessionDTO;
  /** Si se adelantó una de torso para no hacer dos de pierna seguidas, la que quedó para después. */
  swappedWith: TrainingSessionDTO | null;
  week: number;
  /** Sesiones hechas menos sesiones con fecha guía hasta hoy: >0 adelantado, <0 atrasado. */
  pace: number;
}

const doneFirst = (a: TrainingSessionDTO, b: TrainingSessionDTO) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0);

export function nextSession(sessions: TrainingSessionDTO[], plan: Pick<ParsedPlan, "days"> | null, today: ISODate): NextSession | null {
  const main = sessions.filter((s) => s.kind === "main" && s.seq != null).sort((a, b) => a.seq! - b.seq!);
  if (main.length === 0) return null;
  const done = main.filter((s) => s.status === "done" || s.status === "skipped");
  // La de hoy cuenta recién al día siguiente (o al hacerla): no es atraso ni adelanto.
  const due = main.filter((s) => s.plannedDate != null && (s.plannedDate < today || (s.plannedDate === today && done.includes(s)))).length;
  const pace = done.length - due;
  const inProgress = main.find((s) => s.status === "in_progress");
  const pending = main.filter((s) => s.status === "planned");
  let pick = inProgress ?? pending[0];
  if (!pick) return null;
  let swappedWith: TrainingSessionDTO | null = null;
  if (!inProgress && plan) {
    const dayOf = (s: TrainingSessionDTO) => plan.days.find((d) => d.dayNumber === s.dayNumber);
    const last = sessions.filter((s) => s.status === "done" && s.kind === "main").sort(doneFirst)[0];
    const pickDay = dayOf(pick);
    const lastDay = last ? dayOf(last) : undefined;
    if (pickDay && lastDay && isLegDay(pickDay) && isLegDay(lastDay)) {
      const alt = pending.find((s) => s.week === pick.week && s !== pick && !isLegDay(dayOf(s) ?? { name: "", subtitle: null }));
      if (alt) {
        swappedWith = pick;
        pick = alt;
      }
    }
  }
  return { session: pick, swappedWith, week: pick.week ?? 1, pace };
}

/** Semana del plan: avanza al completar las sesiones principales del ciclo, no por fecha. */
export function currentWeek(sessions: TrainingSessionDTO[]): number {
  const main = sessions.filter((s) => s.kind === "main");
  if (main.length === 0) return 1;
  const pending = main.filter((s) => s.status === "planned" || s.status === "in_progress");
  if (pending.length === 0) return PLAN_WEEKS + 1;
  return Math.min(...pending.map((s) => s.week ?? 1));
}

// ---------------------------------------------------------------------------
// Series planificadas de un ejercicio
// ---------------------------------------------------------------------------

export interface PlannedSet {
  setIndex: number;
  role: SetLogRole;
  weightKg: number | null;
  repsMin: number | null;
  repsMax: number | null;
}

/** Barra olímpica en básicos: suben de a 2,5 kg y tienen el tope de discos. */
export function isBarbellBasic(name: string): boolean {
  const n = normalizeName(name);
  if (/una pierna|unilateral|mancuerna/.test(n)) return false;
  return /press (de )?banca con barra|press banca$|remo con barra|peso muerto|rumano|hip thrust|sentadilla con barra|press militar con barra/.test(n);
}

/** Peso del plan (o el ajustado por una sugerencia) para cada rol. */
export function plannedWeights(exercise: PlanExercise, override?: WeightOverrideDTO | null): { top: number | null; backoff: number | null } {
  const w = override?.weightsKg.length ? override.weightsKg : exercise.weightsKg;
  const top = w[0] ?? null;
  return { top, backoff: w[1] ?? top };
}

export function plannedSets(exercise: PlanExercise, week: number, override?: WeightOverrideDTO | null): PlannedSet[] {
  const target = exercise.targets[week - 1];
  if (!target) return [];
  const weights = plannedWeights(exercise, override);
  const out: PlannedSet[] = [];
  let i = 0;
  for (const g of target.groups)
    for (let k = 0; k < g.sets; k++)
      out.push({ setIndex: i++, role: g.role, weightKg: g.role === "backoff" ? weights.backoff : weights.top, repsMin: g.repsMin, repsMax: g.repsMax });
  if (target.dropSet && out.length) {
    const last = out[out.length - 1];
    out.push({ setIndex: i, role: "drop", weightKg: dropWeight(last.weightKg, exercise.weightsKg), repsMin: null, repsMax: null });
  }
  return out;
}

/** Peso sugerido del drop set: el último de la lista del Excel si hay tres o más, si no −25 %. */
export function dropWeight(weightKg: number | null, listed: number[]): number | null {
  if (weightKg == null) return null;
  if (listed.length >= 3) return listed[listed.length - 1];
  return roundHalf(weightKg * 0.75);
}

// ---------------------------------------------------------------------------
// Cumplimiento
// ---------------------------------------------------------------------------

export type Compliance = "ok" | "close" | "miss" | "none";

/** Una serie: verde si llegó a las reps (y el RIR no quedó muy por encima), amarillo a 1 rep, rojo si no. */
export function setCompliance(set: Pick<SetLogDTO, "reps" | "rir">, plan: Pick<PlannedSet, "repsMin">, target?: Pick<PlanTarget, "rirMax"> | null): Compliance {
  if (plan.repsMin == null) return "ok";
  const rirOk = set.rir == null || target?.rirMax == null || set.rir <= target.rirMax + 1;
  if (set.reps >= plan.repsMin && rirOk) return "ok";
  if (set.reps >= plan.repsMin - 1) return "close";
  return "miss";
}

/** Un ejercicio en una sesión: el peor de sus series de trabajo; gris si no se hizo. */
export function exerciseCompliance(exercise: PlanExercise, week: number, sets: SetLogDTO[]): Compliance {
  const work = sets.filter((s) => s.role !== "drop").sort((a, b) => a.setIndex - b.setIndex);
  if (work.length === 0) return "none";
  const planned = plannedSets(exercise, week).filter((p) => p.role !== "drop");
  const target = exercise.targets[week - 1];
  let worst: Compliance = "ok";
  const rank = { ok: 0, close: 1, miss: 2, none: 3 } as const;
  planned.forEach((p, i) => {
    const s = work.find((x) => x.setIndex === p.setIndex) ?? work[i];
    const c: Compliance = s ? setCompliance(s, p, target) : "miss";
    if (rank[c] > rank[worst]) worst = c;
  });
  return worst;
}

// ---------------------------------------------------------------------------
// Volumen hecho
// ---------------------------------------------------------------------------

/** Series de trabajo hechas por grupo (el drop set no suma una serie). */
export function doneVolume(sets: Pick<SetLogDTO, "exerciseId" | "role">[], groupOf: (exerciseId: string) => string | null): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of sets) {
    if (s.role === "drop") continue;
    const g = groupOf(s.exerciseId);
    if (g) out[g] = (out[g] ?? 0) + 1;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Motor de sobrecarga (sugiere; nunca cambia el plan)
// ---------------------------------------------------------------------------

export interface OverloadConfig {
  dumbbellIncrementKg: number;
  barMaxKg: number;
}

export type SuggestionKind = "increase" | "cap" | "decrease" | "strength_drop";

export interface Suggestion {
  kind: SuggestionKind;
  exerciseId: string | null;
  exerciseName: string | null;
  /** Pesos actuales y propuestos ([top, volumen] o [peso]). */
  fromKg: number[];
  toKg: number[];
  message: string;
}

const fmtKgList = (w: number[]) => w.map((x) => String(x).replace(".", ",")).join("-") + " kg";

export function bumpWeights(name: string, current: number[], cfg: OverloadConfig): { weights: number[]; capped: boolean } {
  const basic = isBarbellBasic(name);
  const inc = basic ? 2.5 : cfg.dumbbellIncrementKg;
  const weights = current.map((w) => roundHalf(w + inc));
  const capped = basic && weights[0] > cfg.barMaxKg;
  return { weights, capped };
}

/**
 * Regla 2: si en alguna serie hizo reps ≥ máximo + 3 con el peso planificado (o un RIR ≥ el
 * planificado + 3), subir el peso en la próxima sesión de ese ejercicio. Las dos partes si es
 * top set + volumen. Regla 5: si el básico supera el tope de la barra, proponer reps o una variante.
 */
export function sessionSuggestions(
  day: PlanDay,
  week: number,
  sets: SetLogDTO[],
  exerciseIdOf: (e: PlanExercise) => string | null,
  overrides: Map<string, WeightOverrideDTO>,
  cfg: OverloadConfig,
): Suggestion[] {
  const out: Suggestion[] = [];
  for (const e of day.exercises) {
    const exerciseId = exerciseIdOf(e);
    if (!exerciseId || e.isCardio) continue;
    const mine = sets.filter((s) => s.planExerciseKey === e.key && s.role !== "drop");
    if (mine.length === 0) continue;
    const target = e.targets[week - 1];
    if (!target) continue;
    const override = overrides.get(exerciseId);
    const planned = plannedSets(e, week, override);
    const crushed = mine.some((s) => {
      const p = planned.find((x) => x.setIndex === s.setIndex) ?? planned.find((x) => x.role === s.role);
      if (!p || p.repsMax == null) return false;
      const heavyEnough = p.weightKg == null || s.weightKg >= p.weightKg;
      const rirHigh = s.rir != null && target.rirMax != null && s.rir >= target.rirMax + 3;
      return heavyEnough && (s.reps >= p.repsMax + 3 || rirHigh);
    });
    if (!crushed) continue;
    const w = plannedWeights(e, override);
    const current = [w.top, ...(e.weightsKg.length > 1 || (override?.weightsKg.length ?? 0) > 1 ? [w.backoff] : [])].filter((x): x is number => x != null);
    if (current.length === 0) {
      out.push({ kind: "cap", exerciseId, exerciseName: e.name, fromKg: [], toKg: [], message: `${e.name}: te sobraron reps. Sumá carga (lastre o mochila) o una variante más difícil.` });
      continue;
    }
    const { weights, capped } = bumpWeights(e.name, current, cfg);
    if (capped) {
      out.push({
        kind: "cap",
        exerciseId,
        exerciseName: e.name,
        fromKg: current,
        toKg: current,
        message: `${e.name}: ya estás en el tope de la barra (${cfg.barMaxKg} kg). Sumá reps o probá una variante más difícil (por ejemplo, con déficit o pausa).`,
      });
    } else {
      out.push({ kind: "increase", exerciseId, exerciseName: e.name, fromKg: current, toKg: weights, message: `${e.name}: subí a ${fmtKgList(weights)} la próxima vez (venías con ${fmtKgList(current)}).` });
    }
  }
  return out;
}

export interface ExerciseHistory {
  exerciseId: string;
  exerciseName: string;
  /** Sesiones hechas, de la más vieja a la más nueva: series de trabajo con su reps mínima planificada. */
  sessions: { sets: { reps: number; repsMin: number | null }[] }[];
}

/** Regla 3: dos sesiones seguidas sin llegar a las reps mínimas en la mayoría de las series. */
export function missSuggestions(history: ExerciseHistory[]): Suggestion[] {
  const out: Suggestion[] = [];
  for (const h of history) {
    const last2 = h.sessions.slice(-2);
    if (last2.length < 2) continue;
    const missed = last2.every((s) => {
      const counted = s.sets.filter((x) => x.repsMin != null);
      return counted.length > 0 && counted.filter((x) => x.reps < (x.repsMin ?? 0)).length > counted.length / 2;
    });
    if (missed)
      out.push({
        kind: "decrease",
        exerciseId: h.exerciseId,
        exerciseName: h.exerciseName,
        fromKg: [],
        toKg: [],
        message: `${h.exerciseName}: dos sesiones sin llegar al mínimo de reps. Bajá un 5 % o repetí la semana.`,
      });
  }
  return out;
}

/** Regla 6: el 1RM estimado de 2 o más básicos cae 2 semanas seguidas. */
export function strengthDropWarning(lifts: LiftEntry[], basicIds: Set<string>, weekStartsOn: 0 | 1): Suggestion | null {
  const weekly = weeklyBestLifts(
    lifts.filter((l) => basicIds.has(l.exerciseId)),
    weekStartsOn,
  );
  const byExercise = new Map<string, number[]>();
  for (const w of weekly) byExercise.set(w.exerciseId, [...(byExercise.get(w.exerciseId) ?? []), w.e1rmKg]);
  let falling = 0;
  for (const values of byExercise.values()) {
    const last = values.slice(-3);
    if (last.length === 3 && last[0] > last[1] && last[1] > last[2]) falling++;
  }
  if (falling < 2) return null;
  return {
    kind: "strength_drop",
    exerciseId: null,
    exerciseName: null,
    fromKg: [],
    toKg: [],
    message: "La fuerza está cayendo en varios básicos: revisá calorías (la regla del plan es subir 150 kcal).",
  };
}

// ---------------------------------------------------------------------------
// Fin del bloque (regla 4)
// ---------------------------------------------------------------------------

export interface NextBlockItem {
  exerciseId: string | null;
  exercise: string;
  days: number[];
  currentKg: number[];
  proposedKg: number[];
  note: string | null;
}

/** Pesos nuevos para el bloque siguiente: cada ejercicio sube una vez (regla 2) y vuelve a la semana 1. */
export function nextBlockProposal(plan: ParsedPlan, exerciseIdOf: (e: PlanExercise) => string | null, overrides: Map<string, WeightOverrideDTO>, cfg: OverloadConfig): NextBlockItem[] {
  const seen = new Map<string, NextBlockItem>();
  for (const day of plan.days)
    for (const e of day.exercises) {
      if (e.isCardio) continue;
      const id = exerciseIdOf(e);
      const key = id ?? normalizeName(e.name);
      const existing = seen.get(key);
      if (existing) {
        if (!existing.days.includes(day.dayNumber)) existing.days.push(day.dayNumber);
        continue;
      }
      const override = id ? overrides.get(id) : undefined;
      const current = override?.weightsKg.length ? override.weightsKg : e.weightsKg.slice(0, 2);
      let proposed = current;
      let note: string | null = null;
      if (current.length) {
        const bump = bumpWeights(e.name, current, cfg);
        if (bump.capped) note = `Tope de barra (${cfg.barMaxKg} kg): más reps o una variante.`;
        else proposed = bump.weights;
      } else note = "Peso corporal: sumá reps o carga.";
      seen.set(key, { exerciseId: id, exercise: e.name, days: [day.dayNumber], currentKg: current, proposedKg: proposed, note });
    }
  return [...seen.values()];
}

export function nextBlockText(plan: ParsedPlan, items: NextBlockItem[]): string {
  const lines = [`Propuesta para el bloque siguiente (${plan.title ?? plan.sheetName}${plan.phase ? `, ${plan.phase}` : ""})`, "Volver a las reps y series de la semana 1 con estos pesos:", ""];
  for (const i of items) {
    const w = i.proposedKg.length ? fmtKgList(i.proposedKg) : "sin peso";
    const was = i.currentKg.length ? ` (antes ${fmtKgList(i.currentKg)})` : "";
    lines.push(`- ${i.exercise}: ${w}${was}${i.note ? ` · ${i.note}` : ""}`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Mejor serie y resumen de una sesión
// ---------------------------------------------------------------------------

/** 1RM estimado de una serie; con RIR cuenta las reps que quedaban (reps + RIR). */
export function setE1rm(s: Pick<SetLogDTO, "weightKg" | "reps" | "rir">): number {
  return e1rm(s.weightKg, s.reps + (s.rir ?? 0));
}

/** La mejor serie de cada ejercicio (mayor 1RM estimado): se copia a `lifts`. */
export function bestSets(sets: SetLogDTO[]): SetLogDTO[] {
  const best = new Map<string, { set: SetLogDTO; value: number }>();
  for (const s of sets) {
    if (s.weightKg <= 0 || s.reps <= 0) continue;
    const value = epley(s.weightKg, s.reps + (s.rir ?? 0));
    const prev = best.get(s.exerciseId);
    if (!prev || value > prev.value) best.set(s.exerciseId, { set: s, value });
  }
  return [...best.values()].map((b) => b.set);
}

export interface SessionSummary {
  setsDone: number;
  setsPlanned: number;
  volumeByGroup: Record<string, number>;
  suggestions: Suggestion[];
}

export function plannedSetCount(day: PlanDay, week: number, includeOptional = false): number {
  let n = 0;
  for (const e of day.exercises) {
    if (e.isCardio || (e.optional && !includeOptional)) continue;
    const t = e.targets[week - 1];
    if (t) n += totalSets(t);
  }
  return n;
}

/** Días entre la fecha guía y la real (positivo = más tarde). */
export const lateness = (s: Pick<TrainingSessionDTO, "plannedDate" | "date">) => (s.plannedDate && s.date ? diffDays(s.date, s.plannedDate) : 0);

// ---------------------------------------------------------------------------
// Estado completo que devuelve GET /api/training
// ---------------------------------------------------------------------------

export interface WeekVolume {
  week: number;
  planned: Record<string, number>;
  done: Record<string, number>;
}

export interface TrainingState {
  today: ISODate;
  settings: TrainingSettingsDTO;
  version: PlanVersionDTO | null;
  /** Hace falta chequear Drive (pasaron más de 12 h). */
  stale: boolean;
  block: TrainingBlockDTO | null;
  cycleOrder: number[];
  sessions: TrainingSessionDTO[];
  next: NextSession | null;
  week: number;
  blockComplete: boolean;
  /** Clave del ejercicio del plan → id del catálogo. */
  exerciseIds: Record<string, string>;
  /** Id del ejercicio → grupo muscular (el editado o el del plan). */
  groups: Record<string, string>;
  overrides: WeightOverrideDTO[];
  lastByExercise: Record<string, LastPerformance>;
  warnings: Suggestion[];
  volume: WeekVolume[];
  proposal: NextBlockItem[] | null;
  proposalText: string | null;
  /** Planes de versiones viejas usadas por sesiones del bloque. */
  otherPlans: Record<string, ParsedPlan>;
}

