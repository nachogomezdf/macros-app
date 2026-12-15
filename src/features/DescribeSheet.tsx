// Describir una comida con palabras ("100 g de avena, 1 manzana, 2 huevos"), escritas o
// dictadas. Claude calcula kcal y macros de cada alimento; se revisa la lista y se agrega
// de una sola vez a la comida elegida.

import { useQueryClient } from "@tanstack/react-query";
import { Mic, Sparkles, Square, X } from "lucide-react";
import { useRef, useState } from "react";
import type { FoodDTO } from "../../shared/api";
import type { ISODate } from "../../shared/dates";
import { type DescribedItem, MEAL_TEXT_MAX, type MealDescribeResponse } from "../../shared/meal-ai";
import { type Meal, sumMacros } from "../../shared/nutrition";
import { MacroLine } from "../charts/MacroMeter";
import { Sheet } from "../components/Sheet";
import { useToast } from "../components/Toast";
import { Button, IconButton } from "../components/ui";
import { claudeOwnKey } from "../lib/aiKey";
import { api, errorMessage } from "../lib/api";
import { fmtKcal } from "../lib/format";
import { mealLabel, tr } from "../lib/i18n";
import { keys, useAddEntry, useDeleteEntries } from "../lib/queries";
import { speechSupported, useSpeechInput } from "../lib/speech";
import { Notice } from "./FoodEditor";

export function DescribeSheet({
  open,
  onClose,
  date,
  meal,
  foods,
  onBump,
}: {
  open: boolean;
  onClose: () => void;
  date: ISODate;
  meal: Meal;
  foods: FoodDTO[];
  /** Suma (o resta, con sign -1) un ítem al contador de lo agregado en esta visita. */
  onBump: (kcal: number, sign?: number) => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title={tr("Describir comida", "Describe a meal")}>
      {open && <DescribeForm date={date} meal={meal} foods={foods} onBump={onBump} onDone={onClose} />}
    </Sheet>
  );
}

function DescribeForm({
  date,
  meal,
  foods,
  onBump,
  onDone,
}: {
  date: ISODate;
  meal: Meal;
  foods: FoodDTO[];
  onBump: (kcal: number, sign?: number) => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const addEntry = useAddEntry();
  const deleteEntries = useDeleteEntries();

  const [text, setText] = useState("");
  const [result, setResult] = useState<MealDescribeResponse | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Lo que ya estaba escrito al empezar a dictar: lo dictado se suma a eso.
  const baseText = useRef("");

  const speech = useSpeechInput(
    (spoken) => setText(`${baseText.current}${baseText.current && spoken ? " " : ""}${spoken}`.slice(0, MEAL_TEXT_MAX)),
    (blocked) =>
      toast({
        message: blocked
          ? tr("Este teléfono no deja dictar desde la app. Usá el micrófono del teclado.", "This phone won't let the app dictate. Use the keyboard microphone.")
          : tr("No pude escuchar. Probá de nuevo o usá el micrófono del teclado.", "I couldn't hear you. Try again or use the keyboard microphone."),
        tone: "error",
        durationMs: 6000,
      }),
  );

  const trimmed = text.trim();
  const canCalculate = trimmed.length >= 2 && !calculating;

  async function calculate() {
    if (!canCalculate) return;
    speech.stop();
    setCalculating(true);
    setError(null);
    try {
      const res = await api.post<MealDescribeResponse>("/meal/describe", { text: trimmed, ...(claudeOwnKey() ?? {}) });
      setResult(res);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setCalculating(false);
      // Refresca cuántas lecturas incluidas quedan.
      void qc.invalidateQueries({ queryKey: keys.me });
    }
  }

  function toggleMic() {
    if (speech.listening) return speech.stop();
    baseText.current = text.trim();
    speech.start();
  }

  function addAll(items: DescribedItem[]) {
    const promises = items.map((item) => {
      const food = item.foodId ? foods.find((f) => f.id === item.foodId) : undefined;
      const id = crypto.randomUUID();
      const promise =
        food && item.quantity != null && item.unit != null
          ? addEntry.mutateAsync({ kind: "food", id, date, meal, food, quantity: item.quantity, unit: item.unit })
          : addEntry.mutateAsync({
              kind: "quick",
              id,
              date,
              meal,
              name: item.name,
              macros: { kcal: item.kcal, proteinG: item.proteinG, fatG: item.fatG, carbsG: item.carbsG },
            });
      promise.catch((e) => {
        onBump(item.kcal, -1);
        toast({ message: errorMessage(e), tone: "error" });
      });
      onBump(item.kcal);
      return promise;
    });
    const total = sumMacros(items).kcal;
    toast({
      message: tr(
        `${items.length} ${items.length === 1 ? "alimento" : "alimentos"} · ${fmtKcal(total)} kcal → ${mealLabel(meal)}`,
        `${items.length} ${items.length === 1 ? "food" : "foods"} · ${fmtKcal(total)} kcal → ${mealLabel(meal)}`,
      ),
      action: {
        label: tr("Deshacer", "Undo"),
        onClick: () => {
          items.forEach((item) => onBump(item.kcal, -1));
          void Promise.allSettled(promises).then((settled) => {
            const entries = settled.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));
            if (entries.length) deleteEntries.mutate(entries);
          });
        },
      },
    });
    onDone();
  }

  if (result) {
    return (
      <ResultView
        result={result}
        meal={meal}
        onBack={() => setResult(null)}
        onAdd={addAll}
      />
    );
  }

  return (
    <form
      className="space-y-4 pt-1"
      onSubmit={(e) => {
        e.preventDefault();
        void calculate();
      }}
    >
      <div>
        <label htmlFor="describe-text" className="mb-1.5 block text-[13px] font-semibold text-ink-2">
          {tr("Qué comiste", "What you ate")}
        </label>
        <textarea
          id="describe-text"
          rows={4}
          maxLength={MEAL_TEXT_MAX}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={tr("Ej: 100 g de avena, 1 manzana, 2 huevos", "E.g. 100 g oats, 1 apple, 2 eggs")}
          className="block w-full resize-none rounded-2xl border border-transparent bg-raised px-3.5 py-3 leading-snug outline-none transition-[border-color,box-shadow,background-color] duration-200 placeholder:text-muted focus:border-accent-text focus:bg-surface focus:shadow-[0_0_0_4px_var(--accent-soft)]"
        />
        <p className="mt-1.5 text-sm text-ink-2">
          {speechSupported()
            ? tr("Escribilo o tocá el micrófono y contalo.", "Type it or tap the microphone and say it.")
            : tr("Escribilo o dictalo con el micrófono del teclado.", "Type it or dictate with the keyboard microphone.")}
        </p>
      </div>

      {error && (
        <p role="alert" className="text-sm text-critical">
          {error}
        </p>
      )}

      <div className="flex gap-2">
        {speechSupported() && (
          <Button
            variant={speech.listening ? "primary" : "secondary"}
            aria-label={speech.listening ? tr("Dejar de escuchar", "Stop listening") : tr("Dictar", "Dictate")}
            aria-pressed={speech.listening}
            className={`px-4 ${speech.listening ? "animate-pulse" : ""}`}
            onClick={toggleMic}
          >
            {speech.listening ? <Square size={18} className="fill-current" /> : <Mic size={20} />}
            {speech.listening && tr("Escuchando…", "Listening…")}
          </Button>
        )}
        <Button type="submit" className="flex-1" disabled={!canCalculate} loading={calculating}>
          {!calculating && <Sparkles size={19} />}
          {calculating ? tr("Calculando…", "Calculating…") : tr("Calcular", "Calculate")}
        </Button>
      </div>
      <p className="sr-only" aria-live="polite">
        {calculating ? tr("Calculando calorías", "Calculating calories") : ""}
      </p>
    </form>
  );
}

