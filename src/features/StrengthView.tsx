// Fuerza: la mejor serie de cada ejercicio por día, su 1RM estimado y cómo viene
// contra hace cuatro semanas. No es un registro de entrenamientos: una serie por día.

import { Dumbbell, Plus, Settings2, Star, Trash } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import type { ExerciseDTO, LiftDTO } from "../../shared/api";
import { type ISODate, isISODate } from "../../shared/dates";
import { e1rm, exerciseStrength } from "../../shared/progress";
import { LineChart } from "../charts/LineChart";
import { ScreenHeader, ScreenTitle } from "../components/ScreenHeader";
import { Sheet } from "../components/Sheet";
import { useToast } from "../components/Toast";
import { Button, Card, Chip, EmptyState, Field, IconButton, Skeleton } from "../components/ui";
import { errorMessage } from "../lib/api";
import { fmtKg, fmtKgDelta, fmtRelativeDay, fmtShortDate, parseDecimal, toInputValue } from "../lib/format";
import { tr } from "../lib/i18n";
import { usePrimaryAction } from "../lib/primaryAction";
import {
  useCreateExercise,
  useDeleteExercise,
  useDeleteLift,
  useExercises,
  useLifts,
  useSaveLift,
  useUpdateExercise,
} from "../lib/queries";
import { useToday } from "../lib/session";

/** 65 → "65", 62.5 → "62,5" (o "62.5" en inglés). */
const kg1 = (n: number) => (Number.isInteger(n) ? String(n) : fmtKg(n));

export function StrengthView({ tabs }: { tabs: ReactNode }) {
  const today = useToday();
  const exercises = useExercises();
  const lifts = useLifts();
  const [logging, setLogging] = useState<{ exerciseId?: string } | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [managing, setManaging] = useState(false);

  usePrimaryAction(() => setLogging({}));

  const list = exercises.data ?? [];
  const allLifts = lifts.data ?? [];
  const byExercise = useMemo(() => {
    const map = new Map<string, LiftDTO[]>();
    for (const l of allLifts) map.set(l.exerciseId, [...(map.get(l.exerciseId) ?? []), l]);
    return map;
  }, [allLifts]);

  const key = list.filter((e) => e.isKey);
  const others = list.filter((e) => !e.isKey && byExercise.has(e.id));
  const loading = exercises.isPending || lifts.isPending;

  return (
    <>
      <ScreenHeader
        eyebrow={tr("Progreso", "Progress")}
        title={<ScreenTitle>{tr("Fuerza", "Strength")}</ScreenTitle>}
        actions={
          <button
            type="button"
            onClick={() => setLogging({})}
            className="press inline-flex min-h-11 items-center gap-1.5 rounded-full bg-accent-soft px-4 text-sm font-bold text-accent-text"
          >
            <Plus size={18} strokeWidth={2.6} /> {tr("Registrar", "Log")}
          </button>
        }
      />
      <div className="px-4">
        <div className="mb-3">{tabs}</div>
        {loading ? (
          <Skeleton heights={[88, 88, 88]} />
        ) : (
          <div className="stagger space-y-3">
            {allLifts.length === 0 && (
              <Card className="fade-in">
                <EmptyState icon={<Dumbbell size={30} />} title={tr("Todavía no hay series", "No sets yet")}>
                  {tr(
                    "Cargá la mejor serie de cada ejercicio clave. Con el 1RM estimado ves si la fuerza se mantiene mientras bajás de peso.",
                    "Log the best set of each key lift. With the estimated 1RM you can tell whether strength holds while you lose weight.",
                  )}
                  <div className="mt-5">
                    <Button onClick={() => setLogging({})}>{tr("Registrar una serie", "Log a set")}</Button>
                  </div>
                </EmptyState>
              </Card>
            )}

            {key.length > 0 && (
              <Section title={tr("Ejercicios clave", "Key lifts")}>
                {key.map((e) => (
                  <ExerciseRow key={e.id} exercise={e} lifts={byExercise.get(e.id) ?? []} today={today} onOpen={() => setDetail(e.id)} onLog={() => setLogging({ exerciseId: e.id })} />
                ))}
              </Section>
            )}
            {others.length > 0 && (
              <Section title={tr("Otros ejercicios", "Other lifts")}>
                {others.map((e) => (
                  <ExerciseRow key={e.id} exercise={e} lifts={byExercise.get(e.id) ?? []} today={today} onOpen={() => setDetail(e.id)} onLog={() => setLogging({ exerciseId: e.id })} />
                ))}
              </Section>
            )}

            <Button variant="secondary" className="w-full" onClick={() => setManaging(true)}>
              <Settings2 size={18} /> {tr("Editar ejercicios", "Edit exercises")}
            </Button>
          </div>
        )}
      </div>

      <LiftSheet open={logging != null} onClose={() => setLogging(null)} today={today} exercises={list} lifts={allLifts} initialExerciseId={logging?.exerciseId} />
      <ExerciseSheet exercise={list.find((e) => e.id === detail) ?? null} lifts={detail ? (byExercise.get(detail) ?? []) : []} today={today} onClose={() => setDetail(null)} onLog={(id) => setLogging({ exerciseId: id })} />
      <ManageSheet open={managing} onClose={() => setManaging(false)} exercises={list} />
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 px-1.5 text-[11px] font-bold tracking-[0.14em] text-ink-2 uppercase">{title}</h2>
      <Card className="overflow-hidden">
        <ul className="divide-y divide-line">{children}</ul>
      </Card>
    </section>
  );
}

