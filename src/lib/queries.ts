// Consultas y mutaciones (TanStack Query). Las cargas de comida son optimistas:
// se ven al instante y se confirman con el servidor por detrás.

import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  DailyCheck,
  DayResponse,
  EntryDTO,
  EntryUnit,
  FoodDraft,
  FoodDTO,
  ExerciseDTO,
  GoalProfileDTO,
  LiftDTO,
  MealTemplateDTO,
  MeasurementDTO,
  MeResponse,
  PhotoDTO,
  PhotosResponse,
  RangeResponse,
  SettingsDTO,
  WeightDTO,
} from "../../shared/api";
import type { ISODate } from "../../shared/dates";
import { portionFactor, scaleQuantity } from "../../shared/dish";
import type { PhotoPose } from "../../shared/photos";
import type { MeasureType } from "../../shared/progress";
import { type Macros, type Meal, macrosFor, type QuantityUnit, roundMacros } from "../../shared/nutrition";
import { api } from "./api";
import { localName } from "./dataNames";
import { getLang, setLang } from "./i18n";

export const keys = {
  me: ["me"] as const,
  day: (date: ISODate) => ["day", date] as const,
  range: (from: ISODate, to: ISODate) => ["range", from, to] as const,
  foods: ["foods"] as const,
  templates: ["templates"] as const,
  weights: ["weights"] as const,
  measurements: ["measurements"] as const,
  exercises: ["exercises"] as const,
  lifts: ["lifts"] as const,
  photos: ["photos"] as const,
};

// ---------------------------------------------------------------------------
// Lecturas
// ---------------------------------------------------------------------------

export function useMeQuery() {
  return useQuery({
    queryKey: keys.me,
    queryFn: ({ signal }) => api.get<MeResponse>("/me", signal),
    refetchOnMount: "always",
    select: (me) => ({ ...me, goalProfiles: me.goalProfiles.map((g) => ({ ...g, name: localName(g.name) })) }),
    staleTime: 60_000,
    retry: (count, error) => !(error instanceof Error && "status" in error && error.status === 401) && count < 2,
  });
}

export function useDay(date: ISODate) {
  return useQuery({
    queryKey: keys.day(date),
    queryFn: ({ signal }) => api.get<DayResponse>(`/days/${date}`, signal),
    select: (day) => ({
      ...day,
      entries: day.entries.map((e) => ({ ...e, name: localName(e.name) })),
      goal: { ...day.goal, profileName: localName(day.goal.profileName) },
    }),
  });
}

export function useRange(from: ISODate, to: ISODate, enabled = true) {
  return useQuery({
    queryKey: keys.range(from, to),
    queryFn: ({ signal }) => api.get<RangeResponse>(`/days?from=${from}&to=${to}`, signal),
    select: (r) => ({ days: r.days.map((d) => ({ ...d, goal: { ...d.goal, profileName: localName(d.goal.profileName) } })) }),
    enabled,
  });
}

export function useFoods() {
  return useQuery({
    queryKey: keys.foods,
    queryFn: ({ signal }) => api.get<FoodDTO[]>("/foods", signal),
    select: (foods) =>
      foods.map((f) => ({ ...f, name: localName(f.name), servingLabel: f.servingLabel && localName(f.servingLabel) })),
    staleTime: 5 * 60_000,
  });
}

export function useTemplates() {
  return useQuery({
    queryKey: keys.templates,
    queryFn: ({ signal }) => api.get<MealTemplateDTO[]>("/templates", signal),
    select: (list) =>
      list.map((t) => ({ ...t, name: localName(t.name), items: t.items.map((i) => ({ ...i, name: localName(i.name) })) })),
    staleTime: 5 * 60_000,
  });
}

export function useWeights() {
  return useQuery({
    queryKey: keys.weights,
    queryFn: ({ signal }) => api.get<WeightDTO[]>("/weights", signal),
    select: (list) => list.map((w) => (w.note ? { ...w, note: localName(w.note) } : w)),
  });
}

// ---------------------------------------------------------------------------
// Registro de comidas
// ---------------------------------------------------------------------------

export type NewEntry =
  | { kind: "food"; id: string; date: ISODate; meal: Meal; food: FoodDTO; quantity: number; unit: QuantityUnit }
  | { kind: "quick"; id: string; date: ISODate; meal: Meal; name: string; macros: Macros };

