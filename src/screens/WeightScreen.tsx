// Peso: último registro, media semanal contra la semana anterior, gráfico,
// estimación del mantenimiento real y la lista de semanas con sus días.

import { ArrowDown, ArrowUp, ChevronDown, Equal, Plus, Ruler, Scale, Trash } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "wouter";
import type { MeasurementDTO, WeightDTO } from "../../shared/api";
import { addDays, diffDays, type ISODate, isISODate } from "../../shared/dates";
import {
  CALORIE_TARGET_LABELS,
  type CalorieTarget,
  estimateMaintenance,
  STABLE_KG_PER_WEEK,
  suggestedCalories,
} from "../../shared/maintenance";
import { gramsFromPercents, percentsFromGrams } from "../../shared/nutrition";
import { EXTRA_MEASURE_TYPES, type MeasureType, type ProgressReading, progressReading, weeklyMeasures } from "../../shared/progress";
import { buildWeightWeeks, type DayMark, latestEntry, type WeightWeek } from "../../shared/weight";
import { LineChart } from "../charts/LineChart";
import { type WeeklyPoint, WeightChart, WeightLegend } from "../charts/WeightChart";
import { MeasureSheet, measureLabel } from "../features/MeasureSheet";
import { Notice } from "../features/FoodEditor";
import { ScreenHeader, ScreenTitle } from "../components/ScreenHeader";
import { Sheet } from "../components/Sheet";
import { useToast } from "../components/Toast";
import { Button, Card, Chip, EmptyState, Field, IconTile, Roll, Segmented, Skeleton, Toggle } from "../components/ui";
import { errorMessage } from "../lib/api";
import {
  fmtCm,
  fmtCmDelta,
  fmtKcal,
  fmtKg,
  fmtKgDelta,
  fmtRelativeDay,
  fmtShortDate,
  fmtWeekRange,
  parseDecimal,
  pluralize,
  toInputValue,
  weekdayLetter,
} from "../lib/format";
import { useDeleteWeight, useMeasurements, useRange, useSaveGoal, useSaveMeasurement, useSaveWeight, useWeights } from "../lib/queries";
import { tr } from "../lib/i18n";
import { usePrimaryAction } from "../lib/primaryAction";
import { useSession, useToday } from "../lib/session";
import { useDesktop, Wrap } from "../lib/useDesktop";

const RANGES = [
  { value: "1M", label: () => "1M", days: 30 },
  { value: "3M", label: () => "3M", days: 91 },
  { value: "6M", label: () => "6M", days: 182 },
  { value: "1A", label: () => tr("1A", "1Y"), days: 365 },
  { value: "all", label: () => tr("Todo", "All"), days: 0 },
] as const;

function calorieTargetLabel(t: CalorieTarget): string {
  switch (t) {
    case "maintain":
      return tr(CALORIE_TARGET_LABELS[t], "Maintain weight");
    case "cut-025":
      return tr(CALORIE_TARGET_LABELS[t], "Lose ~0.25 kg per week");
    case "cut-05":
      return tr(CALORIE_TARGET_LABELS[t], "Lose ~0.5 kg per week");
  }
}

function confidenceLabel(c: string): string {
  if (c === "alta") return tr("alta", "high");
  if (c === "media") return tr("media", "medium");
  return tr("baja", "low");
}

function markLabel(mark: DayMark): string {
  switch (mark) {
    case "logged":
      return tr("registrado", "logged");
    case "missed":
      return tr("faltó", "missed");
    case "pending":
      return tr("hoy, pendiente", "today, pending");
    case "future":
      return "";
    case "off":
      return tr("sin registro", "not logged");
  }
}

const NOTE_PRESETS = (): string[] => [
  tr("en ayunas", "fasted"),
  tr("post entreno", "post workout"),
  tr("después de comer", "after eating"),
];
type RangeKey = (typeof RANGES)[number]["value"];

