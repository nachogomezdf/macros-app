// Sesión en curso: una tarjeta por ejercicio (biseries juntas), una fila por serie
// planificada con el peso precargado, temporizador de descanso y resumen al terminar.

import { ArrowLeft, Check, Plus, Timer, Trash, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import type { ExerciseDTO } from "../../../shared/api";
import {
  type PlannedSet,
  plannedSets,
  type SessionSummary,
  type SetLogDTO,
  setCompliance,
  type TrainingSessionDTO,
  type TrainingState,
} from "../../../shared/training";
import type { PlanDay, PlanExercise } from "../../../shared/training-plan";
import { ScreenHeader, ScreenTitle } from "../../components/ScreenHeader";
import { Sheet } from "../../components/Sheet";
import { useToast } from "../../components/Toast";
import { Button, Card, IconButton, SearchField } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import { fmtShortDate, normalizeText, parseDecimal } from "../../lib/format";
import { haptic } from "../../lib/haptics";
import { tr } from "../../lib/i18n";
import { usePrimaryAction } from "../../lib/primaryAction";
import { useExercises } from "../../lib/queries";
import { useToday } from "../../lib/session";
import { useDiscardSession, useFinishSession, useSaveSet, useDeleteSet } from "../../lib/training";
import { clock, COMPLIANCE_BG, dayOf, groupColor, GroupChip, kg1, planOf, range, rest, roleLabel, sessionTitle, supersetLabels } from "./common";

interface RestState {
  startedAt: number;
  min: number;
  max: number;
}

export function SessionView({ state, session }: { state: TrainingState; session: TrainingSessionDTO }) {
  const [, navigate] = useLocation();
  const toast = useToast();
  const today = useToday();
  const plan = planOf(state, session);
  const day = dayOf(plan, session.dayNumber);
  const week = Math.min(session.week ?? 1, 4);
  const finish = useFinishSession();
  const discard = useDiscardSession();
  const [restTimer, setRestTimer] = useState<RestState | null>(null);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const done = session.status === "done";

  usePrimaryAction(() => document.querySelector<HTMLElement>("[data-next-set]")?.focus());

  const groups = useMemo(() => groupExercises(day), [day]);
  const labels = useMemo(() => (day ? supersetLabels(day) : {}), [day]);

  const startRest = (r: [number, number] | null) => {
    if (!r || done) return;
    setRestTimer({ startedAt: Date.now(), min: r[0], max: r[1] });
  };

  async function onFinish() {
    try {
      const result = await finish.mutateAsync({ id: session.id, date: session.date ?? today });
      haptic("success");
      setRestTimer(null);
      setSummary(result.summary);
    } catch (err) {
      toast({ message: errorMessage(err), tone: "error" });
    }
  }

  const eyebrow = [
    session.week ? tr(`Semana ${week}`, `Week ${week}`) : null,
    session.plannedDate ? tr(`Fecha guía ${fmtShortDate(session.plannedDate)}`, `Target ${fmtShortDate(session.plannedDate)}`) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <ScreenHeader
        eyebrow={eyebrow || tr("Entrenamiento", "Training")}
        title={
          <div className="flex items-center gap-1">
            <IconButton label={tr("Volver", "Back")} onClick={() => navigate("/entreno")} className="-ml-3">
              <ArrowLeft size={22} />
            </IconButton>
            <ScreenTitle>{sessionTitle(session, plan)}</ScreenTitle>
          </div>
        }
        actions={
          !done && (
            <IconButton label={tr("Descartar sesión", "Discard session")} onClick={() => setConfirmDiscard(true)}>
              <Trash size={20} />
            </IconButton>
          )
        }
      />
      <div className={`space-y-3 px-4 ${restTimer ? "pb-24" : ""}`}>
        {day?.subtitle && <p className="px-1 text-sm text-ink-2">{day.subtitle}</p>}
        {session.kind === "free" ? (
          <FreeSession state={state} session={session} onRest={() => startRest([60, 120])} />
        ) : !day ? (
          <Card className="p-4 text-ink-2">{tr("Este día ya no está en el plan.", "This day is no longer in the plan.")}</Card>
        ) : (
          groups.map((g) => (
            <ExerciseCard key={g[0].key} exercises={g} labels={labels} state={state} session={session} week={week} onRest={startRest} />
          ))
        )}

        {!done ? (
          <Button className="w-full" onClick={onFinish} loading={finish.isPending}>
            <Check size={20} strokeWidth={2.6} /> {tr("Terminar sesión", "Finish session")}
          </Button>
        ) : (
          <p className="py-2 text-center text-sm text-ink-2">{tr("Sesión terminada. Podés corregir cualquier serie.", "Session finished. You can still fix any set.")}</p>
        )}
      </div>

      {restTimer && <RestBar rest={restTimer} onClose={() => setRestTimer(null)} />}

      <SummarySheet
        summary={summary}
        onClose={() => {
          setSummary(null);
          navigate("/entreno");
        }}
      />

      <Sheet
        open={confirmDiscard}
        onClose={() => setConfirmDiscard(false)}
        title={tr("¿Descartar la sesión?", "Discard this session?")}
        footer={
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => setConfirmDiscard(false)}>
              {tr("Cancelar", "Cancel")}
            </Button>
            <Button
              variant="danger"
              loading={discard.isPending}
              onClick={async () => {
                await discard.mutateAsync(session.id);
                setConfirmDiscard(false);
                navigate("/entreno");
              }}
            >
              {tr("Descartar", "Discard")}
            </Button>
          </div>
        }
      >
        <p className="text-ink-2">
          {session.kind === "main"
            ? tr("Se borran las series cargadas y la sesión vuelve a quedar pendiente.", "The logged sets are deleted and the session goes back to pending.")
            : tr("Se borra la sesión con sus series.", "The session and its sets are deleted.")}
        </p>
      </Sheet>
    </>
  );
}

