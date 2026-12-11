// Datos del entrenamiento: estado completo (GET /training), plan, bloque, sesiones y series.
// Las series se guardan con un id generado acá y quedan en una cola local hasta que el
// servidor las confirma: sin señal en el gimnasio no se pierde nada.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { ISODate } from "../../shared/dates";
import type { SessionSummary, SetLogDTO, SetLogRole, TrainingSessionDTO, TrainingSettingsDTO, TrainingState, PlanVersionDTO } from "../../shared/training";
import type { MuscleGroup } from "../../shared/training-plan";
import { api, ApiError } from "./api";
import { keys } from "./queries";

export const trainingKey = ["training"] as const;

export function useTraining() {
  const query = useQuery({
    queryKey: trainingKey,
    queryFn: ({ signal }) => api.get<TrainingState>("/training", signal),
    staleTime: 30_000,
  });
  useFlushPendingSets();
  return query;
}

const patchState = (qc: ReturnType<typeof useQueryClient>, fn: (s: TrainingState) => TrainingState) =>
  qc.setQueryData<TrainingState>(trainingKey, (s) => (s ? fn(s) : s));

const replaceSession = (s: TrainingState, session: TrainingSessionDTO): TrainingState => {
  const exists = s.sessions.some((x) => x.id === session.id);
  return { ...s, sessions: exists ? s.sessions.map((x) => (x.id === session.id ? session : x)) : [session, ...s.sessions] };
};

// ---------------------------------------------------------------------------
// Plan y ajustes
// ---------------------------------------------------------------------------

export interface ImportResult {
  changed: boolean;
  skipped?: boolean;
  version: PlanVersionDTO | null;
  warnings: string[];
}

export function useRefreshPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ifStale: boolean) => api.post<ImportResult>("/training/plan/refresh", { ifStale }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: trainingKey });
      qc.invalidateQueries({ queryKey: keys.exercises });
    },
  });
}

export function useUploadPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ file, sheet }: { file: File; sheet?: string | null }) => {
      const res = await fetch(`/api/training/plan/upload${sheet ? `?sheet=${encodeURIComponent(sheet)}` : ""}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/octet-stream" },
        body: file,
      });
      const data = (await res.json().catch(() => undefined)) as ImportResult | { error?: { code: string; message: string } } | undefined;
      if (!res.ok) {
        const err = (data as { error?: { code: string; message: string } } | undefined)?.error;
        throw new ApiError(res.status, err?.code ?? "http_error", err?.message ?? `Error ${res.status}`);
      }
      return data as ImportResult;
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: trainingKey });
      qc.invalidateQueries({ queryKey: keys.exercises });
    },
  });
}

export type TrainingSettingsPatch = Partial<{ driveLink: string; sheetName: string | null; cycleOrder: number[]; dumbbellIncrementKg: number; barMaxKg: number }>;

export function useSaveTrainingSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: TrainingSettingsPatch) => api.patch<TrainingSettingsDTO>("/training/settings", patch),
    onSuccess: (settings) => patchState(qc, (s) => ({ ...s, settings })),
    onSettled: () => qc.invalidateQueries({ queryKey: trainingKey }),
  });
}

export function useStartBlock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { startDate: ISODate; cycleOrder?: number[]; plannedDates?: ISODate[] }) => api.post<TrainingState>("/training/blocks", input),
    onSuccess: (state) => qc.setQueryData(trainingKey, state),
  });
}

export function useSetMuscleGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ exerciseId, group }: { exerciseId: string; group: MuscleGroup | null }) => api.patch(`/exercises/${exerciseId}`, { muscleGroup: group }),
    onMutate: ({ exerciseId, group }) =>
      patchState(qc, (s) => {
        const groups = { ...s.groups };
        if (group) groups[exerciseId] = group;
        else delete groups[exerciseId];
        return { ...s, groups };
      }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: trainingKey });
      qc.invalidateQueries({ queryKey: keys.exercises });
    },
  });
}

export function useDismissOverride() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (exerciseId: string) => api.delete(`/training/overrides/${exerciseId}`),
    onMutate: (exerciseId) => patchState(qc, (s) => ({ ...s, overrides: s.overrides.filter((o) => o.exerciseId !== exerciseId) })),
    onSettled: () => qc.invalidateQueries({ queryKey: trainingKey }),
  });
}

// ---------------------------------------------------------------------------
// Sesiones
// ---------------------------------------------------------------------------

export function useStartSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { kind: "main" | "extra" | "free"; sessionId?: string; dayNumber?: number; date: ISODate }) =>
      api.post<TrainingSessionDTO>("/training/sessions/start", input),
    onSuccess: (session) => patchState(qc, (s) => replaceSession(s, session)),
    onSettled: () => qc.invalidateQueries({ queryKey: trainingKey }),
  });
}

export function usePatchSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...patch }: { id: string; note?: string | null; status?: "planned" | "skipped"; plannedDate?: ISODate | null; date?: ISODate }) =>
      api.patch<TrainingSessionDTO>(`/training/sessions/${id}`, patch),
    onSuccess: (session) => patchState(qc, (s) => replaceSession(s, session)),
    onSettled: () => qc.invalidateQueries({ queryKey: trainingKey }),
  });
}

export function useDiscardSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/training/sessions/${id}`),
    onSettled: () => qc.invalidateQueries({ queryKey: trainingKey }),
  });
}

