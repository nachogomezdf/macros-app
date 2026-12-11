// Entreno: qué toca hoy, el plan del Excel con lo cumplido y el volumen semanal.
// La sesión en curso vive en /entreno/sesion/:id. La vista se guarda en ?vista=plan | progreso.

import { ArrowDown, ArrowUp, CalendarDays, ChevronRight, Copy, Dumbbell, Play, RefreshCw, Settings2, Shuffle, Zap } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "wouter";
import {
  blockSlots,
  effectiveCycleOrder,
  exerciseCompliance,
  fillerDays,
  isLegDay,
  lateness,
  mainDays,
  plannedWeights,
  type TrainingSessionDTO,
  type TrainingState,
} from "../../shared/training";
import { MUSCLE_GROUPS, type MuscleGroup, type PlanDay, type PlanExercise } from "../../shared/training-plan";
import { ScreenHeader, ScreenTitle } from "../components/ScreenHeader";
import { Sheet } from "../components/Sheet";
import { useToast } from "../components/Toast";
import { Button, Card, Chip, EmptyState, IconButton, IconTile, Segmented, Skeleton } from "../components/ui";
import { SessionView } from "../features/training/SessionView";
import { PlanSourceCard } from "../features/training/TrainingSettings";
import {
  COMPLIANCE_BG,
  dayOf,
  groupColor,
  GroupChip,
  kgList,
  PaceBadge,
  planOf,
  range,
  SectionTitle,
  sessionTitle,
  targetText,
  titleCase,
} from "../features/training/common";
import { errorMessage } from "../lib/api";
import { fmtShortDate } from "../lib/format";
import { tr } from "../lib/i18n";
import { usePrimaryAction } from "../lib/primaryAction";
import { useToday } from "../lib/session";
import { useRefreshPlan, useSetMuscleGroup, useStartBlock, useStartSession, useTraining } from "../lib/training";

type View = "today" | "plan" | "progress";

export function TrainingScreen() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("vista");
  const view: View = raw === "plan" ? "plan" : raw === "progreso" ? "progress" : "today";
  const training = useTraining();
  const refresh = useRefreshPlan();
  const checked = useRef(false);

  // Si pasaron más de 12 h desde el último chequeo, mira Drive en segundo plano.
  useEffect(() => {
    if (checked.current || !training.data?.stale) return;
    checked.current = true;
    refresh.mutate(true);
  }, [training.data?.stale, refresh]);

  const tabs = (
    <Segmented
      label={tr("Qué ver", "View")}
      value={view}
      onChange={(next: View) => setParams(next === "today" ? {} : { vista: next === "plan" ? "plan" : "progreso" }, { replace: true })}
      options={[
        { value: "today", label: tr("Hoy", "Today") },
        { value: "plan", label: "Plan" },
        { value: "progress", label: tr("Progreso", "Progress") },
      ]}
    />
  );

  const state = training.data;
  const version = state?.version;
  return (
    <>
      <ScreenHeader
        eyebrow={version?.plan.phase ? titleCase(version.plan.phase) : tr("Entrenamiento", "Training")}
        title={<ScreenTitle>{tr("Entreno", "Training")}</ScreenTitle>}
        actions={
          version && (
            <IconButton label={tr("Actualizar plan desde Drive", "Refresh plan from Drive")} onClick={() => refresh.mutate(false)} disabled={refresh.isPending}>
              <RefreshCw size={20} className={refresh.isPending ? "animate-spin" : ""} />
            </IconButton>
          )
        }
      />
      <div className="space-y-5 px-4 pb-4">
        {tabs}
        {!state ? (
          training.isError ? (
            <EmptyState title={tr("No se pudo cargar", "Couldn't load")}>{errorMessage(training.error)}</EmptyState>
          ) : (
            <Skeleton heights={[200, 120, 160]} />
          )
        ) : !version ? (
          <NoPlan />
        ) : view === "plan" ? (
          <PlanView state={state} />
        ) : view === "progress" ? (
          <VolumeView state={state} />
        ) : (
          <TodayView state={state} />
        )}
      </div>
    </>
  );
}

