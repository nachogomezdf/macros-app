// Entrenamiento: plan leído del Excel de Drive, bloque de 4 semanas, sesiones y series.

import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import {
  blockCreateSchema,
  isoDate,
  logSetSchema,
  planRefreshSchema,
  sessionFinishSchema,
  sessionNoteSchema,
  sessionPatchSchema,
  sessionStartSchema,
  setPutSchema,
  trainingSettingsPatchSchema,
} from "../../shared/api";
import { addDays, dateInTimeZone, type ISODate } from "../../shared/dates";
import { L } from "../../shared/i18n";
import { epley } from "../../shared/progress";
import {
  bestSets,
  blockSlots,
  currentWeek,
  doneVolume,
  effectiveCycleOrder,
  exerciseCompliance,
  plannedSetCount,
  plannedSets,
  sessionSuggestions,
  type SessionSummary,
  type TrainingSessionDTO,
} from "../../shared/training";
import { normalizeName, type ParsedPlan, type PlanExercise, PLAN_WEEKS } from "../../shared/training-plan";
import { schema } from "../db/client";
import type { Database } from "../db/client";
import type { TrainingSessionRow } from "../db/schema";
import { badRequest, notFound } from "../lib/errors";
import { validate } from "../lib/validate";
import {
  activeBlock,
  buildState,
  extractDriveId,
  importPlanBytes,
  latestVersion,
  loadSessions,
  loadSettings,
  MAX_XLSX_BYTES,
  plansById,
  refreshFromDrive,
  saveSettings,
  toOverride,
  toSet,
  toSettings,
  toVersion,
} from "../services/training";
import type { AppEnv } from "../types";

async function userClock(db: Database, userId: string) {
  const [s] = await db
    .select({ timezone: schema.userSettings.timezone, weekStartsOn: schema.userSettings.weekStartsOn })
    .from(schema.userSettings)
    .where(eq(schema.userSettings.userId, userId));
  return { today: dateInTimeZone(s?.timezone ?? "UTC"), weekStartsOn: (s?.weekStartsOn === 0 ? 0 : 1) as 0 | 1 };
}

async function ownSession(db: Database, userId: string, id: string): Promise<TrainingSessionRow> {
  const t = schema.trainingSessions;
  const [row] = await db
    .select()
    .from(t)
    .where(and(eq(t.id, id), eq(t.userId, userId)));
  if (!row) throw notFound(L("Sesión", "Session"));
  return row;
}

/** El plan con el que se hace (o se hizo) la sesión: el de su versión o, si todavía no empezó, el último. */
async function planFor(db: Database, userId: string, session: Pick<TrainingSessionRow, "planVersionId">): Promise<ParsedPlan | null> {
  if (session.planVersionId) {
    const plans = await plansById(db, userId, [session.planVersionId]);
    const p = plans.get(session.planVersionId);
    if (p) return p;
  }
  const last = await latestVersion(db, userId);
  return last ? toVersion(last).plan : null;
}

async function exerciseIndex(db: Database, userId: string) {
  const rows = await db.select().from(schema.exercises).where(eq(schema.exercises.userId, userId));
  const byName = new Map(rows.map((e) => [normalizeName(e.name), e]));
  return { rows, byName, idOf: (e: PlanExercise) => byName.get(normalizeName(e.name))?.id ?? null };
}

/** Busca un ejercicio por nombre (exacto sin acentos, o que lo contenga); con create, lo crea. */
async function resolveExercise(db: Database, userId: string, name: string, create: boolean) {
  const { rows, byName } = await exerciseIndex(db, userId);
  const n = normalizeName(name);
  const hit = byName.get(n) ?? rows.find((e) => normalizeName(e.name).includes(n));
  if (hit) return hit;
  if (!create) throw notFound(L(`Ejercicio "${name}"`, `Exercise "${name}"`));
  const row = {
    id: crypto.randomUUID(),
    userId,
    name: name.slice(0, 60),
    isKey: false,
    sortOrder: rows.reduce((m, e) => Math.max(m, e.sortOrder), -1) + 1,
    muscleGroup: null,
    createdAt: Date.now(),
  };
  await db.insert(schema.exercises).values(row).onConflictDoNothing();
  return row;
}