function optimisticEntry(input: NewEntry): EntryDTO {
  const base = { id: input.id, date: input.date, meal: input.meal, createdAt: Date.now() };
  if (input.kind === "quick") {
    return { ...base, foodId: null, name: input.name, brand: null, quantity: 1, unit: "quick", ...input.macros };
  }
  const macros = macrosFor(input.food, input.quantity, input.unit);
  return {
    ...base,
    foodId: input.food.id,
    name: input.food.name,
    brand: input.food.brand,
    quantity: input.quantity,
    unit: input.unit,
    ...roundMacros(macros ?? { kcal: 0, proteinG: 0, fatG: 0, carbsG: 0 }),
  };
}

function toRequest(input: NewEntry) {
  if (input.kind === "quick") {
    return { kind: "quick", id: input.id, date: input.date, meal: input.meal, name: input.name, ...input.macros };
  }
  return {
    kind: "food",
    id: input.id,
    date: input.date,
    meal: input.meal,
    foodId: input.food.id,
    quantity: input.quantity,
    unit: input.unit,
  };
}

function patchDay(qc: QueryClient, date: ISODate, fn: (entries: EntryDTO[]) => EntryDTO[]) {
  const prev = qc.getQueryData<DayResponse>(keys.day(date));
  if (prev) qc.setQueryData<DayResponse>(keys.day(date), { ...prev, entries: fn(prev.entries) });
  return prev;
}

function refreshDays(qc: QueryClient, ...dates: ISODate[]) {
  for (const date of dates) void qc.invalidateQueries({ queryKey: keys.day(date) });
  void qc.invalidateQueries({ queryKey: ["range"] });
}

export function useAddEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: NewEntry) => api.post<EntryDTO>("/entries", toRequest(input)),
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: keys.day(input.date) });
      const prev = patchDay(qc, input.date, (entries) => [...entries, optimisticEntry(input)]);
      if (input.kind === "food") {
        // Recordar la última cantidad sin esperar al servidor.
        qc.setQueryData<FoodDTO[]>(keys.foods, (foods) =>
          foods?.map((f) =>
            f.id === input.food.id
              ? {
                  ...f,
                  useCount: f.useCount + 1,
                  lastUsedAt: Date.now(),
                  defaultQuantity: input.quantity,
                  defaultUnit: input.unit,
                }
              : f,
          ),
        );
      }
      return { prev };
    },
    onError: (_error, input, ctx) => {
      if (ctx?.prev) qc.setQueryData(keys.day(input.date), ctx.prev);
    },
    onSettled: (_data, _error, input) => {
      refreshDays(qc, input.date);
      if (input.kind === "food") void qc.invalidateQueries({ queryKey: keys.foods });
    },
  });
}

export interface EntryPatch {
  meal?: Meal;
  date?: ISODate;
  quantity?: number;
  unit?: QuantityUnit;
  name?: string;
  kcal?: number;
  proteinG?: number;
  fatG?: number;
  carbsG?: number;
}

export function useUpdateEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ entry, patch }: { entry: EntryDTO; patch: EntryPatch; food?: FoodDTO }) =>
      api.patch<EntryDTO>(`/entries/${entry.id}`, patch),
    onMutate: async ({ entry, patch, food }) => {
      await qc.cancelQueries({ queryKey: keys.day(entry.date) });
      const prev = patchDay(qc, entry.date, (entries) =>
        entries
          .map((e) => {
            if (e.id !== entry.id) return e;
            const next: EntryDTO = { ...e, ...patch, unit: (patch.unit ?? e.unit) as EntryUnit };
            if (food && patch.quantity != null && next.unit !== "quick") {
              const m = macrosFor(food, next.quantity, next.unit);
              if (m) Object.assign(next, roundMacros(m));
            }
            return next;
          })
          .filter((e) => e.date === entry.date),
      );
      return { prev };
    },
    onError: (_error, { entry }, ctx) => {
      if (ctx?.prev) qc.setQueryData(keys.day(entry.date), ctx.prev);
    },
    onSettled: (_data, _error, { entry, patch }) => refreshDays(qc, entry.date, ...(patch.date ? [patch.date] : [])),
  });
}

export function useDeleteEntries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (entries: EntryDTO[]) => {
      await Promise.all(entries.map((e) => api.delete(`/entries/${e.id}`)));
    },
    onMutate: async (entries) => {
      const ids = new Set(entries.map((e) => e.id));
      const dates = [...new Set(entries.map((e) => e.date))];
      const prevs = new Map<ISODate, DayResponse | undefined>();
      for (const date of dates) {
        await qc.cancelQueries({ queryKey: keys.day(date) });
        prevs.set(
          date,
          patchDay(qc, date, (list) => list.filter((e) => !ids.has(e.id))),
        );
      }
      return { prevs };
    },
    onError: (_error, _entries, ctx) => {
      for (const [date, prev] of ctx?.prevs ?? []) if (prev) qc.setQueryData(keys.day(date), prev);
    },
    onSettled: (_data, _error, entries) => refreshDays(qc, ...new Set(entries.map((e) => e.date))),
  });
}

