import { describe, expect, it } from "vitest";
import {
  blockSlots,
  bestSets,
  defaultCycleOrder,
  effectiveCycleOrder,
  exerciseCompliance,
  isBarbellBasic,
  missSuggestions,
  nextBlockProposal,
  nextSession,
  plannedSets,
  sessionSuggestions,
  setE1rm,
  strengthDropWarning,
  type SetLogDTO,
  type TrainingSessionDTO,
  type WeightOverrideDTO,
} from "./training";
import type { ParsedPlan, PlanDay, PlanExercise } from "./training-plan";

function sessionsFor(slots: ReturnType<typeof blockSlots>): TrainingSessionDTO[] {
  return slots.map((s) => ({
    id: `s${s.seq}`,
    blockId: "b",
    planVersionId: "v",
    kind: "main",
    dayNumber: s.dayNumber,
    week: s.week,
    seq: s.seq,
    plannedDate: s.plannedDate,
    date: null,
    status: "planned",
    startedAt: null,
    finishedAt: null,
    note: null,
    sets: [],
  }));
}

const set = (p: Partial<SetLogDTO>): SetLogDTO => ({
  id: crypto.randomUUID(),
  sessionId: "s",
  planExerciseKey: "d1.1",
  exerciseId: "bench",
  setIndex: 0,
  role: "top",
  weightKg: 40,
  reps: 5,
  rir: null,
  completedAt: 0,
  note: null,
  ...p,
});

const cfg = { dumbbellIncrementKg: 2, barMaxKg: 100 };

describe("básicos con barra", () => {
  it("reconoce los de la regla de +2,5 kg", () => {
    expect(isBarbellBasic("Press banca con barra")).toBe(true);
    expect(isBarbellBasic("Remo con barra")).toBe(true);
    expect(isBarbellBasic("Peso muerto convencional")).toBe(true);
    expect(isBarbellBasic("Hip thrust con barra")).toBe(true);
    expect(isBarbellBasic("Peso muerto rumano a una pierna")).toBe(false);
    expect(isBarbellBasic("Curl con barra W")).toBe(false);
    expect(isBarbellBasic("Elevaciones laterales con mancuerna")).toBe(false);
  });
});

describe("1RM estimado de una serie", () => {
  it("con RIR cuenta reps + RIR", () => {
    expect(setE1rm({ weightKg: 60, reps: 8, rir: 2 })).toBe(80);
    expect(setE1rm({ weightKg: 60, reps: 10, rir: null })).toBe(80);
  });
  it("la mejor serie por ejercicio", () => {
    const best = bestSets([set({ weightKg: 40, reps: 5 }), set({ weightKg: 35, reps: 8, setIndex: 1, role: "backoff" }), set({ exerciseId: "row", weightKg: 60, reps: 6 })]);
    expect(best.map((b) => [b.exerciseId, b.weightKg])).toEqual([
      ["bench", 40],
      ["row", 60],
    ]);
  });
});

describe("regla 3 y regla 6", () => {
  it("dos sesiones seguidas sin llegar al mínimo en la mayoría de las series", () => {
    const miss = { sets: [{ reps: 3, repsMin: 4 }, { reps: 5, repsMin: 6 }, { reps: 7, repsMin: 6 }] };
    const ok = { sets: [{ reps: 4, repsMin: 4 }, { reps: 6, repsMin: 6 }] };
    expect(missSuggestions([{ exerciseId: "x", exerciseName: "Press", sessions: [ok, miss, miss] }])).toHaveLength(1);
    expect(missSuggestions([{ exerciseId: "x", exerciseName: "Press", sessions: [miss, ok] }])).toHaveLength(0);
  });
  it("aviso de fuerza cayendo con 2 básicos en baja 2 semanas seguidas", () => {
    const lifts = ["2026-11-30", "2026-12-07", "2026-12-14"].flatMap((date, i) => [
      { date, exerciseId: "a", weightKg: 60 - i * 2.5, reps: 5 },
      { date, exerciseId: "b", weightKg: 70 - i * 2.5, reps: 5 },
    ]);
    expect(strengthDropWarning(lifts, new Set(["a", "b"]), 1)?.kind).toBe("strength_drop");
    expect(strengthDropWarning(lifts, new Set(["a"]), 1)).toBeNull();
  });
});

