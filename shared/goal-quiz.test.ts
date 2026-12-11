import { describe, expect, it } from "vitest";
import { adjustmentPercent, basalKcal, maintenanceKcal, perKg, quizBodyValid, suggestGoal, suggestMacros } from "./goal-quiz";

const man = { sex: "male", age: 30, heightCm: 178, weightKg: 77.3 } as const;

describe("quiz de objetivos", () => {
  it("calcula el metabolismo basal con Mifflin-St Jeor", () => {
    // 10·77,3 + 6,25·178 − 5·30 + 5 = 773 + 1.112,5 − 150 + 5 = 1.740,5
    expect(basalKcal(man)).toBeCloseTo(1740.5, 1);
    expect(basalKcal({ sex: "female", age: 30, heightCm: 165, weightKg: 60 })).toBeCloseTo(1320.25, 1);
  });

  it("el mantenimiento escala con la actividad y se redondea a 10", () => {
    expect(maintenanceKcal({ ...man, activity: "sedentary" })).toBe(2090);
    expect(maintenanceKcal({ ...man, activity: "moderate" })).toBe(2700);
    expect(maintenanceKcal({ ...man, activity: "moderate" }) % 10).toBe(0);
  });

  it("definir resta, volumen suma y mantener no cambia", () => {
    expect(adjustmentPercent("lose", "steady")).toBe(-20);
    expect(adjustmentPercent("gain", "slow")).toBe(5);
    expect(adjustmentPercent("maintain", "fast")).toBe(0);
  });

  it("propone kcal y macros coherentes para definir", () => {
    const g = suggestGoal({ ...man, activity: "moderate", objective: "lose", pace: "steady" });
    expect(g.maintenanceKcal).toBe(2700);
    expect(g.kcal).toBe(2160);
    expect(g.adjustPct).toBe(-20);
    expect(g.raisedToFloor).toBe(false);
    // 2 g/kg de proteína
    expect(g.proteinG).toBe(155);
    // lo que sobra de kcal se reparte entre grasa (25 %) y carbos
    const kcalFromMacros = g.proteinG * 4 + g.fatG * 9 + g.carbsG * 4;
    expect(Math.abs(kcalFromMacros - g.kcal)).toBeLessThan(12);
  });

  it("no baja del piso de kcal al definir", () => {
    const g = suggestGoal({ sex: "female", age: 50, heightCm: 150, weightKg: 48, activity: "sedentary", objective: "lose", pace: "fast" });
    expect(g.kcal).toBe(1200);
    expect(g.raisedToFloor).toBe(true);
  });

  it("topa la proteína en el 35 % de las kcal con mucho peso", () => {
    const m = suggestMacros(1800, 120, "lose");
    expect(m.proteinG).toBe(Math.round((1800 * 0.35) / 4));
    expect(m.carbsG).toBeGreaterThanOrEqual(0);
  });

  it("valida el cuerpo y calcula g por kg", () => {
    expect(quizBodyValid(man)).toBe(true);
    expect(quizBodyValid({ ...man, age: 5 })).toBe(false);
    expect(quizBodyValid({ ...man, weightKg: Number.NaN })).toBe(false);
    expect(perKg(163, 77.3)).toBeCloseTo(2.109, 3);
    expect(perKg(163, null)).toBeNull();
    expect(perKg(163, 0)).toBeNull();
  });
});
