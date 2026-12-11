import { describe, expect, it } from "vitest";
import { findPlanExercise, parseName, parsePlan, parseReps, parseRest, parseRir, parseSeries, type ParsedPlan } from "./training-plan";
import { readXlsx } from "./xlsx";
import { buildXlsx } from "./xlsx-fixture";

describe("gramática de las celdas", () => {
  it("descanso", () => {
    expect(parseRest("2 - 3 '")).toEqual([120, 180]);
    expect(parseRest("1 - 2 '")).toEqual([60, 120]);
    expect(parseRest("1 - 1,5 '")).toEqual([60, 90]);
    expect(parseRest("45 '' - 1 '")).toEqual([45, 60]);
    expect(parseRest("45 '' + 1 '")).toEqual([45, 60]);
    expect(parseRest("45 '' - 1'")).toEqual([45, 60]);
    expect(parseRest("-")).toBeNull();
  });

  it("reps", () => {
    expect(parseReps("10 a 12")).toMatchObject({ min: 10, max: 12 });
    expect(parseReps("12")).toMatchObject({ min: 12, max: 12 });
    expect(parseReps("2-3 + 1 neg.")).toMatchObject({ min: 2, max: 3, note: "+1 negativa" });
    expect(parseReps("40 min")).toMatchObject({ min: null, durationMin: [40, 40] });
    expect(parseReps("15 a 20 min")).toMatchObject({ durationMin: [15, 20] });
  });

  it("RIR", () => {
    expect(parseRir("3 a 2")).toEqual({ max: 3, min: 2, label: null });
    expect(parseRir("1 o 0")).toEqual({ max: 1, min: 0, label: null });
    expect(parseRir("0 o FALLO")).toEqual({ max: 0, min: 0, label: null });
    expect(parseRir("FALLO")).toEqual({ max: 0, min: 0, label: null });
    expect(parseRir("2")).toEqual({ max: 2, min: 2, label: null });
    expect(parseRir("Suave")).toEqual({ max: null, min: null, label: "Suave" });
    expect(parseRir("-")).toEqual({ max: null, min: null, label: null });
  });

  it("series simples, con drop set y top set", () => {
    expect(parseSeries("3", "10 a 12")?.groups).toEqual([{ role: "normal", sets: 3, repsMin: 10, repsMax: 12 }]);
    expect(parseSeries("4 + DS", "12 a 15")).toMatchObject({ dropSet: true, groups: [{ sets: 4 }] });
    expect(parseSeries("1 x 4-5 // 2 x 6-8", "1 x 4-5 // 2 x 6-8")?.groups).toEqual([
      { role: "top", sets: 1, repsMin: 4, repsMax: 5 },
      { role: "backoff", sets: 2, repsMin: 6, repsMax: 8 },
    ]);
    expect(parseSeries("1 x 10-12 // 3 x 12-15 // DS", "")).toMatchObject({ dropSet: true, groups: [{ role: "top" }, { role: "backoff", sets: 3 }] });
    expect(parseSeries("1 x 8-10 // 2 x 10-12 + DS", "")).toMatchObject({ dropSet: true });
    expect(parseSeries("1 x 12", "")?.groups).toEqual([{ role: "normal", sets: 1, repsMin: 12, repsMax: 12 }]);
    expect(parseSeries("3 (BISERIE)", "12 a 15")).toMatchObject({ superset: true, groups: [{ sets: 3, repsMin: 12, repsMax: 15 }] });
    expect(parseSeries("4.0", "12")?.groups[0].sets).toBe(4);
  });

  it("nombre y peso", () => {
    expect(parseName("Press banca con barra 40-35kg")).toEqual({ name: "Press banca con barra", weightsKg: [40, 35], note: null, optional: false });
    expect(parseName("Curl con barra W 12kg")).toMatchObject({ name: "Curl con barra W", weightsKg: [12] });
    expect(parseName("Peso muerto convencional 90kg (tope de discos)")).toEqual({
      name: "Peso muerto convencional",
      weightsKg: [90],
      note: "tope de discos",
      optional: false,
    });
    expect(parseName("Peso muerto rumano a una pierna 16kg (opcional)")).toMatchObject({ name: "Peso muerto rumano a una pierna", weightsKg: [16], optional: true });
    expect(parseName("Dominadas (opcional)")).toMatchObject({ weightsKg: [], optional: true, note: null });
    expect(parseName("Abdominales declinados")).toMatchObject({ name: "Abdominales declinados", weightsKg: [] });
    expect(parseName("Gemelos en máquina 17,5kg").weightsKg).toEqual([17.5]);
    // Pestañas viejas
    expect(parseName("Curl de biceps con barra W 25-20-15kg").weightsKg).toEqual([25, 20, 15]);
    expect(parseName("Extensión de tricep con polea 35 30 25kg").weightsKg).toEqual([35, 30, 25]);
    expect(parseName("Peck deck con 50 45 40")).toMatchObject({ name: "Peck deck", weightsKg: [50, 45, 40] });
    expect(parseName("Press banca con máquina con 55-50kg").name).toBe("Press banca con máquina");
    expect(parseName("Prensa 45º con 150-140kg")).toMatchObject({ name: "Prensa 45º", weightsKg: [150, 140] });
  });
});