// Plan de ejemplo inventado (no es el de nadie): dos de torso, dos de pierna, uno opcional y cardio.
type Week = { sets: [role: "top" | "backoff" | "normal", sets: number, min: number, max: number][]; drop?: boolean; rir?: [number, number] };
function ex(key: string, name: string, weightsKg: number[], weeks: Week[], extra: Partial<PlanExercise> = {}): PlanExercise {
  const top = weightsKg[0] ?? null;
  return {
    key,
    order: Number(key.split(".")[1]),
    name,
    rawName: name,
    muscleGroup: null,
    fontColor: null,
    restSec: [60, 90],
    optional: false,
    note: null,
    weightsKg,
    supersetGroup: null,
    isCardio: false,
    targets: [0, 1, 2, 3].map((w) => {
      const wk = weeks[Math.min(w, weeks.length - 1)];
      return {
        week: w + 1,
        groups: wk.sets.map(([role, sets, repsMin, repsMax]) => ({ role, sets, repsMin, repsMax, weightKg: role === "backoff" ? (weightsKg[1] ?? top) : top })),
        dropSet: wk.drop ?? false,
        rirMax: wk.rir?.[0] ?? 2,
        rirMin: wk.rir?.[1] ?? 1,
        intensityLabel: null,
        durationMin: null,
        repsNote: null,
      };
    }),
    ...extra,
  };
}
const day = (dayNumber: number, name: string, exercises: PlanExercise[], extra: Partial<PlanDay> = {}): PlanDay => ({ dayNumber, name, subtitle: null, isCardio: false, optional: false, exercises, ...extra });
const topBack: Week = { sets: [["top", 1, 4, 5], ["backoff", 2, 6, 8]], rir: [3, 2] };
const laterals = (key: string) => ex(key, "Elevaciones laterales con mancuerna", [6], [{ sets: [["normal", 3, 12, 15]] }, { sets: [["normal", 3, 12, 15]] }, { sets: [["normal", 3, 12, 15]] }, { sets: [["normal", 4, 12, 15]], drop: true }]);
const p: ParsedPlan = {
  sheetName: "Ejemplo",
  phase: null,
  title: null,
  notes: null,
  legend: [],
  warnings: [],
  days: [
    day(1, "TORSO A", [ex("d1.1", "Press banca con barra", [40, 35], [topBack]), laterals("d1.2")]),
    day(2, "PIERNA A", [ex("d2.1", "Sentadilla con barra", [60], [{ sets: [["normal", 3, 8, 10]] }])]),
    day(3, "BRAZOS (OPCIONAL)", [ex("d3.1", "Curl con mancuernas", [10], [{ sets: [["normal", 3, 10, 12]] }])], { optional: true }),
    day(4, "TORSO B", [ex("d4.1", "Remo con barra", [50], [{ sets: [["normal", 3, 8, 10]] }]), laterals("d4.2")]),
    day(5, "PIERNA B", [ex("d5.1", "Peso muerto convencional", [100], [{ sets: [["normal", 3, 12, 12]] }])]),
    day(6, "CARDIO", [ex("d6.1", "Cinta", [], [{ sets: [] }], { isCardio: true })], { isCardio: true }),
  ],
};

