// Esquema de la base (Cloudflare D1 / SQLite). Todas las tablas con datos del
// usuario llevan user_id: la app está lista para varios usuarios.
// Después de cambiar este archivo: `npm run db:generate` y aplicar la migración.

import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { MEALS } from "../../shared/nutrition";
import { MEASURE_TYPES } from "../../shared/progress";
import { PHOTO_POSES } from "../../shared/photos";

const timestamps = {
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
};

const macros = {
  kcal: real("kcal").notNull(),
  proteinG: real("protein_g").notNull(),
  fatG: real("fat_g").notNull(),
  carbsG: real("carbs_g").notNull(),
};

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: text("name"),
  ...timestamps,
});

/** Compras únicas (Stripe). Cada sesión de Checkout sirve para crear una sola cuenta. */
export const purchases = sqliteTable(
  "purchases",
  {
    /** Id de la sesión de Checkout de Stripe. */
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    email: text("email"),
    amountTotal: integer("amount_total"),
    currency: text("currency"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("purchases_user_idx").on(t.userId)],
);

export const sessions = sqliteTable(
  "sessions",
  {
    /** SHA-256 del token de la cookie (nunca se guarda el token). */
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: integer("expires_at").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/**
 * Contraseñas de aplicación: dan acceso a la API sin cookie (p. ej. el MCP para
 * Claude Desktop). Solo se guarda el SHA-256; el valor se muestra una única vez.
 */
export const appPasswords = sqliteTable(
  "app_passwords",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    /** Últimos 4 caracteres, para reconocerla en la lista. */
    hint: text("hint").notNull(),
    lastUsedAt: integer("last_used_at"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("app_passwords_user_idx").on(t.userId)],
);

/** Intentos fallidos de login por email (freno a la fuerza bruta). */
export const loginAttempts = sqliteTable("login_attempts", {
  key: text("key").primaryKey(),
  failures: integer("failures").notNull(),
  windowStart: integer("window_start").notNull(),
});

export const userSettings = sqliteTable("user_settings", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  timezone: text("timezone").notNull(),
  weekStartsOn: integer("week_starts_on").notNull().default(1),
  activeGoalProfileId: text("active_goal_profile_id"),
  weighMode: text("weigh_mode", { enum: ["free", "daily"] }).notNull().default("free"),
  dailySince: text("daily_since"),
  reminderEnabled: integer("reminder_enabled", { mode: "boolean" }).notNull().default(false),
  reminderTime: text("reminder_time").notNull().default("08:00"),
  reminderLastSentDate: text("reminder_last_sent_date"),
  language: text("language", { enum: ["es", "en"] }).notNull().default("es"),
  /** Avisos a las 18:00, 22:00 y 23:50 si todavía no se marcó la creatina. */
  creatineReminder: integer("creatine_reminder", { mode: "boolean" }).notNull().default(false),
  /** Último aviso de creatina mandado, "AAAA-MM-DD:n" (n = turno 0, 1 o 2): evita repetirlo. */
  creatineLastReminder: text("creatine_last_reminder"),
  /** Tipo del último push mandado: el service worker lo consulta para saber qué texto mostrar. */
  lastPushKind: text("last_push_kind"),
  /** Aviso semanal para medirse (cintura) y sacar las fotos de progreso. */
  measureReminder: integer("measure_reminder", { mode: "boolean" }).notNull().default(false),
  /** Día de la semana del aviso: 0 = domingo … 6 = sábado. */
  measureReminderDay: integer("measure_reminder_day").notNull().default(0),
  /** Fecha del último aviso de medidas mandado: evita repetirlo el mismo día. */
  measureLastReminder: text("measure_last_reminder"),
  updatedAt: integer("updated_at").notNull(),
});

export const goalProfiles = sqliteTable(
  "goal_profiles",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    ...macros,
    sortOrder: integer("sort_order").notNull().default(0),
    ...timestamps,
  },
  (t) => [index("goal_profiles_user_idx").on(t.userId)],
);

/**
 * Historial del objetivo vigente: una fila por día en que cambió (al activar un
 * perfil o editar el activo). Permite evaluar días pasados contra el objetivo que
 * regía ese día aunque después se pase de mantenimiento a definición.
 */
export const goalHistory = sqliteTable(
  "goal_history",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    effectiveDate: text("effective_date").notNull(),
    profileId: text("profile_id"),
    profileName: text("profile_name").notNull(),
    ...macros,
  },
  (t) => [primaryKey({ columns: [t.userId, t.effectiveDate] })],
);

