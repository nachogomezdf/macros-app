// Quiz de objetivos: unos pocos datos → calorías de mantenimiento → propuesta de kcal y
// macros según el objetivo, que se puede ajustar antes de guardar. Se usa en la primera
// entrada (pantalla completa) y desde Ajustes (hoja) para recalcular.

import { ArrowLeft, Check } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  ACTIVITY_LEVELS,
  type ActivityLevel,
  adjustmentPercent,
  type Objective,
  type Pace,
  PACE_PERCENT,
  perKg,
  quizBodyValid,
  type Sex,
  suggestGoal,
} from "../../shared/goal-quiz";
import { type MacroKey, percentsFromGrams, roundPercents } from "../../shared/nutrition";
import { MacroDot } from "../charts/MacroMeter";
import { Button, Field, Segmented } from "../components/ui";
import { useToast } from "../components/Toast";
import { errorMessage } from "../lib/api";
import { fmtKcal, fmtPerKg, parseDecimal, toInputValue } from "../lib/format";
import { tr } from "../lib/i18n";
import { useSaveGoal, useSaveWeight } from "../lib/queries";
import { useToday } from "../lib/session";
import { Notice } from "./FoodEditor";

const STEPS = 4;

const ACTIVITY_TEXT: Record<ActivityLevel, () => [string, string]> = {
  sedentary: () => [tr("Sedentario", "Sedentary"), tr("Trabajo de escritorio, casi sin ejercicio", "Desk job, little to no exercise")],
  light: () => [tr("Ligero", "Lightly active"), tr("Entrenás 1 a 3 días por semana", "You train 1–3 days a week")],
  moderate: () => [tr("Moderado", "Moderately active"), tr("Entrenás 3 a 5 días por semana", "You train 3–5 days a week")],
  active: () => [tr("Activo", "Very active"), tr("Entrenás 6 o 7 días por semana", "You train 6–7 days a week")],
  "very-active": () => [tr("Muy activo", "Extremely active"), tr("Entrenás fuerte todos los días o tu trabajo es físico", "Hard training every day or a physical job")],
};

const OBJECTIVE_TEXT: Record<Objective, () => [string, string]> = {
  lose: () => [tr("Bajar de peso", "Lose weight"), tr("Comer un poco menos de lo que gastás (definición)", "Eat a bit less than you burn (cut)")],
  maintain: () => [tr("Mantener mi peso", "Maintain my weight"), tr("Comer lo que gastás", "Eat what you burn")],
  gain: () => [tr("Subir de peso", "Gain weight"), tr("Comer un poco más de lo que gastás (volumen)", "Eat a bit more than you burn (bulk)")],
};

const GOAL_NAME: Record<Objective, () => string> = {
  lose: () => tr("Definición", "Cut"),
  maintain: () => tr("Mantenimiento", "Maintenance"),
  gain: () => tr("Volumen", "Bulk"),
};

const MACRO_ROWS: { key: MacroKey; label: () => string }[] = [
  { key: "proteinG", label: () => tr("Proteína", "Protein") },
  { key: "fatG", label: () => tr("Grasa", "Fat") },
  { key: "carbsG", label: () => tr("Carbos", "Carbs") },
];

function Choice({ selected, title, description, onClick }: { selected: boolean; title: string; description?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onClick}
      className={`press flex min-h-16 w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-colors duration-200 ${
        selected ? "border-accent-text bg-accent-soft" : "border-line bg-surface"
      }`}
    >
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        {description && <span className="block text-sm text-ink-2">{description}</span>}
      </span>
      {selected && <Check size={20} strokeWidth={3} className="shrink-0 text-accent-text" aria-hidden />}
    </button>
  );
}

