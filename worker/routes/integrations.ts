// Etiqueta con IA, Open Food Facts, notificaciones push y exportación de datos.

import { and, desc, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { barcodeSchema, labelScanSchema, mealDescribeSchema, offSearchSchema, type PushNoticeResponse, pushSubscribeSchema, pushUnsubscribeSchema } from "../../shared/api";
import { draftFromLabel } from "../../shared/label";
import { MEAL_SAVED_FOODS_MAX, type MealDescribeResponse, resolveMealItems } from "../../shared/meal-ai";
import { schema } from "../db/client";
import { sha256Hex } from "../lib/crypto";
import { ApiError, badRequest } from "../lib/errors";
import { validate } from "../lib/validate";
import { resolveAiReader } from "../lib/ai-access";
import { readNutritionLabel } from "../services/label-ai";
import { describeMeal } from "../services/meal-ai";
import { toFood } from "../lib/mappers";
import { lookupBarcode, searchProducts } from "../services/open-food-facts";
import { requestLang } from "../lib/lang";
import { vapidConfig } from "../services/push";
import { pushToUser } from "../services/reminders";
import type { AppEnv } from "../types";
import { L } from "../../shared/i18n";

export const labelRoutes = new Hono<AppEnv>().post("/scan", validate("json", labelScanSchema), async (c) => {
  const { image, mediaType, barcode, provider, apiKey } = c.req.valid("json");
  const reader = await resolveAiReader(c, provider, apiKey);

  const extraction = await readNutritionLabel(reader, image, mediaType);
  if (!extraction.is_nutrition_label) {
    throw new ApiError(
      422,
      "not_a_label",
      L(
        "No encontré una tabla nutricional en la foto. Acercate a la tabla, con buena luz y sin reflejos.",
        "I couldn't find a nutrition table in the photo. Get closer to the table, with good light and no glare.",
      ),
    );
  }
  return c.json({ draft: draftFromLabel(extraction, barcode ?? null), notes: extraction.notes });
});

/** Describir una comida con palabras ("100 g de avena, 1 manzana"): la IA calcula los items. */
export const mealRoutes = new Hono<AppEnv>().post("/describe", validate("json", mealDescribeSchema), async (c) => {
  const { text, provider, apiKey } = c.req.valid("json");
  // Si la key propia no es de Claude no se gasta cupo ni se llama a nadie.
  const reader = await resolveAiReader(c, provider, apiKey);
  // Los alimentos más usados del usuario: si dice "avena" y tiene la suya guardada, se usan sus valores.
  const rows = await c
    .get("db")
    .select()
    .from(schema.foods)
    .where(and(eq(schema.foods.userId, c.get("userId")), isNull(schema.foods.archivedAt)))
    .orderBy(desc(schema.foods.favorite), desc(schema.foods.lastUsedAt))
    .limit(MEAL_SAVED_FOODS_MAX);
  const foods = rows.map(toFood);

  const parsed = await describeMeal(reader, text, foods);
  const result = resolveMealItems(parsed, foods);
  if (!parsed.is_meal || result.items.length === 0) {
    throw new ApiError(
      422,
      "not_a_meal",
      L(
        "No entendí qué comiste. Probá con algo como “100 g de avena, 1 manzana, 2 huevos”.",
        "I couldn't tell what you ate. Try something like “100 g of oats, 1 apple, 2 eggs”.",
      ),
    );
  }
  return c.json<MealDescribeResponse>(result);
});

export const offRoutes = new Hono<AppEnv>()
  .get("/search", validate("query", offSearchSchema), async (c) => {
    const { q } = c.req.valid("query");
    return c.json({ hits: await searchProducts(c.env, q, requestLang(c)) });
  })
  .get("/:barcode", async (c) => {
  const parsed = barcodeSchema.safeParse(c.req.param("barcode"));
  if (!parsed.success) throw badRequest(L("Código de barras inválido", "Invalid barcode"));
  const draft = await lookupBarcode(c.env, parsed.data);
  return c.json({ found: draft != null, draft });
});

export const pushRoutes = new Hono<AppEnv>()
  .post("/subscribe", validate("json", pushSubscribeSchema), async (c) => {
    const { endpoint, keys } = c.req.valid("json");
    const userId = c.get("userId");
    const id = await sha256Hex(endpoint);
    await c
      .get("db")
      .insert(schema.pushSubscriptions)
      .values({ id, userId, endpoint, p256dh: keys?.p256dh, auth: keys?.auth, createdAt: Date.now() })
      .onConflictDoUpdate({
        target: schema.pushSubscriptions.id,
        set: { userId, p256dh: keys?.p256dh, auth: keys?.auth, failures: 0 },
      });
    return c.body(null, 204);
  })

  .post("/unsubscribe", validate("json", pushUnsubscribeSchema), async (c) => {
    const id = await sha256Hex(c.req.valid("json").endpoint);
    await c
      .get("db")
      .delete(schema.pushSubscriptions)
      .where(and(eq(schema.pushSubscriptions.id, id), eq(schema.pushSubscriptions.userId, c.get("userId"))));
    return c.body(null, 204);
  })

  /** Qué texto mostrar para el último push: el push viaja vacío y el service worker lo consulta. */
  .get("/notice", async (c) => {
    const [row] = await c
      .get("db")
      .select({ kind: schema.userSettings.lastPushKind })
      .from(schema.userSettings)
      .where(eq(schema.userSettings.userId, c.get("userId")))
      .limit(1);
    const [kind, slot] = (row?.kind ?? "").split(":");
    const body: PushNoticeResponse =
      kind === "creatine"
        ? { kind: "creatine", slot: Number(slot) || 0 }
        : kind === "weigh" || kind === "measure" || kind === "test"
          ? { kind, slot: null }
          : { kind: null, slot: null };
    return c.json(body, 200, { "cache-control": "no-store" });
  })

  .post("/test", async (c) => {
    const config = vapidConfig(c.env);
    if (!config) throw new ApiError(503, "push_disabled", L("Las notificaciones no están configuradas.", "Notifications are not set up."));
    const result = await pushToUser(c.get("db"), config, c.get("userId"), "test");
    if (result.total === 0) throw badRequest(L("Este dispositivo no tiene las notificaciones activadas.", "Notifications are not enabled on this device."));
    return c.json(result);
  });

/** Descarga de todos los datos del usuario (respaldo). */
export const exportRoutes = new Hono<AppEnv>().get("/", async (c) => {
  const db = c.get("db");
  const userId = c.get("userId");
  const [user] = await db
    .select({ email: schema.users.email, name: schema.users.name, createdAt: schema.users.createdAt })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  const [settings, goalProfiles, goalHistory, foods, entries, templates, templateItems, weights, checks, measurements, exercises, lifts, photos] = await Promise.all([
    db.select().from(schema.userSettings).where(eq(schema.userSettings.userId, userId)),
    db.select().from(schema.goalProfiles).where(eq(schema.goalProfiles.userId, userId)),
    db.select().from(schema.goalHistory).where(eq(schema.goalHistory.userId, userId)),
    db.select().from(schema.foods).where(eq(schema.foods.userId, userId)),
    db.select().from(schema.logEntries).where(eq(schema.logEntries.userId, userId)),
    db.select().from(schema.mealTemplates).where(eq(schema.mealTemplates.userId, userId)),
    db.select().from(schema.mealTemplateItems).where(eq(schema.mealTemplateItems.userId, userId)),
    db.select().from(schema.weightEntries).where(eq(schema.weightEntries.userId, userId)),
    db.select().from(schema.dailyChecks).where(eq(schema.dailyChecks.userId, userId)),
    db.select().from(schema.measurements).where(eq(schema.measurements.userId, userId)),
    db.select().from(schema.exercises).where(eq(schema.exercises.userId, userId)),
    db.select().from(schema.lifts).where(eq(schema.lifts.userId, userId)),
    // Solo los datos de cada foto: los archivos quedan en el almacenamiento privado.
    db.select({ id: schema.progressPhotos.id, date: schema.progressPhotos.date, pose: schema.progressPhotos.pose, weightKg: schema.progressPhotos.weightKg }).from(schema.progressPhotos).where(eq(schema.progressPhotos.userId, userId)),
  ]);
  const date = new Date().toISOString().slice(0, 10);
  c.header("Content-Disposition", `attachment; filename="macros-${date}.json"`);
  return c.json({
    exportedAt: new Date().toISOString(),
    user,
    settings: settings[0],
    goalProfiles,
    goalHistory,
    foods,
    entries,
    templates,
    templateItems,
    weights,
    checks,
    measurements,
    exercises,
    lifts,
    photos,
  });
});
