// Seguimiento de progreso: medidas (cintura…), ejercicios y mejores series, y fotos.

import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import {
  exerciseCreateSchema,
  exercisePatchSchema,
  isoDate,
  liftPutSchema,
  measurementPutSchema,
  measureTypeSchema,
  photoPoseSchema,
  type ExerciseDTO,
  type PhotosResponse,
} from "../../shared/api";
import type { MuscleGroup } from "../../shared/training-plan";
import { isISODate } from "../../shared/dates";
import { L } from "../../shared/i18n";
import { MAX_PHOTO_BYTES } from "../../shared/photos";
import { e1rm } from "../../shared/progress";
import { schema } from "../db/client";
import type { ExerciseRow, LiftRow, MeasurementRow, PhotoRow } from "../db/schema";
import { ApiError, badRequest, notFound } from "../lib/errors";
import { validate } from "../lib/validate";
import type { AppEnv } from "../types";

const toMeasurement = (m: MeasurementRow) => ({ id: m.id, date: m.date, type: m.type, valueCm: m.valueCm, note: m.note });
export const toExercise = (e: ExerciseRow): ExerciseDTO => ({
  id: e.id,
  name: e.name,
  isKey: e.isKey,
  sortOrder: e.sortOrder,
  muscleGroup: (e.muscleGroup as MuscleGroup | null) ?? null,
});
const toLift = (l: LiftRow) => ({
  id: l.id,
  date: l.date,
  exerciseId: l.exerciseId,
  weightKg: l.weightKg,
  reps: l.reps,
  rir: l.rir,
  note: l.note,
  e1rmKg: e1rm(l.weightKg, l.reps),
});
const toPhoto = (p: PhotoRow) => ({ id: p.id, date: p.date, pose: p.pose, weightKg: p.weightKg });

function dateParam(value: string) {
  if (!isISODate(value)) throw badRequest(L("Fecha inválida", "Invalid date"));
  return value;
}

const rangeQuery = z.object({ from: isoDate.optional(), to: isoDate.optional() });

// ---------------------------------------------------------------------------
// Medidas
// ---------------------------------------------------------------------------

export const measurementRoutes = new Hono<AppEnv>()
  .get("/", validate("query", rangeQuery.extend({ type: measureTypeSchema.optional() })), async (c) => {
    const { from, to, type } = c.req.valid("query");
    const t = schema.measurements;
    const rows = await c
      .get("db")
      .select()
      .from(t)
      .where(and(eq(t.userId, c.get("userId")), from ? gte(t.date, from) : undefined, to ? lte(t.date, to) : undefined, type ? eq(t.type, type) : undefined))
      .orderBy(asc(t.date));
    return c.json(rows.map(toMeasurement));
  })

  /** Una por fecha y tipo: si ya existe, se reemplaza. */
  .put("/:date/:type", validate("json", measurementPutSchema), async (c) => {
    const date = dateParam(c.req.param("date"));
    const type = measureTypeSchema.safeParse(c.req.param("type"));
    if (!type.success) throw badRequest(L("Tipo de medida inválido", "Invalid measurement type"));
    const { valueCm, note } = c.req.valid("json");
    const t = schema.measurements;
    const [saved] = await c
      .get("db")
      .insert(t)
      .values({ id: crypto.randomUUID(), userId: c.get("userId"), date, type: type.data, valueCm, note, createdAt: Date.now() })
      .onConflictDoUpdate({ target: [t.userId, t.date, t.type], set: { valueCm, note } })
      .returning();
    return c.json(toMeasurement(saved));
  })

  .delete("/:date/:type", async (c) => {
    const date = dateParam(c.req.param("date"));
    const type = measureTypeSchema.safeParse(c.req.param("type"));
    if (!type.success) throw badRequest(L("Tipo de medida inválido", "Invalid measurement type"));
    const t = schema.measurements;
    const deleted = await c
      .get("db")
      .delete(t)
      .where(and(eq(t.userId, c.get("userId")), eq(t.date, date), eq(t.type, type.data)))
      .returning({ id: t.id });
    if (deleted.length === 0) throw notFound(L("Medida", "Measurement"));
    return c.body(null, 204);
  });

// ---------------------------------------------------------------------------
// Ejercicios
// ---------------------------------------------------------------------------

const DEFAULT_EXERCISES = {
  es: ["Press de banca", "Remo con barra", "Press militar con barra", "Sentadilla con barra", "Peso muerto rumano"],
  en: ["Bench press", "Barbell row", "Barbell overhead press", "Barbell squat", "Romanian deadlift"],
} as const;

