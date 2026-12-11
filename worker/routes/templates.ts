// Comidas guardadas y platos preparados: combinaciones frecuentes que se cargan en un
// toque. Un plato rinde varias porciones (`servings`): los ingredientes son los del
// plato entero y al cargar N porciones se escalan por N / porciones.

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Hono } from "hono";
import { templateCreateSchema, templateLogSchema, templatePatchSchema } from "../../shared/api";
import { portionFactor, scaleQuantity } from "../../shared/dish";
import { type Macros, macrosFor, roundMacros, scaleMacros } from "../../shared/nutrition";
import { type Database, schema } from "../db/client";
import type { TemplateItemRow, TemplateRow } from "../db/schema";
import { chunkedInserts, runBatch } from "../lib/batch";
import { badRequest, notFound } from "../lib/errors";
import { toEntry, toTemplate } from "../lib/mappers";
import { validate } from "../lib/validate";
import type { AppEnv } from "../types";
import { L } from "../../shared/i18n";

type ItemSpec = { foodId: string; quantity: number; unit: "g" | "serving" };

async function loadTemplate(db: Database, userId: string, id: string) {
  const [template] = await db
    .select()
    .from(schema.mealTemplates)
    .where(and(eq(schema.mealTemplates.id, id), eq(schema.mealTemplates.userId, userId)))
    .limit(1);
  if (!template) throw notFound(L("Comida guardada", "Saved meal"));
  const items = await db
    .select()
    .from(schema.mealTemplateItems)
    .where(eq(schema.mealTemplateItems.templateId, id))
    .orderBy(asc(schema.mealTemplateItems.sortOrder));
  return { template, items };
}

async function loadFoods(db: Database, userId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map<string, typeof schema.foods.$inferSelect>();
  const foods = await db
    .select()
    .from(schema.foods)
    .where(and(eq(schema.foods.userId, userId), inArray(schema.foods.id, unique)));
  return new Map(foods.map((f) => [f.id, f]));
}

const missingFood = () => badRequest(L("Un ingrediente ya no existe entre tus alimentos", "An ingredient no longer exists among your foods"));
const badUnit = (name: string) =>
  badRequest(L(`No se puede usar esa unidad con ${name}`, `That unit can't be used with ${name}`));

/** Ingredientes nuevos: los macros se calculan acá con el alimento, no los manda el cliente. */
function itemRow(
  userId: string,
  templateId: string,
  spec: ItemSpec,
  food: typeof schema.foods.$inferSelect,
  sortOrder: number,
): TemplateItemRow {
  const macros = macrosFor(food, spec.quantity, spec.unit);
  if (!macros) throw badUnit(food.name);
  return {
    id: crypto.randomUUID(),
    templateId,
    userId,
    foodId: food.id,
    name: food.name,
    brand: food.brand,
    quantity: spec.quantity,
    unit: spec.unit,
    ...roundMacros(macros),
    sortOrder,
  };
}