/** Biseries juntas: cada grupo es [ejercicio] o [A1, A2]. */
function groupExercises(day: PlanDay | undefined): PlanExercise[][] {
  if (!day) return [];
  const out: PlanExercise[][] = [];
  for (const e of day.exercises) {
    const last = out[out.length - 1];
    if (e.supersetGroup && last && last[0].supersetGroup === e.supersetGroup) last.push(e);
    else out.push([e]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Tarjeta de ejercicio
// ---------------------------------------------------------------------------

function ExerciseCard({
  exercises,
  labels,
  state,
  session,
  week,
  onRest,
}: {
  exercises: PlanExercise[];
  labels: Record<string, string>;
  state: TrainingState;
  session: TrainingSessionDTO;
  week: number;
  onRest: (r: [number, number] | null) => void;
}) {
  const superset = exercises.length > 1;
  return (
    <Card className="overflow-hidden">
      {superset && (
        <p className="border-b border-line bg-raised/60 px-4 py-2 text-xs font-bold tracking-wide text-ink-2 uppercase">
          {tr("Biserie · alternalas sin descanso", "Superset · alternate with no rest")}
        </p>
      )}
      <div className="divide-y divide-line">
        {exercises.map((e, i) => (
          <ExerciseBlock
            key={e.key}
            exercise={e}
            label={labels[e.key]}
            state={state}
            session={session}
            week={week}
            // En biseries el descanso va después del último de la pareja.
            onRest={() => (!superset || i === exercises.length - 1 ? onRest(e.restSec) : undefined)}
          />
        ))}
      </div>
    </Card>
  );
}

function ExerciseBlock({
  exercise,
  label,
  state,
  session,
  week,
  onRest,
}: {
  exercise: PlanExercise;
  label?: string;
  state: TrainingState;
  session: TrainingSessionDTO;
  week: number;
  onRest: () => void;
}) {
  const exerciseId = state.exerciseIds[exercise.key];
  const group = (exerciseId && state.groups[exerciseId]) || exercise.muscleGroup;
  const override = state.overrides.find((o) => o.exerciseId === exerciseId) ?? null;
  const target = exercise.targets[week - 1];
  const planned = plannedSets(exercise, week, override);
  const logged = session.sets.filter((s) => s.planExerciseKey === exercise.key);
  const extra = logged.filter((s) => !planned.some((p) => p.setIndex === s.setIndex && p.role === s.role));
  const [extraRows, setExtraRows] = useState(0);
  const last = exerciseId ? state.lastByExercise[exerciseId] : undefined;
  const nextIndex = Math.max(-1, ...planned.map((p) => p.setIndex), ...logged.map((s) => s.setIndex)) + 1;
  const firstOpen = planned.find((p) => !logged.some((s) => s.setIndex === p.setIndex && s.role === p.role));

  return (
    <div className="space-y-2.5 p-4">
      <div className="flex items-start gap-2">
        {label && <span className="mt-0.5 rounded-lg bg-primary px-1.5 py-0.5 text-xs font-bold text-on-primary">{label}</span>}
        <div className="min-w-0 flex-1">
          <h3 className="leading-snug font-bold">{exercise.name}</h3>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {!exercise.isCardio && <GroupChip group={group} />}
            {exercise.restSec && (
              <span className="inline-flex min-h-7 items-center gap-1 rounded-full bg-raised px-2.5 text-xs font-semibold text-ink-2">
                <Timer size={13} /> {rest(exercise.restSec)}
              </span>
            )}
            {exercise.optional && <span className="inline-flex min-h-7 items-center rounded-full bg-accent-soft px-2.5 text-xs font-bold text-accent-text">{tr("Opcional", "Optional")}</span>}
            {target?.rirMax != null && <span className="text-xs font-semibold text-ink-2">RIR {range(target.rirMax, target.rirMin)}</span>}
            {target?.intensityLabel && <span className="text-xs font-semibold text-ink-2">{target.intensityLabel}</span>}
          </div>
        </div>
      </div>
      {(exercise.note || target?.repsNote || override) && (
        <p className="text-sm text-ink-2">
          {[exercise.note, target?.repsNote, override ? tr(`Peso sugerido: ${override.weightsKg.map(kg1).join("-")} kg`, `Suggested: ${override.weightsKg.map(kg1).join("-")} kg`) : null]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}

      {exercise.isCardio ? (
        <CardioRow exercise={exercise} session={session} week={week} logged={logged[0]} />
      ) : (
        <ul className="space-y-1.5">
          {planned.map((p) => (
            <SetRow
              key={`${p.role}-${p.setIndex}`}
              planned={p}
              rirMax={target?.rirMax ?? null}
              logged={logged.find((s) => s.setIndex === p.setIndex && s.role === p.role)}
              session={session}
              exercise={exercise}
              isNext={firstOpen === p}
              onDone={onRest}
            />
          ))}
          {extra.map((s) => (
            <SetRow
              key={s.id}
              planned={{ setIndex: s.setIndex, role: s.role, weightKg: s.weightKg, repsMin: null, repsMax: null }}
              rirMax={null}
              logged={s}
              session={session}
              exercise={exercise}
              onDone={onRest}
            />
          ))}
          {Array.from({ length: extraRows }, (_, k) => (
            <SetRow
              key={`new-${k}`}
              planned={{ setIndex: nextIndex + k, role: "normal", weightKg: planned[planned.length - 1]?.weightKg ?? null, repsMin: null, repsMax: null }}
              rirMax={null}
              session={session}
              exercise={exercise}
              onDone={() => {
                setExtraRows((n) => Math.max(0, n - 1));
                onRest();
              }}
            />
          ))}
        </ul>
      )}

      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 text-xs text-ink-2">
          {last
            ? `${tr("Última vez", "Last time")} · ${fmtShortDate(last.date)}: ${last.sets
                .filter((s) => s.role !== "drop")
                .map((s) => `${kg1(s.weightKg)}×${s.reps}`)
                .join(" · ")}`
            : tr("Primera vez con este ejercicio", "First time with this exercise")}
        </p>
        {!exercise.isCardio && (
          <button type="button" onClick={() => setExtraRows((n) => n + 1)} className="press inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full px-2 text-sm font-semibold text-accent-text">
            <Plus size={16} /> {tr("Serie", "Set")}
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Fila de serie
// ---------------------------------------------------------------------------

const inputCls =
  "h-11 w-full rounded-xl border border-line bg-raised px-2 text-center text-base font-semibold tabular-nums outline-none focus:border-accent-text focus:bg-surface";

function SetRow({
  planned,
  rirMax,
  logged,
  session,
  exercise,
  isNext,
  onDone,
}: {
  planned: PlannedSet;
  rirMax: number | null;
  logged?: SetLogDTO;
  session: TrainingSessionDTO;
  exercise: PlanExercise | null;
  exerciseId?: string;
  isNext?: boolean;
  onDone: () => void;
}) {
  const toast = useToast();
  const save = useSaveSet();
  const remove = useDeleteSet();
  const [editing, setEditing] = useState(!logged);
  const [weight, setWeight] = useState(logged ? kg1(logged.weightKg) : planned.weightKg != null ? kg1(planned.weightKg) : "");
  const [reps, setReps] = useState(logged ? String(logged.reps) : "");
  const [rir, setRir] = useState(logged?.rir != null ? String(logged.rir) : "");
  const id = useRef(logged?.id ?? crypto.randomUUID());

  useEffect(() => {
    if (logged) setEditing(false);
  }, [logged]);

  const role = roleLabel(planned.role);
  const target = [planned.repsMin != null ? `${range(planned.repsMin, planned.repsMax)} reps` : null, planned.role === "drop" ? tr("−20 a −30 %", "−20 to −30%") : null]
    .filter(Boolean)
    .join(" · ");

  function submit() {
    const w = parseDecimal(weight) ?? 0;
    const r = Number.parseInt(reps, 10);
    if (!Number.isFinite(r) || r < 0) {
      toast({ message: tr("Cargá las reps", "Enter the reps"), tone: "error" });
      return;
    }
    const rr = rir.trim() === "" ? null : Math.min(5, Math.max(0, Number.parseInt(rir, 10) || 0));
    haptic("success");
    save.mutate(
      {
        id: id.current,
        sessionId: session.id,
        planExerciseKey: exercise?.key ?? null,
        setIndex: planned.setIndex,
        role: planned.role,
        weightKg: w,
        reps: r,
        rir: rr,
      },
      { onError: (err) => toast({ message: errorMessage(err), tone: "error" }) },
    );
    setEditing(false);
    if (!logged) onDone();
  }

  const header = (
    <span className="flex flex-wrap items-baseline gap-x-1.5 text-sm">
      <span className="font-bold">{planned.role === "drop" ? "+ DROP SET" : tr(`Serie ${planned.setIndex + 1}`, `Set ${planned.setIndex + 1}`)}</span>
      {role && planned.role !== "drop" && <span className="text-[11px] font-bold tracking-wide text-accent-text">{role}</span>}
      {target && <span className="text-xs text-ink-2">{target}</span>}
    </span>
  );

  if (logged && !editing) {
    const c = planned.repsMin != null ? setCompliance(logged, planned, { rirMax }) : "ok";
    return (
      <li>
        <button type="button" onClick={() => setEditing(true)} className={`press flex min-h-12 w-full items-center gap-2 rounded-2xl px-3 text-left ${COMPLIANCE_BG[c]}`}>
          <span className="min-w-0 flex-1">{header}</span>
          <span className="font-bold tabular-nums">
            {kg1(logged.weightKg)} kg × {logged.reps}
            {logged.rir != null && <span className="ml-1 text-xs font-semibold opacity-75">RIR {logged.rir}</span>}
          </span>
          <Check size={18} strokeWidth={3} />
        </button>
      </li>
    );
  }

  return (
    <li className={`rounded-2xl border p-2.5 ${isNext ? "border-accent-text/40 bg-accent-soft/40" : "border-line"}`}>
      <div className="mb-2 flex items-center justify-between px-0.5">
        {header}
        {logged && (
          <button
            type="button"
            aria-label={tr("Borrar serie", "Delete set")}
            onClick={() => remove.mutate(logged.id)}
            className="press grid size-8 place-items-center rounded-full text-ink-2"
          >
            <X size={16} />
          </button>
        )}
      </div>
      <div className="grid grid-cols-[1fr_0.8fr_0.7fr_auto] items-end gap-1.5">
        <label className="block">
          <span className="mb-0.5 block text-[11px] font-semibold text-ink-2">kg</span>
          <input className={inputCls} inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} aria-label={tr("Peso", "Weight")} />
        </label>
        <label className="block">
          <span className="mb-0.5 block text-[11px] font-semibold text-ink-2">reps</span>
          <input
            className={inputCls}
            inputMode="numeric"
            value={reps}
            placeholder={range(planned.repsMin, planned.repsMax) || "–"}
            onChange={(e) => setReps(e.target.value.replace(/\D/g, ""))}
            onKeyDown={(e) => e.key === "Enter" && submit()}
            aria-label="Reps"
            data-next-set={isNext ? "" : undefined}
          />
        </label>
        <label className="block">
          <span className="mb-0.5 block text-[11px] font-semibold text-ink-2">RIR</span>
          <input
            className={inputCls}
            inputMode="numeric"
            value={rir}
            placeholder="–"
            onChange={(e) => setRir(e.target.value.replace(/\D/g, "").slice(0, 1))}
            onKeyDown={(e) => e.key === "Enter" && submit()}
            aria-label={tr("RIR (opcional, 0 a 5)", "RIR (optional, 0 to 5)")}
          />
        </label>
        <button
          type="button"
          onClick={submit}
          aria-label={tr("Marcar serie hecha", "Mark set done")}
          className="press-deep grid size-11 place-items-center rounded-full bg-primary text-on-primary"
        >
          <Check size={22} strokeWidth={3} />
        </button>
      </div>
    </li>
  );
}

function CardioRow({ exercise, session, week, logged }: { exercise: PlanExercise; session: TrainingSessionDTO; week: number; logged?: SetLogDTO }) {
  const save = useSaveSet();
  const remove = useDeleteSet();
  const target = exercise.targets[week - 1];
  const [minutes, setMinutes] = useState(logged ? String(logged.reps) : String(target?.durationMin?.[0] ?? ""));
  if (logged)
    return (
      <button type="button" onClick={() => remove.mutate(logged.id)} className={`press flex min-h-12 w-full items-center justify-between rounded-2xl px-3 ${COMPLIANCE_BG.ok}`}>
        <span className="font-bold">{tr(`${logged.reps} min hechos`, `${logged.reps} min done`)}</span>
        <Check size={18} strokeWidth={3} />
      </button>
    );
  return (
    <div className="flex items-end gap-2">
      <label className="block flex-1">
        <span className="mb-0.5 block text-[11px] font-semibold text-ink-2">
          {tr("Minutos", "Minutes")} {target?.durationMin ? `(${range(target.durationMin[0], target.durationMin[1])})` : ""}
        </span>
        <input className={inputCls} inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ""))} />
      </label>
      <button
        type="button"
        aria-label={tr("Marcar hecho", "Mark done")}
        onClick={() => {
          haptic("success");
          save.mutate({ id: crypto.randomUUID(), sessionId: session.id, planExerciseKey: exercise.key, setIndex: 0, role: "normal", weightKg: 0, reps: Number(minutes) || 0, rir: null });
        }}
        className="press-deep grid size-11 place-items-center rounded-full bg-primary text-on-primary"
      >
        <Check size={22} strokeWidth={3} />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sesión libre
// ---------------------------------------------------------------------------

function FreeSession({ state, session, onRest }: { state: TrainingState; session: TrainingSessionDTO; onRest: () => void }) {
  const exercises = useExercises();
  const [added, setAdded] = useState<{ id?: string; name: string }[]>([]);
  const [picking, setPicking] = useState(false);
  const names = new Map((exercises.data ?? []).map((e) => [e.id, e.name]));
  const loggedIds = [...new Set(session.sets.map((s) => s.exerciseId))];
  const items = [
    ...loggedIds.map((id) => ({ id, name: names.get(id) ?? "…" })),
    ...added.filter((a) => !a.id || !loggedIds.includes(a.id)),
  ];

  return (
    <>
      {items.length === 0 && (
        <Card className="p-4 text-ink-2">
          {tr("Registro rápido fuera del plan: no cuenta para la semana, pero suma a fuerza y volumen.", "Quick log outside the plan: it doesn't count for the week, but it adds to strength and volume.")}
        </Card>
      )}
      {items.map((it) => (
        <FreeExercise key={it.id ?? it.name} item={it} state={state} session={session} onRest={onRest} />
      ))}
      <Button variant="secondary" className="w-full" onClick={() => setPicking(true)}>
        <Plus size={18} /> {tr("Agregar ejercicio", "Add exercise")}
      </Button>
      <ExercisePicker
        open={picking}
        exercises={exercises.data ?? []}
        onClose={() => setPicking(false)}
        onPick={(e) => {
          setAdded((list) => [...list, e]);
          setPicking(false);
        }}
      />
    </>
  );
}

function FreeExercise({ item, state, session, onRest }: { item: { id?: string; name: string }; state: TrainingState; session: TrainingSessionDTO; onRest: () => void }) {
  const sets = session.sets.filter((s) => (item.id ? s.exerciseId === item.id : false));
  const [rows, setRows] = useState(sets.length ? 0 : 1);
  const last = item.id ? state.lastByExercise[item.id] : undefined;
  const group = item.id ? state.groups[item.id] : null;
  const base = Math.max(-1, ...sets.map((s) => s.setIndex)) + 1;
  const lastWeight = sets[sets.length - 1]?.weightKg ?? last?.sets[0]?.weightKg ?? null;
  return (
    <Card className="space-y-2.5 p-4">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 font-bold">{item.name}</h3>
        {group && <GroupChip group={group} />}
      </div>
      <ul className="space-y-1.5">
        {sets.map((s) => (
          <FreeSetRow key={s.id} item={item} session={session} setIndex={s.setIndex} logged={s} weightKg={s.weightKg} onDone={onRest} />
        ))}
        {Array.from({ length: rows }, (_, k) => (
          <FreeSetRow
            key={`n${base + k}`}
            item={item}
            session={session}
            setIndex={base + k}
            weightKg={lastWeight}
            onDone={() => {
              setRows((n) => Math.max(0, n - 1));
              onRest();
            }}
          />
        ))}
      </ul>
      <div className="flex items-center justify-between">
        <p className="text-xs text-ink-2">{last ? `${tr("Última vez", "Last time")} · ${fmtShortDate(last.date)}: ${last.sets.map((s) => `${kg1(s.weightKg)}×${s.reps}`).join(" · ")}` : ""}</p>
        <button type="button" onClick={() => setRows((n) => n + 1)} className="press inline-flex min-h-9 items-center gap-1 rounded-full px-2 text-sm font-semibold text-accent-text">
          <Plus size={16} /> {tr("Serie", "Set")}
        </button>
      </div>
    </Card>
  );
}

function FreeSetRow({
  item,
  session,
  setIndex,
  logged,
  weightKg,
  onDone,
}: {
  item: { id?: string; name: string };
  session: TrainingSessionDTO;
  setIndex: number;
  logged?: SetLogDTO;
  weightKg: number | null;
  onDone: () => void;
}) {
  const save = useSaveSet();
  const remove = useDeleteSet();
  const toast = useToast();
  const [weight, setWeight] = useState(weightKg != null ? kg1(weightKg) : "");
  const [reps, setReps] = useState(logged ? String(logged.reps) : "");
  const id = useRef(logged?.id ?? crypto.randomUUID());
  if (logged)
    return (
      <li className={`flex min-h-12 items-center gap-2 rounded-2xl px-3 ${COMPLIANCE_BG.ok}`}>
        <span className="flex-1 text-sm font-bold">{tr(`Serie ${setIndex + 1}`, `Set ${setIndex + 1}`)}</span>
        <span className="font-bold tabular-nums">
          {kg1(logged.weightKg)} kg × {logged.reps}
        </span>
        <button type="button" aria-label={tr("Borrar serie", "Delete set")} onClick={() => remove.mutate(logged.id)} className="press grid size-8 place-items-center rounded-full">
          <X size={16} />
        </button>
      </li>
    );
  return (
    <li className="grid grid-cols-[1fr_1fr_auto] items-end gap-1.5 rounded-2xl border border-line p-2.5">
      <label className="block">
        <span className="mb-0.5 block text-[11px] font-semibold text-ink-2">kg</span>
        <input className={inputCls} inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} />
      </label>
      <label className="block">
        <span className="mb-0.5 block text-[11px] font-semibold text-ink-2">reps</span>
        <input className={inputCls} inputMode="numeric" value={reps} onChange={(e) => setReps(e.target.value.replace(/\D/g, ""))} />
      </label>
      <button
        type="button"
        aria-label={tr("Marcar serie hecha", "Mark set done")}
        onClick={() => {
          const r = Number.parseInt(reps, 10);
          if (!Number.isFinite(r)) return toast({ message: tr("Cargá las reps", "Enter the reps"), tone: "error" });
          haptic("success");
          save.mutate(
            { id: id.current, sessionId: session.id, planExerciseKey: null, exerciseId: item.id, exerciseName: item.id ? undefined : item.name, setIndex, role: "normal", weightKg: parseDecimal(weight) ?? 0, reps: r, rir: null },
            { onError: (err) => toast({ message: errorMessage(err), tone: "error" }) },
          );
          onDone();
        }}
        className="press-deep grid size-11 place-items-center rounded-full bg-primary text-on-primary"
      >
        <Check size={22} strokeWidth={3} />
      </button>
    </li>
  );
}

function ExercisePicker({ open, exercises, onClose, onPick }: { open: boolean; exercises: ExerciseDTO[]; onClose: () => void; onPick: (e: { id?: string; name: string }) => void }) {
  const [q, setQ] = useState("");
  const n = normalizeText(q);
  const list = exercises.filter((e) => !n || normalizeText(e.name).includes(n)).slice(0, 40);
  const exact = exercises.some((e) => normalizeText(e.name) === n);
  return (
    <Sheet open={open} onClose={onClose} title={tr("Agregar ejercicio", "Add exercise")} full>
      <SearchField value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Buscar o escribir uno nuevo", "Search or type a new one")} data-autofocus />
      <ul className="mt-3 divide-y divide-line">
        {q.trim() && !exact && (
          <li>
            <button type="button" onClick={() => onPick({ name: q.trim() })} className="press flex min-h-13 w-full items-center gap-2 text-left font-semibold text-accent-text">
              <Plus size={18} /> {tr(`Crear "${q.trim()}"`, `Create "${q.trim()}"`)}
            </button>
          </li>
        )}
        {list.map((e) => (
          <li key={e.id}>
            <button type="button" onClick={() => onPick({ id: e.id, name: e.name })} className="press flex min-h-13 w-full items-center gap-2 text-left">
              <span className="size-2 rounded-full" style={{ background: groupColor(e.muscleGroup) }} aria-hidden />
              <span className="flex-1 font-semibold">{e.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// Descanso y resumen
// ---------------------------------------------------------------------------

function RestBar({ rest: r, onClose }: { rest: RestState; onClose: () => void }) {
  const toast = useToast();
  const [now, setNow] = useState(Date.now());
  const warned = useRef({ min: false, max: false });
  useEffect(() => {
    warned.current = { min: false, max: false };
  }, [r.startedAt]);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, []);
  const elapsed = (now - r.startedAt) / 1000;
  useEffect(() => {
    if (elapsed >= r.min && !warned.current.min) {
      warned.current.min = true;
      haptic("success");
      toast({ message: tr("Descanso mínimo cumplido", "Minimum rest done") });
    }
    if (elapsed >= r.max && !warned.current.max) {
      warned.current.max = true;
      haptic("success");
    }
  }, [elapsed, r.min, r.max, toast]);
  const pct = Math.min(100, (elapsed / r.max) * 100);
  const ready = elapsed >= r.min;
  return (
    <div className="fixed inset-x-0 z-30 mx-auto max-w-lg px-3" style={{ bottom: "calc(var(--dock-gap) + var(--dock-h) + 0.75rem)" }} role="timer" aria-live="off">
      <div className="glass relative flex items-center gap-3 overflow-hidden rounded-2xl px-4 py-2.5 shadow-float">
        <span aria-hidden className={`absolute inset-y-0 left-0 transition-[width] duration-300 ${ready ? "bg-good/20" : "bg-accent-soft"}`} style={{ width: `${pct}%` }} />
        <Timer size={20} className="relative" />
        <div className="relative flex-1">
          <p className="font-display text-xl font-extrabold tabular-nums">{clock(elapsed)}</p>
          <p className="text-xs text-ink-2">
            {tr("Descanso", "Rest")} {clock(r.min)}–{clock(r.max)} {ready ? `· ${tr("listo", "ready")}` : ""}
          </p>
        </div>
        <IconButton label={tr("Cerrar temporizador", "Close timer")} onClick={onClose} className="relative">
          <X size={20} />
        </IconButton>
      </div>
    </div>
  );
}

function SummarySheet({ summary, onClose }: { summary: SessionSummary | null; onClose: () => void }) {
  const volume = Object.entries(summary?.volumeByGroup ?? {}).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...volume.map(([, n]) => n));
  return (
    <Sheet open={summary != null} onClose={onClose} title={tr("Sesión terminada", "Session finished")} footer={<Button className="w-full" onClick={onClose}>{tr("Listo", "Done")}</Button>}>
      {summary && (
        <div className="space-y-5">
          <div className="flex items-baseline gap-2">
            <span className="font-display text-4xl font-extrabold tabular-nums">{summary.setsDone}</span>
            <span className="text-ink-2">{summary.setsPlanned ? tr(`de ${summary.setsPlanned} series planificadas`, `of ${summary.setsPlanned} planned sets`) : tr("series", "sets")}</span>
          </div>
          {summary.suggestions.length > 0 && (
            <SummaryBlock title={tr("Sugerencias", "Suggestions")}>
              <ul className="space-y-2">
                {summary.suggestions.map((s, i) => (
                  <li key={i} className={`rounded-2xl p-3 text-sm font-semibold ${s.kind === "increase" ? "bg-accent-soft text-ink" : "bg-warning/15"}`}>
                    {s.message}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-ink-2">{tr("El peso nuevo se precarga la próxima vez. El Excel no se toca.", "The new weight is prefilled next time. The spreadsheet isn't touched.")}</p>
            </SummaryBlock>
          )}
          {volume.length > 0 && (
            <SummaryBlock title={tr("Volumen por grupo", "Volume by muscle group")}>
              <ul className="space-y-1.5">
                {volume.map(([g, n]) => (
                  <li key={g} className="flex items-center gap-2 text-sm">
                    <span className="w-32 shrink-0 truncate font-semibold">{g}</span>
                    <span className="h-3 flex-1 overflow-hidden rounded-full bg-raised">
                      <span className="block h-full rounded-full" style={{ width: `${(n / max) * 100}%`, background: groupColor(g) }} />
                    </span>
                    <span className="w-6 text-right font-bold tabular-nums">{n}</span>
                  </li>
                ))}
              </ul>
            </SummaryBlock>
          )}
        </div>
      )}
    </Sheet>
  );
}

function SummaryBlock({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-[11px] font-bold tracking-[0.14em] text-ink-2 uppercase">{title}</h3>
      {children}
    </section>
  );
}

