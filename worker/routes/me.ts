import { and, eq, max } from "drizzle-orm";
import { Hono } from "hono";
import { goalCreateSchema, goalProfileSchema, settingsPatchSchema } from "../../shared/api";
import { dateInTimeZone } from "../../shared/dates";
import { schema } from "../db/client";
import type { GoalProfileRow, SettingsRow } from "../db/schema";
import { badRequest, notFound } from "../lib/errors";
import { recordGoalChange } from "../lib/goals";
import { toGoalProfile, toSettings } from "../lib/mappers";
import { loadMe, loadSettings, userToday } from "../lib/me";
import { validate } from "../lib/validate";
import type { AppEnv } from "../types";
import { L } from "../../shared/i18n";

export const meRoutes = new Hono<AppEnv>()
  .get("/me", async (c) => c.json(await loadMe(c)))

  .patch("/settings", validate("json", settingsPatchSchema), async (c) => {
    const body = c.req.valid("json");
    const userId = c.get("userId");
    const current = await loadSettings(c);
    const patch: Partial<SettingsRow> = { updatedAt: Date.now() };

    if (body.timezone) patch.timezone = body.timezone;
    if (body.weekStartsOn != null) patch.weekStartsOn = body.weekStartsOn;
    if (body.weighMode && body.weighMode !== current.weighMode) {
      patch.weighMode = body.weighMode;
      // Las faltas se marcan recién desde el día en que se activa el modo diario.
      patch.dailySince = body.weighMode === "daily" ? dateInTimeZone(body.timezone ?? current.timezone) : null;
    }
    if (body.language) patch.language = body.language;
    if (body.reminderEnabled != null) patch.reminderEnabled = body.reminderEnabled;
    if (body.creatineReminder != null) {
      patch.creatineReminder = body.creatineReminder;
      patch.creatineLastReminder = null;
    }
    if (body.measureReminder != null) {
      patch.measureReminder = body.measureReminder;
      patch.measureLastReminder = null;
    }
    if (body.measureReminderDay != null && body.measureReminderDay !== current.measureReminderDay) {
      patch.measureReminderDay = body.measureReminderDay;
      patch.measureLastReminder = null;
    }
    if (body.reminderTime && body.reminderTime !== current.reminderTime) {
      patch.reminderTime = body.reminderTime;
      patch.reminderLastSentDate = null;
    }

    const [updated] = await c
      .get("db")
      .update(schema.userSettings)
      .set(patch)
      .where(eq(schema.userSettings.userId, userId))
      .returning();
    return c.json(toSettings(updated));
  })

  .post("/goals", validate("json", goalCreateSchema), async (c) => {
    const { activate, ...body } = c.req.valid("json");
    const db = c.get("db");
    const userId = c.get("userId");
    const [{ maxOrder }] = await db
      .select({ maxOrder: max(schema.goalProfiles.sortOrder) })
      .from(schema.goalProfiles)
      .where(eq(schema.goalProfiles.userId, userId));
    const now = Date.now();
    const created: GoalProfileRow = {
      id: crypto.randomUUID(),
      userId,
      ...body,
      sortOrder: (maxOrder ?? -1) + 1,
      createdAt: now,
      updatedAt: now,
    };
    if (activate) {
      // Crear y dejar en uso va junto: si falla una parte, no queda una cuenta sin objetivo activo.
      const { today } = await userToday(c);
      await db.batch([
        db.insert(schema.goalProfiles).values(created),
        db.update(schema.userSettings).set({ activeGoalProfileId: created.id, updatedAt: now }).where(eq(schema.userSettings.userId, userId)),
        recordGoalChange(db, userId, created, today),
      ]);
    } else {
      await db.insert(schema.goalProfiles).values(created);
    }
    return c.json(toGoalProfile(created), 201);
  })

  .patch("/goals/:id", validate("json", goalProfileSchema), async (c) => {
    const body = c.req.valid("json");
    const db = c.get("db");
    const userId = c.get("userId");
    const [updated] = await db
      .update(schema.goalProfiles)
      .set({ ...body, updatedAt: Date.now() })
      .where(and(eq(schema.goalProfiles.id, c.req.param("id")), eq(schema.goalProfiles.userId, userId)))
      .returning();
    if (!updated) throw notFound(L("Objetivo", "Goal"));

    // Si es el objetivo activo, el cambio rige desde hoy (los días pasados no cambian).
    const { settings, today } = await userToday(c);
    if (settings.activeGoalProfileId === updated.id) await recordGoalChange(db, userId, updated, today);
    return c.json(toGoalProfile(updated));
  })

  .post("/goals/:id/activate", async (c) => {
    const db = c.get("db");
    const userId = c.get("userId");
    const [profile] = await db
      .select()
      .from(schema.goalProfiles)
      .where(and(eq(schema.goalProfiles.id, c.req.param("id")), eq(schema.goalProfiles.userId, userId)))
      .limit(1);
    if (!profile) throw notFound(L("Objetivo", "Goal"));

    const { today } = await userToday(c);
    const [settings] = await db.batch([
      db
        .update(schema.userSettings)
        .set({ activeGoalProfileId: profile.id, updatedAt: Date.now() })
        .where(eq(schema.userSettings.userId, userId))
        .returning(),
      recordGoalChange(db, userId, profile, today),
    ]);
    return c.json(toSettings(settings[0]));
  })

  .delete("/goals/:id", async (c) => {
    const db = c.get("db");
    const userId = c.get("userId");
    const id = c.req.param("id");
    const settings = await loadSettings(c);
    if (settings.activeGoalProfileId === id) {
      throw badRequest(L("No podés borrar el objetivo activo. Activá otro primero.", "You can't delete the active goal. Activate another one first."));
    }
    const deleted = await db
      .delete(schema.goalProfiles)
      .where(and(eq(schema.goalProfiles.id, id), eq(schema.goalProfiles.userId, userId)))
      .returning({ id: schema.goalProfiles.id });
    if (deleted.length === 0) throw notFound(L("Objetivo", "Goal"));
    return c.body(null, 204);
  });
