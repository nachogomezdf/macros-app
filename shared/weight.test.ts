import { describe, expect, it } from "vitest";
import { estimateMaintenance, linearSlope, suggestedCalories } from "./maintenance";
import { buildWeightWeeks, currentStreak, weightForDate } from "./weight";
import { addDays, eachDay } from "./dates";

describe("medias semanales", () => {
  const entries = [
    { date: "2026-11-24", weightKg: 76.45, note: "en ayunas" },
    { date: "2026-11-26", weightKg: 76.25 },
    { date: "2026-12-01", weightKg: 76.1 },
    { date: "2026-12-03", weightKg: 75.9 },
  ];

  it("agrupa por semana (lunes) y calcula la diferencia contra la anterior", () => {
    const weeks = buildWeightWeeks(entries, { today: "2026-12-03", weekStartsOn: 1, mode: "free", dailySince: null });
    expect(weeks.map((w) => w.start)).toEqual(["2026-11-30", "2026-11-23"]);
    const [current, previous] = weeks;
    expect(previous.average).toBeCloseTo(76.35);
    expect(previous.change).toBeNull();
    expect(current.average).toBeCloseTo(76.0);
    expect(current.change).toBeCloseTo(-0.35);
    expect(current.previousIsAdjacent).toBe(true);
    expect(current.isCurrent).toBe(true);
    // En modo libre no se marcan faltas
    expect(current.missedCount).toBe(0);
    expect(current.days.find((d) => d.date === "2026-12-02")?.mark).toBe("off");
  });

  it("en modo diario marca faltas, pendiente de hoy y días futuros", () => {
    const weeks = buildWeightWeeks(entries, {
      today: "2026-12-03",
      weekStartsOn: 1,
      mode: "daily",
      dailySince: "2026-11-24",
    });
    const [current, previous] = weeks;
    // Semana 23-29 nov: registrados 24 y 26; faltó 25, 27, 28, 29; el 23 es anterior al modo diario
    expect(previous.days.map((d) => d.mark)).toEqual(["off", "logged", "missed", "logged", "missed", "missed", "missed"]);
    expect(previous.missedCount).toBe(4);
    // Semana 30 nov - 6 dic, hoy es 3/12 y ya hay registro
    expect(current.days.map((d) => d.mark)).toEqual(["missed", "logged", "missed", "logged", "future", "future", "future"]);
  });

  it("marca hoy como pendiente si todavía no hay registro", () => {
    const weeks = buildWeightWeeks(entries, {
      today: "2026-12-04",
      weekStartsOn: 1,
      mode: "daily",
      dailySince: "2026-11-24",
    });
    expect(weeks[0].days[4]).toEqual({ date: "2026-12-04", mark: "pending", weightKg: null });
  });

  it("compara contra la última semana con datos aunque haya un hueco", () => {
    const weeks = buildWeightWeeks(
      [
        { date: "2026-11-24", weightKg: 76 },
        { date: "2026-12-08", weightKg: 75.5 },
      ],
      { today: "2026-12-08", weekStartsOn: 1, mode: "free", dailySince: null },
    );
    expect(weeks).toHaveLength(3);
    expect(weeks[1].average).toBeNull();
    expect(weeks[0].change).toBeCloseTo(-0.5);
    expect(weeks[0].previousStart).toBe("2026-11-23");
    expect(weeks[0].previousIsAdjacent).toBe(false);
  });

  it("cuenta la racha de días seguidos", () => {
    expect(currentStreak(entries, "2026-12-03")).toBe(1);
    const daily = eachDay("2026-11-24", "2026-11-28").map((date) => ({ date, weightKg: 76 }));
    expect(currentStreak(daily, "2026-11-29")).toBe(5);
    expect(currentStreak(daily, "2026-11-30")).toBe(0);
  });
});