/** Pestaña chica con el formato nuevo: series combinadas con reps y biserie combinada en vertical. */
function syntheticPlan(): ParsedPlan {
  const header = (r: number, day: string, sub: string) => ({
    [`B${r}`]: day,
    [`B${r + 1}`]: "DESCANSO",
    [`C${r + 1}`]: "ORDEN",
    [`D${r + 1}`]: sub,
    [`E${r + 1}`]: "SEMANA 1",
    [`I${r + 1}`]: "SEMANA 2",
    [`M${r + 1}`]: "SEMANA 3",
    [`Q${r + 1}`]: "SEMANA 4",
    [`E${r + 2}`]: "SERIES",
    [`F${r + 2}`]: "REPS",
    [`G${r + 2}`]: "RIR",
    [`I${r + 2}`]: "SERIES",
    [`M${r + 2}`]: "SERIES",
    [`Q${r + 2}`]: "SERIES",
  });
  const bytes = buildXlsx([
    {
      name: "MES 1",
      cells: {
        B2: "DEFINICIÓN",
        B3: "RUTINA DE EJEMPLO",
        ...header(5, "DÍA 1: TORSO A", "LUNES: TORSO A - PECHO, ESPALDA"),
        B8: "2 - 3 '",
        C8: 1,
        D8: ["Press banca con barra 40-35kg", "CC0000"],
        E8: "1 x 4-5 // 2 x 6-8",
        G8: "3 a 2",
        I8: "1 x 4-5 // 2 x 6-8",
        K8: "3 a 2",
        M8: "1 x 5-6 // 2 x 6-8",
        O8: "2 a 1",
        Q8: "2 x 5-6 // 2 x 6-8",
        S8: "2 a 1",
        B9: "1 - 1,5 '",
        C9: 2,
        D9: ["Elevaciones laterales con mancuerna 6kg", "FF00FF"],
        E9: 3,
        F9: "12 a 15",
        G9: "2 a 1",
        Q9: "4 + DS",
        R9: "12 a 15",
        S9: "1 o 0",
        U6: "GRUPO MUSCULAR",
        U7: ["Pecho", "CC0000"],
        V7: 3,
        U8: ["Deltoide Medio", "FF00FF"],
        V8: 3,
        ...header(11, "DÍA 3: BRAZOS (OPCIONAL)", "JUEVES: BRAZOS"),
        B14: "1 - 1,5 '",
        C14: 1,
        D14: "Curl de bicep en banco inclinado con mancuerna 7kg",
        E14: "3 (BISERIE)",
        F14: "12 a 15",
        G14: "2 a 1",
        Q14: "4 (BISERIE)",
        R14: "12 a 15",
        D15: "Extensión de tricep con polea 15kg",
        F15: "12 a 15",
        G15: "2 a 1",
        R15: "12 a 15",
        B16: "-",
        C16: 2,
        D16: "Cardio suave",
        E16: 1,
        F16: "20 a 30 min",
        G16: "Suave",
        B18: "SOBRECARGA PROGRESIVA: mismo peso las 4 semanas.",
      },
      merges: ["B5:S5", "B6:B7", "C6:C7", "D6:D7", "E8:F8", "I8:J8", "M8:N8", "Q8:R8", "B11:S11", "B12:B13", "C12:C13", "D12:D13", "B14:B15", "C14:C15", "E14:E15", "Q14:Q15"],
    },
    { name: "MES 2", cells: { B2: "MANTENIMIENTO" } },
  ]);
  return parsePlan(readXlsx(bytes));
}