export function GoalQuiz({
  variant,
  initialWeightKg,
  onDone,
}: {
  /** "page": primera entrada (también registra el peso). "sheet": desde Ajustes. */
  variant: "page" | "sheet";
  initialWeightKg?: number | null;
  onDone?: () => void;
}) {
  const toast = useToast();
  const today = useToday();
  const save = useSaveGoal();
  const saveWeight = useSaveWeight();

  const [step, setStep] = useState(0);
  const [sex, setSex] = useState<Sex | null>(null);
  const [age, setAge] = useState("");
  const [height, setHeight] = useState("");
  const [weight, setWeight] = useState(toInputValue(initialWeightKg));
  const [activity, setActivity] = useState<ActivityLevel | null>(null);
  const [objective, setObjective] = useState<Objective | null>(null);
  const [pace, setPace] = useState<Pace>("steady");

  // Resultado editable (se calcula al llegar al último paso).
  const [kcalText, setKcalText] = useState("");
  const [grams, setGrams] = useState({ proteinG: "", fatG: "", carbsG: "" });
  const [submitted, setSubmitted] = useState(false);

  const body = { sex: sex ?? undefined, age: parseDecimal(age) ?? undefined, heightCm: parseDecimal(height) ?? undefined, weightKg: parseDecimal(weight) ?? undefined };
  const bodyOk = quizBodyValid(body);
  const answers = bodyOk && activity && objective ? { ...body, activity, objective, pace } : null;
  const suggestion = answers ? suggestGoal(answers) : null;

  const canContinue = step === 0 ? bodyOk : step === 1 ? activity != null : step === 2 ? objective != null : true;

  function next() {
    if (!canContinue) return;
    if (step === 2 && suggestion) {
      setKcalText(String(suggestion.kcal));
      setGrams({ proteinG: String(suggestion.proteinG), fatG: String(suggestion.fatG), carbsG: String(suggestion.carbsG) });
    }
    setStep(step + 1);
  }

  const kcal = parseDecimal(kcalText) ?? 0;
  const g = {
    proteinG: parseDecimal(grams.proteinG) ?? 0,
    fatG: parseDecimal(grams.fatG) ?? 0,
    carbsG: parseDecimal(grams.carbsG) ?? 0,
  };
  const kcalFromGrams = g.proteinG * 4 + g.fatG * 9 + g.carbsG * 4;
  const pct = roundPercents(percentsFromGrams({ kcal, ...g }));
  const pctOf = { proteinG: pct.protein, fatG: pct.fat, carbsG: pct.carbs };
  const resultValid = kcal >= 500 && kcal <= 10000 && Object.values(g).every((v) => v >= 0 && v <= 2000);

  async function finish() {
    if (!answers || !objective || !resultValid || submitted) return;
    setSubmitted(true);
    // Primera entrada: el peso del quiz queda como primer registro (para los g/kg y la curva).
    if (variant === "page") await saveWeight.mutateAsync({ date: today, weightKg: answers.weightKg, note: null }).catch(() => {});
    save.mutate(
      { input: { name: GOAL_NAME[objective](), kcal, ...g }, activate: true },
      {
        onSuccess: () => {
          if (variant === "sheet") toast({ message: tr(`Usando ${GOAL_NAME[objective]()} desde hoy`, `Using ${GOAL_NAME[objective]()} from today`) });
          onDone?.();
        },
        onError: (e) => {
          setSubmitted(false);
          toast({ message: errorMessage(e), tone: "error" });
        },
      },
    );
  }

  const titles = [
    tr("Contanos sobre vos", "Tell us about you"),
    tr("¿Cuánto te movés?", "How active are you?"),
    tr("¿Cuál es tu objetivo?", "What's your goal?"),
    tr("Tu plan", "Your plan"),
  ];
  const leads = [
    tr("Con esto calculamos cuántas calorías gastás por día.", "We use this to work out how many calories you burn per day."),
    tr("Elegí lo que más se parezca a tu semana típica.", "Pick what looks most like your typical week."),
    tr("Según esto proponemos tus calorías y macros.", "We'll suggest your calories and macros based on this."),
    tr("Revisalo y ajustá lo que quieras antes de empezar.", "Review it and tweak anything before you start."),
  ];

  let content: ReactNode;
  if (step === 0) {
    content = (
      <div className="stagger space-y-4">
        <div>
          <p className="mb-1.5 text-[13px] font-semibold text-ink-2">{tr("Sexo (para la fórmula)", "Sex (for the formula)")}</p>
          <div role="radiogroup" aria-label={tr("Sexo", "Sex")} className="grid grid-cols-2 gap-2">
            <Choice selected={sex === "male"} title={tr("Hombre", "Male")} onClick={() => setSex("male")} />
            <Choice selected={sex === "female"} title={tr("Mujer", "Female")} onClick={() => setSex("female")} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr("Edad", "Age")} inputMode="numeric" autoComplete="off" suffix={tr("años", "years")} value={age} onChange={(e) => setAge(e.target.value)} />
          <Field label={tr("Altura", "Height")} inputMode="numeric" autoComplete="off" suffix="cm" value={height} onChange={(e) => setHeight(e.target.value)} />
        </div>
        <Field
          label={tr("Peso actual", "Current weight")}
          inputMode="decimal"
          autoComplete="off"
          suffix="kg"
          value={weight}
          onChange={(e) => setWeight(e.target.value)}
          hint={variant === "page" ? tr("Queda como tu primer registro de peso.", "It becomes your first weight entry.") : undefined}
        />
      </div>
    );
  } else if (step === 1) {
    content = (
      <div role="radiogroup" aria-label={tr("Actividad", "Activity")} className="stagger space-y-2">
        {ACTIVITY_LEVELS.map((level) => {
          const [title, description] = ACTIVITY_TEXT[level]();
          return <Choice key={level} selected={activity === level} title={title} description={description} onClick={() => setActivity(level)} />;
        })}
      </div>
    );
  } else if (step === 2) {
    content = (
      <div className="stagger space-y-4">
        <div role="radiogroup" aria-label={tr("Objetivo", "Goal")} className="space-y-2">
          {(Object.keys(OBJECTIVE_TEXT) as Objective[]).map((o) => {
            const [title, description] = OBJECTIVE_TEXT[o]();
            return <Choice key={o} selected={objective === o} title={title} description={description} onClick={() => setObjective(o)} />;
          })}
        </div>
        {objective && objective !== "maintain" && (
          <div>
            <p className="mb-1.5 text-[13px] font-semibold text-ink-2">{tr("¿A qué ritmo?", "At what pace?")}</p>
            <Segmented
              label={tr("Ritmo", "Pace")}
              value={pace}
              onChange={setPace}
              options={(["slow", "steady", "fast"] as const).map((p) => ({
                value: p,
                label: `${p === "slow" ? tr("Suave", "Slow") : p === "steady" ? tr("Normal", "Steady") : tr("Rápido", "Fast")} ${objective === "lose" ? "−" : "+"}${PACE_PERCENT[objective][p]} %`,
              }))}
            />
            <p className="mt-1.5 text-sm text-ink-2">{tr("Normal es lo más sostenible para la mayoría.", "Steady is the most sustainable for most people.")}</p>
          </div>
        )}
      </div>
    );
  } else if (suggestion && objective && answers) {
    const adjust = adjustmentPercent(objective, pace);
    content = (
      <div className="stagger space-y-4">
        <div className="rounded-3xl bg-raised/80 p-4">
          <p className="text-[11px] font-bold tracking-[0.14em] text-ink-2 uppercase">{tr("Tu mantenimiento", "Your maintenance")}</p>
          <p className="mt-1 font-display text-4xl leading-none font-extrabold tracking-tight tabular">
            {fmtKcal(suggestion.maintenanceKcal)} <span className="text-base font-semibold text-ink-2">kcal</span>
          </p>
          <p className="mt-2 text-sm text-ink-2">
            {tr("Lo que gastás por día, aproximadamente.", "About what you burn per day.")}{" "}
            {objective === "maintain"
              ? tr("Comés eso para mantener tu peso.", "Eat that to hold your weight.")
              : tr(
                  `Para ${objective === "lose" ? "bajar" : "subir"}: ${adjust > 0 ? "+" : "−"}${Math.abs(suggestion.adjustPct)} % → ${fmtKcal(suggestion.kcal)} kcal.`,
                  `To ${objective === "lose" ? "lose" : "gain"}: ${adjust > 0 ? "+" : "−"}${Math.abs(suggestion.adjustPct)}% → ${fmtKcal(suggestion.kcal)} kcal.`,
                )}
          </p>
        </div>
        {suggestion.raisedToFloor && (
          <Notice>{tr("Subimos tu objetivo al mínimo que recomendamos para no pasarte de déficit.", "We raised your goal to the minimum we recommend so the deficit isn't too deep.")}</Notice>
        )}
        <Field label={tr("Calorías por día", "Calories per day")} inputMode="numeric" suffix="kcal" value={kcalText} onChange={(e) => setKcalText(e.target.value)} />
        <div className="grid grid-cols-3 gap-2">
          {MACRO_ROWS.map((m) => {
            const perKgValue = perKg(g[m.key], answers.weightKg);
            return (
              <Field
                key={m.key}
                label={
                  <span className="inline-flex items-center gap-1.5">
                    <MacroDot macro={m.key} />
                    {m.label()}
                  </span>
                }
                inputMode="decimal"
                suffix="g"
                value={grams[m.key]}
                onChange={(e) => setGrams({ ...grams, [m.key]: e.target.value })}
                hint={`${perKgValue != null ? fmtPerKg(perKgValue) : "–"} g/kg · ${pctOf[m.key]} %`}
              />
            );
          })}
        </div>
        {Math.abs(kcalFromGrams - kcal) > 50 && (
          <Notice>
            {tr(
              `Esos gramos suman ${fmtKcal(kcalFromGrams)} kcal, no ${fmtKcal(kcal)}. Se guarda igual; el objetivo de kcal es el de arriba.`,
              `Those grams add up to ${fmtKcal(kcalFromGrams)} kcal, not ${fmtKcal(kcal)}. It saves anyway; the kcal goal is the one above.`,
            )}
          </Notice>
        )}
        <p className="text-sm text-ink-2">
          {tr(
            "Es una estimación. Si en 2 o 3 semanas tu peso no se mueve como esperás, ajustá las calorías en Ajustes → Objetivos.",
            "It's an estimate. If your weight doesn't move as expected in 2–3 weeks, adjust the calories in Settings → Goals.",
          )}
        </p>
      </div>
    );
  }

  const last = step === STEPS - 1;
  const loading = submitted || save.isPending;
  const action = (
    <Button className="w-full" disabled={last ? !resultValid : !canContinue} loading={loading} onClick={last ? finish : next}>
      {last ? (variant === "page" ? tr("Empezar", "Get started") : tr("Guardar y usar desde hoy", "Save and use from today")) : tr("Continuar", "Continue")}
    </Button>
  );

  const progress = (
    <div className="flex items-center gap-3">
      <button
        type="button"
        onClick={() => setStep(step - 1)}
        aria-label={tr("Volver", "Back")}
        disabled={step === 0 || loading}
        className={`press-deep grid size-11 shrink-0 place-items-center rounded-full bg-raised text-ink-2 ${step === 0 ? "invisible" : ""}`}
      >
        <ArrowLeft size={20} strokeWidth={2.4} />
      </button>
      <div className="flex flex-1 gap-1.5" role="progressbar" aria-valuemin={1} aria-valuemax={STEPS} aria-valuenow={step + 1} aria-label={tr(`Paso ${step + 1} de ${STEPS}`, `Step ${step + 1} of ${STEPS}`)}>
        {Array.from({ length: STEPS }, (_, i) => (
          <span key={i} className={`h-1.5 flex-1 rounded-full transition-colors duration-300 ${i <= step ? "bg-accent" : "bg-raised"}`} />
        ))}
      </div>
    </div>
  );

  return (
    <div className="flex flex-1 flex-col">
      {progress}
      <div className="mt-5 mb-5">
        <h1 className={`font-display font-extrabold tracking-tight ${variant === "page" ? "text-3xl" : "text-2xl"}`}>{titles[step]}</h1>
        <p className="mt-1 text-ink-2">{leads[step]}</p>
      </div>
      <div key={step} className="flex-1">
        {content}
      </div>
      <div className="pt-6 pb-1">{action}</div>
    </div>
  );
}