/** Vuelve a cargar registros borrados (para "Deshacer"). */
export function useRestoreEntries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (entries: EntryDTO[]) => {
      for (const e of entries) {
        const base = { id: crypto.randomUUID(), date: e.date, meal: e.meal };
        const quick = {
          ...base,
          kind: "quick",
          name: e.name,
          kcal: e.kcal,
          proteinG: e.proteinG,
          fatG: e.fatG,
          carbsG: e.carbsG,
        };
        if (e.foodId && e.unit !== "quick") {
          // Si el alimento ya no existe, se restaura como carga rápida con los mismos valores.
          await api
            .post("/entries", { ...base, kind: "food", foodId: e.foodId, quantity: e.quantity, unit: e.unit })
            .catch(() => api.post("/entries", quick));
        } else {
          await api.post("/entries", quick);
        }
      }
    },
    onSettled: (_d, _e, entries) => refreshDays(qc, ...new Set(entries.map((e) => e.date))),
  });
}

export function useCopyDay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { fromDate: ISODate; toDate: ISODate; meals?: Meal[] }) =>
      api.post<EntryDTO[]>("/entries/copy", body),
    onSettled: (_d, _e, body) => refreshDays(qc, body.toDate),
  });
}

// ---------------------------------------------------------------------------
// Comidas guardadas
// ---------------------------------------------------------------------------

export function useLogTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ template, date, meal, portions = 1 }: { template: MealTemplateDTO; date: ISODate; meal: Meal; portions?: number }) =>
      api.post<EntryDTO[]>(`/templates/${template.id}/log`, { date, meal, portions }),
    onMutate: async ({ template, date, meal, portions = 1 }) => {
      await qc.cancelQueries({ queryKey: keys.day(date) });
      const now = Date.now();
      // En un plato de varias porciones, cada ingrediente entra escalado.
      const factor = portionFactor(template.servings, portions);
      const prev = patchDay(qc, date, (entries) => [
        ...entries,
        ...template.items.map((item, i) => ({
          id: `tmp-${template.id}-${i}-${now}`,
          date,
          meal,
          foodId: item.foodId,
          name: item.name,
          brand: item.brand,
          quantity: item.unit === "quick" || factor === 1 ? item.quantity : scaleQuantity(item.quantity, factor),
          unit: item.unit,
          kcal: item.kcal * factor,
          proteinG: item.proteinG * factor,
          fatG: item.fatG * factor,
          carbsG: item.carbsG * factor,
          createdAt: now + i,
        })),
      ]);
      return { prev };
    },
    onError: (_e, { date }, ctx) => {
      if (ctx?.prev) qc.setQueryData(keys.day(date), ctx.prev);
    },
    onSettled: (_d, _e, { date }) => {
      refreshDays(qc, date);
      void qc.invalidateQueries({ queryKey: keys.templates });
    },
  });
}

/** Ingrediente de un plato: un alimento guardado y cuánto lleva el plato entero. */
export interface DishItemInput {
  foodId: string;
  quantity: number;
  unit: QuantityUnit;
}

export function useCreateTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (
      body:
        | { name: string; meal: Meal | null; entryIds: string[] }
        | { name: string; meal?: Meal | null; servings: number; items: DishItemInput[] },
    ) => api.post<MealTemplateDTO>("/templates", body),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.templates }),
  });
}