export function TrainingSessionScreen() {
  const { id } = useParams<{ id: string }>();
  const training = useTraining();
  const session = training.data?.sessions.find((s) => s.id === id);
  if (!training.data) return <Skeleton heights={[80, 240, 240]} />;
  if (!session)
    return (
      <div className="px-4 pt-10">
        <EmptyState title={tr("Esta sesión ya no existe", "This session no longer exists")}>
          <Link href="/entreno" className="font-semibold text-accent-text">
            {tr("Volver a Entreno", "Back to Training")}
          </Link>
        </EmptyState>
      </div>
    );
  return <SessionView state={training.data} session={session} />;
}

function NoPlan() {
  return (
    <div className="space-y-4">
      <Card className="hero-glow space-y-2 p-5">
        <IconTile color="var(--accent-text)">
          <Dumbbell size={20} />
        </IconTile>
        <h2 className="font-display text-xl font-bold">{tr("Conectá tu plan", "Connect your plan")}</h2>
        <p className="text-sm text-ink-2">
          {tr(
            "Pegá el link del Excel de Google Drive (compartido con link) o subí el .xlsx. La app lo lee, nunca lo modifica.",
            "Paste the Google Drive spreadsheet link (shared by link) or upload the .xlsx. The app reads it and never changes it.",
          )}
        </p>
      </Card>
      <PlanSourceCard />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Hoy
// ---------------------------------------------------------------------------

function TodayView({ state }: { state: TrainingState }) {
  const [, navigate] = useLocation();
  const toast = useToast();
  const today = useToday();
  const start = useStartSession();
  const [blockOpen, setBlockOpen] = useState(false);
  const [otherOpen, setOtherOpen] = useState(false);
  const plan = state.version!.plan;
  const next = state.next;
  const current = state.sessions.find((s) => s.status === "in_progress");
  const target = current ?? next?.session ?? null;

  async function open(input: Parameters<typeof start.mutateAsync>[0]) {
    try {
      const s = await start.mutateAsync(input);
      navigate(`/entreno/sesion/${s.id}`);
    } catch (err) {
      toast({ message: errorMessage(err), tone: "error" });
    }
  }
  const go = () => {
    if (current) navigate(`/entreno/sesion/${current.id}`);
    else if (next) void open({ kind: "main", sessionId: next.session.id, date: today });
    else setOtherOpen(true);
  };
  usePrimaryAction(go);

  if (!state.block)
    return (
      <>
        <Card className="hero-glow space-y-3 p-5">
          <h2 className="font-display text-xl font-bold">{state.version!.plan.title ? titleCase(state.version!.plan.title) : tr("Plan listo", "Plan ready")}</h2>
          <p className="text-sm text-ink-2">
            {tr(
              `${mainDays(plan).length} sesiones principales por semana durante 4 semanas. Elegí cuándo arranca el bloque y la app arma las fechas guía.`,
              `${mainDays(plan).length} main sessions a week for 4 weeks. Pick when the block starts and the app lays out target dates.`,
            )}
          </p>
          <Button className="w-full" onClick={() => setBlockOpen(true)}>
            <CalendarDays size={20} /> {tr("Empezar bloque", "Start block")}
          </Button>
        </Card>
        <Button variant="secondary" className="w-full" onClick={() => void open({ kind: "free", date: today })}>
          <Zap size={18} /> {tr("Sesión libre", "Free session")}
        </Button>
        <StartBlockSheet state={state} open={blockOpen} onClose={() => setBlockOpen(false)} />
      </>
    );

  const day = target ? dayOf(planOf(state, target), target.dayNumber) : undefined;
  const week = Math.min(target?.week ?? state.week, 4);

  return (
    <>
      {state.blockComplete ? (
        <BlockDone state={state} onNewBlock={() => setBlockOpen(true)} />
      ) : (
        target && (
          <Card className="hero-glow overflow-hidden">
            <div className="space-y-1 p-5 pb-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold tracking-[0.14em] text-ink-2 uppercase">
                  {current ? tr("En curso", "In progress") : tr("Te toca", "Up next")} · {tr(`Semana ${week}`, `Week ${week}`)}
                </p>
                {next && <PaceBadge pace={next.pace} />}
              </div>
              <h2 className="font-display text-[28px] leading-tight font-extrabold">{sessionTitle(target, planOf(state, target))}</h2>
              {day?.subtitle && <p className="text-sm text-ink-2">{day.subtitle}</p>}
              {target.plannedDate && (
                <p className="text-sm text-ink-2">
                  {tr("Fecha guía", "Target date")}: {fmtShortDate(target.plannedDate)}
                  {target.plannedDate < today && !current ? ` · ${tr("sin culpa, va igual", "no stress, it still counts")}` : ""}
                </p>
              )}
              {next?.swappedWith && !current && (
                <p className="flex items-center gap-1.5 pt-1 text-sm font-semibold text-accent-text">
                  <Shuffle size={15} />
                  {tr(
                    `Adelantamos ${sessionTitle(next.session, plan)} para no hacer dos de pierna seguidas.`,
                    `Moved ${sessionTitle(next.session, plan)} up to avoid two leg days in a row.`,
                  )}
                </p>
              )}
            </div>
            {day && (
              <ul className="divide-y divide-line border-t border-line">
                {day.exercises.map((e) => (
                  <ExercisePreview key={e.key} exercise={e} state={state} week={week} done={target.sets.some((s) => s.planExerciseKey === e.key)} />
                ))}
              </ul>
            )}
            <div className="p-4 pt-3">
              <Button className="w-full" onClick={go} loading={start.isPending}>
                <Play size={20} fill="currentColor" /> {current ? tr("Seguir sesión", "Resume session") : tr("Empezar", "Start")}
              </Button>
            </div>
          </Card>
        )
      )}

      {state.warnings.length > 0 && (
        <section>
          <SectionTitle>{tr("Avisos", "Heads-up")}</SectionTitle>
          <ul className="space-y-2">
            {state.warnings.map((w, i) => (
              <li key={i} className="rounded-2xl bg-warning/15 p-3.5 text-sm font-semibold">
                {w.message}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={() => setOtherOpen(true)}>
          <Dumbbell size={18} /> {tr("Hacer otra", "Do another")}
        </Button>
        <Button variant="secondary" onClick={() => void open({ kind: "free", date: today })}>
          <Zap size={18} /> {tr("Sesión libre", "Free session")}
        </Button>
      </div>

      <BlockTimeline state={state} />

      <OtherSessionSheet
        state={state}
        open={otherOpen}
        onClose={() => setOtherOpen(false)}
        onPick={(input) => {
          setOtherOpen(false);
          void open({ ...input, date: today });
        }}
      />
      <StartBlockSheet state={state} open={blockOpen} onClose={() => setBlockOpen(false)} />
    </>
  );
}

function ExercisePreview({ exercise, state, week, done }: { exercise: PlanExercise; state: TrainingState; week: number; done: boolean }) {
  const id = state.exerciseIds[exercise.key];
  const override = state.overrides.find((o) => o.exerciseId === id);
  const w = plannedWeights(exercise, override);
  const t = exercise.targets[week - 1];
  const weights = override ? override.weightsKg : exercise.weightsKg;
  return (
    <li className={`flex items-center gap-3 px-5 py-2.5 ${done ? "opacity-55" : ""}`}>
      <span className="size-2.5 shrink-0 rounded-full" style={{ background: groupColor((id && state.groups[id]) || exercise.muscleGroup) }} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block leading-snug font-semibold">
          {exercise.name}
          {exercise.optional && <span className="ml-1.5 text-xs font-bold text-accent-text">{tr("opcional", "optional")}</span>}
        </span>
        <span className="block text-xs text-ink-2">
          {targetText(t)}
          {t?.rirMax != null ? ` · RIR ${range(t.rirMax, t.rirMin)}` : t?.intensityLabel ? ` · ${t.intensityLabel}` : ""}
        </span>
      </span>
      {!exercise.isCardio && w.top != null && (
        <span className={`shrink-0 text-sm font-bold tabular-nums ${override ? "text-accent-text" : ""}`}>{kgList(weights)}</span>
      )}
    </li>
  );
}

/** Las 16 sesiones del bloque: hechas, la que toca y las que faltan. */
function BlockTimeline({ state }: { state: TrainingState }) {
  const [, navigate] = useLocation();
  const plan = state.version!.plan;
  const main = state.sessions.filter((s) => s.kind === "main" && s.blockId === state.block?.id).sort((a, b) => a.seq! - b.seq!);
  const extras = state.sessions
    .filter((s) => s.kind !== "main" && s.status === "done")
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))
    .slice(0, 5);
  const weeks = [1, 2, 3, 4].map((w) => main.filter((s) => s.week === w));
  return (
    <section>
      <SectionTitle>{tr("Bloque", "Block")} · {fmtShortDate(state.block!.startDate)} → {fmtShortDate(state.block!.plannedEndDate)}</SectionTitle>
      <Card className="divide-y divide-line">
        {weeks.map((list, i) => (
          <div key={i} className="flex items-center gap-2 px-3.5 py-2.5">
            <span className="w-14 shrink-0 text-xs font-bold text-ink-2">{tr(`Sem ${i + 1}`, `Wk ${i + 1}`)}</span>
            <div className="grid flex-1 grid-cols-4 gap-1.5">
              {list.map((s) => {
                const isNext = state.next?.session.id === s.id;
                const late = s.status === "done" ? lateness(s) : 0;
                const cls =
                  s.status === "done"
                    ? "bg-good/15 text-good-text"
                    : s.status === "in_progress"
                      ? "bg-accent-soft text-accent-text"
                      : isNext
                        ? "bg-primary text-on-primary"
                        : s.status === "skipped"
                          ? "bg-raised text-muted line-through"
                          : "bg-raised text-ink-2";
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => s.status !== "planned" && navigate(`/entreno/sesion/${s.id}`)}
                    className={`press flex min-h-11 flex-col items-center justify-center rounded-xl px-1 text-[11px] leading-tight font-bold ${cls}`}
                    title={late ? tr(`Movida ${late > 0 ? "+" : ""}${late} d`, `Moved ${late > 0 ? "+" : ""}${late} d`) : undefined}
                  >
                    <span className="truncate">{shortDay(dayOf(plan, s.dayNumber), s.dayNumber)}</span>
                    <span className="font-semibold opacity-75">{s.date ? fmtShortDate(s.date) : s.plannedDate ? fmtShortDate(s.plannedDate) : ""}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </Card>
      {extras.length > 0 && (
        <ul className="mt-2 space-y-1">
          {extras.map((s) => (
            <li key={s.id}>
              <Link href={`/entreno/sesion/${s.id}`} className="press flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm">
                <span className="flex-1 font-semibold">{sessionTitle(s, planOf(state, s))}</span>
                <span className="text-ink-2">{s.date ? fmtShortDate(s.date) : ""}</span>
                <ChevronRight size={16} className="text-muted" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function shortDay(day: PlanDay | undefined, n: number | null) {
  if (!day) return `D${n}`;
  const name = titleCase(day.name).replace(/\s*\(.*\)$/, "");
  return name.length > 9 ? name.split(" ").map((w, i) => (i === 0 ? w.slice(0, 5) : w)).join(" ") : name;
}

function OtherSessionSheet({
  state,
  open,
  onClose,
  onPick,
}: {
  state: TrainingState;
  open: boolean;
  onClose: () => void;
  onPick: (input: { kind: "main" | "extra"; sessionId?: string; dayNumber?: number }) => void;
}) {
  const plan = state.version!.plan;
  const pending = state.sessions
    .filter((s) => s.kind === "main" && s.blockId === state.block?.id && s.status === "planned" && s.week === state.week)
    .sort((a, b) => a.seq! - b.seq!);
  const lastMain = state.sessions
    .filter((s) => s.kind === "main" && s.status === "done")
    .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))[0];
  const lastWasLeg = lastMain ? isLegDay(dayOf(plan, lastMain.dayNumber) ?? { name: "", subtitle: null }) : false;
  return (
    <Sheet open={open} onClose={onClose} title={tr("Hacer otra sesión", "Do another session")}>
      <div className="space-y-5">
        {pending.length > 0 && (
          <section>
            <SectionTitle>{tr("De esta semana", "From this week")}</SectionTitle>
            <ul className="space-y-1.5">
              {pending.map((s) => {
                const d = dayOf(plan, s.dayNumber);
                const warn = lastWasLeg && d && isLegDay(d);
                return (
                  <li key={s.id}>
                    <button type="button" onClick={() => onPick({ kind: "main", sessionId: s.id })} className="press flex min-h-14 w-full items-center gap-3 rounded-2xl bg-raised px-4 text-left">
                      <span className="flex-1">
                        <span className="block font-semibold">{sessionTitle(s, plan)}</span>
                        {warn && <span className="block text-xs font-semibold text-critical">{tr("Ayer/antes fue pierna: mejor otra", "Last one was legs: better pick another")}</span>}
                      </span>
                      <ChevronRight size={18} className="text-muted" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {fillerDays(plan).length > 0 && (
          <section>
            <SectionTitle>{tr("De relleno (no cuentan para la semana)", "Fillers (don't count for the week)")}</SectionTitle>
            <ul className="space-y-1.5">
              {fillerDays(plan).map((d) => (
                <li key={d.dayNumber}>
                  <button type="button" onClick={() => onPick({ kind: "extra", dayNumber: d.dayNumber })} className="press flex min-h-14 w-full items-center gap-3 rounded-2xl bg-raised px-4 text-left">
                    <span className="flex-1 font-semibold">{titleCase(d.name)}</span>
                    <ChevronRight size={18} className="text-muted" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Sheet>
  );
}

function BlockDone({ state, onNewBlock }: { state: TrainingState; onNewBlock: () => void }) {
  const toast = useToast();
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ message: tr("Copiado", "Copied") });
    } catch {
      toast({ message: tr("No se pudo copiar", "Couldn't copy"), tone: "error" });
    }
  };
  return (
    <Card className="hero-glow space-y-3 p-5">
      <h2 className="font-display text-xl font-bold">{tr("Bloque terminado", "Block complete")}</h2>
      <p className="text-sm text-ink-2">
        {tr(
          "Propuesta de pesos para el bloque siguiente. Pasala al Excel vos (o pegásela a Claude); la app no lo toca.",
          "Proposed weights for the next block. Copy them into the spreadsheet yourself (or paste them to Claude); the app doesn't touch it.",
        )}
      </p>
      {state.proposal && (
        <ul className="divide-y divide-line rounded-2xl bg-raised">
          {state.proposal.slice(0, 12).map((p) => (
            <li key={p.exercise} className="flex items-center gap-2 px-3.5 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-semibold">{p.exercise}</span>
              <span className="text-ink-2 tabular-nums">{kgList(p.currentKg)}</span>
              <span aria-hidden>→</span>
              <span className="font-bold tabular-nums">{kgList(p.proposedKg)}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={() => state.proposalText && copy(state.proposalText)}>
          <Copy size={18} /> {tr("Copiar texto", "Copy text")}
        </Button>
        <Button variant="secondary" onClick={() => copy(JSON.stringify(state.proposal, null, 2))}>
          <Copy size={18} /> JSON
        </Button>
      </div>
      <Button className="w-full" onClick={onNewBlock}>
        <CalendarDays size={20} /> {tr("Empezar bloque nuevo", "Start new block")}
      </Button>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Empezar bloque
// ---------------------------------------------------------------------------

function StartBlockSheet({ state, open, onClose }: { state: TrainingState; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const today = useToday();
  const startBlock = useStartBlock();
  const plan = state.version!.plan;
  const [startDate, setStartDate] = useState(today);
  const [order, setOrder] = useState<number[]>(() => effectiveCycleOrder(plan, state.settings.cycleOrder));
  const [edits, setEdits] = useState<Record<number, string>>({});
  const slots = useMemo(() => blockSlots(startDate, order), [startDate, order]);
  const legClash = order.some((n, i) => {
    const a = dayOf(plan, n);
    const b = dayOf(plan, order[(i + 1) % order.length]);
    return a && b && isLegDay(a) && isLegDay(b);
  });

  const move = (i: number, d: -1 | 1) =>
    setOrder((o) => {
      const j = i + d;
      if (j < 0 || j >= o.length) return o;
      const next = [...o];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  async function submit() {
    try {
      await startBlock.mutateAsync({ startDate, cycleOrder: order, plannedDates: slots.map((s) => edits[s.seq] || s.plannedDate) });
      onClose();
      toast({ message: tr("Bloque armado", "Block ready") });
    } catch (err) {
      toast({ message: errorMessage(err), tone: "error" });
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={tr("Empezar bloque", "Start block")}
      full
      footer={
        <Button className="w-full" onClick={submit} loading={startBlock.isPending} disabled={legClash}>
          {state.block ? tr("Reemplazar el bloque actual", "Replace current block") : tr("Empezar", "Start")}
        </Button>
      }
    >
      <div className="space-y-5">
        <label className="block">
          <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">{tr("Arranca el", "Starts on")}</span>
          <input
            type="date"
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value || today);
              setEdits({});
            }}
            className="h-13 w-full rounded-2xl bg-raised px-3.5 font-semibold outline-none"
          />
        </label>

        <section>
          <SectionTitle>{tr("Orden de cada semana", "Order each week")}</SectionTitle>
          <ul className="space-y-1.5">
            {order.map((n, i) => (
              <li key={n} className="flex min-h-12 items-center gap-2 rounded-2xl bg-raised pr-1 pl-4">
                <span className="w-5 text-sm font-bold text-ink-2">{i + 1}</span>
                <span className="flex-1 font-semibold">{titleCase(dayOf(plan, n)?.name ?? `Día ${n}`)}</span>
                <IconButton label={tr("Subir", "Move up")} onClick={() => move(i, -1)} disabled={i === 0}>
                  <ArrowUp size={18} />
                </IconButton>
                <IconButton label={tr("Bajar", "Move down")} onClick={() => move(i, 1)} disabled={i === order.length - 1}>
                  <ArrowDown size={18} />
                </IconButton>
              </li>
            ))}
          </ul>
          {legClash && <p className="mt-2 text-sm font-semibold text-critical">{tr("Quedan dos de pierna seguidas: cambiá el orden.", "Two leg days end up in a row: change the order.")}</p>}
        </section>

        <section>
          <SectionTitle>{tr("Fechas guía (editables)", "Target dates (editable)")}</SectionTitle>
          <ul className="divide-y divide-line rounded-2xl bg-raised">
            {slots.map((s) => (
              <li key={s.seq} className="flex items-center gap-2 px-3.5 py-1.5">
                <span className="w-12 text-xs font-bold text-ink-2">{tr(`Sem ${s.week}`, `Wk ${s.week}`)}</span>
                <span className="min-w-0 flex-1 truncate text-sm font-semibold">{titleCase(dayOf(plan, s.dayNumber)?.name ?? "")}</span>
                <input
                  type="date"
                  aria-label={tr("Fecha guía", "Target date")}
                  value={edits[s.seq] || s.plannedDate}
                  onChange={(e) => setEdits((m) => ({ ...m, [s.seq]: e.target.value }))}
                  className="h-10 w-36 shrink-0 rounded-xl bg-surface px-2 text-base tabular-nums outline-none"
                />
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-ink-2">
            {tr(
              "Son una guía: si te atrasás o adelantás, la app sigue el orden y te marca cuánto vas corrido.",
              "They're a guide: if you fall behind or get ahead, the app keeps the order and shows how far off you are.",
            )}
          </p>
        </section>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

function PlanView({ state }: { state: TrainingState }) {
  const plan = state.version!.plan;
  const [dayNumber, setDayNumber] = useState(plan.days[0]?.dayNumber ?? 1);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const day = dayOf(plan, dayNumber);
  const setGroup = useSetMuscleGroup();
  const sessionsFor = (week: number) =>
    state.sessions.filter((s) => s.blockId === state.block?.id && s.kind === "main" && s.dayNumber === dayNumber && s.week === week && s.status === "done")[0] as
      | TrainingSessionDTO
      | undefined;

  return (
    <>
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {plan.days.map((d) => (
          <Chip key={d.dayNumber} active={d.dayNumber === dayNumber} onClick={() => setDayNumber(d.dayNumber)}>
            {shortDay(d, d.dayNumber)}
          </Chip>
        ))}
      </div>
      {day && (
        <section className="space-y-2">
          <div className="px-1">
            <h2 className="font-display text-xl font-bold">{titleCase(day.name)}</h2>
            {day.subtitle && <p className="text-sm text-ink-2">{day.subtitle}</p>}
          </div>
          {day.exercises.map((e) => {
            const id = state.exerciseIds[e.key];
            const group = (id && state.groups[id]) || e.muscleGroup;
            return (
              <Card key={e.key} className="space-y-2 p-3.5">
                <div className="flex items-start gap-2">
                  <span className="min-w-0 flex-1">
                    <span className="block leading-snug font-bold">{e.name}</span>
                    <span className="block text-xs text-ink-2">
                      {[e.weightsKg.length ? kgList(e.weightsKg) : null, e.note, e.optional ? tr("opcional", "optional") : null].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  {!e.isCardio && <GroupChip group={group} onClick={id ? () => setEditing({ id, name: e.name }) : undefined} />}
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {e.targets.map((t, i) => {
                    const s = sessionsFor(i + 1);
                    const c = s ? exerciseCompliance(e, i + 1, s.sets.filter((x) => x.planExerciseKey === e.key)) : null;
                    return (
                      <div key={i} className={`rounded-xl px-1.5 py-1.5 text-center ${c ? COMPLIANCE_BG[c] : i + 1 === state.week ? "bg-accent-soft/50" : "bg-raised"}`}>
                        <p className="text-[10px] font-bold opacity-70">S{i + 1}</p>
                        <p className="text-xs leading-tight font-bold">{targetText(t)}</p>
                        <p className="text-[10px] leading-tight opacity-80">
                          {t.rirMax != null ? `RIR ${range(t.rirMax, t.rirMin)}` : (t.intensityLabel ?? "")}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </Card>
            );
          })}
        </section>
      )}
      <div className="flex flex-wrap gap-x-3 gap-y-1 px-1 text-xs text-ink-2">
        <Legend cls="bg-good/40" label={tr("cumplido", "done")} />
        <Legend cls="bg-warning/50" label={tr("a 1 rep", "1 rep short")} />
        <Legend cls="bg-critical/40" label={tr("no llegó", "missed")} />
        <Legend cls="bg-raised" label={tr("sin hacer", "not done")} />
      </div>
      {plan.notes && (
        <Card className="space-y-1 p-4">
          <p className="text-[11px] font-bold tracking-[0.14em] text-ink-2 uppercase">{tr("Sobrecarga progresiva", "Progressive overload")}</p>
          <p className="text-sm whitespace-pre-line">{plan.notes}</p>
        </Card>
      )}
      <p className="px-1 text-xs text-ink-2">
        {tr("Hoja", "Sheet")} “{state.version!.sheetName}” · {tr("importado", "imported")} {new Date(state.version!.importedAt).toLocaleString()}
      </p>
      <Link href="/ajustes#entrenamiento" className="press flex min-h-12 items-center gap-2 px-1 text-sm font-semibold text-accent-text">
        <Settings2 size={16} /> {tr("Cambiar hoja, link o ajustes de sobrecarga", "Change sheet, link or overload settings")}
      </Link>
      <GroupSheet
        editing={editing}
        onClose={() => setEditing(null)}
        onPick={(g) => {
          if (editing) setGroup.mutate({ exerciseId: editing.id, group: g });
          setEditing(null);
        }}
      />
    </>
  );
}

function Legend({ cls, label }: { cls: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`size-3 rounded ${cls}`} aria-hidden />
      {label}
    </span>
  );
}

function GroupSheet({ editing, onClose, onPick }: { editing: { id: string; name: string } | null; onClose: () => void; onPick: (g: MuscleGroup) => void }) {
  return (
    <Sheet open={editing != null} onClose={onClose} title={editing?.name ?? ""}>
      <p className="mb-3 text-sm text-ink-2">{tr("Grupo muscular para el volumen semanal.", "Muscle group for the weekly volume.")}</p>
      <div className="grid grid-cols-2 gap-2">
        {MUSCLE_GROUPS.map((g) => (
          <button key={g} type="button" onClick={() => onPick(g)} className="press flex min-h-12 items-center gap-2 rounded-2xl bg-raised px-3 text-left text-sm font-semibold">
            <span className="size-3 rounded-full" style={{ background: groupColor(g) }} aria-hidden />
            {g}
          </button>
        ))}
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// Progreso: volumen planificado vs hecho
// ---------------------------------------------------------------------------

function VolumeView({ state }: { state: TrainingState }) {
  const [week, setWeek] = useState(Math.min(state.week, 4));
  const v = state.volume.find((x) => x.week === week);
  const groups = MUSCLE_GROUPS.filter((g) => (v?.planned[g] ?? 0) > 0 || (v?.done[g] ?? 0) > 0);
  const max = Math.max(1, ...groups.map((g) => Math.max(v?.planned[g] ?? 0, v?.done[g] ?? 0)));
  const totalP = groups.reduce((n, g) => n + (v?.planned[g] ?? 0), 0);
  const totalD = groups.reduce((n, g) => n + (v?.done[g] ?? 0), 0);
  return (
    <>
      <Segmented label={tr("Semana", "Week")} size="sm" value={week} onChange={setWeek} options={[1, 2, 3, 4].map((w) => ({ value: w, label: `S${w}` }))} />
      <Card className="space-y-4 p-4">
        <div className="flex items-baseline justify-between">
          <h2 className="font-display text-lg font-bold">{tr("Series por grupo", "Sets per muscle group")}</h2>
          <span className="text-sm text-ink-2 tabular-nums">
            {totalD} / {totalP}
          </span>
        </div>
        {groups.length === 0 ? (
          <p className="text-sm text-ink-2">{tr("Sin datos para esta semana.", "No data for this week.")}</p>
        ) : (
          <ul className="space-y-3">
            {groups.map((g) => {
              const p = v?.planned[g] ?? 0;
              const d = v?.done[g] ?? 0;
              return (
                <li key={g}>
                  <div className="mb-1 flex items-baseline justify-between text-sm">
                    <span className="font-semibold">{g}</span>
                    <span className="tabular-nums">
                      <span className="font-bold">{d}</span>
                      <span className="text-ink-2"> / {p}</span>
                    </span>
                  </div>
                  <div className="relative h-3 overflow-hidden rounded-full bg-raised">
                    <span className="absolute inset-y-0 left-0 rounded-full opacity-30" style={{ width: `${(p / max) * 100}%`, background: groupColor(g) }} />
                    <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${(Math.min(d, max) / max) * 100}%`, background: groupColor(g) }} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-xs text-ink-2">{tr("Claro: planificado en el Excel. Lleno: hecho (el drop set no suma serie).", "Light: planned in the spreadsheet. Solid: done (drop sets don't add a set).")}</p>
      </Card>
      <Link href="/peso?vista=fuerza" className="press flex min-h-14 items-center gap-3 rounded-3xl bg-surface px-4 font-semibold shadow-card">
        <IconTile color="var(--protein)">
          <Dumbbell size={19} />
        </IconTile>
        <span className="flex-1">{tr("1RM estimado por ejercicio", "Estimated 1RM per exercise")}</span>
        <ChevronRight size={20} className="text-muted" />
      </Link>
      <p className="px-1 text-xs text-ink-2">
        {tr("Las series que cargás acá también suman a Fuerza: se guarda la mejor de cada día.", "Sets logged here also feed Strength: the best one each day is kept.")}
      </p>
    </>
  );
}

