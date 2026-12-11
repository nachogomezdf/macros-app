// Entrenamiento del lado del servidor: bajar el Excel de Drive, importarlo como una
// versión nueva del plan y armar el estado que usan la app y el MCP.

import { and, asc, desc, eq, gte, inArray } from "drizzle-orm";
import { addDays, type ISODate } from "../../shared/dates";
import { L } from "../../shared/i18n";
import type { LiftEntry } from "../../shared/progress";
import {
  currentWeek,
  doneVolume,
  effectiveCycleOrder,
  type ExerciseHistory,
  isBarbellBasic,
  type LastPerformance,
  missSuggestions,
  nextBlockProposal,
  nextBlockText,
  nextSession,
  type PlanVersionDTO,
  plannedSets,
  type SetLogDTO,
  strengthDropWarning,
  type Suggestion,
  type TrainingBlockDTO,
  type TrainingSessionDTO,
  type TrainingSettingsDTO,
  type TrainingState,
  type WeekVolume,
  type WeightOverrideDTO,
} from "../../shared/training";
import { canonicalGroup, normalizeName, type ParsedPlan, parsePlan, type PlanExercise, plannedVolume, PLAN_WEEKS } from "../../shared/training-plan";
import { readXlsx } from "../../shared/xlsx";
import type { Database } from "../db/client";
import { schema } from "../db/client";
import type { PlanVersionRow, SetLogRow, TrainingBlockRow, TrainingSessionRow, TrainingSettingsRow, WeightOverrideRow } from "../db/schema";
import { ApiError, badRequest } from "../lib/errors";

export const STALE_MS = 12 * 60 * 60 * 1000;
export const MAX_XLSX_BYTES = 5 * 1024 * 1024;

const parseJson = <T>(s: string | null | undefined, fallback: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
};

// ---------------------------------------------------------------------------
// Ajustes
// ---------------------------------------------------------------------------

export const toSettings = (r: TrainingSettingsRow | undefined): TrainingSettingsDTO => ({
  driveFileId: r?.driveFileId ?? null,
  sheetName: r?.sheetName ?? null,
  cycleOrder: parseJson<number[]>(r?.cycleOrder, []),
  dumbbellIncrementKg: r?.dumbbellIncrementKg ?? 2,
  barMaxKg: r?.barMaxKg ?? 200,
  lastCheckedAt: r?.lastCheckedAt ?? null,
});

export async function loadSettings(db: Database, userId: string) {
  const [row] = await db.select().from(schema.trainingSettings).where(eq(schema.trainingSettings.userId, userId));
  return row;
}

export async function saveSettings(db: Database, userId: string, patch: Partial<Omit<TrainingSettingsRow, "userId" | "updatedAt">>) {
  const t = schema.trainingSettings;
  const now = Date.now();
  await db
    .insert(t)
    .values({ userId, ...patch, updatedAt: now })
    .onConflictDoUpdate({ target: t.userId, set: { ...patch, updatedAt: now } });
}

/** Acepta el link de Drive / Sheets o el ID pelado. */
export function extractDriveId(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  const fromPath = /\/d\/([a-zA-Z0-9_-]{15,})/.exec(s)?.[1];
  if (fromPath) return fromPath;
  const fromQuery = /[?&]id=([a-zA-Z0-9_-]{15,})/.exec(s)?.[1];
  if (fromQuery) return fromQuery;
  return /^[a-zA-Z0-9_-]{15,}$/.test(s) ? s : null;
}

// ---------------------------------------------------------------------------
// Descarga desde Drive (archivo compartido con "cualquier persona con el enlace")
// ---------------------------------------------------------------------------

const isZip = (b: Uint8Array) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b;

/**
 * Baja el archivo como .xlsx: primero como Google Sheets exportado y, si no, como
 * archivo .xlsx subido a Drive. Solo lectura: nunca se modifica el archivo.
 */
