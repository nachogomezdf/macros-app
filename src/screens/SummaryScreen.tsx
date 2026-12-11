// Resumen: cuánto llevás y cuánto falta del día elegido, y cumplimiento de la semana.

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "wouter";
import { addDays, startOfWeek } from "../../shared/dates";
import { weightForDate } from "../../shared/weight";
import { dayStatus, proteinMet, sumMacros } from "../../shared/nutrition";
import { KcalRing } from "../charts/KcalRing";
import { MacroMeter } from "../charts/MacroMeter";
import { WeekBars, WeekLegend } from "../charts/WeekBars";
import { DateTitle, DayStepper, dateEyebrow, ScreenHeader } from "../components/ScreenHeader";
import { Card, IconButton, Skeleton } from "../components/ui";
import { fmtDayMonth, fmtKcal, fmtKg, fmtWeekRange } from "../lib/format";
import { useDay, useRange, useWeights } from "../lib/queries";
import { useSelectedDate, useSession, useToday } from "../lib/session";
import { tr } from "../lib/i18n";
import { useDesktop } from "../lib/useDesktop";

export function SummaryScreen() {
  const desktop = useDesktop();
  const { settings } = useSession();
  const today = useToday();
  const [date, setDate] = useSelectedDate();
  const day = useDay(date);
  const weekStart = startOfWeek(date, settings.weekStartsOn);
  const weekEnd = addDays(weekStart, 6);
  const week = useRange(weekStart, weekEnd);

  const totals = sumMacros(day.data?.entries ?? []);
  const goal = day.data?.goal;
  // Gramos por kg: con el último peso registrado hasta ese día.
  const weights = useWeights();
  const weight = weights.data ? weightForDate(weights.data, date) : null;

  const days = week.data?.days ?? [];
  const past = days.filter((d) => d.date <= today && d.entryCount > 0);
  const onTarget = past.filter((d) => dayStatus(d.totals, d.goal, d.entryCount) === "on-target").length;
  const protein = past.filter((d) => proteinMet(d.totals, d.goal)).length;
  const avg = past.length ? past.reduce((a, d) => a + d.totals.kcal, 0) / past.length : 0;
  const avgGoal = past.length ? past.reduce((a, d) => a + d.goal.kcal, 0) / past.length : 0;

  return (
    <>
      <ScreenHeader
        eyebrow={dateEyebrow(date, today)}
        title={<DateTitle date={date} today={today} onChange={setDate} />}
        actions={<DayStepper date={date} today={today} onChange={setDate} />}
      />
      <div className={desktop ? "stagger grid grid-cols-2 items-start gap-4 px-4" : "stagger space-y-3 px-4"}>
        {!goal ? (
          <Skeleton heights={[500]} />
        ) : (
          <Card className="vt-hero hero-glow overflow-hidden rounded-[1.75rem] p-5">
            <div className="flex flex-col items-center pt-2">
              <KcalRing consumed={totals.kcal} goal={goal.kcal} />
              <p className="mt-4 text-sm text-ink-2 tabular">
                <span className="font-display text-base font-bold text-ink">{fmtKcal(totals.kcal)}</span> {tr("de", "of")} {fmtKcal(goal.kcal)} kcal
              </p>
              <Link
                href="/ajustes"
                className="press mt-2 inline-flex min-h-8 items-center rounded-full bg-accent-soft px-3 text-[13px] font-bold text-accent-text"
              >
                {goal.profileName}
              </Link>
            </div>
            <div className="mt-6 space-y-4">
              <MacroMeter macro="proteinG" consumed={totals.proteinG} goal={goal.proteinG} weightKg={weight?.weightKg} />
              <MacroMeter macro="fatG" consumed={totals.fatG} goal={goal.fatG} weightKg={weight?.weightKg} />
              <MacroMeter macro="carbsG" consumed={totals.carbsG} goal={goal.carbsG} weightKg={weight?.weightKg} />
            </div>
            {weights.data && (
              <p className="mt-5 text-center text-xs text-ink-2 tabular">
                {weight ? (
                  <>
                    {tr("g/kg con tu peso de", "g/kg based on your weight of")}{" "}
                    <Link href="/peso" className="font-semibold text-ink">
                      {fmtKg(weight.weightKg)} kg
                    </Link>{" "}
                    · {fmtDayMonth(weight.date)}
                  </>
                ) : (
                  <Link href="/peso" className="font-semibold text-accent-text">
                    {tr("Registrá tu peso para ver los g por kg", "Log your weight to see g per kg")}
                  </Link>
                )}
              </p>
            )}
          </Card>
        )}

        <Card className="p-5">
          <div className="-mt-1.5 -mr-2 mb-3 flex items-center">
            <h2 className="min-w-0 flex-1">
              <span className="block text-[11px] font-bold tracking-[0.14em] text-ink-2 uppercase">{tr("Semana", "Week")}</span>
              <span className="block truncate font-display text-xl font-bold">{fmtWeekRange(weekStart)}</span>
            </h2>
            <IconButton label={tr("Semana anterior", "Previous week")} onClick={() => setDate(addDays(date, -7))}>
              <ChevronLeft size={22} />
            </IconButton>
            <IconButton label={tr("Semana siguiente", "Next week")} disabled={weekEnd >= today} onClick={() => setDate(addDays(date, 7) > today ? today : addDays(date, 7))}>
              <ChevronRight size={22} />
            </IconButton>
          </div>
          {week.isPending ? (
            <Skeleton heights={[230]} />
          ) : (
            <>
              <WeekBars key={weekStart} days={days} selected={date} today={today} onSelect={setDate} />
              <dl className="mt-5 grid grid-cols-3 gap-2 text-center">
                <Stat label={tr("En objetivo", "On target")} value={past.length ? String(onTarget) : "–"} of={past.length || undefined} />
                <Stat label={tr("Proteína ok", "Protein met")} value={past.length ? String(protein) : "–"} of={past.length || undefined} />
                <Stat label={tr("Promedio", "Average")} value={past.length ? fmtKcal(avg) : "–"} hint={past.length ? `${tr("obj.", "goal")} ${fmtKcal(avgGoal)}` : undefined} />
              </dl>
              <div className="mt-4">
                <WeekLegend />
              </div>
            </>
          )}
        </Card>
      </div>
    </>
  );
}

function Stat({ label, value, of, hint }: { label: string; value: string; of?: number; hint?: string }) {
  return (
    <div className="rounded-2xl bg-raised/70 px-2 py-3">
      <dt className="text-[11px] font-bold tracking-wide text-ink-2 uppercase">{label}</dt>
      <dd className="mt-0.5 font-display text-2xl font-bold tabular">
        {value}
        {of != null && <span className="text-base font-semibold text-ink-2">/{of}</span>}
      </dd>
      {hint && <dd className="text-xs text-ink-2 tabular">{hint}</dd>}
    </div>
  );
}
