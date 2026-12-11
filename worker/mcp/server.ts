// Servidor MCP (Streamable HTTP, sin estado) en POST /api/mcp.
// Cada herramienta llama a la misma API JSON de la app con la misma autorización,
// así que valida y calcula exactamente igual que la PWA.

import { z } from "zod";
import { MEALS } from "../../shared/nutrition";
import { addDays, dateInTimeZone, isISODate, startOfWeek } from "../../shared/dates";
import type {
  ApiErrorBody,
  DayResponse,
  EntryDTO,
  ExerciseDTO,
  FoodDTO,
  LiftDTO,
  MeasurementDTO,
  MeResponse,
  PhotosResponse,
  RangeResponse,
  WeightDTO,
} from "../../shared/api";
import { buildProgressSummary, MEASURE_TYPES, weeklyBestLifts, weeklyMeasures } from "../../shared/progress";
import { average, isFasted } from "../../shared/weight";

export const MCP_PROTOCOL_VERSION = "2025-06-18";
const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

/** Llama a la API interna: `path` sin el prefijo /api. */
export type CallApi = (method: string, path: string, body?: unknown) => Promise<{ status: number; data: unknown }>;

const date = z.string().refine(isISODate).describe("Fecha YYYY-MM-DD. Si falta, hoy en la zona horaria del usuario.");
const meal = z.enum(MEALS).describe("Comida del día: desayuno, almuerzo, merienda, cena o snacks.");
const grams = z.number().min(0).max(5000);

interface Tool<S extends z.ZodType = z.ZodType> {
  description: string;
  input: S;
  readOnly?: boolean;
  run: (args: z.infer<S>, api: Api) => Promise<unknown>;
}

const tool = <S extends z.ZodType>(t: Tool<S>) => t as unknown as Tool;

class Api {
  private me?: MeResponse;
  constructor(private readonly call: CallApi) {}

  async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const { status, data } = await this.call(method, path, body);
    if (status >= 400) throw new Error((data as ApiErrorBody | undefined)?.error?.message ?? `Error ${status}`);
    return data as T;
  }

  async profile(): Promise<MeResponse> {
    this.me ??= await this.req<MeResponse>("GET", "/me");
    return this.me;
  }

  async day(value?: string): Promise<string> {
    return value ?? dateInTimeZone((await this.profile()).settings.timezone);
  }
}

function sumEntries(entries: EntryDTO[]) {
  const t = { kcal: 0, proteinG: 0, fatG: 0, carbsG: 0 };
  for (const e of entries) {
    t.kcal += e.kcal;
    t.proteinG += e.proteinG;
    t.fatG += e.fatG;
    t.carbsG += e.carbsG;
  }
  const r = (n: number) => Math.round(n * 10) / 10;
  return { kcal: Math.round(t.kcal), proteinG: r(t.proteinG), fatG: r(t.fatG), carbsG: r(t.carbsG) };
}

const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/** Ejercicio por nombre: exacto, o que contenga lo escrito (sin tildes ni mayúsculas). */
function findExercise(exercises: ExerciseDTO[], query: string): ExerciseDTO | null {
  const q = normalize(query.trim());
  return exercises.find((e) => normalize(e.name) === q) ?? exercises.find((e) => normalize(e.name).includes(q)) ?? null;
}