describe("estimación de mantenimiento", () => {
  const today = "2026-12-24"; // jueves; semanas completas: 23/11, 30/11, 7/12, 14/12
  const weeks = ["2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14"];

  const intakesFor = (kcal: number) =>
    eachDay("2026-11-23", "2026-12-20").map((date) => ({ date, kcal, entryCount: 4 }));

  it("pide más datos si hay menos de dos semanas completas", () => {
    const r = estimateMaintenance({
      weights: [{ date: "2026-11-24", weightKg: 76.45 }],
      intakes: intakesFor(2500),
      today: "2026-11-26",
      weekStartsOn: 1,
    });
    expect(r.status).toBe("insufficient");
  });

  it("con peso estable, el mantenimiento es lo que se come", () => {
    const weights = weeks.flatMap((start) => [0, 2, 4].map((i) => ({ date: addDays(start, i), weightKg: 76.3 })));
    const r = estimateMaintenance({ weights, intakes: intakesFor(2480), today, weekStartsOn: 1 });
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.stable).toBe(true);
    expect(r.tdee).toBeCloseTo(2480);
    expect(r.weeksUsed).toBe(4);
    expect(r.confidence).toBe("alta");
  });

  it("si baja 0,5 kg por semana comiendo 2.200, el mantenimiento ronda 2.750", () => {
    const weights = weeks.flatMap((start, w) =>
      [0, 2, 4].map((i) => ({ date: addDays(start, i), weightKg: 78 - 0.5 * w })),
    );
    const r = estimateMaintenance({ weights, intakes: intakesFor(2200), today, weekStartsOn: 1 });
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.slopeKgPerWeek).toBeCloseTo(-0.5);
    expect(r.tdee).toBeCloseTo(2750);
    expect(r.stable).toBe(false);
    expect(suggestedCalories(r.tdee, "maintain")).toBe(2750);
    expect(suggestedCalories(r.tdee, "cut-05")).toBe(2200);
  });

  it("ignora la semana en curso y los días sin comidas cargadas", () => {
    const weights = [
      { date: "2026-11-24", weightKg: 76 },
      { date: "2026-12-01", weightKg: 76 },
      { date: "2026-12-08", weightKg: 70 }, // semana en curso (today = 2026-12-09)
    ];
    const intakes = [
      ...eachDay("2026-11-23", "2026-12-06").map((date) => ({ date, kcal: 2500, entryCount: 3 })),
      { date: "2026-11-25", kcal: 0, entryCount: 0 },
    ].filter((d, i, all) => all.findIndex((x) => x.date === d.date) === i);
    const r = estimateMaintenance({ weights, intakes, today: "2026-12-09", weekStartsOn: 1 });
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.slopeKgPerWeek).toBeCloseTo(0);
    expect(r.tdee).toBeCloseTo(2500);
    expect(r.weeksUsed).toBe(2);
  });

  it("calcula la pendiente por mínimos cuadrados", () => {
    expect(linearSlope([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 5 }])).toBeCloseTo(2);
    expect(linearSlope([{ x: 0, y: 1 }])).toBe(0);
  });
});

describe("peso para medir un día", () => {
  const list = [
    { date: "2026-12-01", weightKg: 78.4 },
    { date: "2026-12-08", weightKg: 77.9 },
    { date: "2026-12-10", weightKg: 77.3 },
  ];
  it("usa el último registro hasta ese día", () => {
    expect(weightForDate(list, "2026-12-10")?.weightKg).toBe(77.3);
    expect(weightForDate(list, "2026-12-09")?.weightKg).toBe(77.9);
    expect(weightForDate(list, "2026-12-20")?.weightKg).toBe(77.3);
  });
  it("antes del primer registro usa el más viejo; sin registros, nada", () => {
    expect(weightForDate(list, "2026-11-15")?.weightKg).toBe(78.4);
    expect(weightForDate([], "2026-12-01")).toBeNull();
  });
});

describe("pesajes que no son en ayunas", () => {
  const entries = [
    { date: "2026-12-01", weightKg: 76, fasted: true },
    { date: "2026-12-02", weightKg: 78, fasted: false, note: "después de comer" },
    { date: "2026-12-03", weightKg: 75.8 },
  ];

  it("la media semanal usa solo los pesajes en ayunas, pero el día los muestra todos", () => {
    const [week] = buildWeightWeeks(entries, { today: "2026-12-03", weekStartsOn: 1, mode: "free", dailySince: null });
    expect(week.average).toBeCloseTo(75.9);
    expect(week.min).toBeCloseTo(75.8);
    expect(week.max).toBeCloseTo(76);
    expect(week.days.find((d) => d.date === "2026-12-02")?.mark).toBe("logged");
  });

  it("weightForDate prefiere el pesaje en ayunas y cae al otro si es el único", () => {
    expect(weightForDate([{ date: "2026-12-01", weightKg: 77, fasted: false }, ...entries], "2026-12-01")?.weightKg).toBeCloseTo(76);
    // El del 2/12 no es en ayunas: ese día vale el último en ayunas anterior
    expect(weightForDate(entries, "2026-12-02")?.weightKg).toBeCloseTo(76);
    // Si no hay ningún pesaje en ayunas, vale cualquiera
    expect(weightForDate([{ date: "2026-12-02", weightKg: 78, fasted: false }], "2026-12-02")?.weightKg).toBeCloseTo(78);
  });

  it("la estimación de mantenimiento ignora los pesajes fuera de ayunas", () => {
    const today = "2026-12-24";
    const starts = ["2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14"];
    const intakes = eachDay("2026-11-23", "2026-12-20").map((date) => ({ date, kcal: 2480, entryCount: 4 }));
    const weights = starts.flatMap((start) => [0, 2, 4].map((i) => ({ date: addDays(start, i), weightKg: 76.3 })));
    // Un pesaje 3 kg más alto cada semana, después de comer: no debe mover la media.
    const noisy = [...weights, ...starts.map((start) => ({ date: addDays(start, 1), weightKg: 79.3, fasted: false }))];
    const clean = estimateMaintenance({ weights, intakes, today, weekStartsOn: 1 });
    const withNoise = estimateMaintenance({ weights: noisy, intakes, today, weekStartsOn: 1 });
    expect(withNoise).toEqual(clean);
  });
});
