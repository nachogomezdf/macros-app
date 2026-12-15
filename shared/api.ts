// Contrato de la API: esquemas de validación (zod) de lo que entra y tipos de lo
// que sale. Lo usan el Worker (validación) y la app (tipos y formularios).

import { LANGS, type Lang } from "./i18n";
import { z } from "zod";
import { type ISODate, isISODate, isValidTimeZone, parseTimeOfDay, type WeekStart } from "./dates";
import type { FoodSource } from "./food-draft";
import { PHOTO_POSES, type PhotoPose } from "./photos";
import { MEASURE_TYPES, type MeasureType } from "./progress";
import { MUSCLE_GROUPS, type MuscleGroup } from "./training-plan";
import { type FoodBasis, type Macros, type Meal, MEALS, type QuantityUnit } from "./nutrition";
import type { WeighMode } from "./weight";

// Mensajes de validación en español (aplica a la app y al Worker).
z.config(z.locales.es());

// ---------------------------------------------------------------------------
// Piezas comunes
// ---------------------------------------------------------------------------

export const isoDate = z.string().refine(isISODate, "Fecha inválida (YYYY-MM-DD)");
export const mealSchema = z.enum(MEALS);
export const idSchema = z.uuid();

const grams = z.number().min(0).max(2000);
const kcal = z.number().min(0).max(20000);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

export const barcodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6,14}$/, "El código de barras debe tener entre 6 y 14 dígitos");

// ---------------------------------------------------------------------------
// Auth y ajustes
// ---------------------------------------------------------------------------

export const signupSchema = z
  .object({
    email: z.email().max(254),
    password: z.string().min(8, "La contraseña debe tener al menos 8 caracteres").max(200),
    // Se entra con el código de alta del servidor o con una compra confirmada.
    signupCode: z.string().min(1).max(200).optional(),
    checkoutSession: z.string().min(1).max(250).optional(),
    name: optionalText(60),
    timezone: z.string().refine(isValidTimeZone, "Zona horaria inválida").optional(),
  })
  .refine((v) => v.signupCode != null || v.checkoutSession != null, {
    message: "Falta el código de alta",
    path: ["signupCode"],
  });

/** Datos públicos para la pantalla de entrada. */
export interface AuthConfigResponse {
  /** Link de pago (compra única), o null si este servidor no vende cuentas. */
  buyUrl: string | null;
}

/** Estado de una compra al volver del pago. */
export interface CheckoutStatusResponse {
  state: "paid" | "used" | "invalid";
  email: string | null;
}

export const loginSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(200),
});

export const settingsPatchSchema = z
  .object({
    timezone: z.string().refine(isValidTimeZone, "Zona horaria inválida"),
    weekStartsOn: z.union([z.literal(0), z.literal(1)]),
    weighMode: z.enum(["free", "daily"]),
    reminderEnabled: z.boolean(),
    reminderTime: z.string().refine((v) => parseTimeOfDay(v) != null, "Hora inválida (HH:MM)"),
    creatineReminder: z.boolean(),
    measureReminder: z.boolean(),
    measureReminderDay: z.number().int().min(0).max(6),
    language: z.enum(LANGS),
  })
  .partial();

// ---------------------------------------------------------------------------
// Objetivos
// ---------------------------------------------------------------------------

export const goalProfileSchema = z.object({
  name: z.string().trim().min(1).max(40),
  kcal: z.number().min(500).max(10000),
  proteinG: grams,
  fatG: grams,
  carbsG: grams,
});

/** Alta de un perfil. Con `activate` queda en uso desde hoy, todo en un solo paso. */
export const goalCreateSchema = goalProfileSchema.extend({ activate: z.boolean().optional() });

export const offSearchSchema = z.object({ q: z.string().trim().min(2).max(80) });

/** Producto encontrado en Open Food Facts por nombre (valores cada 100 g). */
export interface OffSearchHitDTO {
  code: string;
  name: string;
  brand: string | null;
  kcal: number | null;
  proteinG: number | null;
  fatG: number | null;
  carbsG: number | null;
}

