import { describe, expect, it } from "vitest";
import { portionFactor, scaleForPortion, scaleQuantity } from "./dish";

describe("platos preparados", () => {
  it("una porción de un plato de 10 es una décima parte", () => {
    expect(portionFactor(10, 1)).toBeCloseTo(0.1);
    expect(portionFactor(10, 2.5)).toBeCloseTo(0.25);
  });

  it("una comida común (1 porción) se carga entera", () => {
    expect(portionFactor(1, 1)).toBe(1);
  });

  it("valores inválidos no rompen: se carga entero", () => {
    expect(portionFactor(0, 1)).toBe(1);
    expect(portionFactor(10, 0)).toBe(1);
    expect(portionFactor(Number.NaN, 1)).toBe(1);
  });

  it("escala cantidades y macros", () => {
    expect(scaleQuantity(333, 0.1)).toBe(33.3);
    expect(scaleQuantity(10, 0.1)).toBe(1);
    expect(scaleQuantity(0.001, 0.1)).toBe(0.01);
    expect(scaleForPortion({ kcal: 4800, proteinG: 280, fatG: 180, carbsG: 500 }, 0.1)).toEqual({
      kcal: 480,
      proteinG: 28,
      fatG: 18,
      carbsG: 50,
    });
  });
});
