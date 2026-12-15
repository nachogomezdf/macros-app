import { describe, expect, it } from "vitest";
import { mealDescribeSchema } from "./api";
import { MEAL_ITEMS_MAX, type MealParse, MealParseSchema, mealUserText, resolveMealItems, type SavedFoodRef, savedFoodLine } from "./meal-ai";

const avena: SavedFoodRef = {
  id: "food-avena",
  name: "Avena",
  brand: "Quaker",
  basis: "100g",
  servingSizeG: 40,
  servingLabel: "1 taza",
  kcal: 380,
  proteinG: 13,
  fatG: 7,
  carbsG: 67,
};
const alfajor: SavedFoodRef = {
  id: "food-alfajor",
  name: "Alfajor",
  brand: null,
  basis: "serving",
  servingSizeG: null,
  servingLabel: "1 unidad",
  kcal: 180,
  proteinG: 2,
  fatG: 8,
  carbsG: 25,
};

const item = (over: Partial<MealParse["items"][number]> = {}): MealParse["items"][number] => ({
  name: "Manzana",
  amount_text: "1 unidad (180 g)",
  saved_food_id: null,
  saved_quantity: null,
  saved_unit: null,
  kcal: 94,
  protein_g: 0.5,
  fat_g: 0.3,
  carbs_g: 25,
  estimated: true,
  ...over,
});
const parse = (items: MealParse["items"], notes: string | null = null): MealParse => ({ is_meal: true, items, notes });

describe("resolveMealItems", () => {
  it("deja como carga rápida lo que no es un alimento guardado, con los valores del modelo", () => {
    const { items } = resolveMealItems(parse([item()]), []);
    expect(items).toEqual([
      { name: "Manzana", amountText: "1 unidad (180 g)", foodId: null, quantity: null, unit: null, kcal: 94, proteinG: 0.5, fatG: 0.3, carbsG: 25, estimated: true },
    ]);
  });

  it("usa los valores guardados del usuario cuando el modelo reconoce su alimento", () => {
    const { items } = resolveMealItems(
      parse([item({ name: "Avena", amount_text: "100 g", saved_food_id: "food-avena", saved_quantity: 100, saved_unit: "g", kcal: 389, estimated: false })]),
      [avena],
    );
    expect(items[0]).toMatchObject({ name: "Avena", foodId: "food-avena", quantity: 100, unit: "g", kcal: 380, proteinG: 13, fatG: 7, carbsG: 67, estimated: false });
  });

  it("calcula en porciones los alimentos guardados por porción", () => {
    const { items } = resolveMealItems(parse([item({ name: "Alfajor", saved_food_id: "food-alfajor", saved_quantity: 2, saved_unit: "serving" })]), [alfajor]);
    expect(items[0]).toMatchObject({ foodId: "food-alfajor", quantity: 2, unit: "serving", kcal: 360, proteinG: 4, carbsG: 50 });
  });

  it("cae a los valores del modelo si el id no existe o la cantidad no se puede convertir", () => {
    // Id inventado.
    expect(resolveMealItems(parse([item({ saved_food_id: "nope", saved_quantity: 1, saved_unit: "g" })]), [avena]).items[0]).toMatchObject({ foodId: null, kcal: 94 });
    // Gramos de un alimento por porción sin peso de porción: no hay forma de convertir.
    expect(resolveMealItems(parse([item({ saved_food_id: "food-alfajor", saved_quantity: 50, saved_unit: "g" })]), [alfajor]).items[0]).toMatchObject({ foodId: null, kcal: 94 });
    // Cantidad inválida.
    expect(resolveMealItems(parse([item({ saved_food_id: "food-avena", saved_quantity: -5, saved_unit: "g" })]), [avena]).items[0]).toMatchObject({ foodId: null });
    expect(resolveMealItems(parse([item({ saved_food_id: "food-avena", saved_quantity: null, saved_unit: "g" })]), [avena]).items[0]).toMatchObject({ foodId: null });
  });

  it("acota los números a lo que acepta la API de registros", () => {
    const { items } = resolveMealItems(parse([item({ kcal: 999999, protein_g: -4, fat_g: Number.NaN, carbs_g: 5000 })]), []);
    expect(items[0]).toMatchObject({ kcal: 20000, proteinG: 0, fatG: 0, carbsG: 2000 });
  });

  it("descarta ítems sin nombre, recorta la lista y devuelve las notas", () => {
    const many = Array.from({ length: MEAL_ITEMS_MAX + 5 }, (_, i) => item({ name: `Alimento ${i}` }));
    const { items, notes } = resolveMealItems(parse([item({ name: "   " }), ...many], "  Supuse arroz cocido.  "), []);
    expect(items).toHaveLength(MEAL_ITEMS_MAX - 1);
    expect(items.every((i) => i.name.startsWith("Alimento"))).toBe(true);
    expect(notes).toBe("Supuse arroz cocido.");
    expect(resolveMealItems(parse([item()], "   "), []).notes).toBeNull();
  });
});

describe("pedido al modelo", () => {
  it("describe cada alimento guardado en una línea con su id y valores", () => {
    expect(savedFoodLine(avena)).toBe("food-avena | Avena (Quaker) | cada 100 g: 380 kcal, P 13, G 7, C 67 | porción: 1 taza = 40 g");
    expect(savedFoodLine(alfajor)).toBe("food-alfajor | Alfajor | por porción: 180 kcal, P 2, G 8, C 25 | porción: 1 unidad");
  });

  it("manda la descripción entre etiquetas y la lista solo si hay alimentos guardados", () => {
    const text = mealUserText("100 g de avena", [avena]);
    expect(text).toContain("food-avena | Avena");
    expect(text).toContain("<descripcion>\n100 g de avena\n</descripcion>");
    expect(mealUserText("1 manzana", [])).toBe("Descripción de lo que comió:\n<descripcion>\n1 manzana\n</descripcion>");
  });

  it("valida el texto y la API key propia", () => {
    expect(mealDescribeSchema.safeParse({ text: "  100 g de avena " }).data?.text).toBe("100 g de avena");
    expect(mealDescribeSchema.safeParse({ text: "a" }).success).toBe(false);
    expect(mealDescribeSchema.safeParse({ text: "x".repeat(601) }).success).toBe(false);
    expect(mealDescribeSchema.safeParse({ text: "avena", provider: "anthropic", apiKey: "k".repeat(40) }).success).toBe(true);
    expect(mealDescribeSchema.safeParse({ text: "avena", provider: "anthropic" }).success).toBe(false);
  });

  it("el esquema de la respuesta acepta una comida típica", () => {
    expect(MealParseSchema.safeParse(parse([item()])).success).toBe(true);
    expect(MealParseSchema.safeParse({ is_meal: false, items: [], notes: null }).success).toBe(true);
  });
});