// ---------------------------------------------------------------------------
// Alimentos
// ---------------------------------------------------------------------------

export const foodInputSchema = z
  .object({
    name: z.string().trim().min(1, "Poné un nombre").max(120),
    brand: optionalText(80),
    barcode: barcodeSchema.nullish().transform((v) => v ?? null),
    basis: z.enum(["100g", "serving"]),
    servingSizeG: z.number().positive().max(5000).nullish().transform((v) => v ?? null),
    servingLabel: optionalText(60),
    kcal: kcal,
    proteinG: grams,
    fatG: grams,
    carbsG: grams,
    source: z.enum(["manual", "label", "off", "generic"]).default("manual"),
    favorite: z.boolean().default(false),
  })
  .refine((f) => f.basis === "100g" || f.servingLabel != null || f.servingSizeG != null, {
    message: "Indicá qué es una porción (gramos o descripción)",
    path: ["servingLabel"],
  });

export const foodPatchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  brand: optionalText(80).optional(),
  barcode: barcodeSchema.nullish().optional(),
  basis: z.enum(["100g", "serving"]).optional(),
  servingSizeG: z.number().positive().max(5000).nullable().optional(),
  servingLabel: optionalText(60).optional(),
  kcal: kcal.optional(),
  proteinG: grams.optional(),
  fatG: grams.optional(),
  carbsG: grams.optional(),
  favorite: z.boolean().optional(),
});

// ---------------------------------------------------------------------------
// Registro de comidas
// ---------------------------------------------------------------------------

const quantitySchema = z.number().positive().max(10000);

export const entryCreateSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("food"),
    id: idSchema.optional(),
    date: isoDate,
    meal: mealSchema,
    foodId: z.string().min(1),
    quantity: quantitySchema,
    unit: z.enum(["g", "serving"]),
  }),
  z.object({
    kind: z.literal("quick"),
    id: idSchema.optional(),
    date: isoDate,
    meal: mealSchema,
    name: z.string().trim().min(1).max(120),
    kcal: kcal,
    proteinG: grams,
    fatG: grams,
    carbsG: grams,
  }),
]);

export const entryPatchSchema = z.object({
  meal: mealSchema.optional(),
  date: isoDate.optional(),
  quantity: quantitySchema.optional(),
  unit: z.enum(["g", "serving"]).optional(),
  // Solo para cargas rápidas:
  name: z.string().trim().min(1).max(120).optional(),
  kcal: kcal.optional(),
  proteinG: grams.optional(),
  fatG: grams.optional(),
  carbsG: grams.optional(),
});

export const copyDaySchema = z.object({
  fromDate: isoDate,
  toDate: isoDate,
  meals: z.array(mealSchema).min(1).optional(),
});

export const rangeQuerySchema = z.object({ from: isoDate, to: isoDate });

// ---------------------------------------------------------------------------
// Comidas guardadas
// ---------------------------------------------------------------------------

/** Porciones que rinde un plato (10 burritos = 10). */
const servingsSchema = z.number().positive().max(200);

/** Ingrediente de un plato armado a mano: un alimento guardado y cuánto lleva en total. */
export const dishItemSchema = z.object({
  foodId: z.string().min(1),
  quantity: quantitySchema,
  unit: z.enum(["g", "serving"]),
});

export const templateCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    meal: mealSchema.nullish().transform((v) => v ?? null),
    servings: servingsSchema.default(1),
    // O bien registros existentes (p. ej. el desayuno de hoy), o bien ingredientes elegidos.
    entryIds: z.array(z.string().min(1)).min(1).max(40).optional(),
    items: z.array(dishItemSchema).min(1).max(40).optional(),
  })
  .refine((v) => (v.entryIds != null) !== (v.items != null), {
    message: "Mandá registros o ingredientes, no los dos",
    path: ["items"],
  });

/**
 * Cambios a una comida guardada. `items` reemplaza la lista entera, en orden: un
 * ingrediente con `id` es uno existente (se puede cambiar su cantidad), uno con
 * `foodId` es nuevo; los que no aparezcan se quitan.
 */