/** Copia la mejor serie de cada ejercicio a `lifts` (si ya había una mejor ese día, queda esa). */
async function copyBestToLifts(db: Database, userId: string, date: ISODate, sets: ReturnType<typeof toSet>[]) {
  const t = schema.lifts;
  for (const best of bestSets(sets)) {
    const [existing] = await db
      .select()
      .from(t)
      .where(and(eq(t.userId, userId), eq(t.date, date), eq(t.exerciseId, best.exerciseId)));
    if (existing && epley(existing.weightKg, existing.reps + (existing.rir ?? 0)) >= epley(best.weightKg, best.reps + (best.rir ?? 0))) continue;
    await db
      .insert(t)
      .values({ id: crypto.randomUUID(), userId, date, exerciseId: best.exerciseId, weightKg: best.weightKg, reps: best.reps, rir: best.rir, note: null, createdAt: Date.now() })
      .onConflictDoUpdate({ target: [t.userId, t.date, t.exerciseId], set: { weightKg: best.weightKg, reps: best.reps, rir: best.rir } });
  }
}

/** Lo planificado contra lo hecho, por ejercicio (para get_sessions y la vista Plan). */
function compareSession(session: TrainingSessionDTO, plan: ParsedPlan | null, names: Map<string, string>) {
  const day = plan?.days.find((d) => d.dayNumber === session.dayNumber);
  const week = session.week ?? 1;
  const exercises = day
    ? day.exercises.map((e) => {
        const sets = session.sets.filter((s) => s.planExerciseKey === e.key);
        return {
          key: e.key,
          exercise: e.name,
          optional: e.optional,
          planned: plannedSets(e, week).map((p) => ({ role: p.role, weightKg: p.weightKg, repsMin: p.repsMin, repsMax: p.repsMax })),
          rir: e.targets[week - 1] ? { max: e.targets[week - 1].rirMax, min: e.targets[week - 1].rirMin } : null,
          done: sets.map((s) => ({ role: s.role, weightKg: s.weightKg, reps: s.reps, rir: s.rir })),
          compliance: e.isCardio ? (sets.length ? "ok" : "none") : exerciseCompliance(e, week, sets),
        };
      })
    : [];
  const loose = session.sets.filter((s) => !s.planExerciseKey);
  const free = [...new Set(loose.map((s) => s.exerciseId))].map((id) => ({
    exercise: names.get(id) ?? "?",
    done: loose.filter((s) => s.exerciseId === id).map((s) => ({ role: s.role, weightKg: s.weightKg, reps: s.reps, rir: s.rir })),
  }));
  return {
    id: session.id,
    kind: session.kind,
    day: day ? `DÍA ${day.dayNumber}: ${day.name}` : null,
    week: session.week,
    plannedDate: session.plannedDate,
    date: session.date,
    status: session.status,
    moved: !!(session.plannedDate && session.date && session.status === "done" && session.plannedDate !== session.date),
    note: session.note,
    exercises,
    free,
  };
}