export function useUpdateTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...body
    }: {
      id: string;
      name?: string;
      meal?: Meal | null;
      servings?: number;
      removeItemIds?: string[];
      /** Lista completa de ingredientes en orden: con `id` los que ya estaban, con `foodId` los nuevos. */
      items?: ({ id: string; quantity?: number; unit?: QuantityUnit } | DishItemInput)[];
    }) => api.patch<MealTemplateDTO>(`/templates/${id}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.templates }),
  });
}

export function useDeleteTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/templates/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.templates }),
  });
}

// ---------------------------------------------------------------------------
// Alimentos
// ---------------------------------------------------------------------------

export interface FoodInput {
  name: string;
  brand: string | null;
  barcode: string | null;
  basis: "100g" | "serving";
  servingSizeG: number | null;
  servingLabel: string | null;
  kcal: number;
  proteinG: number;
  fatG: number;
  carbsG: number;
  source: FoodDraft["source"];
  favorite: boolean;
}

export function useSaveFood() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id?: string; input: FoodInput }) =>
      id ? api.patch<FoodDTO>(`/foods/${id}`, input) : api.post<FoodDTO>("/foods", input),
    onSuccess: (food) => {
      qc.setQueryData<FoodDTO[]>(keys.foods, (foods) =>
        foods ? [food, ...foods.filter((f) => f.id !== food.id)] : [food],
      );
      void qc.invalidateQueries({ queryKey: keys.foods });
    },
  });
}

export function useToggleFavorite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (food: FoodDTO) => api.patch<FoodDTO>(`/foods/${food.id}`, { favorite: !food.favorite }),
    onMutate: (food) => {
      qc.setQueryData<FoodDTO[]>(keys.foods, (foods) =>
        foods?.map((f) => (f.id === food.id ? { ...f, favorite: !food.favorite } : f)),
      );
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.foods }),
  });
}

export function useArchiveFood() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/foods/${id}`),
    onMutate: (id) => {
      qc.setQueryData<FoodDTO[]>(keys.foods, (foods) => foods?.filter((f) => f.id !== id));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.foods }),
  });
}

// ---------------------------------------------------------------------------
// Peso
// ---------------------------------------------------------------------------

export function useSaveWeight() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ date, weightKg, note, fasted = true }: { date: ISODate; weightKg: number; note: string | null; fasted?: boolean }) =>
      api.put<WeightDTO>(`/weights/${date}`, { weightKg, note, fasted }),
    onSuccess: (saved) => {
      qc.setQueryData<WeightDTO[]>(keys.weights, (list) =>
        [...(list ?? []).filter((w) => w.date !== saved.date), saved].sort((a, b) => a.date.localeCompare(b.date)),
      );
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.weights }),
  });
}

export function useDeleteWeight() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (date: ISODate) => api.delete(`/weights/${date}`),
    onMutate: (date) => {
      qc.setQueryData<WeightDTO[]>(keys.weights, (list) => list?.filter((w) => w.date !== date));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.weights }),
  });
}

// ---------------------------------------------------------------------------
// Medidas, fuerza y fotos de progreso
// ---------------------------------------------------------------------------

export function useMeasurements() {
  return useQuery({
    queryKey: keys.measurements,
    queryFn: ({ signal }) => api.get<MeasurementDTO[]>("/measurements", signal),
  });
}

export function useSaveMeasurement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ date, type, valueCm, note = null }: { date: ISODate; type: MeasureType; valueCm: number; note?: string | null }) =>
      api.put<MeasurementDTO>(`/measurements/${date}/${type}`, { valueCm, note }),
    onSuccess: (saved) => {
      qc.setQueryData<MeasurementDTO[]>(keys.measurements, (list) =>
        [...(list ?? []).filter((m) => !(m.date === saved.date && m.type === saved.type)), saved].sort((a, b) => a.date.localeCompare(b.date)),
      );
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.measurements }),
  });
}

export function useDeleteMeasurement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ date, type }: { date: ISODate; type: MeasureType }) => api.delete(`/measurements/${date}/${type}`),
    onMutate: ({ date, type }) => {
      qc.setQueryData<MeasurementDTO[]>(keys.measurements, (list) => list?.filter((m) => !(m.date === date && m.type === type)));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.measurements }),
  });
}

export function useExercises() {
  return useQuery({
    queryKey: keys.exercises,
    queryFn: ({ signal }) => api.get<ExerciseDTO[]>("/exercises", signal),
  });
}

export function useCreateExercise() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; isKey: boolean }) => api.post<ExerciseDTO>("/exercises", input),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.exercises }),
  });
}

export function useUpdateExercise() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...patch }: { id: string; name?: string; isKey?: boolean }) => api.patch<ExerciseDTO>(`/exercises/${id}`, patch),
    onMutate: ({ id, ...patch }) => {
      qc.setQueryData<ExerciseDTO[]>(keys.exercises, (list) => list?.map((e) => (e.id === id ? { ...e, ...patch } : e)));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.exercises }),
  });
}