export const templateRoutes = new Hono<AppEnv>()
  .get("/", async (c) => {
    const db = c.get("db");
    const userId = c.get("userId");
    const [templates, items] = await Promise.all([
      db
        .select()
        .from(schema.mealTemplates)
        .where(eq(schema.mealTemplates.userId, userId))
        .orderBy(sql`${schema.mealTemplates.lastUsedAt} DESC NULLS LAST`, asc(schema.mealTemplates.name)),
      db.select().from(schema.mealTemplateItems).where(eq(schema.mealTemplateItems.userId, userId)),
    ]);
    const byTemplate = new Map<string, TemplateItemRow[]>();
    for (const item of items) {
      const list = byTemplate.get(item.templateId) ?? [];
      list.push(item);
      byTemplate.set(item.templateId, list);
    }
    return c.json(templates.map((t) => toTemplate(t, byTemplate.get(t.id) ?? [])));
  })

  /** Crea una comida guardada: a partir de registros existentes o con ingredientes elegidos. */
  .post("/", validate("json", templateCreateSchema), async (c) => {
    const body = c.req.valid("json");
    const db = c.get("db");
    const userId = c.get("userId");

    const now = Date.now();
    const template: TemplateRow = {
      id: crypto.randomUUID(),
      userId,
      name: body.name,
      meal: body.meal,
      servings: body.servings,
      useCount: 0,
      lastUsedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    let items: TemplateItemRow[];
    if (body.items) {
      const foods = await loadFoods(db, userId, body.items.map((i) => i.foodId));
      items = body.items.map((spec, i) => {
        const food = foods.get(spec.foodId);
        if (!food) throw missingFood();
        return itemRow(userId, template.id, spec, food, i);
      });
    } else {
      const entries = await db
        .select()
        .from(schema.logEntries)
        .where(and(eq(schema.logEntries.userId, userId), inArray(schema.logEntries.id, body.entryIds ?? [])))
        .orderBy(asc(schema.logEntries.createdAt));
      if (entries.length === 0) throw badRequest(L("No hay registros para guardar", "There are no entries to save"));
      items = entries.map((e, i) => ({
        id: crypto.randomUUID(),
        templateId: template.id,
        userId,
        foodId: e.foodId,
        name: e.name,
        brand: e.brand,
        quantity: e.quantity,
        unit: e.unit,
        kcal: e.kcal,
        proteinG: e.proteinG,
        fatG: e.fatG,
        carbsG: e.carbsG,
        sortOrder: i,
      }));
    }

    await runBatch(db, [db.insert(schema.mealTemplates).values(template), ...chunkedInserts(db, schema.mealTemplateItems, items)]);
    return c.json(toTemplate(template, items), 201);
  })

  .patch("/:id", validate("json", templatePatchSchema), async (c) => {
    const body = c.req.valid("json");
    const db = c.get("db");
    const userId = c.get("userId");
    const { template, items } = await loadTemplate(db, userId, c.req.param("id"));

    const updated: TemplateRow = {
      ...template,
      name: body.name ?? template.name,
      meal: body.meal === undefined ? template.meal : body.meal,
      servings: body.servings ?? template.servings,
      updatedAt: Date.now(),
    };
    const statements: BatchItem<"sqlite">[] = [
      db
        .update(schema.mealTemplates)
        .set({ name: updated.name, meal: updated.meal, servings: updated.servings, updatedAt: updated.updatedAt })
        .where(eq(schema.mealTemplates.id, template.id)),
    ];

    let finalItems: TemplateItemRow[];
    if (body.items) {
      // Lista completa en orden: existentes (con id) y nuevos (con foodId).
      const existing = new Map(items.map((i) => [i.id, i]));
      const foods = await loadFoods(
        db,
        userId,
        body.items.flatMap((spec) => ("foodId" in spec ? [spec.foodId] : (existing.get(spec.id)?.foodId ?? []))),
      );
      const created: TemplateItemRow[] = [];
      finalItems = body.items.map((spec, order) => {
        if ("foodId" in spec) {
          const food = foods.get(spec.foodId);
          if (!food) throw missingFood();
          const row = itemRow(userId, template.id, spec, food, order);
          created.push(row);
          return row;
        }
        const current = existing.get(spec.id);
        if (!current) throw badRequest(L("Ese ingrediente no es de esta comida guardada", "That ingredient isn't part of this saved meal"));
        const food = current.foodId ? foods.get(current.foodId) : undefined;
        const quantity = spec.quantity ?? current.quantity;
        const unit = spec.unit ?? (current.unit === "quick" ? "g" : current.unit);
        // Sin el alimento (o en cargas rápidas) no hay con qué recalcular: se deja como estaba.
        const changed = quantity !== current.quantity || unit !== current.unit;
        const macros = food && current.unit !== "quick" && changed ? macrosFor(food, quantity, unit) : null;
        if (food && current.unit !== "quick" && changed && !macros) throw badUnit(food.name);
        const row: TemplateItemRow = macros
          ? { ...current, quantity, unit, ...roundMacros(macros), sortOrder: order }
          : { ...current, sortOrder: order };
        statements.push(
          db
            .update(schema.mealTemplateItems)
            .set({ quantity: row.quantity, unit: row.unit, kcal: row.kcal, proteinG: row.proteinG, fatG: row.fatG, carbsG: row.carbsG, sortOrder: order })
            .where(eq(schema.mealTemplateItems.id, row.id)),
        );
        return row;
      });
      const keep = new Set(finalItems.map((i) => i.id));
      const removed = items.filter((i) => !keep.has(i.id)).map((i) => i.id);
      if (removed.length > 0) {
        statements.push(db.delete(schema.mealTemplateItems).where(and(eq(schema.mealTemplateItems.templateId, template.id), inArray(schema.mealTemplateItems.id, removed))));
      }
      statements.push(...chunkedInserts(db, schema.mealTemplateItems, created));
    } else {
      const remove = new Set(body.removeItemIds ?? []);
      finalItems = items.filter((i) => !remove.has(i.id));
      if (remove.size > 0) {
        statements.push(db.delete(schema.mealTemplateItems).where(and(eq(schema.mealTemplateItems.templateId, template.id), inArray(schema.mealTemplateItems.id, [...remove]))));
      }
    }
    if (finalItems.length === 0) throw badRequest(L("La comida guardada tiene que tener al menos un alimento", "A saved meal needs at least one food"));

    await runBatch(db, statements);
    return c.json(toTemplate(updated, finalItems));
  })

  .delete("/:id", async (c) => {
    const deleted = await c
      .get("db")
      .delete(schema.mealTemplates)
      .where(and(eq(schema.mealTemplates.id, c.req.param("id")), eq(schema.mealTemplates.userId, c.get("userId"))))
      .returning({ id: schema.mealTemplates.id });
    if (deleted.length === 0) throw notFound(L("Comida guardada", "Saved meal"));
    return c.body(null, 204);
  })

  /** Carga la comida guardada (o `portions` porciones del plato) en el día y comida indicados. */
  .post("/:id/log", validate("json", templateLogSchema), async (c) => {
    const { date, meal, portions } = c.req.valid("json");
    const db = c.get("db");
    const userId = c.get("userId");
    const { template, items } = await loadTemplate(db, userId, c.req.param("id"));
    const factor = portionFactor(template.servings, portions);

    const foodById = await loadFoods(db, userId, items.map((i) => i.foodId).filter((id): id is string => id != null));

    const now = Date.now();
    const rows = items.map((item, i) => {
      const food = item.foodId ? foodById.get(item.foodId) : undefined;
      const quick = item.unit === "quick";
      // Cargas rápidas: no tienen cantidad real, solo se escalan los macros.
      const quantity = quick || factor === 1 ? item.quantity : scaleQuantity(item.quantity, factor);
      // Si el alimento sigue existiendo, se recalcula con sus valores actuales.
      const exact = food && !quick ? macrosFor(food, item.quantity * factor, item.unit as "g" | "serving") : null;
      const scaled: Macros = scaleMacros(item, factor);
      const macros = roundMacros(exact ?? scaled);
      return {
        id: crypto.randomUUID(),
        userId,
        date,
        meal,
        foodId: item.foodId,
        name: food?.name ?? item.name,
        brand: food?.brand ?? item.brand,
        quantity,
        unit: item.unit,
        ...macros,
        createdAt: now + i,
        updatedAt: now,
      };
    });

    await runBatch(db, [
      ...chunkedInserts(db, schema.logEntries, rows),
      db
        .update(schema.mealTemplates)
        .set({ useCount: sql`${schema.mealTemplates.useCount} + 1`, lastUsedAt: now })
        .where(eq(schema.mealTemplates.id, template.id)),
    ]);
    return c.json(rows.map(toEntry), 201);
  });