export const trainingRoutes = new Hono<AppEnv>()
  /** Todo lo que necesita la pestaña de entrenamiento (y el MCP) en una llamada. */
  .get("/", validate("query", z.object({ date: isoDate.optional() })), async (c) => {
    const db = c.get("db");
    const userId = c.get("userId");
    const clock = await userClock(db, userId);
    return c.json(await buildState(db, userId, c.req.valid("query").date ?? clock.today, clock.weekStartsOn));
  })

  .patch("/settings", validate("json", trainingSettingsPatchSchema), async (c) => {
    const body = c.req.valid("json");
    const db = c.get("db");
    const userId = c.get("userId");
    const patch: Parameters<typeof saveSettings>[2] = {};
    if (body.driveLink !== undefined) {
      const id = body.driveLink ? extractDriveId(body.driveLink) : null;
      if (body.driveLink && !id) throw badRequest(L("No reconozco ese link de Google Drive", "That Google Drive link isn't recognized"), { driveLink: "Link inválido" });
      patch.driveFileId = id;
      patch.lastCheckedAt = null;
    }
    if (body.sheetName !== undefined) {
      patch.sheetName = body.sheetName || null;
      patch.lastCheckedAt = null;
    }
    if (body.cycleOrder !== undefined) patch.cycleOrder = JSON.stringify(body.cycleOrder);
    if (body.dumbbellIncrementKg !== undefined) patch.dumbbellIncrementKg = body.dumbbellIncrementKg;
    if (body.barMaxKg !== undefined) patch.barMaxKg = body.barMaxKg;
    await saveSettings(db, userId, patch);
    return c.json(toSettings(await loadSettings(db, userId)));
  })

  // -------------------------------------------------------------------------
  // Plan
  // -------------------------------------------------------------------------

  .post("/plan/refresh", validate("json", planRefreshSchema), async (c) => {
    const result = await refreshFromDrive(c.get("db"), c.get("userId"), { ifStale: c.req.valid("json").ifStale });
    return c.json(result);
  })

  /** Plan B sin Drive: el cuerpo es el .xlsx. ?sheet= elige la pestaña. */
  .post("/plan/upload", async (c) => {
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.byteLength === 0) throw badRequest(L("El archivo está vacío", "The file is empty"));
    if (bytes.byteLength > MAX_XLSX_BYTES) throw badRequest(L("El archivo es demasiado grande (máx. 5 MB)", "The file is too large (max 5 MB)"));
    const sheet = c.req.query("sheet") || null;
    const db = c.get("db");
    const userId = c.get("userId");
    if (sheet) await saveSettings(db, userId, { sheetName: sheet });
    const settings = await loadSettings(db, userId);
    return c.json(await importPlanBytes(db, userId, bytes, { source: "upload", driveFileId: null, sheetName: sheet ?? settings?.sheetName ?? null }));
  })

  // -------------------------------------------------------------------------
  // Bloque
  // -------------------------------------------------------------------------

  /** Empieza un bloque de 4 semanas: crea las sesiones principales con su fecha guía. */
  .post("/blocks", validate("json", blockCreateSchema), async (c) => {
    const body = c.req.valid("json");
    const db = c.get("db");
    const userId = c.get("userId");
    const version = await latestVersion(db, userId);
    if (!version) throw badRequest(L("Primero importá el plan", "Import the plan first"));
    const plan = toVersion(version).plan;
    const settings = toSettings(await loadSettings(db, userId));
    const order = effectiveCycleOrder(plan, body.cycleOrder ?? settings.cycleOrder);
    if (body.cycleOrder) await saveSettings(db, userId, { cycleOrder: JSON.stringify(order) });
    const slots = blockSlots(body.startDate, order, body.plannedDates);
    const blocks = schema.trainingBlocks;
    const previous = await activeBlock(db, userId);
    if (previous) await db.update(blocks).set({ status: "done" }).where(eq(blocks.id, previous.id));
    const blockId = crypto.randomUUID();
    const now = Date.now();
    await db.insert(blocks).values({
      id: blockId,
      userId,
      planVersionId: version.id,
      startDate: body.startDate,
      plannedEndDate: slots[slots.length - 1]?.plannedDate ?? addDays(body.startDate, 27),
      status: "active",
      cycleOrder: JSON.stringify(order),
      createdAt: now,
    });
    // De a pocas filas por sentencia (D1 admite hasta 100 parámetros).
    const rows = slots.map((s) => ({
      id: crypto.randomUUID(),
      userId,
      blockId,
      planVersionId: null,
      kind: "main" as const,
      dayNumber: s.dayNumber,
      week: s.week,
      seq: s.seq,
      plannedDate: s.plannedDate,
      date: null,
      status: "planned" as const,
      createdAt: now + s.seq,
    }));
    for (let i = 0; i < rows.length; i += 8) await db.insert(schema.trainingSessions).values(rows.slice(i, i + 8));
    const clock = await userClock(db, userId);
    return c.json(await buildState(db, userId, clock.today, clock.weekStartsOn), 201);
  })

  // -------------------------------------------------------------------------
  // Sesiones
  // -------------------------------------------------------------------------

  .get("/sessions", validate("query", z.object({ from: isoDate.optional(), to: isoDate.optional() })), async (c) => {
    const db = c.get("db");
    const userId = c.get("userId");
    const clock = await userClock(db, userId);
    const { from = addDays(clock.today, -28), to = clock.today } = c.req.valid("query");
    const t = schema.trainingSessions;
    const rows = await db
      .select()
      .from(t)
      .where(and(eq(t.userId, userId), gte(t.date, from), lte(t.date, to)))
      .orderBy(asc(t.date), asc(t.startedAt));
    const sessions = await loadSessions(db, rows);
    const latest = await latestVersion(db, userId);
    const plans = await plansById(
      db,
      userId,
      sessions.map((s) => s.planVersionId).filter((x): x is string => !!x),
    );
    const latestPlan = latest ? toVersion(latest).plan : null;
    const { rows: exRows } = await exerciseIndex(db, userId);
    const names = new Map(exRows.map((e) => [e.id, e.name]));
    return c.json({ from, to, sessions: sessions.map((s) => compareSession(s, (s.planVersionId && plans.get(s.planVersionId)) || latestPlan, names)) });
  })

  /** Empezar: la principal que toca (o la elegida), una de relleno (brazos, cardio) o una libre. */
  .post("/sessions/start", validate("json", sessionStartSchema), async (c) => {
    const body = c.req.valid("json");
    const db = c.get("db");
    const userId = c.get("userId");
    const version = await latestVersion(db, userId);
    const block = await activeBlock(db, userId);
    const t = schema.trainingSessions;
    const now = Date.now();
    if (body.kind === "main") {
      if (!body.sessionId) throw badRequest(L("Falta la sesión", "Missing session"));
      const row = await ownSession(db, userId, body.sessionId);
      if (row.status === "done") throw badRequest(L("Esa sesión ya está hecha", "That session is already done"));
      await db
        .update(t)
        .set({ status: "in_progress", startedAt: row.startedAt ?? now, date: body.date, planVersionId: row.planVersionId ?? version?.id ?? null })
        .where(eq(t.id, row.id));
      const [saved] = await loadSessions(db, [await ownSession(db, userId, row.id)]);
      return c.json(saved);
    }
    if (body.kind === "extra" && !body.dayNumber) throw badRequest(L("Falta el día", "Missing day"));
    const blockSessions = block ? await loadSessions(db, await db.select().from(t).where(eq(t.blockId, block.id))) : [];
    const week = block ? Math.min(currentWeek(blockSessions), PLAN_WEEKS) : null;
    const id = crypto.randomUUID();
    await db.insert(t).values({
      id,
      userId,
      blockId: block?.id ?? null,
      planVersionId: body.kind === "extra" ? (version?.id ?? null) : null,
      kind: body.kind,
      dayNumber: body.kind === "extra" ? body.dayNumber : null,
      week,
      seq: null,
      plannedDate: null,
      date: body.date,
      status: "in_progress",
      startedAt: now,
      createdAt: now,
    });
    const [saved] = await loadSessions(db, [await ownSession(db, userId, id)]);
    return c.json(saved, 201);
  })

  .patch("/sessions/:id", validate("json", sessionPatchSchema), async (c) => {
    const body = c.req.valid("json");
    const db = c.get("db");
    const userId = c.get("userId");
    const row = await ownSession(db, userId, c.req.param("id"));
    const patch: Partial<TrainingSessionRow> = {};
    if (body.note !== undefined) patch.note = body.note;
    if (body.plannedDate !== undefined) patch.plannedDate = body.plannedDate;
    if (body.date !== undefined) patch.date = body.date;
    if (body.status !== undefined) {
      if (row.kind !== "main") throw badRequest(L("Solo las sesiones del plan se pueden saltear o reabrir", "Only plan sessions can be skipped or reopened"));
      patch.status = body.status;
      if (body.status === "planned") Object.assign(patch, { startedAt: null, finishedAt: null, date: null });
    }
    if (Object.keys(patch).length) await db.update(schema.trainingSessions).set(patch).where(eq(schema.trainingSessions.id, row.id));
    const [saved] = await loadSessions(db, [await ownSession(db, userId, row.id)]);
    return c.json(saved);
  })

  /** Descartar una sesión empezada: libre o de relleno se borra; una principal vuelve a "planificada". */
  .delete("/sessions/:id", async (c) => {
    const db = c.get("db");
    const userId = c.get("userId");
    const row = await ownSession(db, userId, c.req.param("id"));
    const t = schema.trainingSessions;
    if (row.kind === "main") {
      await db.delete(schema.setLogs).where(eq(schema.setLogs.sessionId, row.id));
      await db.update(t).set({ status: "planned", startedAt: null, finishedAt: null, date: null, planVersionId: null }).where(eq(t.id, row.id));
    } else await db.delete(t).where(eq(t.id, row.id));
    return c.body(null, 204);
  })

  /** Terminar: copia las mejores series a `lifts`, calcula el resumen y las sugerencias de peso. */
  .post("/sessions/:id/finish", validate("json", sessionFinishSchema), async (c) => {
    const db = c.get("db");
    const userId = c.get("userId");
    const row = await ownSession(db, userId, c.req.param("id"));
    const clock = await userClock(db, userId);
    const date = c.req.valid("json").date ?? row.date ?? clock.today;
    const t = schema.trainingSessions;
    await db.update(t).set({ status: "done", finishedAt: Date.now(), date }).where(eq(t.id, row.id));
    const [session] = await loadSessions(db, [await ownSession(db, userId, row.id)]);
    await copyBestToLifts(db, userId, date, session.sets);

    const { rows: exRows, idOf } = await exerciseIndex(db, userId);
    const groups = new Map(exRows.map((e) => [e.id, e.muscleGroup]));
    const plan = await planFor(db, userId, session);
    const day = plan?.days.find((d) => d.dayNumber === session.dayNumber);
    if (day) for (const e of day.exercises) if (!groups.get(idOf(e) ?? "") && e.muscleGroup && idOf(e)) groups.set(idOf(e)!, e.muscleGroup);
    const week = session.week ?? 1;
    const settings = toSettings(await loadSettings(db, userId));
    const overrideRows = await db.select().from(schema.weightOverrides).where(eq(schema.weightOverrides.userId, userId));
    const overrides = new Map(overrideRows.map((o) => [o.exerciseId, toOverride(o)]));
    const suggestions = day ? sessionSuggestions(day, week, session.sets, idOf, overrides, settings) : [];
    // La sugerencia de subir se precarga la próxima vez (el Excel no se toca).
    for (const s of suggestions) {
      if (s.kind !== "increase" || !s.exerciseId) continue;
      const w = schema.weightOverrides;
      const values = { userId, exerciseId: s.exerciseId, weightsKg: JSON.stringify(s.toKg), reason: s.message, sourceSessionId: session.id, createdAt: Date.now() };
      await db
        .insert(w)
        .values(values)
        .onConflictDoUpdate({ target: [w.userId, w.exerciseId], set: { weightsKg: values.weightsKg, reason: values.reason, sourceSessionId: values.sourceSessionId, createdAt: values.createdAt } });
    }
    const summary: SessionSummary = {
      setsDone: session.sets.filter((s) => s.role !== "drop").length,
      setsPlanned: day ? plannedSetCount(day, week) : 0,
      volumeByGroup: doneVolume(session.sets, (id) => groups.get(id) ?? null),
      suggestions,
    };
    return c.json({ session, summary });
  })

  // -------------------------------------------------------------------------
  // Series
  // -------------------------------------------------------------------------

  /** Guarda una serie. El id lo genera la app: repetir el pedido (sin conexión) no la duplica. */
  .put("/sets/:id", validate("json", setPutSchema), async (c) => {
    const body = c.req.valid("json");
    const db = c.get("db");
    const userId = c.get("userId");
    const session = await ownSession(db, userId, body.sessionId);
    let exerciseId = body.exerciseId;
    if (body.planExerciseKey && !exerciseId) {
      const plan = await planFor(db, userId, session);
      const found = plan?.days.flatMap((d) => d.exercises).find((e) => e.key === body.planExerciseKey);
      if (!found) throw badRequest(L("Ese ejercicio no está en el plan", "That exercise isn't in the plan"));
      exerciseId = (await resolveExercise(db, userId, found.name, true)).id;
    }
    if (!exerciseId && body.exerciseName) exerciseId = (await resolveExercise(db, userId, body.exerciseName, true)).id;
    if (!exerciseId) throw badRequest(L("Falta el ejercicio", "Missing exercise"));
    const [own] = await db
      .select({ id: schema.exercises.id })
      .from(schema.exercises)
      .where(and(eq(schema.exercises.id, exerciseId), eq(schema.exercises.userId, userId)));
    if (!own) throw notFound(L("Ejercicio", "Exercise"));
    const id = c.req.param("id");
    if (!/^[a-zA-Z0-9-]{8,64}$/.test(id)) throw badRequest(L("Id inválido", "Invalid id"));
    const s = schema.setLogs;
    const values = {
      id,
      userId,
      sessionId: session.id,
      planExerciseKey: body.planExerciseKey,
      exerciseId,
      setIndex: body.setIndex,
      role: body.role,
      weightKg: body.weightKg,
      reps: body.reps,
      rir: body.rir,
      completedAt: Date.now(),
      note: body.note,
    };
    const [existing] = await db.select({ userId: s.userId }).from(s).where(eq(s.id, id));
    if (existing && existing.userId !== userId) throw notFound(L("Serie", "Set"));
    const [saved] = await db
      .insert(s)
      .values(values)
      .onConflictDoUpdate({ target: s.id, set: { weightKg: values.weightKg, reps: values.reps, rir: values.rir, note: values.note, role: values.role, setIndex: values.setIndex } })
      .returning();
    // Si la sesión estaba planificada, cargar una serie la empieza.
    if (session.status === "planned")
      await db.update(schema.trainingSessions).set({ status: "in_progress", startedAt: Date.now() }).where(eq(schema.trainingSessions.id, session.id));
    return c.json(toSet(saved));
  })

  .delete("/sets/:id", async (c) => {
    const s = schema.setLogs;
    const deleted = await c
      .get("db")
      .delete(s)
      .where(and(eq(s.id, c.req.param("id")), eq(s.userId, c.get("userId"))))
      .returning({ id: s.id });
    if (deleted.length === 0) throw notFound(L("Serie", "Set"));
    return c.body(null, 204);
  })

  /** Para el MCP: carga una serie dictada, buscando (o creando) la sesión de ese día. */
  .post("/log-set", validate("json", logSetSchema), async (c) => {
    const body = c.req.valid("json");
    const db = c.get("db");
    const userId = c.get("userId");
    const clock = await userClock(db, userId);
    const date = body.date ?? clock.today;
    const t = schema.trainingSessions;
    let session: TrainingSessionRow | undefined;
    if (body.sessionId) session = await ownSession(db, userId, body.sessionId);
    else {
      const sameDay = await db
        .select()
        .from(t)
        .where(and(eq(t.userId, userId), eq(t.date, date)))
        .orderBy(desc(t.startedAt));
      session = sameDay.find((s) => s.status === "in_progress") ?? sameDay[0];
    }
    const exercise = await resolveExercise(db, userId, body.exercise, true);
    let planKey: string | null = null;
    if (session) {
      const plan = await planFor(db, userId, session);
      const day = plan?.days.find((d) => d.dayNumber === session!.dayNumber);
      planKey = day?.exercises.find((e) => normalizeName(e.name) === normalizeName(exercise.name))?.key ?? null;
    } else {
      // Sin sesión ese día: una libre.
      const block = await activeBlock(db, userId);
      const id = crypto.randomUUID();
      await db.insert(t).values({ id, userId, blockId: block?.id ?? null, planVersionId: null, kind: "free", date, status: "in_progress", startedAt: Date.now(), createdAt: Date.now() });
      session = await ownSession(db, userId, id);
    }
    const s = schema.setLogs;
    const previous = await db
      .select()
      .from(s)
      .where(and(eq(s.sessionId, session.id), eq(s.exerciseId, exercise.id)));
    let role = body.role;
    if (!role && planKey) {
      const plan = await planFor(db, userId, session);
      const e = plan?.days.flatMap((d) => d.exercises).find((x) => x.key === planKey);
      const planned = e ? plannedSets(e, session.week ?? 1) : [];
      role = planned[previous.length]?.role ?? "normal";
    }
    const values = {
      id: crypto.randomUUID(),
      userId,
      sessionId: session.id,
      planExerciseKey: planKey,
      exerciseId: exercise.id,
      setIndex: previous.length,
      role: role ?? "normal",
      weightKg: body.weightKg,
      reps: body.reps,
      rir: body.rir,
      completedAt: Date.now(),
      note: null,
    };
    await db.insert(s).values(values);
    if (session.status === "planned") await db.update(t).set({ status: "in_progress", startedAt: Date.now(), date }).where(eq(t.id, session.id));
    return c.json({ sessionId: session.id, exercise: exercise.name, set: toSet(values) }, 201);
  })

  .post("/session-note", validate("json", sessionNoteSchema), async (c) => {
    const body = c.req.valid("json");
    const db = c.get("db");
    const userId = c.get("userId");
    const clock = await userClock(db, userId);
    const t = schema.trainingSessions;
    let row: TrainingSessionRow | undefined;
    if (body.sessionId) row = await ownSession(db, userId, body.sessionId);
    else {
      const date = body.date ?? clock.today;
      [row] = await db
        .select()
        .from(t)
        .where(and(eq(t.userId, userId), eq(t.date, date)))
        .orderBy(desc(t.startedAt))
        .limit(1);
      if (!row) throw notFound(L(`Sesión del ${date}`, `Session on ${date}`));
    }
    const note = row.note ? `${row.note}\n${body.note}` : body.note;
    await db.update(t).set({ note }).where(eq(t.id, row.id));
    return c.json({ sessionId: row.id, note });
  })

  /** Descartar la sugerencia de peso de un ejercicio (vuelve el del Excel). */
  .delete("/overrides/:exerciseId", async (c) => {
    const w = schema.weightOverrides;
    await c
      .get("db")
      .delete(w)
      .where(and(eq(w.userId, c.get("userId")), eq(w.exerciseId, c.req.param("exerciseId"))));
    return c.body(null, 204);
  });