export function useFinishSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, date }: { id: string; date?: ISODate }) => {
      await flushPendingSets();
      return api.post<{ session: TrainingSessionDTO; summary: SessionSummary }>(`/training/sessions/${id}/finish`, date ? { date } : {});
    },
    onSuccess: ({ session }) => patchState(qc, (s) => replaceSession(s, session)),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: trainingKey });
      qc.invalidateQueries({ queryKey: keys.lifts });
    },
  });
}

// ---------------------------------------------------------------------------
// Series (con cola local)
// ---------------------------------------------------------------------------

export interface SetInput {
  id: string;
  sessionId: string;
  planExerciseKey: string | null;
  exerciseId?: string;
  exerciseName?: string;
  setIndex: number;
  role: SetLogRole;
  weightKg: number;
  reps: number;
  rir: number | null;
  note?: string | null;
}

const QUEUE_KEY = "macros:pending-sets";

function readQueue(): Record<string, SetInput> {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "{}") as Record<string, SetInput>;
  } catch {
    return {};
  }
}

function writeQueue(q: Record<string, SetInput>) {
  try {
    if (Object.keys(q).length) localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
    else localStorage.removeItem(QUEUE_KEY);
  } catch {
    // Sin almacenamiento local: queda solo el reintento en memoria.
  }
}

export const pendingSetCount = () => Object.keys(readQueue()).length;

async function sendSet(input: SetInput) {
  const { id, ...body } = input;
  return api.put<SetLogDTO>(`/training/sets/${id}`, { note: null, ...body });
}

let flushing: Promise<void> | null = null;

/** Manda lo que quedó en la cola (al volver la conexión, al abrir la pestaña o al terminar). */
export function flushPendingSets(): Promise<void> {
  flushing ??= (async () => {
    try {
      for (const input of Object.values(readQueue())) {
        try {
          await sendSet(input);
          const q = readQueue();
          delete q[input.id];
          writeQueue(q);
        } catch (err) {
          // Errores de validación o de una sesión borrada no se arreglan reintentando.
          if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
            const q = readQueue();
            delete q[input.id];
            writeQueue(q);
          } else break;
        }
      }
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

function useFlushPendingSets() {
  const qc = useQueryClient();
  useEffect(() => {
    const run = () => {
      if (pendingSetCount() === 0) return;
      void flushPendingSets().then(() => qc.invalidateQueries({ queryKey: trainingKey }));
    };
    run();
    window.addEventListener("online", run);
    return () => window.removeEventListener("online", run);
  }, [qc]);
}

const optimisticSet = (input: SetInput, exerciseId: string): SetLogDTO => ({
  id: input.id,
  sessionId: input.sessionId,
  planExerciseKey: input.planExerciseKey,
  exerciseId,
  setIndex: input.setIndex,
  role: input.role,
  weightKg: input.weightKg,
  reps: input.reps,
  rir: input.rir,
  completedAt: Date.now(),
  note: input.note ?? null,
});

export function useSaveSet() {
  const qc = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: async (input: SetInput) => {
      writeQueue({ ...readQueue(), [input.id]: input });
      try {
        const saved = await sendSet(input);
        const q = readQueue();
        delete q[input.id];
        writeQueue(q);
        return saved;
      } catch (err) {
        if (err instanceof ApiError && err.status < 500) {
          const q = readQueue();
          delete q[input.id];
          writeQueue(q);
          throw err;
        }
        // Sin conexión: queda en la cola y se ve como guardada.
        return null;
      }
    },
    onMutate: (input) =>
      patchState(qc, (s) => {
        const exerciseId = input.exerciseId ?? (input.planExerciseKey ? s.exerciseIds[input.planExerciseKey] : undefined) ?? `pending:${input.exerciseName ?? input.planExerciseKey}`;
        return {
          ...s,
          sessions: s.sessions.map((x) =>
            x.id === input.sessionId
              ? { ...x, status: x.status === "planned" ? "in_progress" : x.status, sets: [...x.sets.filter((y) => y.id !== input.id), optimisticSet(input, exerciseId)] }
              : x,
          ),
        };
      }),
    onSuccess: (saved) => {
      if (!saved) return;
      patchState(qc, (s) => ({ ...s, sessions: s.sessions.map((x) => (x.id === saved.sessionId ? { ...x, sets: x.sets.map((y) => (y.id === saved.id ? saved : y)) } : x)) }));
    },
    onError: () => qc.invalidateQueries({ queryKey: trainingKey }),
  });
}

export function useDeleteSet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const q = readQueue();
      if (q[id]) {
        delete q[id];
        writeQueue(q);
      }
      await api.delete(`/training/sets/${id}`).catch((err) => {
        if (!(err instanceof ApiError && err.status === 404)) throw err;
      });
    },
    onMutate: (id) => patchState(qc, (s) => ({ ...s, sessions: s.sessions.map((x) => ({ ...x, sets: x.sets.filter((y) => y.id !== id) })) })),
    onSettled: () => qc.invalidateQueries({ queryKey: trainingKey }),
  });
}