export const templatePatchSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  meal: mealSchema.nullable().optional(),
  servings: servingsSchema.optional(),
  removeItemIds: z.array(z.string().min(1)).optional(),
  items: z
    .array(
      z.union([
        z.object({ id: z.string().min(1), quantity: quantitySchema.optional(), unit: z.enum(["g", "serving"]).optional() }),
        dishItemSchema,
      ]),
    )
    .min(1)
    .max(40)
    .optional(),
});

export const templateLogSchema = z.object({
  date: isoDate,
  meal: mealSchema,
  /** Cuántas porciones del plato se comen (por defecto una). */
  portions: servingsSchema.default(1),
});

// ---------------------------------------------------------------------------
// Peso
// ---------------------------------------------------------------------------

export const weightPutSchema = z.object({
  weightKg: z.number().min(20).max(400),
  note: optionalText(80),
  /** En ayunas (por defecto sí): los que no, quedan afuera de la media semanal. */
  fasted: z.boolean().default(true),
});

// ---------------------------------------------------------------------------
// Medidas, fuerza y fotos de progreso
// ---------------------------------------------------------------------------

export const measureTypeSchema = z.enum(MEASURE_TYPES);

export const measurementPutSchema = z.object({
  valueCm: z.number().min(10).max(300),
  note: optionalText(80),
});

export const exerciseCreateSchema = z.object({
  name: z.string().trim().min(1).max(60),
  isKey: z.boolean().default(false),
});

export const exercisePatchSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    isKey: z.boolean(),
    sortOrder: z.number().int().min(0).max(1000),
    muscleGroup: z.enum(MUSCLE_GROUPS).nullable(),
  })
  .partial();

// ---------------------------------------------------------------------------
// Entrenamiento
// ---------------------------------------------------------------------------

const dayNumber = z.number().int().min(1).max(30);

export const trainingSettingsPatchSchema = z
  .object({
    /** Link de Google Drive o el ID del archivo; "" lo borra. */
    driveLink: z.string().trim().max(500),
    sheetName: z.string().trim().max(100).nullable(),
    cycleOrder: z.array(dayNumber).max(10),
    dumbbellIncrementKg: z.number().min(0.5).max(10),
    barMaxKg: z.number().min(20).max(500),
  })
  .partial();

export const planRefreshSchema = z.object({
  /** Solo si pasaron más de 12 h desde el último chequeo. */
  ifStale: z.boolean().default(false),
});

export const blockCreateSchema = z.object({
  startDate: isoDate,
  cycleOrder: z.array(dayNumber).max(10).optional(),
  /** Fechas guía de cada sesión principal, en orden (si faltan, se calculan). */
  plannedDates: z.array(isoDate).max(40).optional(),
});

export const sessionStartSchema = z.object({
  kind: z.enum(["main", "extra", "free"]),
  sessionId: z.string().max(64).optional(),
  dayNumber: dayNumber.optional(),
  date: isoDate,
});

export const sessionPatchSchema = z
  .object({
    note: z.string().trim().max(500).nullable(),
    status: z.enum(["planned", "skipped"]),
    plannedDate: isoDate.nullable(),
    date: isoDate,
  })
  .partial();

export const sessionFinishSchema = z.object({ date: isoDate.optional() });

export const setPutSchema = z.object({
  sessionId: z.string().min(1).max(64),
  planExerciseKey: z.string().max(20).nullable(),
  /** Sesión libre: el ejercicio por id o por nombre (se crea si no existe). */
  exerciseId: z.string().max(64).optional(),
  exerciseName: z.string().trim().min(1).max(60).optional(),
  setIndex: z.number().int().min(0).max(50),
  role: z.enum(["top", "backoff", "normal", "drop"]),
  weightKg: z.number().min(0).max(700),
  reps: z.number().int().min(0).max(300),
  rir: z.number().int().min(0).max(10).nullable(),
  note: z.string().trim().max(200).nullable().default(null),
});