describe("lectura de la pestaña (formato nuevo, combinadas resueltas)", () => {
  const plan = syntheticPlan();

  it("encabezado, nota y pestaña por defecto (la primera visible)", () => {
    expect(plan.sheetName).toBe("MES 1");
    expect(plan.phase).toBe("DEFINICIÓN");
    expect(plan.title).toBe("RUTINA DE EJEMPLO");
    expect(plan.notes).toBe("SOBRECARGA PROGRESIVA: mismo peso las 4 semanas.");
    expect(plan.days.map((d) => [d.dayNumber, d.name, d.optional])).toEqual([
      [1, "TORSO A", false],
      [3, "BRAZOS (OPCIONAL)", true],
    ]);
  });

  it("top set con la celda de series combinada con la de reps", () => {
    const bench = findPlanExercise(plan, "d1.1")!.exercise;
    expect(bench).toMatchObject({ name: "Press banca con barra", muscleGroup: "Pecho", restSec: [120, 180], weightsKg: [40, 35] });
    expect(bench.targets[0]).toMatchObject({
      groups: [
        { role: "top", sets: 1, repsMin: 4, repsMax: 5, weightKg: 40 },
        { role: "backoff", sets: 2, repsMin: 6, repsMax: 8, weightKg: 35 },
      ],
      dropSet: false,
      rirMax: 3,
      rirMin: 2,
    });
    expect(bench.targets[3].groups.map((g) => [g.role, g.sets])).toEqual([
      ["top", 2],
      ["backoff", 2],
    ]);
  });

  it("biserie: combinada en vertical, mismo grupo y mismas series", () => {
    const day = plan.days[1];
    const [a, b] = day.exercises;
    expect([a.key, b.key]).toEqual(["d3.1a", "d3.1b"]);
    expect(a.supersetGroup).toBe("d3.1");
    expect(b.supersetGroup).toBe("d3.1");
    expect(b.restSec).toEqual([60, 90]);
    expect(b.targets[0].groups[0].sets).toBe(3);
    expect(b.targets[3].groups[0].sets).toBe(4);
    expect(b.muscleGroup).toBe("Triceps");
  });

  it("cardio: duración en minutos, sin grupo", () => {
    const cardio = findPlanExercise(plan, "d3.2")!.exercise;
    expect(cardio).toMatchObject({ isCardio: true, muscleGroup: null, restSec: null });
    expect(cardio.targets[0]).toMatchObject({ durationMin: [20, 30], intensityLabel: "Suave" });
  });

  it("también lee archivos con texto en línea (sin sharedStrings)", () => {
    const bytes = buildXlsx([{ name: "X", cells: { B5: "DÍA 1: A", B6: "DESCANSO", C6: "ORDEN", E7: "SERIES", C8: 1, D8: "Remo con barra 60kg", E8: 3, F8: "8" } }], false);
    expect(parsePlan(readXlsx(bytes)).days[0].exercises[0]).toMatchObject({ name: "Remo con barra", weightsKg: [60] });
  });
});