export const foods = sqliteTable(
  "foods",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    brand: text("brand"),
    barcode: text("barcode"),
    basis: text("basis", { enum: ["100g", "serving"] }).notNull(),
    servingSizeG: real("serving_size_g"),
    servingLabel: text("serving_label"),
    ...macros,
    /** Última cantidad usada: permite cargarlo de nuevo en un toque. */
    defaultQuantity: real("default_quantity"),
    defaultUnit: text("default_unit", { enum: ["g", "serving"] }),
    source: text("source", { enum: ["manual", "label", "off", "generic"] }).notNull().default("manual"),
    favorite: integer("favorite", { mode: "boolean" }).notNull().default(false),
    useCount: integer("use_count").notNull().default(0),
    lastUsedAt: integer("last_used_at"),
    archivedAt: integer("archived_at"),
    ...timestamps,
  },
  (t) => [
    index("foods_user_idx").on(t.userId),
    uniqueIndex("foods_user_barcode_uq")
      .on(t.userId, t.barcode)
      .where(sql`${t.barcode} IS NOT NULL AND ${t.archivedAt} IS NULL`),
  ],
);

export const logEntries = sqliteTable(
  "log_entries",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    meal: text("meal", { enum: MEALS }).notNull(),
    foodId: text("food_id").references(() => foods.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    brand: text("brand"),
    quantity: real("quantity").notNull(),
    unit: text("unit", { enum: ["g", "serving", "quick"] }).notNull(),
    ...macros,
    ...timestamps,
  },
  (t) => [index("log_entries_user_date_idx").on(t.userId, t.date)],
);

export const mealTemplates = sqliteTable(
  "meal_templates",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    meal: text("meal", { enum: MEALS }),
    /** Porciones que rinde (10 burritos = 10). Los ingredientes son los del plato entero. */
    servings: real("servings").notNull().default(1),
    useCount: integer("use_count").notNull().default(0),
    lastUsedAt: integer("last_used_at"),
    ...timestamps,
  },
  (t) => [index("meal_templates_user_idx").on(t.userId)],
);

