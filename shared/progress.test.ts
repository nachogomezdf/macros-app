import { describe, expect, it } from "vitest";
import { buildProgressSummary, e1rm, epley, exerciseStrength, progressReading, roundHalf, weeklyBestLifts, weeklyMeasures } from "./progress";

describe("lectura rápida (peso × cintura)", () => {
  it("peso baja y cintura baja: grasa", () => expect(progressReading(-0.5, -0.5)).toBe("fat_loss"));
  it("peso sube o igual y cintura baja o igual: agua o músculo", () => {
    expect(progressReading(0.5, -0.5)).toBe("water_or_muscle");
    expect(progressReading(0.5, 0)).toBe("water_or_muscle");
    expect(progressReading(0, -0.5)).toBe("water_or_muscle");
  });
  it("peso sube y cintura sube: grasa", () => expect(progressReading(0.6, 0.8)).toBe("fat_gain"));
  it("peso baja y cintura sube: medición dudosa", () => expect(progressReading(-0.6, 0.8)).toBe("doubtful"));
  it("respeta los umbrales de ±0,2 kg y ±0,3 cm", () => {
    // Justo en el umbral cuenta como "igual"
    expect(progressReading(-0.2, -0.3)).toBe("steady");
    expect(progressReading(-0.21, -0.31)).toBe("fat_loss");
    expect(progressReading(0.2, 0.3)).toBe("steady");
    expect(progressReading(0.21, 0.31)).toBe("fat_gain");
    expect(progressReading(0.2, -0.31)).toBe("water_or_muscle");
  });
  it("combinaciones que la tabla no cubre quedan neutras", () => {
    expect(progressReading(-0.5, 0)).toBe("weight_down");
    expect(progressReading(0, 0.5)).toBe("waist_up");
    expect(progressReading(0, 0)).toBe("steady");
  });
});

describe("1RM estimado", () => {
  it("Epley: peso × (1 + reps/30)", () => {
    expect(epley(60, 10)).toBeCloseTo(80);
    expect(epley(100, 5)).toBeCloseTo(116.667, 2);
  });
  it("se redondea a 0,5 kg", () => {
    expect(roundHalf(116.667)).toBe(116.5);
    expect(roundHalf(116.8)).toBe(117);
    expect(e1rm(100, 5)).toBe(116.5);
  });
});

describe("cintura semanal", () => {
  const entries = [
    { date: "2026-11-22", type: "waist", valueCm: 85 },
    { date: "2026-11-29", type: "waist", valueCm: 84.5 },
    { date: "2026-12-06", type: "waist", valueCm: 84.0 },
    { date: "2026-12-07", type: "waist", valueCm: 84.2 },
    { date: "2026-12-07", type: "chest", valueCm: 100 },
  ] as const;

  it("toma la última medida de cada semana y la diferencia con la anterior", () => {
    const weeks = weeklyMeasures(entries, 1, "waist");
    const last = weeks.at(-1)!;
    expect(last.lastCm).toBe(84.2);
    expect(last.lastDate).toBe("2026-12-07");
    // Semana del 7/12 (84,2) contra la del 30/11, cuya última medida es la del domingo 6/12 (84,0)
    expect(last.changeCm).toBeCloseTo(0.2);
    expect(last.previousIsAdjacent).toBe(true);
    expect(weeks[0].changeCm).toBeNull();
  });

  it("filtra por tipo", () => {
    expect(weeklyMeasures(entries, 1, "chest")).toHaveLength(1);
  });

  it("compara contra la última semana con datos aunque no sea la anterior", () => {
    const weeks = weeklyMeasures(
      [
        { date: "2026-11-02", type: "waist", valueCm: 90 },
        { date: "2026-12-07", type: "waist", valueCm: 88 },
      ],
      1,
      "waist",
    );
    expect(weeks.at(-1)!.changeCm).toBe(-2);
    expect(weeks.at(-1)!.previousIsAdjacent).toBe(false);
  });
});