export function WeightView({ tabs }: { tabs: ReactNode }) {
  const desktop = useDesktop();
  const { settings } = useSession();
  const today = useToday();
  const weights = useWeights();
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState<{ date: ISODate } | null>(null);
  const [range, setRange] = useState<RangeKey>("3M");
  const [applyOpen, setApplyOpen] = useState(false);
  const [measureOpen, setMeasureOpen] = useState<{ type: MeasureType } | null>(null);
  const [chartMode, setChartMode] = useState<"weight" | "waist">("weight");
  const measurements = useMeasurements();

  useEffect(() => {
    const what = params.get("registrar");
    if (what === "1") {
      setEditing({ date: today });
      setParams({}, { replace: true });
    } else if (what === "cintura") {
      setMeasureOpen({ type: "waist" });
      setParams({}, { replace: true });
    }
  }, [params, setParams, today]);

  // El "+" de la barra inferior registra el peso de hoy.
  usePrimaryAction(() => setEditing({ date: today }));

  const entries = weights.data ?? [];
  const weeks = useMemo(
    () =>
      buildWeightWeeks(entries, {
        today,
        weekStartsOn: settings.weekStartsOn,
        mode: settings.weighMode,
        dailySince: settings.dailySince,
      }),
    [entries, today, settings.weekStartsOn, settings.weighMode, settings.dailySince],
  );
  const last = latestEntry(entries);
  const current = weeks[0];
  const lastWithAvg = weeks.find((w) => w.average != null);
  const weighedToday = entries.some((e) => e.date === today);

  // Cintura: última medida de cada semana y lectura cruzada con la media de peso.
  const allMeasures = measurements.data ?? [];
  const waistEntries = useMemo(() => allMeasures.filter((m) => m.type === "waist"), [allMeasures]);
  const waistWeeks = useMemo(() => weeklyMeasures(allMeasures, settings.weekStartsOn, "waist"), [allMeasures, settings.weekStartsOn]);
  const lastWaistWeek = waistWeeks.at(-1) ?? null;
  const weightWeekOfWaist = lastWaistWeek ? weeks.find((w) => w.start === lastWaistWeek.weekStart) : undefined;
  const reading: ProgressReading | null =
    lastWaistWeek?.changeCm != null && weightWeekOfWaist?.change != null ? progressReading(weightWeekOfWaist.change, lastWaistWeek.changeCm) : null;

  // Gráfico
  const rangeDays = RANGES.find((r) => r.value === range)!.days;
  const first = entries[0]?.date ?? today;
  const from = rangeDays ? addDays(today, -rangeDays) : first < today ? first : addDays(today, -7);
  const inRange = entries.filter((e) => e.date >= from && e.date <= today);
  const weekly: WeeklyPoint[] = weeks
    .filter((w) => w.average != null)
    .map((w) => {
      const pts = w.entries.filter((e) => e.date >= from);
      if (pts.length === 0) return null;
      const x = pts.reduce((a, e) => a + diffDays(e.date, from), 0) / pts.length;
      return { start: w.start, average: w.average!, x };
    })
    .filter((p): p is WeeklyPoint => p != null)
    .reverse();

  // Mantenimiento
  const intakeRange = useRange(addDays(today, -35), today);
  const estimate = useMemo(
    () =>
      estimateMaintenance({
        weights: entries,
        intakes: (intakeRange.data?.days ?? []).map((d) => ({ date: d.date, kcal: d.totals.kcal, entryCount: d.entryCount })),
        today,
        weekStartsOn: settings.weekStartsOn,
      }),
    [entries, intakeRange.data, today, settings.weekStartsOn],
  );

  return (
    <>
      <ScreenHeader
        eyebrow={tr("Progreso", "Progress")}
        title={<ScreenTitle>{tr("Peso", "Weight")}</ScreenTitle>}
        actions={
          <button
            type="button"
            onClick={() => setEditing({ date: today })}
            className="press inline-flex min-h-11 items-center gap-1.5 rounded-full bg-accent-soft px-4 text-sm font-bold text-accent-text"
          >
            <Plus size={18} strokeWidth={2.6} /> {tr("Registrar", "Log")}
          </button>
        }
      />
      <div className="px-4">
        <div className="mb-3">{tabs}</div>
        {weights.isPending ? (
          <Skeleton heights={[112, 330, 150]} />
        ) : entries.length === 0 ? (
          <Card className="fade-in">
            <EmptyState icon={<Scale size={30} />} title={tr("Todavía no hay pesajes", "No weigh-ins yet")}>
              {tr("Registrá el primero (ideal: en ayunas, a la misma hora).", "Log your first one (ideally fasted, at the same time of day).")}
              <div className="mt-5">
                <Button onClick={() => setEditing({ date: today })}>{tr("Registrar peso", "Log weight")}</Button>
              </div>
            </EmptyState>
          </Card>
        ) : (
          <div className={desktop ? "grid grid-cols-[minmax(0,1fr)_minmax(0,22rem)] items-start gap-5" : "stagger space-y-3"}>
            <Wrap on={desktop} className="stagger space-y-3">
            {settings.weighMode === "daily" && !weighedToday && (
              <button
                type="button"
                onClick={() => setEditing({ date: today })}
                className="press edge-accent flex w-full items-center gap-3 rounded-3xl bg-surface p-4 text-left shadow-card"
              >
                <IconTile className="size-11">
                  <Scale size={22} />
                </IconTile>
                <span className="flex-1">
                  <span className="block font-display text-[17px] font-bold">{tr("Hoy todavía no te pesaste", "You haven't weighed in today")}</span>
                  <span className="text-sm text-ink-2">{tr("Tocá para registrarlo.", "Tap to log it.")}</span>
                </span>
                <span className="grid size-9 place-items-center rounded-full bg-primary text-on-primary" aria-hidden>
                  <Plus size={20} strokeWidth={2.6} />
                </span>
              </button>
            )}

            <div className="grid grid-cols-2 gap-3">
              <Card className="p-4">
                <p className="text-[11px] font-bold tracking-[0.14em] text-ink-2 uppercase">{tr("Último", "Latest")}</p>
                <p className="mt-1.5 flex items-baseline gap-1 font-display text-[2rem] leading-none font-extrabold tracking-tight">
                  {last ? <Roll value={fmtKg(last.weightKg)} /> : "–"} <span className="text-base font-semibold text-ink-2">kg</span>
                </p>
                {last && (
                  <p className="mt-2 truncate text-xs text-ink-2">
                    {fmtRelativeDay(last.date, today)}
                    {last.note ? ` · ${last.note}` : ""}
                  </p>
                )}
              </Card>
              <Card className="hero-glow overflow-hidden p-4">
                <p className="truncate text-[11px] font-bold tracking-[0.14em] text-ink-2 uppercase">
                  {current?.average != null ? tr("Media esta semana", "This week's avg") : tr("Media semanal", "Weekly average")}
                </p>
                <p className="mt-1.5 flex items-baseline gap-1 font-display text-[2rem] leading-none font-extrabold tracking-tight">
                  {lastWithAvg?.average != null ? <Roll value={fmtKg(lastWithAvg.average)} /> : "–"}{" "}
                  <span className="text-base font-semibold text-ink-2">kg</span>
                </p>
                <ChangeLine week={lastWithAvg} />
              </Card>
            </div>

            <WaistCard week={lastWaistWeek} reading={reading} onMeasure={() => setMeasureOpen({ type: "waist" })} />

            <Card className="p-4">
              {waistEntries.length > 0 && (
                <div className="mb-3">
                  <Segmented
                    label={tr("Qué mostrar", "What to show")}
                    size="sm"
                    value={chartMode}
                    onChange={setChartMode}
                    options={[
                      { value: "weight", label: tr("Peso", "Weight") },
                      { value: "waist", label: tr("Cintura", "Waist") },
                    ]}
                  />
                </div>
              )}
              {chartMode === "waist" && waistEntries.length > 0 ? (
                <LineChart
                  key={`waist-${range}`}
                  points={waistEntries.filter((m) => m.date >= from && m.date <= today).map((m) => ({ date: m.date, value: m.valueCm, note: m.note }))}
                  from={from}
                  to={today}
                  unit="cm"
                  format={fmtCm}
                  ariaLabel={tr("Gráfico de cintura en centímetros", "Waist chart in centimeters")}
                />
              ) : (
                <>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <WeightLegend />
                  </div>
                  <WeightChart key={range} entries={inRange} weekly={weekly} from={from} to={today} />
                </>
              )}
              <div className="mt-3">
                <Segmented label={tr("Rango", "Range")} size="sm" value={range} onChange={setRange} options={RANGES.map((r) => ({ value: r.value, label: r.label() }))} />
              </div>
              {entries.length < 3 && <p className="mt-3 text-sm text-ink-2">{tr("Con más pesajes vas a ver la tendencia.", "Log more weigh-ins to see the trend.")}</p>}
            </Card>

            <MoreMeasures measurements={allMeasures} onOpen={(type) => setMeasureOpen({ type })} />

            <MaintenanceCard estimate={estimate} onApply={() => setApplyOpen(true)} />
            </Wrap>

            <section aria-label={tr("Semanas", "Weeks")} className="space-y-2.5">
              <h2 className={`px-1 font-display text-xl font-bold ${desktop ? "" : "pt-3"}`}>{tr("Por semana", "By week")}</h2>
              {weeks.slice(0, 26).map((w) => (
                <WeekRow key={w.start} week={w} today={today} onDay={(date) => setEditing({ date })} />
              ))}
            </section>
          </div>
        )}
      </div>

      <WeightSheet
        date={editing?.date ?? null}
        today={today}
        entries={entries}
        measurements={allMeasures}
        onClose={() => setEditing(null)}
      />
      <MeasureSheet
        open={measureOpen != null}
        onClose={() => setMeasureOpen(null)}
        today={today}
        measurements={allMeasures}
        initialType={measureOpen?.type ?? "waist"}
      />
      <ApplyMaintenanceSheet
        open={applyOpen}
        onClose={() => setApplyOpen(false)}
        tdee={estimate.status === "ok" ? estimate.tdee : 0}
      />
    </>
  );
}

