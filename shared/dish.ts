// Platos preparados: una comida guardada puede rendir varias porciones (10 burritos).
// Los ingredientes se guardan para el plato entero; al cargar N porciones se escalan
// por N / porciones.

import { type Macros, scaleMacros } from "./nutrition";

/** Cuánto del plato entero es lo que se come. Con 1 porción de 1 (comida común) vale 1. */
export function portionFactor(servings: number, portions: number): number {
  if (!(servings > 0) || !(portions > 0)) return 1;
  return portions / servings;
}

/** Cantidad de un ingrediente para esa fracción del plato (2 decimales, nunca 0). */
export function scaleQuantity(quantity: number, factor: number): number {
  return Math.max(0.01, Math.round(quantity * factor * 100) / 100);
}

/** Macros de la fracción del plato. */
export function scaleForPortion(macros: Macros, factor: number): Macros {
  return scaleMacros(macros, factor);
}