export async function downloadDriveXlsx(fileId: string, fetcher: typeof fetch = fetch): Promise<Uint8Array> {
  const urls = [
    `https://docs.google.com/spreadsheets/d/${encodeURIComponent(fileId)}/export?format=xlsx`,
    `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`,
  ];
  let sawPrivate = false;
  for (const url of urls) {
    let res: Response;
    try {
      res = await fetcher(url, { redirect: "follow", headers: { "user-agent": "MacrosApp/1.0 (plan reader)" } });
    } catch {
      continue;
    }
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) sawPrivate = true;
      continue;
    }
    const length = Number(res.headers.get("content-length") ?? 0);
    if (length > MAX_XLSX_BYTES) throw badRequest(L("El archivo es demasiado grande (máx. 5 MB)", "The file is too large (max 5 MB)"));
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > MAX_XLSX_BYTES) throw badRequest(L("El archivo es demasiado grande (máx. 5 MB)", "The file is too large (max 5 MB)"));
    if (isZip(bytes)) return bytes;
    // Una página HTML en vez del archivo: suele ser el login de Google (archivo privado).
    sawPrivate = true;
  }
  throw new ApiError(
    502,
    "drive_unavailable",
    sawPrivate
      ? L(
          "No se pudo leer el archivo: compartilo como \"Cualquier persona con el enlace\" (lector) o usá Importar .xlsx.",
          "Couldn't read the file: share it as \"Anyone with the link\" (viewer) or use Import .xlsx.",
        )
      : L("No se pudo bajar el archivo de Drive. Revisá el link.", "Couldn't download the file from Drive. Check the link."),
  );
}