function ChangeLine({ week }: { week: WeightWeek | undefined }) {
  if (!week || week.change == null) return <p className="mt-2 text-xs text-ink-2">{tr("Sin semana anterior", "No previous week")}</p>;
  const c = week.change;
  const Icon = Math.abs(c) < 0.05 ? Equal : c > 0 ? ArrowUp : ArrowDown;
  return (
    <p className="mt-2 flex items-start gap-1.5 text-xs text-ink-2 tabular">
      <span className="grid size-4 shrink-0 place-items-center rounded-full bg-accent-soft text-accent-text">
        <Icon size={11} strokeWidth={3} aria-hidden />
      </span>
      <span>
      <span className="font-semibold text-ink">{fmtKgDelta(c)} kg</span> vs{" "}
      {week.previousIsAdjacent
        ? tr("semana anterior", "previous week")
        : tr(`semana del ${fmtWeekRange(week.previousStart!)}`, `week of ${fmtWeekRange(week.previousStart!)}`)}
      </span>
    </p>
  );
}

function MaintenanceCard({
  estimate,
  onApply,
}: {
  estimate: ReturnType<typeof estimateMaintenance>;
  onApply: () => void;
}) {
  if (estimate.status !== "ok") {
    return (
      <Card className="p-5">
        <h2 className="font-display text-lg font-bold">{tr("Mantenimiento real", "Real maintenance")}</h2>
        <p className="mt-1 text-sm text-ink-2">
          {tr(
            "Para estimarlo necesito al menos 2 semanas completas con pesajes y 7 días con comidas cargadas. Llevás",
            "To estimate it I need at least 2 full weeks of weigh-ins and 7 days of logged meals. So far you have",
          )}{" "}
          {pluralize(estimate.weeksWithWeight, tr("semana", "week"), tr("semanas", "weeks"))} {tr("y", "and")}{" "}
          {pluralize(estimate.loggedDays, tr("día", "day"), tr("días", "days"))}.
        </p>
      </Card>
    );
  }
  const trend = estimate.stable
    ? tr("Peso estable", "Stable weight")
    : estimate.slopeKgPerWeek < 0
      ? tr(
          `Bajando ${fmtKgDelta(Math.abs(estimate.slopeKgPerWeek)).replace("+", "")} kg/sem`,
          `Losing ${fmtKgDelta(Math.abs(estimate.slopeKgPerWeek)).replace("+", "")} kg/wk`,
        )
      : tr(
          `Subiendo ${fmtKgDelta(estimate.slopeKgPerWeek).replace("+", "")} kg/sem`,
          `Gaining ${fmtKgDelta(estimate.slopeKgPerWeek).replace("+", "")} kg/wk`,
        );
  return (
    <Card className="edge-accent hero-glow overflow-hidden p-5">
      <h2 className="text-[11px] font-bold tracking-[0.14em] text-accent-text uppercase">{tr("Mantenimiento real estimado", "Estimated real maintenance")}</h2>
      <p className="mt-2 flex items-baseline gap-1.5 font-display text-5xl leading-none font-extrabold tracking-tight">
        <Roll value={fmtKcal(estimate.tdee)} /> <span className="text-base font-semibold text-ink-2">{tr("kcal/día", "kcal/day")}</span>
      </p>
      <p className="mt-3 text-sm text-ink-2">
        <span className="font-semibold text-ink">{trend}</span> ·{" "}
        {tr(
          `comiste ${fmtKcal(estimate.avgIntake)} kcal/día en promedio`,
          `you ate ${fmtKcal(estimate.avgIntake)} kcal/day on average`,
        )}{" "}
        · {pluralize(estimate.weeksUsed, tr("semana", "week"), tr("semanas", "weeks"))},{" "}
        {tr(`confianza ${confidenceLabel(estimate.confidence)}`, `${confidenceLabel(estimate.confidence)} confidence`)}.
      </p>
      <p className="mt-2 text-xs text-ink-2">
        {estimate.stable
          ? tr(
              `Tu media semanal se mantuvo (±${fmtKg(STABLE_KG_PER_WEEK).replace(/0$/, "")} kg/sem): lo que comiste es tu mantenimiento.`,
              `Your weekly average held steady (±${fmtKg(STABLE_KG_PER_WEEK).replace(/0$/, "")} kg/wk): what you ate is your maintenance.`,
            )
          : tr(
              "Se calcula con lo que comiste y cuánto cambió la media semanal (7.700 kcal ≈ 1 kg).",
              "Calculated from what you ate and how much your weekly average changed (7,700 kcal ≈ 1 kg).",
            )}
      </p>
      <Button variant="secondary" className="mt-4 w-full" onClick={onApply}>
        {tr("Ajustar mi objetivo con esto", "Adjust my goal with this")}
      </Button>
    </Card>
  );
}