export const mealTemplateItems = sqliteTable(
  "meal_template_items",
  {
    id: text("id").primaryKey(),
    templateId: text("template_id")
      .notNull()
      .references(() => mealTemplates.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    foodId: text("food_id").references(() => foods.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    brand: text("brand"),
    quantity: real("quantity").notNull(),
    unit: text("unit", { enum: ["g", "serving", "quick"] }).notNull(),
    ...macros,
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("meal_template_items_template_idx").on(t.templateId)],
);

/** Checks diarios (p. ej. "tomé la creatina"): la fila existe si está marcado. */
export const dailyChecks = sqliteTable(
  "daily_checks",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    key: text("key").notNull(),
    doneAt: integer("done_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.date, t.key] })],
);

export const weightEntries = sqliteTable(
  "weight_entries",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    weightKg: real("weight_kg").notNull(),
    note: text("note"),
    /** En ayunas: solo estos pesajes entran en la media semanal y las tendencias. */
    fasted: integer("fasted", { mode: "boolean" }).notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("weight_entries_user_date_uq").on(t.userId, t.date)],
);

/** Medidas corporales en cm. Una por fecha y tipo: si ya hay, se reemplaza (como el peso). */
export const measurements = sqliteTable(
  "measurements",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    type: text("type", { enum: MEASURE_TYPES }).notNull(),
    valueCm: real("value_cm").notNull(),
    note: text("note"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [uniqueIndex("measurements_user_date_type_uq").on(t.userId, t.date, t.type)],
);

/** Catálogo de ejercicios del usuario; los "clave" salen en el resumen de fuerza. */
export const exercises = sqliteTable(
  "exercises",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    isKey: integer("is_key", { mode: "boolean" }).notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    /** Grupo muscular (mapeo editable; se completa al importar el plan). */
    muscleGroup: text("muscle_group"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [uniqueIndex("exercises_user_name_uq").on(t.userId, t.name)],
);

/** Mejor serie de cada ejercicio por día (no es un registro completo del entrenamiento). */
export const lifts = sqliteTable(
  "lifts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    exerciseId: text("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "cascade" }),
    /** Peso total, barra incluida. */
    weightKg: real("weight_kg").notNull(),
    reps: integer("reps").notNull(),
    rir: integer("rir"),
    note: text("note"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [uniqueIndex("lifts_user_date_exercise_uq").on(t.userId, t.date, t.exerciseId)],
);

/** Fotos de progreso: el archivo vive en un bucket privado (R2), acá solo su ruta. */
export const progressPhotos = sqliteTable(
  "progress_photos",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    pose: text("pose", { enum: PHOTO_POSES }).notNull(),
    storagePath: text("storage_path").notNull(),
    /** Peso del día, copiado del pesaje si existía al sacar la foto. */
    weightKg: real("weight_kg"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [uniqueIndex("progress_photos_user_date_pose_uq").on(t.userId, t.date, t.pose)],
);

// ---------------------------------------------------------------------------
// Entrenamiento: plan leído del Excel, bloques, sesiones y series
// ---------------------------------------------------------------------------

export const trainingSettings = sqliteTable("training_settings", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  driveFileId: text("drive_file_id"),
  sheetName: text("sheet_name"),
  /** JSON: números de DÍA de las sesiones principales, en orden. */
  cycleOrder: text("cycle_order").notNull().default("[]"),
  dumbbellIncrementKg: real("dumbbell_increment_kg").notNull().default(2),
  barMaxKg: real("bar_max_kg").notNull().default(200),
  /** Último chequeo de cambios en Drive. */
  lastCheckedAt: integer("last_checked_at"),
  updatedAt: integer("updated_at").notNull(),
});

/** Cada importación del Excel es una versión: las sesiones hechas quedan atadas a la suya. */
export const planVersions = sqliteTable(
  "plan_versions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    driveFileId: text("drive_file_id"),
    sheetName: text("sheet_name").notNull(),
    /** JSON: pestañas del archivo, para elegir otra en Ajustes. */
    sheetNames: text("sheet_names").notNull().default("[]"),
    phase: text("phase"),
    title: text("title"),
    notes: text("notes"),
    source: text("source", { enum: ["drive", "upload"] }).notNull(),
    driveModifiedTime: text("drive_modified_time"),
    /** SHA-256 del archivo: si no cambió, no se crea otra versión. */
    contentHash: text("content_hash").notNull(),
    /** Plan interpretado (días, ejercicios y metas por semana). */
    rawJson: text("raw_json").notNull(),
    importedAt: integer("imported_at").notNull(),
  },
  (t) => [index("plan_versions_user_idx").on(t.userId, t.importedAt)],
);

export const trainingBlocks = sqliteTable(
  "training_blocks",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    planVersionId: text("plan_version_id")
      .notNull()
      .references(() => planVersions.id, { onDelete: "cascade" }),
    startDate: text("start_date").notNull(),
    plannedEndDate: text("planned_end_date").notNull(),
    status: text("status", { enum: ["active", "done"] }).notNull().default("active"),
    cycleOrder: text("cycle_order").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("training_blocks_user_idx").on(t.userId, t.status)],
);

export const trainingSessions = sqliteTable(
  "training_sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    blockId: text("block_id").references(() => trainingBlocks.id, { onDelete: "cascade" }),
    /** Versión del plan con la que se hizo (se fija al empezarla). */
    planVersionId: text("plan_version_id").references(() => planVersions.id, { onDelete: "set null" }),
    kind: text("kind", { enum: ["main", "extra", "free"] }).notNull(),
    dayNumber: integer("day_number"),
    week: integer("week"),
    seq: integer("seq"),
    plannedDate: text("planned_date"),
    date: text("date"),
    status: text("status", { enum: ["planned", "in_progress", "done", "skipped"] }).notNull().default("planned"),
    startedAt: integer("started_at"),
    finishedAt: integer("finished_at"),
    note: text("note"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("training_sessions_user_idx").on(t.userId, t.date), index("training_sessions_block_idx").on(t.blockId)],
);

export const setLogs = sqliteTable(
  "set_logs",
  {
    /** Lo genera la app: así reintentar una serie sin conexión no la duplica. */
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => trainingSessions.id, { onDelete: "cascade" }),
    planExerciseKey: text("plan_exercise_key"),
    exerciseId: text("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "cascade" }),
    setIndex: integer("set_index").notNull(),
    role: text("role", { enum: ["top", "backoff", "normal", "drop"] }).notNull(),
    weightKg: real("weight_kg").notNull(),
    reps: integer("reps").notNull(),
    rir: integer("rir"),
    completedAt: integer("completed_at").notNull(),
    note: text("note"),
  },
  (t) => [index("set_logs_session_idx").on(t.sessionId), index("set_logs_user_exercise_idx").on(t.userId, t.exerciseId)],
);

/** Peso sugerido por el motor de sobrecarga: se precarga en vez del del Excel (que no se toca). */
export const weightOverrides = sqliteTable(
  "weight_overrides",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    exerciseId: text("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "cascade" }),
    /** JSON: [top, volumen] o [peso]. */
    weightsKg: text("weights_kg").notNull(),
    reason: text("reason").notNull(),
    sourceSessionId: text("source_session_id"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.exerciseId] })],
);