function ResultView({
  result,
  meal,
  onBack,
  onAdd,
}: {
  result: MealDescribeResponse;
  meal: Meal;
  onBack: () => void;
  onAdd: (items: DescribedItem[]) => void;
}) {
  const [items, setItems] = useState(result.items);
  const totals = sumMacros(items);
  const anyEstimated = items.some((i) => i.estimated);

  return (
    <div className="space-y-4 pt-1">
      <ul className="divide-y divide-line overflow-hidden rounded-2xl bg-raised/60">
        {items.map((item, index) => (
          <li key={`${item.name}-${index}`} className="flex items-center gap-1 py-2 pr-1.5 pl-3">
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{item.name}</p>
              <p className="truncate text-sm text-ink-2">
                {item.amountText}
                {item.estimated && ` · ${tr("aprox.", "approx.")}`}
                {item.foodId && ` · ${tr("tus valores", "your values")}`}
              </p>
              <MacroLine macros={item} className="mt-0.5" />
            </div>
            <span className="font-display text-sm font-bold tabular">{fmtKcal(item.kcal)} kcal</span>
            <IconButton
              label={tr(`Quitar ${item.name}`, `Remove ${item.name}`)}
              onClick={() => setItems((all) => all.filter((_, i) => i !== index))}
            >
              <X size={18} />
            </IconButton>
          </li>
        ))}
      </ul>

      {items.length === 0 ? (
        <p className="text-sm text-ink-2">{tr("Quitaste todo. Volvé y probá de nuevo.", "You removed everything. Go back and try again.")}</p>
      ) : (
        <div className="flex items-center justify-between">
          <MacroLine macros={totals} className="text-sm" />
          <span className="font-display text-xl font-bold tabular">{fmtKcal(totals.kcal)} kcal</span>
        </div>
      )}

      {result.notes && <Notice>{result.notes}</Notice>}
      {anyEstimated && (
        <Notice>
          {tr(
            "Son estimaciones de la IA. Si pesaste algo, decilo en gramos y sale más exacto.",
            "These are AI estimates. If you weighed something, say it in grams for a closer number.",
          )}
        </Notice>
      )}

      <div className="flex gap-2">
        <Button variant="secondary" onClick={onBack}>
          {tr("Editar", "Edit")}
        </Button>
        <Button className="flex-1" disabled={items.length === 0} onClick={() => onAdd(items)}>
          {tr(`Agregar a ${mealLabel(meal)}`, `Add to ${mealLabel(meal)}`)}
        </Button>
      </div>
    </div>
  );
}
