// Piezas chicas de la pestaña de entrenamiento: formato de pesos, grupos y etiquetas.

import type { ReactNode } from "react";
import type { Compliance, SetLogRole, TrainingSessionDTO, TrainingState } from "../../../shared/training";
import { MUSCLE_COLORS, type MuscleGroup, type ParsedPlan, type PlanDay, type PlanTarget } from "../../../shared/training-plan";
import { fmtKg } from "../../lib/format";
import { tr } from "../../lib/i18n";

/** 55 → "55", 12.5 → "12,5". */
export const kg1 = (n: number) => (Number.isInteger(n) ? String(n) : fmtKg(n));
export const kgList = (w: number[]) => (w.length ? `${w.map(kg1).join("-")} kg` : tr("sin peso", "bodyweight"));

export const range = (a: number | null, b: number | null) => (a == null ? "" : a === b || b == null ? `${a}` : `${a}-${b}`);

export const rest = (r: [number, number] | null) => {
  if (!r) return null;
  const f = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  return r[0] === r[1] ? f(r[0]) : `${f(r[0])}–${f(r[1])}`;
};

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, Math.floor(s % 60))).padStart(2, "0")}`;

export const roleLabel = (role: SetLogRole) =>
  role === "top" ? "TOP" : role === "drop" ? "DROP SET" : role === "backoff" ? tr("Volumen", "Back-off") : null;

export const groupColor = (g: string | null | undefined) => (g && g in MUSCLE_COLORS ? MUSCLE_COLORS[g as MuscleGroup] : "var(--muted)");

export function GroupChip({ group, onClick }: { group: string | null | undefined; onClick?: () => void }) {
  const color = groupColor(group);
  const body = (
    <>
      <span className="size-2 rounded-full" style={{ background: color }} aria-hidden />
      {group ?? tr("Sin grupo", "No group")}
    </>
  );
  const cls = `inline-flex min-h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold ${
    group ? "bg-raised text-ink-2" : "bg-warning/15 text-ink"
  }`;
  return onClick ? (
    <button type="button" onClick={onClick} className={`press ${cls}`}>
      {body}
    </button>
  ) : (
    <span className={cls}>{body}</span>
  );
}

export const COMPLIANCE_BG: Record<Compliance, string> = {
  ok: "bg-good/15 text-good-text",
  close: "bg-warning/20 text-ink",
  miss: "bg-critical/12 text-critical",
  none: "bg-raised text-muted",
};

export function dayOf(plan: Pick<ParsedPlan, "days"> | null | undefined, dayNumber: number | null): PlanDay | undefined {
  return plan?.days.find((d) => d.dayNumber === dayNumber);
}

export function sessionTitle(s: TrainingSessionDTO, plan: Pick<ParsedPlan, "days"> | null | undefined) {
  if (s.kind === "free") return tr("Sesión libre", "Free session");
  const d = dayOf(plan, s.dayNumber);
  return d ? titleCase(d.name) : tr(`Día ${s.dayNumber}`, `Day ${s.dayNumber}`);
}

/** "PIERNA A" → "Pierna A"; "BRAZOS + HOMBRO (OPCIONAL)" → "Brazos + hombro (opcional)". */
export function titleCase(s: string) {
  const lower = s.toLowerCase();
  return lower.replace(/^\p{L}/u, (c) => c.toUpperCase()).replace(/\b([a-d])\b$/i, (c) => c.toUpperCase());
}

export function paceText(pace: number) {
  if (pace === 0) return tr("En fecha", "On schedule");
  return pace > 0 ? tr(`Adelantado ${pace}`, `${pace} ahead`) : tr(`Atrasado ${-pace}`, `${-pace} behind`);
}

export function PaceBadge({ pace }: { pace: number }) {
  const cls = pace === 0 ? "bg-good/15 text-good-text" : pace > 0 ? "bg-accent-soft text-accent-text" : "bg-warning/20 text-ink";
  return <span className={`inline-flex min-h-7 items-center rounded-full px-2.5 text-xs font-bold ${cls}`}>{paceText(pace)}</span>;
}

/** Plan con el que se hizo una sesión (su versión) o el actual. */
export function planOf(state: TrainingState, s: TrainingSessionDTO): ParsedPlan | null {
  return (s.planVersionId && state.otherPlans[s.planVersionId]) || state.version?.plan || null;
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between px-1.5">
      <h2 className="text-[11px] font-bold tracking-[0.14em] text-ink-2 uppercase">{children}</h2>
      {action}
    </div>
  );
}

/** Letras de biseries: el primer grupo es A (A1 / A2), el segundo B… */
export function supersetLabels(day: PlanDay): Record<string, string> {
  const out: Record<string, string> = {};
  let letter = 0;
  const seen = new Map<string, number>();
  for (const e of day.exercises) {
    if (!e.supersetGroup) continue;
    if (!seen.has(e.supersetGroup)) seen.set(e.supersetGroup, letter++);
    const l = String.fromCharCode(65 + seen.get(e.supersetGroup)!);
    const n = day.exercises.filter((x) => x.supersetGroup === e.supersetGroup).indexOf(e) + 1;
    out[e.key] = `${l}${n}`;
  }
  return out;
}

/** Series de una semana en una línea: "1×6-8 + 2×8-10", "3×10-12 + drop". */
export function targetText(t: PlanTarget | undefined): string {
  if (!t) return "";
  if (t.durationMin) return `${range(t.durationMin[0], t.durationMin[1])} min`;
  const parts = t.groups.map((g) => `${g.sets}×${range(g.repsMin, g.repsMax) || "?"}`);
  return parts.join(" + ") + (t.dropSet ? " + drop" : "");
}