describe("fuerza", () => {
  const press = "press";
  const lifts = [
    { date: "2026-11-09", exerciseId: press, weightKg: 60, reps: 8 },
    { date: "2026-11-11", exerciseId: press, weightKg: 62.5, reps: 8 },
    { date: "2026-11-16", exerciseId: press, weightKg: 62.5, reps: 8 },
    { date: "2026-12-07", exerciseId: press, weightKg: 65, reps: 8 },
    { date: "2026-12-08", exerciseId: "remo", weightKg: 50, reps: 10 },
  ];

  it("la mejor serie de la semana es la de mayor 1RM estimado", () => {
    const weeks = weeklyBestLifts(lifts, 1).filter((w) => w.exerciseId === press);
    expect(weeks[0].weekStart).toBe("2026-11-09");
    expect(weeks[0].best.weightKg).toBe(62.5);
    expect(weeks[0].e1rmKg).toBe(roundHalf(epley(62.5, 8)));
  });

  it("estado del ejercicio: última serie y diferencia contra ~4 semanas antes", () => {
    const s = exerciseStrength(lifts.filter((l) => l.exerciseId === press))!;
    expect(s.latest.date).toBe("2026-12-07");
    expect(s.e1rmKg).toBe(roundHalf(epley(65, 8)));
    expect(s.changeKg).not.toBeNull();
    expect(s.changeKg!).toBeGreaterThan(0);
  });

  it("sin series no hay estado", () => expect(exerciseStrength([])).toBeNull());

  it("con una sola serie no hay diferencia", () => {
    const s = exerciseStrength([{ date: "2026-12-01", exerciseId: press, weightKg: 60, reps: 8 }])!;
    expect(s.changeKg).toBeNull();
  });
});

describe("resumen de progreso", () => {
  const base = {
    today: "2026-12-10",
    weekStartsOn: 1 as const,
    exercises: [
      { id: "press", name: "Press de banca", isKey: true },
      { id: "otro", name: "Curl", isKey: false },
    ],
    days: [
      { date: "2026-12-07", kcal: 2000, proteinG: 150, entryCount: 4 },
      { date: "2026-12-08", kcal: 2200, proteinG: 170, entryCount: 5 },
    ],
    photos: [{ date: "2026-12-06" }],
  };

  it("promedia solo pesajes en ayunas y cuenta los excluidos", () => {
    const [w] = buildProgressSummary({
      ...base,
      weeks: 1,
      weights: [
        { date: "2026-12-07", weightKg: 76, fasted: true },
        { date: "2026-12-08", weightKg: 77, fasted: true },
        { date: "2026-12-09", weightKg: 79, fasted: false },
      ],
      measurements: [],
      lifts: [],
    });
    expect(w.weightAvgKg).toBeCloseTo(76.5);
    expect(w.weighIns).toBe(2);
    expect(w.excludedWeighIns).toBe(1);
    expect(w.current).toBe(true);
    expect(w.kcalAvg).toBe(2100);
    expect(w.proteinAvgG).toBe(160);
    expect(w.loggedDays).toBe(2);
  });

  it("devuelve las semanas en orden ascendente con cintura, lectura y fuerza", () => {
    const weeks = buildProgressSummary({
      ...base,
      weeks: 2,
      weights: [
        { date: "2026-11-30", weightKg: 77 },
        { date: "2026-12-07", weightKg: 76.4 },
      ],
      measurements: [
        { date: "2026-11-30", type: "waist", valueCm: 85 },
        { date: "2026-12-07", type: "waist", valueCm: 84.5 },
      ],
      lifts: [
        { date: "2026-12-08", exerciseId: "press", weightKg: 60, reps: 10 },
        { date: "2026-12-08", exerciseId: "otro", weightKg: 20, reps: 10 },
      ],
    });
    expect(weeks.map((w) => w.weekStart)).toEqual(["2026-11-30", "2026-12-07"]);
    const cur = weeks[1];
    expect(cur.waistCm).toBe(84.5);
    expect(cur.waistChangeCm).toBeCloseTo(-0.5);
    expect(cur.weightChangeKg).toBeCloseTo(-0.6);
    expect(cur.reading).toBe("fat_loss");
    // Solo los ejercicios clave
    expect(cur.keyLifts).toEqual([{ exercise: "Press de banca", e1rmKg: 80 }]);
    expect(weeks[0].photos).toBe(1);
    expect(weeks[0].photoDates).toEqual(["2026-12-06"]);
  });

  it("limita las semanas a 1–26", () => {
    const run = (weeks: number) => buildProgressSummary({ ...base, weeks, weights: [], measurements: [], lifts: [] }).length;
    expect(run(0)).toBe(1);
    expect(run(100)).toBe(26);
  });
});
