// Etiqueta con IA, Open Food Facts, notificaciones push y exportación de datos.

import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { barcodeSchema, labelScanSchema, offSearchSchema, type PushNoticeResponse, pushSubscribeSchema, pushUnsubscribeSchema } from "../../shared/api";
import { draftFromLabel } from "../../shared/label";
import { schema } from "../db/client";
import { sha256Hex } from "../lib/crypto";
import { ApiError, badRequest } from "../lib/errors";
import { validate } from "../lib/validate";
import { dailyUsage, isPaidUser, isUnlimitedEmail, labelAccess, monthlyLimitFor, monthlyUsage, recordUsage } from "../lib/ai-quota";
import { type LabelReader, readNutritionLabel } from "../services/label-ai";
import { lookupBarcode, searchProducts } from "../services/open-food-facts";
import { requestLang } from "../lib/lang";
import { vapidConfig } from "../services/push";
import { pushToUser } from "../services/reminders";
import type { AppEnv } from "../types";
import { L } from "../../shared/i18n";

export const labelRoutes = new Hono<AppEnv>().post("/scan", validate("json", labelScanSchema), async (c) => {
  const { image, mediaType, barcode, provider, apiKey } = c.req.valid("json");
  const db = c.get("db");
  const userId = c.get("userId");

  let reader: LabelReader;
  if (provider != null && apiKey != null) {
    // Clave del usuario: sin cupo, y no se guarda ni se registra.
    reader = { provider, apiKey, ownKey: true, model: provider === "openai" ? c.env.OPENAI_MODEL : c.env.ANTHROPIC_MODEL };
  } else {
    const [[user], paid, monthUsed, dayUsed] = await Promise.all([
      db.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, userId)).limit(1),
      isPaidUser(db, userId),
      monthlyUsage(db, userId),
      dailyUsage(db, userId),
    ]);
    const freeLimit = monthlyLimitFor(c.env, paid);
    const dailyLimit = Number(c.env.AI_DAILY_LIMIT) || 40;
    const access = labelAccess({
      ownKey: false,
      serverKey: Boolean(c.env.ANTHROPIC_API_KEY),
      unlimited: isUnlimitedEmail(c.env.AI_UNLIMITED_EMAILS, user?.email ?? ""),
      monthUsed,
      dayUsed,
      freeLimit,
      dailyLimit,
    });
    if (access.via === "denied") {
      if (access.reason === "disabled") {
        throw new ApiError(503, "label_disabled", L("La lectura con IA incluida está apagada. Cargá tu propia API key en Ajustes.", "Included AI reading is off. Add your own API key in Settings."));
      }
      if (access.reason === "daily_limit") {
        throw new ApiError(429, "label_daily_limit", L(`Llegaste al límite de ${dailyLimit} lecturas por día. Cargalo a mano.`, `You reached the limit of ${dailyLimit} reads per day. Enter it manually.`));
      }
      if (freeLimit === 0) {
        throw new ApiError(429, "label_not_included", L("Tu cuenta no incluye lecturas con IA. Cargá tu propia API key en Ajustes, o cargalo a mano.", "Your account doesn't include AI reads. Add your own API key in Settings, or enter it manually."));
      }
      throw new ApiError(
        429,
        "label_free_limit",
        L(
          `Usaste las ${freeLimit} lecturas incluidas de este mes. Cargá tu propia API key en Ajustes para seguir, o cargalo a mano.`,
          `You used this month's ${freeLimit} included reads. Add your own API key in Settings to keep going, or enter it manually.`,
        ),
      );
    }
    // Se cuenta el intento: cada llamada a la IA cuesta, salga bien o no.
    await recordUsage(db, userId);
    reader = { provider: "anthropic", apiKey: c.env.ANTHROPIC_API_KEY, ownKey: false, model: c.env.ANTHROPIC_MODEL };
  }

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