export const TOOLS: Record<string, Tool> = {
  get_profile: tool({
    description: "Datos de la cuenta: nombre, zona horaria, fecha de hoy, idioma y perfiles de objetivo (kcal y macros) con el activo.",
    input: z.object({}),
    readOnly: true,
    run: async (_, api) => {
      const me = await api.profile();
      return {
        user: { name: me.user.name, email: me.user.email },
        today: await api.day(),
        settings: me.settings,
        goalProfiles: me.goalProfiles.map((g) => ({ ...g, active: g.id === me.settings.activeGoalProfileId })),
      };
    },
  }),

  get_goals: tool({
    description: "Objetivos actuales de kcal y macros (perfil activo) y los demás perfiles guardados.",
    input: z.object({}),
    readOnly: true,
    run: async (_, api) => {
      const me = await api.profile();
      const active = me.goalProfiles.find((g) => g.id === me.settings.activeGoalProfileId) ?? null;
      return { active, profiles: me.goalProfiles };
    },
  }),

  get_meals: tool({
    description: "Detalle de comidas de un día: cada comida cargada (con id), totales del día, objetivo vigente y lo que falta para llegar.",
    input: z.object({ date: date.optional() }),
    readOnly: true,
    run: async ({ date }, api) => {
      const day = await api.req<DayResponse>("GET", `/days/${await api.day(date)}`);
      const totals = sumEntries(day.entries);
      return {
        ...day,
        totals,
        remaining: {
          kcal: Math.round(day.goal.kcal - totals.kcal),
          proteinG: Math.round(day.goal.proteinG - totals.proteinG),
          fatG: Math.round(day.goal.fatG - totals.fatG),
          carbsG: Math.round(day.goal.carbsG - totals.carbsG),
        },
      };
    },
  }),

  get_daily_totals: tool({
    description: "Totales diarios (kcal y macros) y objetivo de cada día entre dos fechas, inclusive. Máximo 400 días.",
    input: z.object({ from: date, to: date }),
    readOnly: true,
    run: ({ from, to }, api) => api.req("GET", `/days?from=${from}&to=${to}`),
  }),

  search_foods: tool({
    description:
      "Busca en los alimentos guardados del usuario (por nombre o marca). Devuelve id, base (100g o porción), macros y última cantidad usada. Sin texto devuelve los más usados.",
    input: z.object({ query: z.string().max(80).optional(), limit: z.number().int().min(1).max(100).default(20) }),
    readOnly: true,
    run: async ({ query, limit }, api) => {
      const foods = await api.req<FoodDTO[]>("GET", "/foods");
      const q = query ? normalize(query.trim()) : "";
      const words = q.split(/\s+/).filter(Boolean);
      return foods
        .filter((f) => words.every((w) => normalize(`${f.name} ${f.brand ?? ""}`).includes(w)))
        .slice(0, limit)
        .map(({ useCount: _u, lastUsedAt: _l, ...f }) => f);
    },
  }),

  add_food_entry: tool({
    description:
      "Carga un alimento guardado en una comida. unit 'g' = gramos; 'serving' = porciones (solo si el alimento tiene porción). Los macros se calculan solos.",
    input: z.object({
      foodId: z.string().min(1),
      quantity: z.number().positive().max(10000),
      unit: z.enum(["g", "serving"]),
      meal,
      date: date.optional(),
    }),
    run: async (a, api) => api.req("POST", "/entries", { kind: "food", ...a, date: await api.day(a.date) }),
  }),

  add_quick_entry: tool({
    description: "Carga rápida: una comida con nombre y macros escritos a mano, sin alimento guardado.",
    input: z.object({
      name: z.string().trim().min(1).max(120),
      kcal: z.number().min(0).max(20000),
      proteinG: grams,
      fatG: grams,
      carbsG: grams,
      meal,
      date: date.optional(),
    }),
    run: async (a, api) => api.req("POST", "/entries", { kind: "quick", ...a, date: await api.day(a.date) }),
  }),

  update_entry: tool({
    description:
      "Cambia un registro (id de get_meals): comida, fecha o cantidad/unidad. En cargas rápidas también nombre y macros.",
    input: z.object({
      id: z.string().min(1),
      meal: meal.optional(),
      date: date.optional(),
      quantity: z.number().positive().max(10000).optional(),
      unit: z.enum(["g", "serving"]).optional(),
      name: z.string().trim().min(1).max(120).optional(),
      kcal: z.number().min(0).max(20000).optional(),
      proteinG: grams.optional(),
      fatG: grams.optional(),
      carbsG: grams.optional(),
    }),
    run: ({ id, ...patch }, api) => api.req("PATCH", `/entries/${encodeURIComponent(id)}`, patch),
  }),

  delete_entry: tool({
    description: "Borra un registro de comida (id de get_meals).",
    input: z.object({ id: z.string().min(1) }),
    run: async ({ id }, api) => {
      await api.req("DELETE", `/entries/${encodeURIComponent(id)}`);
      return { deleted: id };
    },
  }),

  copy_day: tool({
    description: "Copia las comidas de un día a otro (todas o solo las comidas indicadas).",
    input: z.object({ fromDate: date, toDate: date.optional(), meals: z.array(meal).min(1).optional() }),
    run: async (a, api) => api.req("POST", "/entries/copy", { ...a, toDate: await api.day(a.toDate) }),
  }),

  create_food: tool({
    description:
      "Guarda un alimento nuevo. basis '100g' = macros cada 100 g; 'serving' = macros por porción (indicar servingSizeG y/o servingLabel).",
    input: z.object({
      name: z.string().trim().min(1).max(120),
      brand: z.string().trim().max(80).optional(),
      basis: z.enum(["100g", "serving"]),
      servingSizeG: z.number().positive().max(5000).optional(),
      servingLabel: z.string().trim().max(60).optional(),
      kcal: z.number().min(0).max(20000),
      proteinG: grams,
      fatG: grams,
      carbsG: grams,
      barcode: z.string().optional(),
      favorite: z.boolean().optional(),
    }),
    run: (a, api) => api.req("POST", "/foods", a),
  }),

  list_templates: tool({
    description:
      "Comidas guardadas y platos preparados, con su id, ingredientes y 'servings' (porciones que rinde; los ingredientes son los del plato entero).",
    input: z.object({}),
    readOnly: true,
    run: (_, api) => api.req("GET", "/templates"),
  }),

  log_template: tool({
    description:
      "Carga una comida guardada en una comida del día. En un plato que rinde varias porciones, 'portions' dice cuántas se comen (por defecto 1): los ingredientes se cargan escalados.",
    input: z.object({
      templateId: z.string().min(1),
      meal,
      date: date.optional(),
      portions: z.number().positive().max(200).default(1),
    }),
    run: async ({ templateId, meal, date, portions }, api) =>
      api.req("POST", `/templates/${encodeURIComponent(templateId)}/log`, { meal, portions, date: await api.day(date) }),
  }),

  get_weights: tool({
    description:
      "Pesajes diarios (kg) entre dos fechas (opcionales) y la media de cada semana. La media semanal usa solo los pesajes en ayunas (fasted: true); los demás (post entreno, después de comer) se listan pero quedan afuera de la media.",
    input: z.object({ from: date.optional(), to: date.optional() }),
    readOnly: true,
    run: async ({ from, to }, api) => {
      const [rows, me] = await Promise.all([api.req<WeightDTO[]>("GET", "/weights"), api.profile()]);
      const daily = rows
        .filter((w) => (!from || w.date >= from) && (!to || w.date <= to))
        .map(({ date, weightKg, note, fasted }) => ({ date, weightKg, note, fasted }));
      const weeks = new Map<string, { fasted: number[]; excluded: number }>();
      for (const w of daily) {
        const k = startOfWeek(w.date, me.settings.weekStartsOn);
        const week = weeks.get(k) ?? { fasted: [], excluded: 0 };
        if (isFasted(w)) week.fasted.push(w.weightKg);
        else week.excluded += 1;
        weeks.set(k, week);
      }
      const weekly = [...weeks]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([weekStart, v]) => ({
          weekStart,
          averageKg: v.fasted.length ? Math.round(average(v.fasted)! * 100) / 100 : null,
          weighIns: v.fasted.length,
          excludedWeighIns: v.excluded,
        }));
      return { daily, weekly };
    },
  }),

  log_weight: tool({
    description:
      "Registra el peso de un día en kg (reemplaza el de ese día si ya había). fasted (por defecto true): poné false si no fue en ayunas (post entreno, después de comer): queda registrado pero fuera de la media semanal.",
    input: z.object({
      weightKg: z.number().min(20).max(400),
      note: z.string().max(80).optional(),
      fasted: z.boolean().default(true),
      date: date.optional(),
    }),
    run: async ({ weightKg, note, fasted, date }, api) =>
      api.req("PUT", `/weights/${await api.day(date)}`, { weightKg, note: note ?? null, fasted }),
  }),

  delete_weight: tool({
    description: "Borra el registro de peso de un día.",
    input: z.object({ date }),
    run: async ({ date }, api) => {
      await api.req("DELETE", `/weights/${date}`);
      return { deleted: date };
    },
  }),

  get_measurements: tool({
    description:
      "Medidas corporales en cm (cintura y opcionales: pecho, brazo, muslo, cadera, cuello) entre dos fechas (por defecto, los últimos 90 días), más la última medida de cada semana y su diferencia con la semana anterior.",
    input: z.object({
      from: date.optional(),
      to: date.optional(),
      types: z.array(z.enum(MEASURE_TYPES)).min(1).optional().describe("Por defecto, todas."),
    }),
    readOnly: true,
    run: async ({ from, to, types }, api) => {
      const [all, me] = await Promise.all([api.req<MeasurementDTO[]>("GET", "/measurements"), api.profile()]);
      const end = to ?? (await api.day());
      const start = from ?? addDays(end, -90);
      const wanted = (m: { type: string }) => !types || (types as string[]).includes(m.type);
      return {
        daily: all
          .filter((m) => wanted(m) && m.date >= start && m.date <= end)
          .map(({ date, type, valueCm, note }) => ({ date, type, valueCm, note })),
        // El cambio se calcula con todo el historial: la primera semana del rango también tiene diferencia.
        weekly: weeklyMeasures(all, me.settings.weekStartsOn)
          .filter((w) => wanted(w) && w.weekStart >= startOfWeek(start, me.settings.weekStartsOn) && w.weekStart <= end)
          .map(({ weekStart, type, lastCm, changeCm }) => ({ weekStart, type, lastCm, changeCm })),
      };
    },
  }),

  log_measurement: tool({
    description:
      "Registra una medida corporal en cm (reemplaza la del mismo tipo y día). type: waist (cintura, por defecto), chest, arm, thigh, hips o neck.",
    input: z.object({
      valueCm: z.number().min(10).max(300),
      type: z.enum(MEASURE_TYPES).default("waist"),
      note: z.string().max(80).optional(),
      date: date.optional(),
    }),
    run: async ({ valueCm, type, note, date }, api) =>
      api.req("PUT", `/measurements/${await api.day(date)}/${type}`, { valueCm, note: note ?? null }),
  }),

  get_lifts: tool({
    description:
      "Mejores series de fuerza entre dos fechas (por defecto, los últimos 90 días), con el 1RM estimado (Epley, a 0,5 kg), y la mejor serie de cada semana por ejercicio. 'exercise' filtra por nombre (opcional).",
    input: z.object({ from: date.optional(), to: date.optional(), exercise: z.string().max(60).optional() }),
    readOnly: true,
    run: async ({ from, to, exercise }, api) => {
      const [lifts, exercises, me] = await Promise.all([
        api.req<LiftDTO[]>("GET", "/lifts"),
        api.req<ExerciseDTO[]>("GET", "/exercises"),
        api.profile(),
      ]);
      const names = new Map(exercises.map((e) => [e.id, e.name]));
      const only = exercise ? findExercise(exercises, exercise) : null;
      const end = to ?? (await api.day());
      const start = from ?? addDays(end, -90);
      const inRange = lifts.filter((l) => l.date >= start && l.date <= end && (!only || l.exerciseId === only.id));
      return {
        lifts: inRange.map((l) => ({
          date: l.date,
          exercise: names.get(l.exerciseId) ?? "?",
          weightKg: l.weightKg,
          reps: l.reps,
          rir: l.rir,
          e1rmKg: l.e1rmKg,
        })),
        weeklyBest: weeklyBestLifts(inRange, me.settings.weekStartsOn).map((b) => ({
          weekStart: b.weekStart,
          exercise: names.get(b.exerciseId) ?? "?",
          e1rmKg: b.e1rmKg,
        })),
      };
    },
  }),

  log_lift: tool({
    description:
      "Registra la mejor serie de un ejercicio en un día (reemplaza la de ese ejercicio y día). 'exercise' es el nombre (se acepta parte del nombre: 'banca' encuentra 'Press de banca'). weightKg es el peso total, barra incluida. rir (0 a 5) es opcional.",
    input: z.object({
      exercise: z.string().trim().min(1).max(60),
      weightKg: z.number().min(0).max(700),
      reps: z.number().int().min(1).max(100),
      rir: z.number().int().min(0).max(5).optional(),
      note: z.string().max(120).optional(),
      date: date.optional(),
    }),
    run: async ({ exercise, weightKg, reps, rir, note, date }, api) => {
      const exercises = await api.req<ExerciseDTO[]>("GET", "/exercises");
      const found = findExercise(exercises, exercise);
      if (!found) throw new Error(`No hay un ejercicio que se llame así. Los disponibles: ${exercises.map((e) => e.name).join(", ")}.`);
      const saved = await api.req<LiftDTO>("PUT", "/lifts", {
        date: await api.day(date),
        exerciseId: found.id,
        weightKg,
        reps,
        rir: rir ?? null,
        note: note ?? null,
      });
      return { ...saved, exercise: found.name };
    },
  }),

  get_progress_summary: tool({
    description:
      "Resumen para la revisión semanal en una sola llamada: por semana, media de peso (solo en ayunas) con su cambio, cintura con su cambio, una lectura cruzada (grasa, agua o músculo…), kcal y proteína promedio de los días con comidas cargadas, 1RM estimado de los ejercicios clave y cuántas fotos de progreso hay (con sus fechas; las imágenes no se exponen). Semanas de la más vieja a la actual (que puede estar incompleta).",
    input: z.object({ weeks: z.number().int().min(1).max(26).default(4) }),
    readOnly: true,
    run: async ({ weeks }, api) => {
      const me = await api.profile();
      const today = await api.day();
      const from = addDays(startOfWeek(today, me.settings.weekStartsOn), -7 * (weeks - 1));
      const [weights, measurements, lifts, exercises, range, photos] = await Promise.all([
        api.req<WeightDTO[]>("GET", "/weights"),
        api.req<MeasurementDTO[]>("GET", "/measurements"),
        api.req<LiftDTO[]>("GET", "/lifts"),
        api.req<ExerciseDTO[]>("GET", "/exercises"),
        api.req<RangeResponse>("GET", `/days?from=${from}&to=${today}`),
        api.req<PhotosResponse>("GET", "/photos"),
      ]);
      return {
        weeks: buildProgressSummary({
          today,
          weekStartsOn: me.settings.weekStartsOn,
          weeks,
          weights,
          measurements,
          lifts,
          exercises,
          days: range.days.map((d) => ({ date: d.date, kcal: d.totals.kcal, proteinG: d.totals.proteinG, entryCount: d.entryCount })),
          photos: photos.photos,
        }),
      };
    },
  }),
};