function readingText(r: ProgressReading): string {
  switch (r) {
    case "fat_loss":
      return tr("Perdiendo grasa", "Losing fat");
    case "water_or_muscle":
      return tr("Probablemente agua o músculo", "Probably water or muscle");
    case "fat_gain":
      return tr("Probablemente grasa: revisá las calorías", "Probably fat: check your calories");
    case "doubtful":
      return tr("Medición dudosa: repetila", "Doubtful reading: measure again");
    case "weight_down":
      return tr("Baja el peso con la cintura igual: seguí midiendo", "Weight is down, waist the same: keep measuring");
    case "waist_up":
      return tr("La cintura sube con el peso estable: repetí la medición", "Waist is up with steady weight: measure again");
    case "steady":
      return tr("Sin cambios esta semana", "No change this week");
  }
}

function WaistCard({
  week,
  reading,
  onMeasure,
}: {
  week: ReturnType<typeof weeklyMeasures>[number] | null;
  reading: ProgressReading | null;
  onMeasure: () => void;
}) {
  return (
    <Card className="p-4">
      <div className="flex items-center gap-3">
        <IconTile className="size-11">
          <Ruler size={22} />
        </IconTile>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold tracking-[0.14em] text-ink-2 uppercase">{tr("Cintura", "Waist")}</p>
          {week ? (
            <p className="mt-0.5 font-display text-xl leading-tight font-bold tabular">
              {fmtCm(week.lastCm)} cm
              {week.changeCm != null && <span className="text-base font-semibold text-ink-2"> ({fmtCmDelta(week.changeCm)})</span>}
            </p>
          ) : (
            <p className="mt-0.5 text-sm text-ink-2">{tr("Todavía no cargaste tu cintura.", "You haven't logged your waist yet.")}</p>
          )}
          {week && (
            <p className="text-xs text-ink-2">
              {week.changeCm != null
                ? tr(
                    week.previousIsAdjacent ? "última de la semana vs semana anterior" : "última de la semana vs la última medida anterior",
                    week.previousIsAdjacent ? "last of the week vs previous week" : "last of the week vs previous measurement",
                  )
                : tr("última de la semana", "last of the week")}
            </p>
          )}
        </div>
        <Button variant="secondary" className="shrink-0 px-4" onClick={onMeasure}>
          {tr("Medir", "Measure")}
        </Button>
      </div>
      {reading && (
        <p className="mt-3 rounded-2xl bg-raised/70 px-3 py-2 text-sm">
          <span className="font-semibold">{readingText(reading)}</span>
          <span className="text-ink-2"> · {tr("peso y cintura contra la semana anterior", "weight and waist vs the previous week")}</span>
        </p>
      )}
    </Card>
  );
}