/** Para el MCP: una serie dictada ("press banca 55 x 5 RIR 2"). */
export const logSetSchema = z.object({
  sessionId: z.string().max(64).optional(),
  date: isoDate.optional(),
  exercise: z.string().trim().min(1).max(60),
  weightKg: z.number().min(0).max(700),
  reps: z.number().int().min(0).max(300),
  rir: z.number().int().min(0).max(10).nullable().default(null),
  role: z.enum(["top", "backoff", "normal", "drop"]).optional(),
});

export const sessionNoteSchema = z.object({
  sessionId: z.string().max(64).optional(),
  date: isoDate.optional(),
  note: z.string().trim().min(1).max(500),
});

/** Mejor serie del día de un ejercicio: si ya había una ese día, se reemplaza. */
export const liftPutSchema = z.object({
  date: isoDate,
  exerciseId: idSchema,
  weightKg: z.number().min(0).max(700),
  reps: z.number().int().min(1).max(100),
  rir: z.number().int().min(0).max(5).nullish().transform((v) => v ?? null),
  note: optionalText(120),
});

export const photoPoseSchema = z.enum(PHOTO_POSES);

// ---------------------------------------------------------------------------
// Etiqueta (IA) y push
// ---------------------------------------------------------------------------

/** ~6 MB de base64 ≈ 4,5 MB de imagen; la app la achica antes a ~1600 px. */
export const AI_PROVIDERS = ["anthropic", "openai"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

export const labelScanSchema = z
  .object({
    image: z.string().min(100).max(6_000_000),
    mediaType: z.enum(["image/jpeg", "image/png", "image/webp"]),
    barcode: barcodeSchema.nullish(),
    // API key propia del usuario (opcional): viaja en cada pedido, se usa para esa
    // lectura y no se guarda en el servidor.
    provider: z.enum(AI_PROVIDERS).optional(),
    apiKey: z.string().trim().min(20).max(400).optional(),
  })
  .refine((v) => (v.provider == null) === (v.apiKey == null), {
    message: "Indicá el proveedor y la API key juntos",
    path: ["apiKey"],
  });

/** Describir una comida con texto o voz; la IA calcula kcal y macros. */
export const mealDescribeSchema = z
  .object({
    text: z.string().trim().min(2, "Escribí qué comiste").max(600, "Es muy largo: dividilo en dos comidas"),
    // API key propia del usuario (opcional), igual que en la lectura de etiquetas.
    provider: z.enum(AI_PROVIDERS).optional(),
    apiKey: z.string().trim().min(20).max(400).optional(),
  })
  .refine((v) => (v.provider == null) === (v.apiKey == null), {
    message: "Indicá el proveedor y la API key juntos",
    path: ["apiKey"],
  });

export const pushSubscribeSchema = z.object({
  endpoint: z.url().max(1000),
  keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }).optional(),
});

export const pushUnsubscribeSchema = z.object({ endpoint: z.url().max(1000) });

// ---------------------------------------------------------------------------
// Respuestas
// ---------------------------------------------------------------------------

export interface ApiErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}

export interface UserDTO {
  /** La cuenta se creó con una compra (tiene lecturas con IA incluidas). */
  paid: boolean;
  id: string;
  email: string;
  name: string | null;
}

export interface SettingsDTO {
  timezone: string;
  weekStartsOn: WeekStart;
  activeGoalProfileId: string | null;
  weighMode: WeighMode;
  dailySince: ISODate | null;
  reminderEnabled: boolean;
  reminderTime: string;
  creatineReminder: boolean;
  /** Aviso semanal para medirse y sacar fotos. */
  measureReminder: boolean;
  /** Día del aviso: 0 = domingo … 6 = sábado. */
  measureReminderDay: number;
  language: Lang;
}

export interface GoalProfileDTO extends Macros {
  id: string;
  name: string;
  sortOrder: number;
}

/** Objetivo vigente para un día concreto. */
export interface GoalDTO extends Macros {
  profileId: string | null;
  profileName: string;
}

export interface FoodDTO extends Macros {
  id: string;
  name: string;
  brand: string | null;
  barcode: string | null;
  basis: FoodBasis;
  servingSizeG: number | null;
  servingLabel: string | null;
  defaultQuantity: number | null;
  defaultUnit: QuantityUnit | null;
  source: FoodSource;
  favorite: boolean;
  useCount: number;
  lastUsedAt: number | null;
}