describe("motor con un plan de ejemplo", () => {
  it("orden por defecto sin dos piernas seguidas; el configurado manda", () => {
    expect(defaultCycleOrder(p)).toEqual([2, 1, 5, 4]);
    expect(effectiveCycleOrder(p, [1, 2, 4, 5])).toEqual([1, 2, 4, 5]);
    expect(effectiveCycleOrder(p, [2, 1, 9])).toEqual([2, 1, 5, 4]);
  });

  it("fechas guía de un bloque que arranca un sábado", () => {
    const slots = blockSlots("2026-03-07", [2, 1, 5, 4]);
    expect(slots).toHaveLength(16);
    expect(slots.slice(0, 4).map((s) => [s.dayNumber, s.plannedDate])).toEqual([
      [2, "2026-03-07"],
      [1, "2026-03-08"],
      [5, "2026-03-10"],
      [4, "2026-03-11"],
    ]);
    expect(slots[4]).toMatchObject({ week: 2, dayNumber: 2, plannedDate: "2026-03-14" });
  });

  it("el primer día toca la primera sesión; la de hoy no es atraso", () => {
    const sessions = sessionsFor(blockSlots("2026-03-07", [2, 1, 5, 4]));
    const next = nextSession(sessions, p, "2026-03-07")!;
    expect(next.session.dayNumber).toBe(2);
    expect(next.week).toBe(1);
    expect(next.pace).toBe(0);
    expect(nextSession(sessions, p, "2026-03-09")!.pace).toBe(-2);
    Object.assign(sessions[0], { status: "done", finishedAt: 1 });
    expect(nextSession(sessions, p, "2026-03-07")!.pace).toBe(0);
  });

  it("si se corre una, la siguiente espera; la semana avanza al completar las 4", () => {
    const sessions = sessionsFor(blockSlots("2026-03-07", [2, 1, 5, 4]));
    expect(nextSession(sessions, p, "2026-03-15")!.session.dayNumber).toBe(2);
    for (const s of sessions.slice(0, 4)) Object.assign(s, { status: "done", finishedAt: s.seq });
    const next = nextSession(sessions, p, "2026-03-15")!;
    expect(next).toMatchObject({ week: 2 });
    expect(next.session.dayNumber).toBe(2);
  });

  it("nunca dos sesiones de pierna seguidas: ofrece primero la de torso", () => {
    const sessions = sessionsFor(blockSlots("2026-03-07", [2, 1, 5, 4]));
    Object.assign(sessions[0], { status: "done", finishedAt: 1 });
    Object.assign(sessions[2], { status: "done", finishedAt: 2 });
    expect(nextSession(sessions, p, "2026-03-10")!.session.dayNumber).toBe(1);
    const s2 = sessionsFor(blockSlots("2026-03-07", [2, 1, 4, 5]));
    for (const s of s2.slice(0, 4)) Object.assign(s, { status: "done", finishedAt: s.seq });
    const next = nextSession(s2, p, "2026-03-15")!;
    expect(next.session.dayNumber).toBe(1);
    expect(next.swappedWith?.dayNumber).toBe(2);
  });

  it("series planificadas con top set, volumen y drop set", () => {
    const bench = p.days[0].exercises[0];
    expect(plannedSets(bench, 1).map((s) => [s.role, s.weightKg, s.repsMin, s.repsMax])).toEqual([
      ["top", 40, 4, 5],
      ["backoff", 35, 6, 8],
      ["backoff", 35, 6, 8],
    ]);
    const w4 = plannedSets(p.days[0].exercises[1], 4);
    expect(w4).toHaveLength(5);
    expect(w4[4]).toMatchObject({ role: "drop", weightKg: 4.5 });
  });

  it("3 reps de más en el top set de un básico → +2,5 kg en las dos partes", () => {
    const d = p.days[0];
    const sets = [set({ weightKg: 40, reps: 8 }), set({ setIndex: 1, role: "backoff", weightKg: 35, reps: 8 })];
    const s = sessionSuggestions(d, 1, sets, (e) => (e.key === "d1.1" ? "bench" : null), new Map(), cfg);
    expect(s).toEqual([expect.objectContaining({ kind: "increase", fromKg: [40, 35], toKg: [42.5, 37.5] })]);
    // Con el peso del top set por debajo del planificado no cuenta.
    expect(sessionSuggestions(d, 1, [set({ weightKg: 35, reps: 9 })], () => "bench", new Map(), cfg)).toEqual([]);
  });

  it("tope de barra: propone reps o variante en lugar de más peso", () => {
    const sets = [set({ planExerciseKey: "d5.1", exerciseId: "dl", role: "normal", weightKg: 100, reps: 15 })];
    const s = sessionSuggestions(p.days[4], 1, sets, (e) => (e.key === "d5.1" ? "dl" : null), new Map(), cfg);
    expect(s[0]).toMatchObject({ kind: "cap", toKg: [100] });
  });

  it("mancuernas suben con el incremento configurado y la sugerencia se precarga", () => {
    const lat = p.days[0].exercises[1];
    const sets = [set({ planExerciseKey: lat.key, exerciseId: "lat", role: "normal", weightKg: 6, reps: 18 })];
    const [s] = sessionSuggestions(p.days[0], 1, sets, (e) => (e.key === lat.key ? "lat" : null), new Map(), cfg);
    expect(s).toMatchObject({ kind: "increase", toKg: [8] });
    const override: WeightOverrideDTO = { exerciseId: "lat", weightsKg: [8], reason: "", sourceSessionId: null, createdAt: 0 };
    expect(plannedSets(lat, 2, override)[0].weightKg).toBe(8);
  });

  it("cumplimiento por ejercicio", () => {
    const bench = p.days[0].exercises[0];
    const done = (reps: number[]) => reps.map((r, i) => set({ setIndex: i, role: i === 0 ? "top" : "backoff", reps: r }));
    expect(exerciseCompliance(bench, 1, done([5, 7, 6]))).toBe("ok");
    expect(exerciseCompliance(bench, 1, done([5, 7, 5]))).toBe("close");
    expect(exerciseCompliance(bench, 1, done([2, 7, 6]))).toBe("miss");
    expect(exerciseCompliance(bench, 1, [])).toBe("none");
  });

  it("propuesta del bloque siguiente", () => {
    const items = nextBlockProposal(p, (e) => e.name, new Map(), cfg);
    expect(items.find((i) => i.exercise === "Press banca con barra")!.proposedKg).toEqual([42.5, 37.5]);
    const dl = items.find((i) => i.exercise === "Peso muerto convencional")!;
    expect(dl.proposedKg).toEqual([100]);
    expect(dl.note).toMatch(/Tope/);
    expect(items.find((i) => i.exercise === "Elevaciones laterales con mancuerna")!.days).toEqual([1, 4]);
  });
});