/** Las medidas que no son la cintura, plegadas. */
function MoreMeasures({ measurements, onOpen }: { measurements: MeasurementDTO[]; onOpen: (type: MeasureType) => void }) {
  const [open, setOpen] = useState(false);
  const latest = (type: MeasureType) => measurements.filter((m) => m.type === type).sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
  return (
    <Card className="overflow-hidden">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-14 w-full items-center gap-3 px-4 text-left font-semibold active:bg-raised/60"
      >
        <span className="flex-1">{tr("Más medidas", "More measurements")}</span>
        <ChevronDown size={20} className={`text-muted transition-transform duration-300 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <ul className="divide-y divide-line border-t border-line">
          {EXTRA_MEASURE_TYPES.map((type) => {
            const m = latest(type);
            return (
              <li key={type}>
                <button type="button" onClick={() => onOpen(type)} className="flex min-h-13 w-full items-center gap-3 px-4 text-left active:bg-raised/60">
                  <span className="flex-1">{measureLabel(type)}</span>
                  <span className="text-sm text-ink-2 tabular">{m ? `${fmtCm(m.valueCm)} cm · ${fmtShortDate(m.date)}` : tr("Sin datos", "No data")}</span>
                  <Plus size={18} className="text-muted" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function WeekRow({ week, today, onDay }: { week: WeightWeek; today: ISODate; onDay: (date: ISODate) => void }) {
  return (
    <Card className="reveal p-3.5">
      <div className="flex items-baseline justify-between gap-2 px-0.5">
        <p className="font-semibold">
          {fmtWeekRange(week.start)}
          {week.isCurrent && (
            <span className="ml-2 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-bold text-accent-text">{tr("esta semana", "this week")}</span>
          )}
        </p>
        <p className="text-sm tabular">
          {week.average != null ? (
            <>
              <span className="font-display text-base font-bold">{fmtKg(week.average)} kg</span>
              {week.change != null && <span className="text-ink-2"> ({fmtKgDelta(week.change)})</span>}
            </>
          ) : (
            <span className="text-ink-2">{tr("sin pesajes", "no weigh-ins")}</span>
          )}
        </p>
      </div>
      <div className="mt-2 grid grid-cols-7 gap-1">
        {week.days.map((d) => (
          <button
            key={d.date}
            type="button"
            disabled={d.mark === "future"}
            onClick={() => onDay(d.date)}
            aria-label={`${fmtShortDate(d.date)}${d.weightKg != null ? `: ${fmtKg(d.weightKg)} kg` : ""}${markLabel(d.mark) ? `, ${markLabel(d.mark)}` : ""}`}
            className={`press-deep flex min-h-13 flex-col items-center justify-center rounded-xl text-xs disabled:opacity-30 ${
              d.mark === "logged" ? "bg-raised/70" : ""
            }`}
          >
            <span className={d.date === today ? "font-bold text-accent-text" : "text-muted"}>{weekdayLetter(d.date)}</span>
            <DayDot mark={d.mark} kg={d.weightKg} />
          </button>
        ))}
      </div>
      <div className="mt-2 flex items-center justify-between px-0.5 text-xs text-ink-2">
        <span>{pluralize(week.entries.length, tr("pesaje", "weigh-in"), tr("pesajes", "weigh-ins"))}</span>
        {week.missedCount > 0 && (
          <span className="inline-flex items-center gap-1">
            <DayDot mark="missed" kg={null} /> {pluralize(week.missedCount, tr("día faltó", "day missed"), tr("días faltaron", "days missed"))}
          </span>
        )}
      </div>
    </Card>
  );
}

function DayDot({ mark, kg }: { mark: DayMark; kg: number | null }) {
  if (mark === "logged")
    return <span className="mt-0.5 font-display font-bold tabular text-ink">{kg != null ? fmtKg(kg).replace(/,(\d)\d?$/, ",$1") : "●"}</span>;
  if (mark === "missed")
    return (
      <span className="mt-1 grid size-4 place-items-center rounded-full bg-critical text-[10px] leading-none font-bold text-on-critical" aria-hidden>
        ✕
      </span>
    );
  if (mark === "pending") return <span className="mt-1 size-4 rounded-full border-2 border-accent-text" aria-hidden />;
  return <span className="mt-1 size-1.5 rounded-full bg-[var(--baseline)]" aria-hidden />;
}

function WeightSheet({
  date,
  today,
  entries,
  measurements,
  onClose,
}: {
  date: ISODate | null;
  today: ISODate;
  entries: WeightDTO[];
  measurements: MeasurementDTO[];
  onClose: () => void;
}) {
  return (
    <Sheet open={date != null} onClose={onClose} title={tr("Registrar peso", "Log weight")}>
      {date && <WeightForm key={date} initialDate={date} today={today} entries={entries} measurements={measurements} onDone={onClose} />}
    </Sheet>
  );
}

/** Notas que indican que el pesaje no fue en ayunas. */
const NOT_FASTED_NOTES = (): string[] => [tr("post entreno", "post workout"), tr("después de comer", "after eating")];

function WeightForm({
  initialDate,
  today,
  entries,
  measurements,
  onDone,
}: {
  initialDate: ISODate;
  today: ISODate;
  entries: WeightDTO[];
  measurements: MeasurementDTO[];
  onDone: () => void;
}) {
  const toast = useToast();
  const save = useSaveWeight();
  const del = useDeleteWeight();
  const saveWaist = useSaveMeasurement();
  const [date, setDate] = useState(initialDate);
  const existing = entries.find((e) => e.date === date) ?? null;
  const last = latestEntry(entries.filter((e) => e.date < date));
  const waistOf = (d: ISODate) => measurements.find((m) => m.date === d && m.type === "waist");
  const [text, setText] = useState(toInputValue(existing?.weightKg));
  const [note, setNote] = useState(existing?.note ?? (existing ? "" : tr("en ayunas", "fasted")));
  const [fasted, setFasted] = useState(existing?.fasted ?? true);
  const [waistText, setWaistText] = useState(toInputValue(waistOf(date)?.valueCm));

  useEffect(() => {
    const e = entries.find((x) => x.date === date);
    setText(toInputValue(e?.weightKg));
    setNote(e?.note ?? (e ? "" : tr("en ayunas", "fasted")));
    setFasted(e?.fasted ?? true);
    setWaistText(toInputValue(waistOf(date)?.valueCm));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);

  /** Elegir una nota de "post entreno" o "después de comer" saca el pesaje de la media, y "en ayunas" lo vuelve a meter. */
  function pickNote(n: string) {
    const next = note === n ? "" : n;
    setNote(next);
    if (NOT_FASTED_NOTES().includes(next)) setFasted(false);
    else if (next === tr("en ayunas", "fasted")) setFasted(true);
  }

  const kg = parseDecimal(text);
  const valid = kg != null && kg >= 20 && kg <= 400;
  const diff = valid && last ? kg - last.weightKg : null;
  const waistCm = parseDecimal(waistText);
  const waistFilled = waistText.trim() !== "";
  const waistValid = !waistFilled || (waistCm != null && waistCm >= 10 && waistCm <= 300);

  return (
    <form
      className="space-y-4 pt-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid || !waistValid) return;
        save.mutate(
          { date, weightKg: kg, note: note.trim() || null, fasted },
          {
            onSuccess: () => {
              // La cintura va con el pesaje del día; si no cambió, no se vuelve a mandar.
              if (waistFilled && waistCm != null && waistCm !== waistOf(date)?.valueCm) {
                saveWaist.mutate({ date, type: "waist", valueCm: waistCm });
              }
              toast({ message: tr(`${fmtKg(kg)} kg registrado`, `${fmtKg(kg)} kg logged`) });
              onDone();
            },
            onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
          },
        );
      }}
    >
      <Field
        label={tr("Fecha", "Date")}
        type="date"
        value={date}
        max={today}
        onChange={(e) => isISODate(e.target.value) && setDate(e.target.value)}
        hint={fmtRelativeDay(date, today)}
      />
      <Field
        label={tr("Peso", "Weight")}
        inputMode="decimal"
        data-autofocus
        large
        suffix="kg"
        placeholder={last ? toInputValue(last.weightKg) : "76,45"}
        value={text}
        onChange={(e) => setText(e.target.value)}
        error={text && !valid ? tr("Peso inválido", "Invalid weight") : null}
        hint={diff != null ? `${fmtKgDelta(diff)} kg vs ${fmtRelativeDay(last!.date, today).toLowerCase()}` : undefined}
      />
      <div>
        <Field label={tr("Nota (opcional)", "Note (optional)")} value={note} maxLength={80} onChange={(e) => setNote(e.target.value)} />
        <div className="no-scrollbar -mx-4 mt-2.5 flex gap-2 overflow-x-auto px-4">
          {NOTE_PRESETS().map((n) => (
            <Chip key={n} active={note === n} onClick={() => pickNote(n)}>
              {n}
            </Chip>
          ))}
        </div>
      </div>
      <Toggle
        label={tr("En ayunas", "Fasted")}
        description={fasted ? tr("Cuenta para la media semanal.", "Counts toward the weekly average.") : tr("Queda registrado pero fuera de la media semanal.", "Logged, but left out of the weekly average.")}
        checked={fasted}
        onChange={setFasted}
      />
      <Field
        label={tr("Cintura (cm, opcional)", "Waist (cm, optional)")}
        inputMode="decimal"
        suffix="cm"
        placeholder={tr("85,0", "85.0")}
        value={waistText}
        onChange={(e) => setWaistText(e.target.value)}
        error={!waistValid ? tr("Medida inválida", "Invalid measurement") : null}
      />
      <div className="flex gap-2">
        {existing && (
          <Button
            variant="secondary"
            aria-label={tr("Borrar pesaje", "Delete weigh-in")}
            className="px-4"
            onClick={() => {
              del.mutate(date);
              toast({
                message: tr("Pesaje borrado", "Weigh-in deleted"),
                action: { label: tr("Deshacer", "Undo"), onClick: () => save.mutate({ date, weightKg: existing.weightKg, note: existing.note, fasted: existing.fasted }) },
              });
              onDone();
            }}
          >
            <Trash size={20} />
          </Button>
        )}
        <Button type="submit" className="flex-1" disabled={!valid || !waistValid} loading={save.isPending}>
          {existing ? tr("Guardar cambios", "Save changes") : tr("Guardar", "Save")}
        </Button>
      </div>
    </form>
  );
}

function ApplyMaintenanceSheet({ open, onClose, tdee }: { open: boolean; onClose: () => void; tdee: number }) {
  const { goalProfiles, settings } = useSession();
  const toast = useToast();
  const saveGoal = useSaveGoal();
  const [target, setTarget] = useState<CalorieTarget>("maintain");
  const [profileId, setProfileId] = useState(settings.activeGoalProfileId ?? goalProfiles[0]?.id ?? "");
  const profile = goalProfiles.find((p) => p.id === profileId) ?? goalProfiles[0];
  const kcal = suggestedCalories(tdee, target);
  const grams = profile ? gramsFromPercents(kcal, percentsFromGrams(profile)) : null;

  return (
    <Sheet open={open} onClose={onClose} title={tr("Ajustar objetivo", "Adjust goal")}>
      {open && profile && grams && (
        <div className="space-y-4 pt-1">
          <div>
            <p className="mb-2 text-[13px] font-semibold text-ink-2">{tr("Quiero", "I want to")}</p>
            <div className="flex flex-col gap-2">
              {(Object.keys(CALORIE_TARGET_LABELS) as CalorieTarget[]).map((t) => (
                <Chip key={t} active={t === target} onClick={() => setTarget(t)} className="min-h-13 justify-between rounded-2xl">
                  <span>{calorieTargetLabel(t)}</span>
                  <span className="tabular">{fmtKcal(suggestedCalories(tdee, t))} kcal</span>
                </Chip>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 text-[13px] font-semibold text-ink-2">{tr("Aplicar al perfil", "Apply to profile")}</p>
            <div className="flex flex-wrap gap-2">
              {goalProfiles.map((p) => (
                <Chip key={p.id} active={p.id === profile.id} onClick={() => setProfileId(p.id)}>
                  {p.name}
                </Chip>
              ))}
            </div>
          </div>
          <Notice>
            {profile.name}: {fmtKcal(profile.kcal)} → <strong>{fmtKcal(kcal)} kcal</strong>.{" "}
            {tr("Mantengo los mismos % de macros", "Keeping the same macro %")}: P {grams.proteinG} g · {tr("G", "F")} {grams.fatG} g · C{" "}
            {grams.carbsG} g.
          </Notice>
          <Button
            className="w-full"
            loading={saveGoal.isPending}
            onClick={() =>
              saveGoal.mutate(
                { id: profile.id, input: { name: profile.name, kcal, ...grams } },
                {
                  onSuccess: () => {
                    toast({ message: tr(`${profile.name} ahora es ${fmtKcal(kcal)} kcal`, `${profile.name} is now ${fmtKcal(kcal)} kcal`) });
                    onClose();
                  },
                  onError: (e) => toast({ message: errorMessage(e), tone: "error" }),
                },
              )
            }
          >
            {tr("Guardar objetivo", "Save goal")}
          </Button>
        </div>
      )}
    </Sheet>
  );
}