export const exerciseRoutes = new Hono<AppEnv>()
  /** La primera vez se crea el catálogo con los cinco ejercicios clave. */
  .get("/", async (c) => {
    const db = c.get("db");
    const userId = c.get("userId");
    const t = schema.exercises;
    let rows = await db.select().from(t).where(eq(t.userId, userId)).orderBy(asc(t.sortOrder), asc(t.createdAt));
    if (rows.length === 0) {
      const [settings] = await db
        .select({ language: schema.userSettings.language })
        .from(schema.userSettings)
        .where(eq(schema.userSettings.userId, userId));
      const names = DEFAULT_EXERCISES[settings?.language === "en" ? "en" : "es"];
      const now = Date.now();
      await db
        .insert(t)
        .values(names.map((name, i) => ({ id: crypto.randomUUID(), userId, name, isKey: true, sortOrder: i, createdAt: now + i })))
        .onConflictDoNothing();
      rows = await db.select().from(t).where(eq(t.userId, userId)).orderBy(asc(t.sortOrder), asc(t.createdAt));
    }
    return c.json(rows.map(toExercise));
  })

  .post("/", validate("json", exerciseCreateSchema), async (c) => {
    const { name, isKey } = c.req.valid("json");
    const db = c.get("db");
    const userId = c.get("userId");
    const t = schema.exercises;
    const existing = await db.select({ sortOrder: t.sortOrder }).from(t).where(eq(t.userId, userId)).orderBy(desc(t.sortOrder)).limit(1);
    const [created] = await db
      .insert(t)
      .values({ id: crypto.randomUUID(), userId, name, isKey, sortOrder: (existing[0]?.sortOrder ?? -1) + 1, createdAt: Date.now() })
      .onConflictDoNothing()
      .returning();
    if (!created) throw badRequest(L("Ya tenés un ejercicio con ese nombre", "You already have an exercise with that name"));
    return c.json(toExercise(created), 201);
  })

  .patch("/:id", validate("json", exercisePatchSchema), async (c) => {
    const body = c.req.valid("json");
    const t = schema.exercises;
    if (Object.keys(body).length === 0) throw badRequest(L("Nada para cambiar", "Nothing to change"));
    try {
      const [updated] = await c
        .get("db")
        .update(t)
        .set(body)
        .where(and(eq(t.id, c.req.param("id")), eq(t.userId, c.get("userId"))))
        .returning();
      if (!updated) throw notFound(L("Ejercicio", "Exercise"));
      return c.json(toExercise(updated));
    } catch (err) {
      if (err instanceof Error && /UNIQUE/i.test(err.message)) {
        throw badRequest(L("Ya tenés un ejercicio con ese nombre", "You already have an exercise with that name"));
      }
      throw err;
    }
  })

  /** Borrar un ejercicio borra también sus series. */
  .delete("/:id", async (c) => {
    const t = schema.exercises;
    const deleted = await c
      .get("db")
      .delete(t)
      .where(and(eq(t.id, c.req.param("id")), eq(t.userId, c.get("userId"))))
      .returning({ id: t.id });
    if (deleted.length === 0) throw notFound(L("Ejercicio", "Exercise"));
    return c.body(null, 204);
  });

// ---------------------------------------------------------------------------
// Series (mejor serie de cada ejercicio por día)
// ---------------------------------------------------------------------------

export const liftRoutes = new Hono<AppEnv>()
  .get("/", validate("query", rangeQuery.extend({ exerciseId: z.string().optional() })), async (c) => {
    const { from, to, exerciseId } = c.req.valid("query");
    const t = schema.lifts;
    const rows = await c
      .get("db")
      .select()
      .from(t)
      .where(and(eq(t.userId, c.get("userId")), from ? gte(t.date, from) : undefined, to ? lte(t.date, to) : undefined, exerciseId ? eq(t.exerciseId, exerciseId) : undefined))
      .orderBy(asc(t.date));
    return c.json(rows.map(toLift));
  })

  /** Una serie por ejercicio y día: si ya había, se reemplaza. */
  .put("/", validate("json", liftPutSchema), async (c) => {
    const body = c.req.valid("json");
    const db = c.get("db");
    const userId = c.get("userId");
    const [exercise] = await db
      .select({ id: schema.exercises.id })
      .from(schema.exercises)
      .where(and(eq(schema.exercises.id, body.exerciseId), eq(schema.exercises.userId, userId)));
    if (!exercise) throw notFound(L("Ejercicio", "Exercise"));
    const t = schema.lifts;
    const [saved] = await db
      .insert(t)
      .values({ id: crypto.randomUUID(), userId, ...body, createdAt: Date.now() })
      .onConflictDoUpdate({
        target: [t.userId, t.date, t.exerciseId],
        set: { weightKg: body.weightKg, reps: body.reps, rir: body.rir, note: body.note },
      })
      .returning();
    return c.json(toLift(saved));
  })

  .delete("/:id", async (c) => {
    const t = schema.lifts;
    const deleted = await c
      .get("db")
      .delete(t)
      .where(and(eq(t.id, c.req.param("id")), eq(t.userId, c.get("userId"))))
      .returning({ id: t.id });
    if (deleted.length === 0) throw notFound(L("Serie", "Set"));
    return c.body(null, 204);
  });