// ---------------------------------------------------------------------------
// JSON-RPC
// ---------------------------------------------------------------------------

interface RpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

type RpcResponse = { jsonrpc: "2.0"; id: string | number | null } & (
  | { result: unknown }
  | { error: { code: number; message: string } }
);

const ok = (id: RpcRequest["id"], result: unknown): RpcResponse => ({ jsonrpc: "2.0", id: id ?? null, result });
const fail = (id: RpcRequest["id"], code: number, message: string): RpcResponse => ({
  jsonrpc: "2.0",
  id: id ?? null,
  error: { code, message },
});

export function listTools() {
  return Object.entries(TOOLS).map(([name, t]) => {
    const { $schema: _s, ...inputSchema } = z.toJSONSchema(t.input, { io: "input" }) as Record<string, unknown>;
    return {
      name,
      description: t.description,
      inputSchema,
      annotations: { readOnlyHint: Boolean(t.readOnly), destructiveHint: name.startsWith("delete_") },
    };
  });
}

async function handleOne(msg: RpcRequest, call: CallApi): Promise<RpcResponse | null> {
  const isNotification = msg.id === undefined;
  switch (msg.method) {
    case "initialize": {
      const asked = String(msg.params?.protocolVersion ?? "");
      return ok(msg.id, {
        protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : MCP_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "macros", title: "Macros", version: "1.0.0" },
        instructions:
          "Macros registra comidas (kcal, proteína, grasa, carbohidratos), peso, medidas (cintura), fuerza y fotos de progreso. Para cargar algo, primero search_foods (get_meals, get_daily_totals, get_weights y get_goals para analizar); si no existe, create_food o add_quick_entry. Para revisar el progreso usá get_progress_summary; el detalle está en get_weights, get_measurements y get_lifts. Las fechas son YYYY-MM-DD en la zona horaria del usuario (get_profile da 'today').",
      });
    }
    case "ping":
      return isNotification ? null : ok(msg.id, {});
    case "tools/list":
      return ok(msg.id, { tools: listTools() });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      const t = TOOLS[name];
      if (!t) return fail(msg.id, -32602, `Herramienta desconocida: ${name}`);
      const parsed = t.input.safeParse(msg.params?.arguments ?? {});
      if (!parsed.success) {
        return ok(msg.id, { isError: true, content: [{ type: "text", text: `Argumentos inválidos: ${z.prettifyError(parsed.error)}` }] });
      }
      try {
        const result = await t.run(parsed.data, new Api(call));
        return ok(msg.id, {
          content: [{ type: "text", text: JSON.stringify(result ?? null) }],
          ...(result && typeof result === "object" && !Array.isArray(result) ? { structuredContent: result } : {}),
        });
      } catch (err) {
        return ok(msg.id, { isError: true, content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }] });
      }
    }
    default:
      if (isNotification) return null;
      return fail(msg.id, -32601, `Método no soportado: ${msg.method}`);
  }
}

/** Procesa un cuerpo JSON-RPC (mensaje suelto o lote). `null` = solo notificaciones (responder 202). */
export async function handleMcpBody(body: unknown, call: CallApi): Promise<RpcResponse | RpcResponse[] | null> {
  const isValid = (m: unknown): m is RpcRequest =>
    !!m && typeof m === "object" && (m as RpcRequest).jsonrpc === "2.0" && typeof (m as RpcRequest).method === "string";
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => (isValid(m) ? handleOne(m, call) : fail(null, -32600, "Pedido inválido"))))).filter(
      (r): r is RpcResponse => r !== null,
    );
    return out.length ? out : null;
  }
  if (!isValid(body)) return fail(null, -32600, "Pedido inválido");
  return handleOne(body, call);
}