async function sha256(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------------------
// Importación
// ---------------------------------------------------------------------------

export const toVersion = (r: PlanVersionRow): PlanVersionDTO => ({
  id: r.id,
  driveFileId: r.driveFileId,
  sheetName: r.sheetName,
  sheetNames: parseJson<string[]>(r.sheetNames, []),
  phase: r.phase,
  title: r.title,
  notes: r.notes,
  importedAt: r.importedAt,
  driveModifiedTime: r.driveModifiedTime,
  source: r.source,
  plan: JSON.parse(r.rawJson) as ParsedPlan,
});

export async function latestVersion(db: Database, userId: string): Promise<PlanVersionRow | undefined> {
  const t = schema.planVersions;
  const [row] = await db.select().from(t).where(eq(t.userId, userId)).orderBy(desc(t.importedAt)).limit(1);
  return row;
}

/** Une los ejercicios del plan con el catálogo (sin mayúsculas ni acentos); crea los que faltan. */
export async function syncExercises(db: Database, userId: string, plan: ParsedPlan) {
  const t = schema.exercises;
  const existing = await db.select().from(t).where(eq(t.userId, userId));
  const byName = new Map(existing.map((e) => [normalizeName(e.name), e]));
  let sort = existing.reduce((m, e) => Math.max(m, e.sortOrder), -1) + 1;
  const now = Date.now();
  const inserts: (typeof t.$inferInsert)[] = [];
  const groupUpdates: { id: string; group: string }[] = [];
  for (const day of plan.days)
    for (const e of day.exercises) {
      if (e.isCardio || !e.name) continue;
      const key = normalizeName(e.name);
      const hit = byName.get(key);
      if (hit) {
        if (!hit.muscleGroup && e.muscleGroup) {
          hit.muscleGroup = e.muscleGroup;
          groupUpdates.push({ id: hit.id, group: e.muscleGroup });
        }
        continue;
      }
      const row = { id: crypto.randomUUID(), userId, name: e.name.slice(0, 60), isKey: false, sortOrder: sort++, muscleGroup: e.muscleGroup, createdAt: now + inserts.length };
      inserts.push(row);
      byName.set(key, { ...row, muscleGroup: row.muscleGroup ?? null });
    }
  for (const row of inserts) await db.insert(t).values(row).onConflictDoNothing();
  for (const u of groupUpdates) await db.update(t).set({ muscleGroup: u.group }).where(and(eq(t.id, u.id), eq(t.userId, userId)));
}

export interface ImportResult {
  changed: boolean;
  version: PlanVersionDTO | null;
  warnings: string[];
}

export async function importPlanBytes(
  db: Database,
  userId: string,
  bytes: Uint8Array,
  opts: { source: "drive" | "upload"; driveFileId: string | null; sheetName: string | null },
): Promise<ImportResult> {
  const hash = await sha256(bytes);
  const last = await latestVersion(db, userId);
  let book;
  try {
    book = readXlsx(bytes);
  } catch {
    throw badRequest(L("El archivo no es un .xlsx válido", "The file isn't a valid .xlsx"));
  }
  const plan = parsePlan(book, opts.sheetName);
  if (last && last.contentHash === hash && last.sheetName === plan.sheetName) {
    return { changed: false, version: toVersion(last), warnings: plan.warnings };
  }
  if (plan.days.length === 0) {
    throw badRequest(L(`No encontré días ("DÍA 1: …") en la pestaña "${plan.sheetName}". Elegí otra pestaña.`, `No days ("DÍA 1: …") found in tab "${plan.sheetName}". Pick another tab.`));
  }
  await syncExercises(db, userId, plan);
  const row: PlanVersionRow = {
    id: crypto.randomUUID(),
    userId,
    driveFileId: opts.driveFileId,
    sheetName: plan.sheetName,
    sheetNames: JSON.stringify(book.sheets.map((s) => s.name)),
    phase: plan.phase,
    title: plan.title,
    notes: plan.notes,
    source: opts.source,
    driveModifiedTime: null,
    contentHash: hash,
    rawJson: JSON.stringify(plan),
    importedAt: Date.now(),
  };
  await db.insert(schema.planVersions).values(row);
  return { changed: true, version: toVersion(row), warnings: plan.warnings };
}

/** Vuelve a leer el Excel de Drive. Con ifStale, solo si pasaron más de 12 h del último chequeo. */
export async function refreshFromDrive(db: Database, userId: string, opts: { ifStale: boolean; fetcher?: typeof fetch }): Promise<ImportResult & { skipped?: boolean }> {
  const settings = await loadSettings(db, userId);
  if (!settings?.driveFileId) throw badRequest(L("Primero pegá el link del Excel en Ajustes → Entrenamiento", "First paste the spreadsheet link in Settings → Training"));
  if (opts.ifStale && settings.lastCheckedAt && Date.now() - settings.lastCheckedAt < STALE_MS) {
    const last = await latestVersion(db, userId);
    return { changed: false, skipped: true, version: last ? toVersion(last) : null, warnings: [] };
  }
  const bytes = await downloadDriveXlsx(settings.driveFileId, opts.fetcher);
  const result = await importPlanBytes(db, userId, bytes, { source: "drive", driveFileId: settings.driveFileId, sheetName: settings.sheetName });
  await saveSettings(db, userId, { lastCheckedAt: Date.now() });
  return result;
}

// ---------------------------------------------------------------------------
// Sesiones
// ---------------------------------------------------------------------------

export const toSet = (r: SetLogRow): SetLogDTO => ({
  id: r.id,
  sessionId: r.sessionId,
  planExerciseKey: r.planExerciseKey,
  exerciseId: r.exerciseId,
  setIndex: r.setIndex,
  role: r.role,
  weightKg: r.weightKg,
  reps: r.reps,
  rir: r.rir,
  completedAt: r.completedAt,
  note: r.note,
});

export const toSession = (r: TrainingSessionRow, sets: SetLogDTO[]): TrainingSessionDTO => ({
  id: r.id,
  blockId: r.blockId,
  planVersionId: r.planVersionId,
  kind: r.kind,
  dayNumber: r.dayNumber,
  week: r.week,
  seq: r.seq,
  plannedDate: r.plannedDate,
  date: r.date,
  status: r.status,
  startedAt: r.startedAt,
  finishedAt: r.finishedAt,
  note: r.note,
  sets: sets.sort((a, b) => a.completedAt - b.completedAt),
});

export const toBlock = (r: TrainingBlockRow): TrainingBlockDTO => ({
  id: r.id,
  planVersionId: r.planVersionId,
  startDate: r.startDate,
  plannedEndDate: r.plannedEndDate,
  status: r.status,
  cycleOrder: parseJson<number[]>(r.cycleOrder, []),
});

export const toOverride = (r: WeightOverrideRow): WeightOverrideDTO => ({
  exerciseId: r.exerciseId,
  weightsKg: parseJson<number[]>(r.weightsKg, []),
  reason: r.reason,
  sourceSessionId: r.sourceSessionId,
  createdAt: r.createdAt,
});

export async function activeBlock(db: Database, userId: string) {
  const t = schema.trainingBlocks;
  const [row] = await db
    .select()
    .from(t)
    .where(and(eq(t.userId, userId), eq(t.status, "active")))
    .orderBy(desc(t.createdAt))
    .limit(1);
  return row;
}

export async function setsFor(db: Database, sessionIds: string[]): Promise<Map<string, SetLogDTO[]>> {
  const out = new Map<string, SetLogDTO[]>();
  for (let i = 0; i < sessionIds.length; i += 90) {
    const chunk = sessionIds.slice(i, i + 90);
    const rows = await db.select().from(schema.setLogs).where(inArray(schema.setLogs.sessionId, chunk));
    for (const r of rows) out.set(r.sessionId, [...(out.get(r.sessionId) ?? []), toSet(r)]);
  }
  return out;
}

export async function loadSessions(db: Database, rows: TrainingSessionRow[]): Promise<TrainingSessionDTO[]> {
  const sets = await setsFor(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((r) => toSession(r, sets.get(r.id) ?? []));
}

/** Planes de las versiones pedidas (para mostrar sesiones hechas con su versión). */
export async function plansById(db: Database, userId: string, ids: string[]): Promise<Map<string, ParsedPlan>> {
  const out = new Map<string, ParsedPlan>();
  const unique = [...new Set(ids)];
  if (unique.length === 0) return out;
  const rows = await db
    .select({ id: schema.planVersions.id, rawJson: schema.planVersions.rawJson })
    .from(schema.planVersions)
    .where(and(eq(schema.planVersions.userId, userId), inArray(schema.planVersions.id, unique)));
  for (const r of rows) out.set(r.id, JSON.parse(r.rawJson) as ParsedPlan);
  return out;
}

// ---------------------------------------------------------------------------
// Estado completo (pantalla Hoy, Plan, Progreso y MCP)
// ---------------------------------------------------------------------------

export async function buildState(db: Database, userId: string, today: ISODate, weekStartsOn: 0 | 1): Promise<TrainingState> {
  const [settingsRow, versionRow, blockRow, exerciseRows, overrideRows] = await Promise.all([
    loadSettings(db, userId),
    latestVersion(db, userId),
    activeBlock(db, userId),
    db.select().from(schema.exercises).where(eq(schema.exercises.userId, userId)),
    db.select().from(schema.weightOverrides).where(eq(schema.weightOverrides.userId, userId)),
  ]);
  const settings = toSettings(settingsRow);
  const version = versionRow ? toVersion(versionRow) : null;
  const plan = version?.plan ?? null;

  const byName = new Map(exerciseRows.map((e) => [normalizeName(e.name), e]));
  const exerciseIdOf = (e: PlanExercise) => byName.get(normalizeName(e.name))?.id ?? null;
  const exerciseIds: Record<string, string> = {};
  const groups: Record<string, string> = {};
  for (const e of exerciseRows) if (e.muscleGroup) groups[e.id] = e.muscleGroup;
  if (plan)
    for (const d of plan.days)
      for (const e of d.exercises) {
        const id = exerciseIdOf(e);
        if (!id) continue;
        exerciseIds[e.key] = id;
        if (!groups[id] && e.muscleGroup) groups[id] = e.muscleGroup;
      }

  // Sesiones: las del bloque activo y las sueltas de los últimos 60 días.
  const ts = schema.trainingSessions;
  const blockSessions = blockRow ? await db.select().from(ts).where(eq(ts.blockId, blockRow.id)).orderBy(asc(ts.seq), asc(ts.createdAt)) : [];
  const loose = await db
    .select()
    .from(ts)
    .where(and(eq(ts.userId, userId), gte(ts.date, addDays(today, -60))))
    .orderBy(desc(ts.date));
  const seen = new Set(blockSessions.map((s) => s.id));
  const sessionRows = [...blockSessions, ...loose.filter((s) => !seen.has(s.id))];
  const sessions = await loadSessions(db, sessionRows);

  const block = blockRow ? toBlock(blockRow) : null;
  const cycleOrder = plan ? effectiveCycleOrder(plan, block?.cycleOrder.length ? block.cycleOrder : settings.cycleOrder) : [];
  const blockList = sessions.filter((s) => s.blockId === block?.id);
  const next = nextSession(blockList, plan, today);
  const week = block ? currentWeek(blockList) : 1;
  const blockComplete = !!block && blockList.some((s) => s.kind === "main") && week > PLAN_WEEKS;

  const overrides = overrideRows.map(toOverride);
  const overrideMap = new Map(overrides.map((o) => [o.exerciseId, o]));

  // Lo último que se hizo en cada ejercicio (cualquier sesión terminada, aunque sea de otro bloque).
  const recent = await db
    .select({ set: schema.setLogs, date: ts.date, status: ts.status })
    .from(schema.setLogs)
    .innerJoin(ts, eq(ts.id, schema.setLogs.sessionId))
    .where(and(eq(schema.setLogs.userId, userId), eq(ts.status, "done")))
    .orderBy(desc(ts.date), desc(schema.setLogs.completedAt))
    .limit(800);
  const lastByExercise: Record<string, LastPerformance> = {};
  const lastSession: Record<string, string> = {};
  for (const r of recent) {
    const exId = r.set.exerciseId;
    if (lastSession[exId] && lastSession[exId] !== r.set.sessionId) continue;
    lastSession[exId] = r.set.sessionId;
    const entry = (lastByExercise[exId] ??= { date: r.date ?? today, sets: [] });
    entry.sets.unshift({ role: r.set.role, weightKg: r.set.weightKg, reps: r.set.reps, rir: r.set.rir });
  }

  // Planes de versiones anteriores que usan sesiones del bloque.
  const otherIds = blockList.map((s) => s.planVersionId).filter((id): id is string => !!id && id !== version?.id);
  const other = await plansById(db, userId, otherIds);
  const planOf = (s: TrainingSessionDTO) => (s.planVersionId && other.get(s.planVersionId)) || plan;

  // Volumen por semana del plan: planificado (Excel) contra hecho.
  const groupOf = (id: string) => groups[id] ?? null;
  const volume: WeekVolume[] = [];
  for (let w = 1; w <= PLAN_WEEKS; w++) {
    const planned = plan ? plannedVolume(plan, w, (e) => (exerciseIdOf(e) ? (groups[exerciseIdOf(e)!] ?? e.muscleGroup) : e.muscleGroup)) : {};
    const sets = sessions.filter((s) => s.week === w && (s.blockId === block?.id || !block) && s.status !== "skipped").flatMap((s) => s.sets);
    volume.push({ week: w, planned, done: doneVolume(sets, groupOf) });
  }

  // Avisos: dos sesiones sin llegar al mínimo (regla 3) y fuerza cayendo (regla 6).
  const warnings: Suggestion[] = [];
  const history = new Map<string, ExerciseHistory>();
  for (const s of blockList.filter((x) => x.status === "done").sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0))) {
    const p = planOf(s);
    const day = p?.days.find((d) => d.dayNumber === s.dayNumber);
    if (!day || s.week == null) continue;
    for (const e of day.exercises) {
      const id = exerciseIdOf(e);
      const mine = s.sets.filter((x) => x.planExerciseKey === e.key && x.role !== "drop");
      if (!id || mine.length === 0) continue;
      const planned = plannedSets(e, s.week);
      const h = history.get(id) ?? { exerciseId: id, exerciseName: e.name, sessions: [] };
      h.sessions.push({ sets: mine.map((x) => ({ reps: x.reps, repsMin: planned.find((p2) => p2.setIndex === x.setIndex)?.repsMin ?? null })) });
      history.set(id, h);
    }
  }
  warnings.push(...missSuggestions([...history.values()]));
  const liftRows = await db.select().from(schema.lifts).where(and(eq(schema.lifts.userId, userId), gte(schema.lifts.date, addDays(today, -42))));
  const basicIds = new Set(exerciseRows.filter((e) => isBarbellBasic(e.name)).map((e) => e.id));
  const drop = strengthDropWarning(liftRows as LiftEntry[], basicIds, weekStartsOn);
  if (drop) warnings.push(drop);

  const cfg = { dumbbellIncrementKg: settings.dumbbellIncrementKg, barMaxKg: settings.barMaxKg };
  const proposal = plan && blockComplete ? nextBlockProposal(plan, exerciseIdOf, overrideMap, cfg) : null;

  return {
    today,
    settings,
    version,
    stale: !!settings.driveFileId && (!settings.lastCheckedAt || Date.now() - settings.lastCheckedAt > STALE_MS),
    block,
    cycleOrder,
    sessions,
    next,
    week,
    blockComplete,
    exerciseIds,
    groups,
    overrides,
    lastByExercise,
    warnings,
    volume,
    proposal,
    proposalText: plan && proposal ? nextBlockText(plan, proposal) : null,
    otherPlans: Object.fromEntries(other),
  };
}

/** Grupo canónico o null (para validar lo que llega del cliente). */
export const groupOrNull = (g: string | null | undefined) => (g ? canonicalGroup(g) : null);
