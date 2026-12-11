// Barras de macros: consumido vs objetivo, en el color fijo de cada macro sobre
// una pista del mismo tono lavado. El texto siempre en tinta, nunca en el color.

import type { CSSProperties } from "react";
import { KCAL_PER_GRAM, type MacroKey, type Macros } from "../../shared/nutrition";
import { perKg } from "../../shared/goal-quiz";
import { fmtG, fmtPerKg } from "../lib/format";
import { tr } from "../lib/i18n";

export function macroLabel(macro: MacroKey): string {
  if (macro === "proteinG") return tr("Proteína", "Protein");
  if (macro === "fatG") return tr("Grasa", "Fat");
  return tr("Carbos", "Carbs");
}

export function macroShort(macro: MacroKey): string {
  if (macro === "proteinG") return "P";
  if (macro === "fatG") return tr("G", "F");
  return "C";
}

export const MACRO_COLOR: Record<MacroKey, string> = {
  proteinG: "var(--protein)",
  fatG: "var(--fat)",
  carbsG: "var(--carbs)",
};

const MACRO_KEYS = ["proteinG", "fatG", "carbsG"] as const;

export function MacroDot({ macro, className = "" }: { macro: MacroKey; className?: string }) {
  return (
    <span
      aria-hidden
      className={`inline-block size-2.5 shrink-0 rounded-full ${className}`}
      style={{ background: MACRO_COLOR[macro] }}
    />
  );
}

function trackStyle(macro: MacroKey): CSSProperties {
  return { background: `color-mix(in oklab, ${MACRO_COLOR[macro]} 18%, transparent)` };
}

function fillStyle(macro: MacroKey, ratio: number): CSSProperties {
  const color = MACRO_COLOR[macro];
  return {
    width: `${Math.min(ratio, 1) * 100}%`,
    background: `linear-gradient(90deg, color-mix(in oklab, ${color} 72%, white), ${color})`,
    boxShadow: `0 0 12px -2px color-mix(in oklab, ${color} 70%, transparent)`,
  };
}

export function MacroMeter({
  macro,
  consumed,
  goal,
  compact,
  weightKg,
}: {
  macro: MacroKey;
  consumed: number;
  goal: number;
  compact?: boolean;
  /** Si viene, muestra también los gramos por kg de peso (consumido / objetivo). */
  weightKg?: number | null;
}) {
  const eaten = perKg(consumed, weightKg);
  const target = goal > 0 ? perKg(goal, weightKg) : null;
  const perKgText = eaten == null ? "" : `${fmtPerKg(eaten)}${target != null ? ` / ${fmtPerKg(target)}` : ""} g/kg`;
  const ratio = goal > 0 ? consumed / goal : 0;
  const left = goal - consumed;
  const status = goal <= 0 ? "" : left >= 0.5 ? tr(`Faltan ${fmtG(left)} g`, `${fmtG(left)} g to go`)
        : left > -0.5
          ? tr("Justo", "Right on")
          : tr(`${fmtG(-left)} g de más`, `${fmtG(-left)} g over`);

  if (compact) {
    return (
      <div className="min-w-0 rounded-2xl bg-raised/70 px-2.5 py-2.5 min-[400px]:px-3">
        <span className="flex min-w-0 items-center gap-1 text-[11px] font-bold tracking-normal text-ink-2 uppercase min-[400px]:gap-1.5 min-[400px]:tracking-wide">
          <MacroDot macro={macro} className="size-2" />
          <span className="truncate">{macroLabel(macro)}</span>
        </span>
        <p className="mt-1 truncate tabular" aria-label={`${macroLabel(macro)}: ${fmtG(consumed)} ${tr("de", "of")} ${fmtG(goal)} g`}>
          <span className="font-display text-xl font-bold">{fmtG(consumed)}</span>
          <span className="text-xs text-ink-2">{goal > 0 && ` / ${fmtG(goal)}`} g</span>
        </p>
        <div className="mt-1.5 h-1.5 rounded-full" style={trackStyle(macro)} aria-hidden>
          <div className="bar-fill h-full rounded-full" style={fillStyle(macro, ratio)} />
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="flex items-center gap-2 font-semibold">
          <MacroDot macro={macro} />
          {macroLabel(macro)}
        </span>
        <span className="text-sm text-ink-2 tabular">
          <span className="font-display text-lg font-bold text-ink">{fmtG(consumed)}</span>
          {goal > 0 && ` / ${fmtG(goal)}`} g
        </span>
      </div>
      <div
        role="meter"
        aria-label={macroLabel(macro)}
        aria-valuemin={0}
        aria-valuemax={Math.round(goal)}
        aria-valuenow={Math.round(consumed)}
        aria-valuetext={`${fmtG(consumed)} ${tr("de", "of")} ${fmtG(goal)} g. ${status}${perKgText ? `. ${perKgText}` : ""}`}
        className="mt-2 h-3 rounded-full"
        style={trackStyle(macro)}
      >
        <div className="bar-fill h-full rounded-full" style={fillStyle(macro, ratio)} />
      </div>
      {(status || perKgText) && (
        <div className="mt-1.5 flex items-baseline justify-between gap-3 text-xs text-ink-2 tabular">
          <span>{status}</span>
          {eaten != null && (
            <span className="shrink-0">
              <span className="font-semibold text-ink">{fmtPerKg(eaten)}</span>
              {target != null && ` / ${fmtPerKg(target)}`} g/kg
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/** Línea compacta "P 12 · G 3 · C 40" para filas de alimentos. */
export function MacroLine({ macros, className = "" }: { macros: Pick<Macros, MacroKey>; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 text-xs text-ink-2 tabular ${className}`}>
      {MACRO_KEYS.map((k) => (
        <span key={k} className="inline-flex items-center gap-1">
          <MacroDot macro={k} className="size-1.5" />
          {macroShort(k)} {fmtG(macros[k])}
        </span>
      ))}
    </span>
  );
}

/** Barra partida: qué parte de las kcal viene de cada macro. */
export function MacroSplit({ macros, className = "" }: { macros: Pick<Macros, MacroKey>; className?: string }) {
  const kcal = MACRO_KEYS.map((k) => Math.max(0, macros[k]) * KCAL_PER_GRAM[k]);
  const total = kcal.reduce((a, b) => a + b, 0);
  return (
    <div className={`flex h-2 gap-0.5 overflow-hidden rounded-full ${className}`} aria-hidden>
      {total <= 0 ? (
        <span className="flex-1 rounded-full bg-grid" />
      ) : (
        MACRO_KEYS.map((k, i) => (
          <span
            key={k}
            className="rounded-full transition-[flex-grow] duration-500 ease-spring"
            style={{ flexGrow: kcal[i] / total, flexBasis: 0, minWidth: kcal[i] > 0 ? 4 : 0, background: MACRO_COLOR[k] }}
          />
        ))
      )}
    </div>
  );
}