export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    /** SHA-256 del endpoint. */
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh"),
    auth: text("auth"),
    failures: integer("failures").notNull().default(0),
    lastSuccessAt: integer("last_success_at"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)],
);

/** Lecturas de etiquetas con IA por usuario y día (límite diario de costo). */
export const aiUsage = sqliteTable(
  "ai_usage",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.date] })],
);

export type UserRow = typeof users.$inferSelect;
export type SettingsRow = typeof userSettings.$inferSelect;
export type GoalProfileRow = typeof goalProfiles.$inferSelect;
export type GoalHistoryRow = typeof goalHistory.$inferSelect;
export type FoodRow = typeof foods.$inferSelect;
export type EntryRow = typeof logEntries.$inferSelect;
export type TemplateRow = typeof mealTemplates.$inferSelect;
export type TemplateItemRow = typeof mealTemplateItems.$inferSelect;
export type WeightRow = typeof weightEntries.$inferSelect;
export type MeasurementRow = typeof measurements.$inferSelect;
export type ExerciseRow = typeof exercises.$inferSelect;
export type LiftRow = typeof lifts.$inferSelect;
export type PhotoRow = typeof progressPhotos.$inferSelect;
export type TrainingSettingsRow = typeof trainingSettings.$inferSelect;
export type PlanVersionRow = typeof planVersions.$inferSelect;
export type TrainingBlockRow = typeof trainingBlocks.$inferSelect;
export type TrainingSessionRow = typeof trainingSessions.$inferSelect;
export type SetLogRow = typeof setLogs.$inferSelect;
export type WeightOverrideRow = typeof weightOverrides.$inferSelect;