function ExerciseRow({
  exercise,
  lifts,
  today,
  onOpen,
  onLog,
}: {
  exercise: ExerciseDTO;
  lifts: LiftDTO[];
  today: ISODate;
  onOpen: () => void;
  onLog: () => void;
}) {
  const s = exerciseStrength(lifts);
  return (
    <li className="flex items-center">
      <button type="button" onClick={onOpen} className="flex min-h-[4.5rem] min-w-0 flex-1 items-center gap-3 py-3 pr-2 pl-4 text-left active:bg-raised/60">
        <span className="min-w-0 flex-1">
          <span className="block leading-snug font-semibold">{exercise.name}</span>
          {s ? (
            <span className="block truncate text-sm text-ink-2 tabular">
              {kg1(s.latest.weightKg)} kg × {s.latest.reps}
              {s.latest.rir != null ? ` · RIR ${s.latest.rir}` : ""} · {fmtRelativeDay(s.latest.date, today).toLowerCase()}
            </span>
          ) : (
            <span className="block text-sm text-ink-2">{tr("Sin series todavía", "No sets yet")}</span>
          )}
        </span>
        {s && (
          <span className="shrink-0 text-right tabular">
            <span className="block font-display text-xl leading-tight font-extrabold">
              {kg1(s.e1rmKg)} <span className="text-sm font-semibold text-ink-2">kg</span>
            </span>
            <span className="block text-xs text-ink-2">
              {s.changeKg != null ? (
                <>
                  <span className={s.changeKg < 0 ? "font-semibold text-critical" : "font-semibold text-accent-text"}>{fmtKgDelta(s.changeKg)}</span> {tr("vs 4 sem", "vs 4 wk")}
                </>
              ) : (
                "1RM est."
              )}
            </span>
          </span>
        )}
      </button>
      <button
        type="button"
        onClick={onLog}
        aria-label={tr(`Registrar serie de ${exercise.name}`, `Log a set of ${exercise.name}`)}
        className="press mr-3 grid size-10 shrink-0 place-items-center rounded-full bg-accent-soft text-accent-text"
      >
        <Plus size={20} strokeWidth={2.6} />
      </button>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Cargar una serie
// ---------------------------------------------------------------------------

function LiftSheet({
  open,
  onClose,
  today,
  exercises,
  lifts,
  initialExerciseId,
}: {
  open: boolean;
  onClose: () => void;
  today: ISODate;
  exercises: ExerciseDTO[];
  lifts: LiftDTO[];
  initialExerciseId?: string;
}) {
  return (
    <Sheet open={open} onClose={onClose} title={tr("Registrar serie", "Log a set")}>
      {open && <LiftForm today={today} exercises={exercises} lifts={lifts} initialExerciseId={initialExerciseId} onDone={onClose} />}
    </Sheet>
  );
}

function LiftForm({
  today,
  exercises,
  lifts,
  initialExerciseId,
  onDone,
}: {
  today: ISODate;
  exercises: ExerciseDTO[];
  lifts: LiftDTO[];
  initialExerciseId?: string;
  onDone: () => void;
}) {
  const toast = useToast();
  const save = useSaveLift();
  const [exerciseId, setExerciseId] = useState(initialExerciseId ?? exercises.find((e) => e.isKey)?.id ?? exercises[0]?.id ?? "");
  const [date, setDate] = useState(today);
  const lastOf = (id: string) => [...lifts].filter((l) => l.exerciseId === id).sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
  const last = lastOf(exerciseId);
  const [weightText, setWeightText] = useState(toInputValue(last?.weightKg));
  const [repsText, setRepsText] = useState(last ? String(last.reps) : "");
  const [rir, setRir] = useState<number | null>(null);
  const [note, setNote] = useState("");

  // Al cambiar de ejercicio se precarga su última serie.
  useEffect(() => {
    const l = lastOf(exerciseId);
    setWeightText(toInputValue(l?.weightKg));
    setRepsText(l ? String(l.reps) : "");
    setRir(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exerciseId]);

  const weightKg = parseDecimal(weightText);
  const reps = /^\d+$/.test(repsText.trim()) ? Number(repsText.trim()) : null;
  const valid = exerciseId !== "" && weightKg != null && weightKg >= 0 && weightKg <= 700 && reps != null && reps >= 1 && reps <= 100;
  const estimate = valid ? e1rm(weightKg, reps) : null;
  const sameDay = lifts.find((l) => l.exerciseId === exerciseId && l.date === date) ?? null;

  const ordered = [...exercises].sort((a, b) => Number(b.isKey) - Number(a.isKey) || a.sortOrder - b.sortOrder);

  return (
    <form
      className="space-y-4 pt-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        save.mutate(
          { date, exerciseId, weightKg, reps, rir, note: note.trim() || null },
          {
            onSuccess: (saved) => {
              toast({ message: tr(`1RM estimado: ${kg1(saved.e1rmKg)} kg`, `Estimated 1RM: ${kg1(saved.e1rmKg)} kg`) });
              onDone();
            },
            onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
          },
        );
      }}
    >
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4" role="radiogroup" aria-label={tr("Ejercicio", "Exercise")}>
        {ordered.map((e) => (
          <Chip key={e.id} active={exerciseId === e.id} onClick={() => setExerciseId(e.id)}>
            {e.name}
          </Chip>
        ))}
      </div>
      <Field label={tr("Fecha", "Date")} type="date" value={date} max={today} onChange={(e) => isISODate(e.target.value) && setDate(e.target.value)} hint={fmtRelativeDay(date, today)} />
      <div className="grid grid-cols-2 gap-3">
        <Field
          label={tr("Peso total", "Total weight")}
          inputMode="decimal"
          data-autofocus
          large
          suffix="kg"
          placeholder="50"
          value={weightText}
          onChange={(e) => setWeightText(e.target.value)}
          hint={tr("Barra incluida", "Bar included")}
        />
        <Field label={tr("Repeticiones", "Reps")} inputMode="numeric" large placeholder="10" value={repsText} onChange={(e) => setRepsText(e.target.value.replace(/\D/g, "").slice(0, 3))} />
      </div>
      <div>
        <p className="mb-2 text-[13px] font-semibold text-ink-2">{tr("RIR (repeticiones que te quedaban, opcional)", "RIR (reps left in the tank, optional)")}</p>
        <div className="flex gap-2">
          {[0, 1, 2, 3, 4, 5].map((n) => (
            <Chip key={n} active={rir === n} onClick={() => setRir(rir === n ? null : n)} className="min-w-11 flex-1 justify-center px-0">
              {n}
            </Chip>
          ))}
        </div>
      </div>
      <Field label={tr("Nota (opcional)", "Note (optional)")} value={note} maxLength={120} onChange={(e) => setNote(e.target.value)} />
      <div className="rounded-2xl bg-raised/70 px-4 py-3 text-sm">
        <p className="flex items-baseline justify-between">
          <span className="text-ink-2">{tr("1RM estimado", "Estimated 1RM")}</span>
          <span className="font-display text-xl font-extrabold tabular">{estimate != null ? `${kg1(estimate)} kg` : "–"}</span>
        </p>
        {sameDay && (
          <p className="mt-1 text-xs text-ink-2">
            {tr(
              `Ya hay una serie ese día (${kg1(sameDay.weightKg)} × ${sameDay.reps}): se reemplaza. Se guarda solo la mejor de cada sesión.`,
              `There's already a set that day (${kg1(sameDay.weightKg)} × ${sameDay.reps}): it gets replaced. Only the best set of each session is kept.`,
            )}
          </p>
        )}
      </div>
      <Button type="submit" className="w-full" disabled={!valid} loading={save.isPending}>
        {tr("Guardar serie", "Save set")}
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Detalle de un ejercicio
// ---------------------------------------------------------------------------

function ExerciseSheet({
  exercise,
  lifts,
  today,
  onClose,
  onLog,
}: {
  exercise: ExerciseDTO | null;
  lifts: LiftDTO[];
  today: ISODate;
  onClose: () => void;
  onLog: (exerciseId: string) => void;
}) {
  const toast = useToast();
  const del = useDeleteLift();
  const save = useSaveLift();
  const sorted = [...lifts].sort((a, b) => a.date.localeCompare(b.date));
  const s = exerciseStrength(lifts);
  const from = sorted[0]?.date ?? today;
  return (
    <Sheet open={exercise != null} onClose={onClose} title={exercise?.name ?? ""}>
      {exercise && (
        <div className="space-y-4 pt-1">
          {s && (
            <div className="grid grid-cols-2 gap-3">
              <Card className="p-3.5">
                <p className="text-[11px] font-bold tracking-[0.14em] text-ink-2 uppercase">{tr("1RM estimado", "Estimated 1RM")}</p>
                <p className="mt-1 font-display text-2xl font-extrabold tabular">{kg1(s.e1rmKg)} kg</p>
              </Card>
              <Card className="p-3.5">
                <p className="text-[11px] font-bold tracking-[0.14em] text-ink-2 uppercase">{tr("Hace 4 semanas", "4 weeks ago")}</p>
                <p className="mt-1 font-display text-2xl font-extrabold tabular">
                  {s.changeKg != null ? `${fmtKgDelta(s.changeKg)} kg` : "–"}
                </p>
              </Card>
            </div>
          )}
          {sorted.length > 0 ? (
            <Card className="p-3.5">
              <LineChart
                points={sorted.map((l) => ({ date: l.date, value: l.e1rmKg, note: `${kg1(l.weightKg)} kg × ${l.reps}` }))}
                from={from < today ? from : today}
                to={today}
                unit="kg"
                format={kg1}
                ariaLabel={tr("Gráfico del 1RM estimado en el tiempo", "Estimated 1RM over time chart")}
              />
            </Card>
          ) : (
            <p className="text-sm text-ink-2">{tr("Todavía no hay series de este ejercicio.", "No sets for this exercise yet.")}</p>
          )}
          {sorted.length > 0 && (
            <ul className="divide-y divide-line overflow-hidden rounded-2xl bg-raised/50">
              {[...sorted].reverse().slice(0, 30).map((l) => (
                <li key={l.id} className="flex items-center gap-3 px-4 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block tabular">
                      <span className="font-semibold">{kg1(l.weightKg)} kg × {l.reps}</span>
                      {l.rir != null && <span className="text-ink-2"> · RIR {l.rir}</span>}
                    </span>
                    <span className="block truncate text-xs text-ink-2">
                      {fmtShortDate(l.date)} · 1RM {kg1(l.e1rmKg)} kg{l.note ? ` · ${l.note}` : ""}
                    </span>
                  </span>
                  <IconButton
                    label={tr("Borrar serie", "Delete set")}
                    onClick={() => {
                      del.mutate(l.id);
                      toast({
                        message: tr("Serie borrada", "Set deleted"),
                        action: {
                          label: tr("Deshacer", "Undo"),
                          onClick: () => save.mutate({ date: l.date, exerciseId: l.exerciseId, weightKg: l.weightKg, reps: l.reps, rir: l.rir, note: l.note }),
                        },
                      });
                    }}
                  >
                    <Trash size={18} />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
          <Button
            className="w-full"
            onClick={() => {
              onClose();
              onLog(exercise.id);
            }}
          >
            <Plus size={18} strokeWidth={2.6} /> {tr("Registrar serie", "Log a set")}
          </Button>
        </div>
      )}
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// Editar el catálogo
// ---------------------------------------------------------------------------

function ManageSheet({ open, onClose, exercises }: { open: boolean; onClose: () => void; exercises: ExerciseDTO[] }) {
  const toast = useToast();
  const create = useCreateExercise();
  const update = useUpdateExercise();
  const remove = useDeleteExercise();
  const [name, setName] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);

  return (
    <Sheet open={open} onClose={onClose} title={tr("Ejercicios", "Exercises")}>
      {open && (
        <div className="space-y-4 pt-1">
          <p className="text-sm text-ink-2">
            {tr("La estrella marca los ejercicios clave: son los que salen arriba y en el resumen del MCP.", "The star marks key lifts: they're listed first and included in the MCP summary.")}
          </p>
          <ul className="divide-y divide-line overflow-hidden rounded-2xl bg-raised/50">
            {exercises.map((e) => (
              <li key={e.id} className="flex items-center gap-1 pr-1 pl-4">
                <input
                  aria-label={tr("Nombre del ejercicio", "Exercise name")}
                  defaultValue={e.name}
                  maxLength={60}
                  onBlur={(ev) => {
                    const next = ev.target.value.trim();
                    if (next && next !== e.name) {
                      update.mutate({ id: e.id, name: next }, { onError: (err) => toast({ message: errorMessage(err), tone: "error" }) });
                    } else ev.target.value = e.name;
                  }}
                  className="min-h-13 min-w-0 flex-1 bg-transparent font-medium outline-none"
                />
                <IconButton
                  label={e.isKey ? tr("Quitar de clave", "Remove from key lifts") : tr("Marcar como clave", "Mark as key lift")}
                  onClick={() => update.mutate({ id: e.id, isKey: !e.isKey })}
                >
                  <Star size={20} className={e.isKey ? "fill-accent-text text-accent-text" : "text-muted"} />
                </IconButton>
                {confirming === e.id ? (
                  <Button
                    variant="secondary"
                    className="min-h-10 px-3 text-sm text-critical"
                    onClick={() => {
                      remove.mutate(e.id);
                      setConfirming(null);
                    }}
                  >
                    {tr("Borrar con sus series", "Delete with its sets")}
                  </Button>
                ) : (
                  <IconButton label={tr("Borrar ejercicio", "Delete exercise")} onClick={() => setConfirming(e.id)}>
                    <Trash size={18} />
                  </IconButton>
                )}
              </li>
            ))}
          </ul>
          <form
            className="flex items-end gap-2"
            onSubmit={(ev) => {
              ev.preventDefault();
              const n = name.trim();
              if (!n) return;
              create.mutate(
                { name: n, isKey: false },
                { onSuccess: () => setName(""), onError: (err) => toast({ message: errorMessage(err), tone: "error" }) },
              );
            }}
          >
            <div className="flex-1">
              <Field label={tr("Nuevo ejercicio", "New exercise")} value={name} maxLength={60} placeholder={tr("Dominadas lastradas", "Weighted pull-ups")} onChange={(e) => setName(e.target.value)} />
            </div>
            <Button type="submit" className="mb-0.5 h-13 px-5" disabled={!name.trim()} loading={create.isPending}>
              {tr("Agregar", "Add")}
            </Button>
          </form>
        </div>
      )}
    </Sheet>
  );
}
