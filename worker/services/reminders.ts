// Recordatorios por push (cron cada 5 minutos): pesaje diario, creatina y medidas semanales.

import { and, eq, sql } from "drizzle-orm";
import { dateInTimeZone, dayOfWeek, type ISODate, minutesInTimeZone, parseTimeOfDay } from "../../shared/dates";
import { CREATINE_SLOTS, MEASURE_REMINDER_MINUTES } from "../../shared/reminders";
import { createDb, type Database, schema } from "../db/client";
import type { SettingsRow } from "../db/schema";
import { sendEmptyPush, type VapidConfig, vapidConfig } from "./push";

/** Ventana después de la hora elegida en la que todavía se manda el recordatorio. */
const WINDOW_MINUTES = 3 * 60;
/** Tras tantos fallos seguidos, la suscripción se descarta. */
const MAX_FAILURES = 5;

/** ¿Le toca recordatorio ahora? Devuelve la fecha local si corresponde. */
export function reminderDue(
  s: Pick<SettingsRow, "weighMode" | "reminderEnabled" | "reminderTime" | "reminderLastSentDate" | "timezone">,
  now: Date,
): ISODate | null {
  if (s.weighMode !== "daily" || !s.reminderEnabled) return null;
  const today = dateInTimeZone(s.timezone, now);
  if (s.reminderLastSentDate === today) return null;
  const target = parseTimeOfDay(s.reminderTime) ?? 8 * 60;
  const minutes = minutesInTimeZone(s.timezone, now);
  return minutes >= target && minutes < target + WINDOW_MINUTES ? today : null;
}

/**
 * Ventana después de cada turno de creatina en la que todavía se manda. Cubre un cron
 * que se saltee una vuelta, sin llegar al turno siguiente.
 */
const CREATINE_WINDOW_MINUTES = 14;

/** ¿Toca un aviso de creatina ahora? Devuelve el turno y su clave ("fecha:turno") para no repetirlo. */
export function creatineReminderDue(
  s: Pick<SettingsRow, "creatineReminder" | "creatineLastReminder" | "timezone">,
  now: Date,
): { slot: number; today: ISODate; key: string } | null {
  if (!s.creatineReminder) return null;
  const today = dateInTimeZone(s.timezone, now);
  const minutes = minutesInTimeZone(s.timezone, now);
  const slot = CREATINE_SLOTS.findIndex((start) => minutes >= start && minutes < start + CREATINE_WINDOW_MINUTES);
  if (slot < 0) return null;
  const key = `${today}:${slot}`;
  return s.creatineLastReminder === key ? null : { slot, today, key };
}

/**
 * ¿Toca el aviso semanal para medirse? Un día fijo de la semana a las 10:00 locales
 * (con 3 horas de margen por si el cron se saltea vueltas). Devuelve la fecha local.
 */
export function measureReminderDue(
  s: Pick<SettingsRow, "measureReminder" | "measureReminderDay" | "measureLastReminder" | "timezone">,
  now: Date,
): ISODate | null {
  if (!s.measureReminder) return null;
  const today = dateInTimeZone(s.timezone, now);
  if (dayOfWeek(today) !== s.measureReminderDay || s.measureLastReminder === today) return null;
  const minutes = minutesInTimeZone(s.timezone, now);
  return minutes >= MEASURE_REMINDER_MINUTES && minutes < MEASURE_REMINDER_MINUTES + WINDOW_MINUTES ? today : null;
}

/**
 * Manda un push a todas las suscripciones del usuario y limpia las que murieron.
 * El push viaja vacío: `kind` queda guardado y el service worker lo consulta para
 * saber qué texto mostrar.
 */
export async function pushToUser(db: Database, config: VapidConfig, userId: string, kind: string) {
  await db.update(schema.userSettings).set({ lastPushKind: kind }).where(eq(schema.userSettings.userId, userId));
  const subs = await db.select().from(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.userId, userId));
  let sent = 0;
  for (const sub of subs) {
    const result = await sendEmptyPush(config, sub.endpoint);
    if (result.ok) {
      sent += 1;
      await db
        .update(schema.pushSubscriptions)
        .set({ failures: 0, lastSuccessAt: Date.now() })
        .where(eq(schema.pushSubscriptions.id, sub.id));
    } else if (result.gone || sub.failures + 1 >= MAX_FAILURES) {
      await db.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.id, sub.id));
    } else {
      await db
        .update(schema.pushSubscriptions)
        .set({ failures: sql`${schema.pushSubscriptions.failures} + 1` })
        .where(eq(schema.pushSubscriptions.id, sub.id));
    }
  }
  return { sent, total: subs.length };
}