export function useDeleteExercise() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/exercises/${id}`),
    onMutate: (id) => {
      qc.setQueryData<ExerciseDTO[]>(keys.exercises, (list) => list?.filter((e) => e.id !== id));
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: keys.exercises });
      qc.invalidateQueries({ queryKey: keys.lifts });
    },
  });
}

export function useLifts() {
  return useQuery({
    queryKey: keys.lifts,
    queryFn: ({ signal }) => api.get<LiftDTO[]>("/lifts", signal),
  });
}

export function useSaveLift() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { date: ISODate; exerciseId: string; weightKg: number; reps: number; rir: number | null; note?: string | null }) =>
      api.put<LiftDTO>("/lifts", { note: null, ...input }),
    onSuccess: (saved) => {
      qc.setQueryData<LiftDTO[]>(keys.lifts, (list) =>
        [...(list ?? []).filter((l) => !(l.date === saved.date && l.exerciseId === saved.exerciseId)), saved].sort((a, b) => a.date.localeCompare(b.date)),
      );
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.lifts }),
  });
}

export function useDeleteLift() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/lifts/${id}`),
    onMutate: (id) => {
      qc.setQueryData<LiftDTO[]>(keys.lifts, (list) => list?.filter((l) => l.id !== id));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.lifts }),
  });
}

export function usePhotos() {
  return useQuery({
    queryKey: keys.photos,
    queryFn: ({ signal }) => api.get<PhotosResponse>("/photos", signal),
  });
}

export function useUploadPhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ date, pose, image }: { date: ISODate; pose: PhotoPose; image: Blob }) => api.putBlob<PhotoDTO>(`/photos/${date}/${pose}`, image),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.photos }),
  });
}

export function useDeletePhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/photos/${id}`),
    onMutate: (id) => {
      qc.setQueryData<PhotosResponse>(keys.photos, (r) => (r ? { ...r, photos: r.photos.filter((p) => p.id !== id) } : r));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.photos }),
  });
}

// ---------------------------------------------------------------------------
// Ajustes y objetivos
// ---------------------------------------------------------------------------

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<Omit<SettingsDTO, "activeGoalProfileId" | "dailySince">>) =>
      api.patch<SettingsDTO>("/settings", patch),
    // Optimista: el ajuste cambia en pantalla al instante; si falla, vuelve atrás.
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: keys.me });
      const previous = qc.getQueryData<MeResponse>(keys.me);
      qc.setQueryData<MeResponse>(keys.me, (me) => (me ? { ...me, settings: { ...me.settings, ...patch } } : me));
      return { previous };
    },
    onError: (_error, _patch, ctx) => {
      if (ctx?.previous) {
        qc.setQueryData(keys.me, ctx.previous);
        if (ctx.previous.settings.language !== getLang()) setLang(ctx.previous.settings.language);
      }
    },
    onSuccess: (settings) => {
      qc.setQueryData<MeResponse>(keys.me, (me) => (me ? { ...me, settings } : me));
    },
  });
}

export type GoalInput = Pick<GoalProfileDTO, "name" | "kcal" | "proteinG" | "fatG" | "carbsG">;

function refreshGoals(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: keys.me });
  void qc.invalidateQueries({ queryKey: ["day"] });
  void qc.invalidateQueries({ queryKey: ["range"] });
}

export function useSaveGoal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input, activate }: { id?: string; input: GoalInput; activate?: boolean }) =>
      id ? api.patch<GoalProfileDTO>(`/goals/${id}`, input) : api.post<GoalProfileDTO>("/goals", { ...input, activate }),
    onSettled: () => refreshGoals(qc),
  });
}

export function useActivateGoal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<SettingsDTO>(`/goals/${id}/activate`),
    onSettled: () => refreshGoals(qc),
  });
}

export function useDeleteGoal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/goals/${id}`),
    onSettled: () => refreshGoals(qc),
  });
}

/** Marca o desmarca un check diario (creatina…). Optimista: el tilde cambia al instante. */
export function useSetCheck() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ date, key, done }: { date: ISODate; key: DailyCheck; done: boolean }) =>
      api.put(`/days/${date}/checks/${key}`, { done }),
    onMutate: async ({ date, key, done }) => {
      await qc.cancelQueries({ queryKey: keys.day(date) });
      const previous = qc.getQueryData<DayResponse>(keys.day(date));
      qc.setQueryData<DayResponse>(keys.day(date), (day) => {
        if (!day) return day;
        const rest = (day.checks ?? []).filter((k) => k !== key);
        return { ...day, checks: done ? [...rest, key] : rest };
      });
      return { previous };
    },
    onError: (_e, { date }, ctx) => {
      if (ctx?.previous) qc.setQueryData(keys.day(date), ctx.previous);
    },
    onSettled: (_d, _e, { date }) => qc.invalidateQueries({ queryKey: keys.day(date) }),
  });
}