// ---------------------------------------------------------------------------
// Fotos de progreso (privadas: archivo en R2, servido solo con sesión)
// ---------------------------------------------------------------------------

/** El bucket es opcional: sin el binding PHOTOS la app funciona igual, sin fotos. */
const bucket = (env: Env): R2Bucket | undefined => (env as { PHOTOS?: R2Bucket }).PHOTOS;
const photoKey = (userId: string, id: string) => `photos/${userId}/${id}.jpg`;

export const photoRoutes = new Hono<AppEnv>()
  .get("/", async (c) => {
    const t = schema.progressPhotos;
    const rows = await c.get("db").select().from(t).where(eq(t.userId, c.get("userId"))).orderBy(desc(t.date));
    const body: PhotosResponse = { enabled: bucket(c.env) != null, photos: rows.map(toPhoto) };
    return c.json(body);
  })

  /** El cuerpo es la imagen (JPEG, ya achicada por la app). Una foto por fecha y pose. */
  .put("/:date/:pose", async (c) => {
    const files = bucket(c.env);
    if (!files) throw new ApiError(501, "photos_disabled", L("Las fotos no están activadas en este servidor", "Photos aren't enabled on this server"));
    const date = dateParam(c.req.param("date"));
    const pose = photoPoseSchema.safeParse(c.req.param("pose"));
    if (!pose.success) throw badRequest(L("Pose inválida", "Invalid pose"));
    if (!(c.req.header("content-type") ?? "").startsWith("image/jpeg")) throw badRequest(L("La foto tiene que ser JPEG", "The photo must be a JPEG"));
    const bytes = await c.req.arrayBuffer();
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_PHOTO_BYTES) throw badRequest(L("La foto es demasiado grande", "The photo is too large"));

    const db = c.get("db");
    const userId = c.get("userId");
    const t = schema.progressPhotos;
    const [weigh] = await db
      .select({ weightKg: schema.weightEntries.weightKg })
      .from(schema.weightEntries)
      .where(and(eq(schema.weightEntries.userId, userId), eq(schema.weightEntries.date, date)));

    const [previous] = await db.select().from(t).where(and(eq(t.userId, userId), eq(t.date, date), eq(t.pose, pose.data)));
    const id = previous?.id ?? crypto.randomUUID();
    const storagePath = photoKey(userId, id);
    await files.put(storagePath, bytes, { httpMetadata: { contentType: "image/jpeg" } });
    const [saved] = await db
      .insert(t)
      .values({ id, userId, date, pose: pose.data, storagePath, weightKg: weigh?.weightKg ?? null, createdAt: Date.now() })
      .onConflictDoUpdate({ target: [t.userId, t.date, t.pose], set: { storagePath, weightKg: weigh?.weightKg ?? null } })
      .returning();
    return c.json(toPhoto(saved));
  })

  /** La imagen, solo para su dueño y sin caché compartido. */
  .get("/:id/image", async (c) => {
    const files = bucket(c.env);
    const t = schema.progressPhotos;
    const [photo] = await c
      .get("db")
      .select()
      .from(t)
      .where(and(eq(t.id, c.req.param("id")), eq(t.userId, c.get("userId"))));
    if (!files || !photo) throw notFound(L("Foto", "Photo"));
    const object = await files.get(photo.storagePath);
    if (!object) throw notFound(L("Foto", "Photo"));
    return new Response(object.body, {
      headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" },
    });
  })

  .delete("/:id", async (c) => {
    const t = schema.progressPhotos;
    const [photo] = await c
      .get("db")
      .select()
      .from(t)
      .where(and(eq(t.id, c.req.param("id")), eq(t.userId, c.get("userId"))));
    if (!photo) throw notFound(L("Foto", "Photo"));
    await bucket(c.env)?.delete(photo.storagePath);
    await c.get("db").delete(t).where(eq(t.id, photo.id));
    return c.body(null, 204);
  });