export async function sendDueReminders(env: Env, now: Date = new Date()) {
  const config = vapidConfig(env);
  if (!config) return;
  const db = createDb(env.DB);

  const candidates = await db
    .select()
    .from(schema.userSettings)
    .where(and(eq(schema.userSettings.weighMode, "daily"), eq(schema.userSettings.reminderEnabled, true)));

  for (const settings of candidates) {
    const today = reminderDue(settings, now);
    if (!today) continue;

    const [weighed] = await db
      .select({ id: schema.weightEntries.id })
      .from(schema.weightEntries)
      .where(and(eq(schema.weightEntries.userId, settings.userId), eq(schema.weightEntries.date, today)))
      .limit(1);

    if (!weighed) {
      const { sent, total } = await pushToUser(db, config, settings.userId, "weigh");
      console.log(JSON.stringify({ message: "weigh-in reminder", userId: settings.userId, sent, total }));
    }
    await db
      .update(schema.userSettings)
      .set({ reminderLastSentDate: today })
      .where(eq(schema.userSettings.userId, settings.userId));
  }

  await sendCreatineReminders(env, now);
  await sendMeasureReminders(env, now);
}

/** Aviso semanal para medirse (y sacar las fotos), solo si todavía no cargó la cintura ese día. */
export async function sendMeasureReminders(env: Env, now: Date = new Date()) {
  const config = vapidConfig(env);
  if (!config) return;
  const db = createDb(env.DB);

  const candidates = await db.select().from(schema.userSettings).where(eq(schema.userSettings.measureReminder, true));
  for (const settings of candidates) {
    const today = measureReminderDue(settings, now);
    if (!today) continue;

    const [measured] = await db
      .select({ id: schema.measurements.id })
      .from(schema.measurements)
      .where(
        and(
          eq(schema.measurements.userId, settings.userId),
          eq(schema.measurements.date, today),
          eq(schema.measurements.type, "waist"),
        ),
      )
      .limit(1);
    // Se marca antes de mandar, igual que la creatina.
    await db.update(schema.userSettings).set({ measureLastReminder: today }).where(eq(schema.userSettings.userId, settings.userId));
    if (measured) continue;
    const { sent, total } = await pushToUser(db, config, settings.userId, "measure");
    console.log(JSON.stringify({ message: "measure reminder", userId: settings.userId, sent, total }));
  }
}

/** Avisos de creatina (18:00, 22:00 y 23:50 locales) a quien todavía no la marcó ese día. */
export async function sendCreatineReminders(env: Env, now: Date = new Date()) {
  const config = vapidConfig(env);
  if (!config) return;
  const db = createDb(env.DB);

  const candidates = await db.select().from(schema.userSettings).where(eq(schema.userSettings.creatineReminder, true));
  for (const settings of candidates) {
    const due = creatineReminderDue(settings, now);
    if (!due) continue;

    const [done] = await db
      .select({ key: schema.dailyChecks.key })
      .from(schema.dailyChecks)
      .where(
        and(
          eq(schema.dailyChecks.userId, settings.userId),
          eq(schema.dailyChecks.date, due.today),
          eq(schema.dailyChecks.key, "creatine"),
        ),
      )
      .limit(1);
    if (done) continue;

    // Se marca antes de mandar: si el envío tarda, la vuelta siguiente del cron no lo repite.
    await db.update(schema.userSettings).set({ creatineLastReminder: due.key }).where(eq(schema.userSettings.userId, settings.userId));
    const { sent, total } = await pushToUser(db, config, settings.userId, `creatine:${due.slot}`);
    console.log(JSON.stringify({ message: "creatine reminder", userId: settings.userId, slot: due.slot, sent, total }));
  }
}