export type EntryUnit = QuantityUnit | "quick";

export interface EntryDTO extends Macros {
  id: string;
  date: ISODate;
  meal: Meal;
  foodId: string | null;
  name: string;
  brand: string | null;
  quantity: number;
  unit: EntryUnit;
  createdAt: number;
}

export interface TemplateItemDTO extends Macros {
  id: string;
  foodId: string | null;
  name: string;
  brand: string | null;
  quantity: number;
  unit: EntryUnit;
}

export interface MealTemplateDTO {
  id: string;
  name: string;
  meal: Meal | null;
  items: TemplateItemDTO[];
  /** Porciones que rinde; los ingredientes son los del plato entero. */
  servings: number;
  useCount: number;
  lastUsedAt: number | null;
}

export interface WeightDTO {
  id: string;
  date: ISODate;
  weightKg: number;
  note: string | null;
  /** En ayunas: solo estos pesajes entran en la media semanal. */
  fasted: boolean;
}

export interface MeasurementDTO {
  id: string;
  date: ISODate;
  type: MeasureType;
  valueCm: number;
  note: string | null;
}

export interface ExerciseDTO {
  id: string;
  name: string;
  isKey: boolean;
  sortOrder: number;
  muscleGroup: MuscleGroup | null;
}

export interface LiftDTO {
  id: string;
  date: ISODate;
  exerciseId: string;
  weightKg: number;
  reps: number;
  rir: number | null;
  note: string | null;
  /** 1RM estimado (Epley), redondeado a 0,5 kg. */
  e1rmKg: number;
}

export interface PhotoDTO {
  id: string;
  date: ISODate;
  pose: PhotoPose;
  weightKg: number | null;
}

export interface PhotosResponse {
  /** El servidor tiene dónde guardar las fotos (bucket privado configurado). */
  enabled: boolean;
  photos: PhotoDTO[];
}

export interface DayTotalsDTO {
  date: ISODate;
  totals: Macros;
  entryCount: number;
  goal: GoalDTO;
}

export interface MeResponse {
  user: UserDTO;
  settings: SettingsDTO;
  goalProfiles: GoalProfileDTO[];
  pushPublicKey: string | null;
  /** El servidor tiene API key propia (hay lecturas incluidas). */
  labelScanEnabled: boolean;
  /** Lecturas incluidas por mes y cuántas se usaron. `limit: null` = sin tope. */
  labelFree: { limit: number | null; used: number };
}

export interface DayResponse {
  date: ISODate;
  entries: EntryDTO[];
  goal: GoalDTO;
  /** Checks diarios marcados ese día. */
  checks: DailyCheck[];
}

/** Hábitos que se marcan una vez por día. Para sumar uno: agregarlo acá y su texto en la app. */
export const DAILY_CHECKS = ["creatine"] as const;
export type DailyCheck = (typeof DAILY_CHECKS)[number];
export const dailyCheckSchema = z.enum(DAILY_CHECKS);
export const checkPutSchema = z.object({ done: z.boolean() });

export interface RangeResponse {
  days: DayTotalsDTO[];
}

// ---------------------------------------------------------------------------
// Contraseñas de aplicación (MCP)
// ---------------------------------------------------------------------------

export const appPasswordCreateSchema = z.object({ name: z.string().trim().min(1).max(60) });

export interface AppPasswordDTO {
  id: string;
  name: string;
  /** Últimos 4 caracteres. */
  hint: string;
  lastUsedAt: number | null;
  createdAt: number;
}

/** Respuesta al crear: la contraseña en claro, que no se vuelve a mostrar. */
export interface AppPasswordCreated extends AppPasswordDTO {
  password: string;
}

/** Qué texto mostrar para el último push (el push en sí viaja vacío). */
export interface PushNoticeResponse {
  kind: "weigh" | "creatine" | "measure" | "test" | null;
  /** Turno del aviso de creatina: 0 = 18:00, 1 = 22:00, 2 = 23:50. */
  slot: number | null;
}

export type { FoodDraft } from "./food-draft";
