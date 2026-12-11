// Plan de entrenamiento: interpreta la pestaña del Excel (formato de la rutina mensual)
// y la convierte en días, ejercicios y metas por semana. Solo lee: nunca toca el Excel.

import type { XlsxBook, XlsxSheet } from "./xlsx";

export const MUSCLE_GROUPS = [
  "Pecho",
  "Espalda",
  "Triceps",
  "Biceps",
  "Cuadriceps",
  "Isquios",
  "Gemelos",
  "Abdomen",
  "Deltoide Medio",
  "Deltoide Anterior",
  "Deltoide Posterior",
  "Gluteos",
] as const;
export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];

/** Misma paleta que el Excel, en el mismo orden que MUSCLE_GROUPS. */
export const MUSCLE_COLORS: Record<MuscleGroup, string> = {
  Pecho: "#4285F4",
  Espalda: "#EA4335",
  Triceps: "#FBBC04",
  Biceps: "#34A853",
  Cuadriceps: "#FF6D01",
  Isquios: "#46BDC6",
  Gemelos: "#7BAAF7",
  Abdomen: "#F07B72",
  "Deltoide Medio": "#FCD04F",
  "Deltoide Anterior": "#71C287",
  "Deltoide Posterior": "#FF994D",
  Gluteos: "#7ED1D7",
};

export const PLAN_WEEKS = 4;

export type SetRole = "top" | "backoff" | "normal";

export interface SetGroup {
  role: SetRole;
  sets: number;
  repsMin: number | null;
  repsMax: number | null;
  weightKg: number | null;
}

export interface PlanTarget {
  week: number;
  groups: SetGroup[];
  /** La última serie termina con drop set. */
  dropSet: boolean;
  rirMax: number | null;
  rirMin: number | null;
  /** RIR en texto ("Suave", "Baja"…): entonces rirMax/rirMin quedan null. */
  intensityLabel: string | null;
  /** Ejercicios de cardio: duración en minutos [mín, máx]. */
  durationMin: [number, number] | null;
  /** Nota de las reps, como "+1 negativa". */
  repsNote: string | null;
}

export interface PlanExercise {
  /** Clave estable dentro de la versión del plan: "d1.3", y "d3.1a" / "d3.1b" en biseries. */
  key: string;
  order: number;
  /** Nombre limpio, sin peso ni nota: une el ejercicio entre meses. */
  name: string;
  rawName: string;
  muscleGroup: MuscleGroup | null;
  /** Color de la letra del nombre en el Excel (RRGGBB). */
  fontColor: string | null;
  restSec: [number, number] | null;
  optional: boolean;
  note: string | null;
  /** Pesos del nombre en kg; el primero es el del top set. */
  weightsKg: number[];
  supersetGroup: string | null;
  isCardio: boolean;
  /** Una por semana (1 a 4). */
  targets: PlanTarget[];
}

export interface PlanDay {
  dayNumber: number;
  name: string;
  subtitle: string | null;
  isCardio: boolean;
  optional: boolean;
  exercises: PlanExercise[];
}

export interface LegendRow {
  group: string;
  color: string | null;
  /** Volumen semanal del Excel (semanas 1 a 4); null si la celda no es un número. */
  volume: (number | null)[];
}

export interface ParsedPlan {
  sheetName: string;
  phase: string | null;
  title: string | null;
  notes: string | null;
  days: PlanDay[];
  legend: LegendRow[];
  /** Cosas raras que se encontraron pero no impidieron leer el plan. */
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

export const normalizeName = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

const num = (s: string) => Number(s.replace(",", "."));

/** Valor de celda como texto limpio: 4.0 → "4", "  " → "". */
export function cellText(v: string | number | null | undefined): string {
  if (v == null) return "";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000);
  return v.replace(/\s+/g, " ").trim();
}

export function canonicalGroup(name: string): MuscleGroup | null {
  const n = normalizeName(name);
  return MUSCLE_GROUPS.find((g) => normalizeName(g) === n) ?? null;
}

// ---------------------------------------------------------------------------
// Gramática de las celdas
// ---------------------------------------------------------------------------

/** "2 - 3 '" → [120, 180]; "45 '' - 1 '" → [45, 60]; "1 - 1,5 '" → [60, 90]; "-" → null. */
export function parseRest(raw: string): [number, number] | null {
  const s = raw.replace(/[’‘`´]/g, "'").replace(/″|"/g, "''").replace(/′/g, "'");
  const parts = [...s.matchAll(/(\d+(?:[.,]\d+)?)\s*('{1,2})?/g)].map((m) => ({ value: num(m[1]), unit: m[2] ?? null }));
  if (parts.length === 0) return null;
  // Las partes sin unidad toman la de la siguiente ("2 - 3 '": las dos en minutos).
  let unit: string | null = "'";
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i].unit) unit = parts[i].unit;
    else parts[i].unit = unit;
  }
  const secs = parts.map((p) => Math.round(p.unit === "''" ? p.value : p.value * 60));
  const min = Math.min(...secs);
  const max = Math.max(...secs);
  return [min, max];
}

export interface RepsInfo {
  min: number | null;
  max: number | null;
  durationMin: [number, number] | null;
  note: string | null;
}

/** "10 a 12" → 10-12; "12" → 12-12; "2-3 + 1 neg." → 2-3 "+1 negativa"; "40 min" → duración. */
export function parseReps(raw: string): RepsInfo {
  const s = raw.trim();
  const empty: RepsInfo = { min: null, max: null, durationMin: null, note: null };
  if (!s || s === "-") return empty;
  const [main, ...rest] = s.split("+");
  let note: string | null = null;
  if (rest.length) {
    const extra = rest.join("+").trim();
    const neg = /^(\d+)\s*neg/i.exec(extra);
    note = neg ? `+${neg[1]} negativa${neg[1] === "1" ? "" : "s"}` : `+${extra}`;
  }
  const m = /(\d+(?:[.,]\d+)?)(?:\s*(?:-|–|a)\s*(\d+(?:[.,]\d+)?))?/i.exec(main);
  if (!m) return { ...empty, note: s };
  const a = num(m[1]);
  const b = m[2] ? num(m[2]) : a;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  if (/min/i.test(main)) return { min: null, max: null, durationMin: [lo, hi], note };
  return { min: Math.round(lo), max: Math.round(hi), durationMin: null, note };
}

export interface RirInfo {
  max: number | null;
  min: number | null;
  label: string | null;
}

/** "3 a 2" → {3, 2}; "1 o 0" → {1, 0}; "0 o FALLO" / "FALLO" → {0, 0}; "Suave" → etiqueta. */
export function parseRir(raw: string): RirInfo {
  const s = raw.trim();
  if (!s || s === "-") return { max: null, min: null, label: null };
  const values: number[] = [];
  for (const token of s.split(/\s+(?:a|o)\s+|\s*[-–/]\s*/i)) {
    if (/^\d+(?:[.,]\d+)?$/.test(token)) values.push(num(token));
    else if (/fallo/i.test(token)) values.push(0);
  }
  if (values.length === 0) return { max: null, min: null, label: s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() };
  return { max: Math.max(...values), min: Math.min(...values), label: null };
}

export interface SeriesInfo {
  groups: { role: SetRole; sets: number; repsMin: number | null; repsMax: number | null }[];
  dropSet: boolean;
  superset: boolean;
  durationMin: [number, number] | null;
  repsNote: string | null;
}

/**
 * Celda de series (+ la de reps cuando hace falta):
 * "3" · "4 + DS" · "1 x 4-5 // 2 x 6-8" · "1 x 10-12 // 3 x 12-15 // DS" · "3 (BISERIE)".
 */
export function parseSeries(seriesRaw: string, repsRaw: string): SeriesInfo | null {
  let s = seriesRaw.trim();
  if (!s || s === "-") return null;
  const superset = /biserie/i.test(s);
  s = s.replace(/\(?\s*biserie\s*\)?/i, "").trim();
  const dropSet = /(^|[\s+/])DS\b/i.test(s);
  s = s.replace(/\+\s*DS\b/gi, "").trim();

  if (/\d\s*x\s*\d/i.test(s)) {
    const parts = s
      .split("//")
      .map((p) => p.trim())
      .filter((p) => p && !/^DS$/i.test(p));
    const groups: SeriesInfo["groups"] = [];
    for (const part of parts) {
      const m = /^(\d+)\s*x\s*(\d+)(?:\s*(?:-|–|a)\s*(\d+))?/i.exec(part);
      if (!m) continue;
      const a = Number(m[2]);
      const b = m[3] ? Number(m[3]) : a;
      groups.push({ role: "backoff", sets: Number(m[1]), repsMin: Math.min(a, b), repsMax: Math.max(a, b) });
    }
    if (groups.length === 0) return null;
    if (groups.length === 1) groups[0].role = "normal";
    else groups[0].role = "top";
    return { groups, dropSet, superset, durationMin: null, repsNote: null };
  }

  const sets = Number.parseInt(s, 10);
  if (!Number.isFinite(sets)) return null;
  const reps = parseReps(repsRaw);
  return {
    groups: [{ role: "normal", sets, repsMin: reps.min, repsMax: reps.max }],
    dropSet,
    superset,
    durationMin: reps.durationMin,
    repsNote: reps.note,
  };
}

export interface NameInfo {
  name: string;
  weightsKg: number[];
  note: string | null;
  optional: boolean;
}

const WEIGHT_LIST = String.raw`\d+(?:[.,]\d+)?(?:\s*[-\s]\s*\d+(?:[.,]\d+)?)*`;

/**
 * "Press banca con barra 55-50kg" → nombre + pesos [55, 50].
 * "Peso muerto convencional 70kg (máx. de discos)" → nota. "(opcional)" → optional.
 * Pestañas viejas: "15-12-10kg", "40 35 30kg" y listas sin "kg" de dos o más pesos.
 */
export function parseName(raw: string): NameInfo {
  let s = raw.replace(/\s+/g, " ").trim();
  let note: string | null = null;
  let optional = false;
  const paren = /\s*\(([^)]*)\)\s*$/.exec(s);
  if (paren) {
    s = s.slice(0, paren.index).trim();
    const inside = paren[1].trim();
    if (/opcional/i.test(inside)) {
      optional = true;
      const rest = inside.replace(/,?\s*opcional\s*,?/i, "").trim();
      note = rest || null;
    } else note = inside || null;
  }
  let weightsKg: number[] = [];
  const withKg = new RegExp(String.raw`^(.+?)\s+(${WEIGHT_LIST})\s*kg\.?$`, "i").exec(s);
  const noKg = new RegExp(String.raw`^(.+?)\s+(\d+(?:[.,]\d+)?(?:\s*[-\s]\s*\d+(?:[.,]\d+)?)+)$`).exec(s);
  const m = withKg ?? noKg;
  if (m) {
    s = m[1];
    weightsKg = m[2]
      .split(/\s*[-\s]\s*/)
      .filter(Boolean)
      .map(num);
  }
  // "Press banca con máquina con 65-60kg": el "con" final no es parte del nombre.
  while (/\s(con|de|a)$/i.test(s)) s = s.replace(/\s(con|de|a)$/i, "");
  return { name: s.trim(), weightsKg, note, optional };
}

// ---------------------------------------------------------------------------
// Lectura de la pestaña
// ---------------------------------------------------------------------------

const DAY_RE = /^D[ÍI]A\s*(\d+)\s*[:.-]\s*(.+)$/i;
const WEEK_COLS = [5, 9, 13, 17]; // E, I, M, Q (series); reps y RIR van a la derecha.
const COL = { B: 2, C: 3, D: 4, E: 5, U: 21, V: 22 };

const upper = (s: string) => s.toUpperCase();

function readLegend(sh: XlsxSheet): LegendRow[] {
  for (let r = 1; r <= sh.maxRow; r++) {
    if (upper(cellText(sh.at(r, COL.U)?.v)) !== "GRUPO MUSCULAR") continue;
    const rows: LegendRow[] = [];
    for (let rr = r + 1; rr <= sh.maxRow; rr++) {
      const cell = sh.at(rr, COL.U);
      const name = cellText(cell?.v);
      if (!name) break;
      const volume: (number | null)[] = [];
      for (let w = 0; w < PLAN_WEEKS; w++) {
        const v = sh.at(rr, COL.V + w)?.v;
        volume.push(typeof v === "number" ? v : /^\d+$/.test(cellText(v)) ? Number(cellText(v)) : null);
      }
      rows.push({ group: canonicalGroup(name) ?? name, color: cell?.color ?? null, volume });
    }
    return rows;
  }
  return [];
}

/**
 * Grupo por el nombre del ejercicio. Va antes que el color de la letra, que en el Excel
 * no siempre coincide con la leyenda (los abdominales pintados como isquios, por ejemplo).
 */
const NAME_RULES: [RegExp, MuscleGroup][] = [
  [/abdominal|crunch|plancha|pallof|rodillas al pecho|elevaci[oó]n(es)? de piernas|rueda abdominal/, "Abdomen"],
  [/gemelo|pantorrilla/, "Gemelos"],
  [/hip thrust|gl[uú]teo|patada de gl/, "Gluteos"],
  [/femoral|rumano|peso muerto/, "Isquios"],
  [/sentadilla|prensa|cu[aá]driceps|zancada|estocada|b[uú]lgara|goblet|hack/, "Cuadriceps"],
  [/p[aá]jaro|face pull|posterior|vuelos? invertid/, "Deltoide Posterior"],
  [/elevaci[oó]n(es)? laterales?|laterales/, "Deltoide Medio"],
  [/press militar|press de hombro|arnold|elevaci[oó]n(es)? frontal/, "Deltoide Anterior"],
  [/tr[ií]cep|franc[eé]s|katana|fondos|patada de tr/, "Triceps"],
  [/curl|b[ií]cep/, "Biceps"],
  [/remo|jal[oó]n|dominada|pull ?over|pulldown/, "Espalda"],
  [/press|apertura|peck|pec deck|pecho|flexiones|cruce de poleas/, "Pecho"],
];

export function guessGroupByName(name: string): MuscleGroup | null {
  const n = normalizeName(name);
  for (const [re, g] of NAME_RULES) if (re.test(n) || re.test(name.toLowerCase())) return g;
  return null;
}

/** Color → grupo, solo con colores que identifican a un único grupo de la leyenda. */
function colorMap(legend: LegendRow[]): Map<string, MuscleGroup> {
  const counts = new Map<string, number>();
  for (const l of legend) if (l.color) counts.set(l.color, (counts.get(l.color) ?? 0) + 1);
  const out = new Map<string, MuscleGroup>();
  for (const l of legend) {
    const g = canonicalGroup(l.group);
    if (g && l.color && counts.get(l.color) === 1) out.set(l.color, g);
  }
  return out;
}

const isBlockHeader = (sh: XlsxSheet, r: number) =>
  upper(cellText(sh.at(r, COL.B)?.v)) === "DESCANSO" && upper(cellText(sh.at(r, COL.C)?.v)) === "ORDEN";

export function parsePlanSheet(sh: XlsxSheet): ParsedPlan {
  const warnings: string[] = [];
  const phase = cellText(sh.cell("B2")?.v) || null;
  const title = cellText(sh.cell("B3")?.v) || null;
  const legend = readLegend(sh);
  const colors = colorMap(legend);
  const days: PlanDay[] = [];
  const notes: string[] = [];
  let lastDay = 0;

  for (let r = 1; r <= sh.maxRow; r++) {
    const b = cellText(sh.at(r, COL.B)?.v);
    if (/^SOBRECARGA PROGRESIVA/i.test(b)) {
      notes.push(b);
      // Las filas de abajo que siguen con texto son parte de la nota.
      for (let rr = r + 1; rr <= sh.maxRow; rr++) {
        const more = cellText(sh.at(rr, COL.B)?.v);
        if (!more || DAY_RE.test(more) || isBlockHeader(sh, rr)) break;
        notes.push(more);
        r = rr;
      }
      continue;
    }
    if (!isBlockHeader(sh, r) || isBlockHeader(sh, r - 1)) continue;

    // Encabezado del bloque: la fila de arriba dice "DÍA n: NOMBRE".
    const subtitle = cellText(sh.at(r, COL.D)?.v) || null;
    const titleRow = cellText(sh.at(r - 1, COL.B)?.v);
    const dm = DAY_RE.exec(titleRow);
    let dayNumber: number;
    let name: string;
    if (dm) {
      dayNumber = Number(dm[1]);
      name = dm[2].trim();
    } else {
      dayNumber = lastDay + 1;
      name = (subtitle?.split(":").slice(1).join(":").trim() || subtitle || `Día ${dayNumber}`).split(" - ")[0].trim();
      warnings.push(`Fila ${r - 1}: falta el título "DÍA ${dayNumber}: …"; se usó "${name}".`);
    }
    lastDay = dayNumber;

    // Fila de SERIES / REPS / RIR (la de abajo del encabezado).
    let first = r + 1;
    while (first <= sh.maxRow && upper(cellText(sh.at(first, COL.E)?.v)) !== "SERIES" && first <= r + 2) first++;
    first++;

    const exercises: PlanExercise[] = [];
    let prevOrder: number | null = null;
    for (let rr = first; rr <= sh.maxRow; rr++) {
      const orderText = cellText(sh.at(rr, COL.C)?.v);
      const dCell = sh.at(rr, COL.D);
      const rawName = cellText(dCell?.v);
      if (!orderText && !rawName) break;
      if (isBlockHeader(sh, rr) || DAY_RE.test(cellText(sh.at(rr, COL.B)?.v))) break;
      if (!rawName) continue;
      const order: number = Number.parseInt(orderText, 10) || (prevOrder ?? 0) + 1;
      const info = parseName(rawName);
      const rest = parseRest(cellText(sh.at(rr, COL.B)?.v));

      const targets: PlanTarget[] = [];
      let superset = false;
      for (let w = 0; w < PLAN_WEEKS; w++) {
        const c = WEEK_COLS[w];
        const seriesText = cellText(sh.at(rr, c)?.v);
        const repsText = cellText(sh.at(rr, c + 1)?.v);
        const rirText = cellText(sh.at(rr, c + 2)?.v);
        const series = parseSeries(seriesText, repsText);
        if (!series) {
          if (seriesText) warnings.push(`${name} · ${info.name}, semana ${w + 1}: no se entendió "${seriesText}".`);
          targets.push({ week: w + 1, groups: [], dropSet: false, rirMax: null, rirMin: null, intensityLabel: null, durationMin: null, repsNote: null });
          continue;
        }
        superset ||= series.superset;
        const rir = parseRir(rirText);
        const top = info.weightsKg[0] ?? null;
        const backoff = info.weightsKg[1] ?? top;
        targets.push({
          week: w + 1,
          groups: series.groups.map((g) => ({ ...g, weightKg: g.role === "backoff" ? backoff : top })),
          dropSet: series.dropSet,
          rirMax: rir.max,
          rirMin: rir.min,
          intensityLabel: rir.label,
          durationMin: series.durationMin,
          repsNote: series.repsNote,
        });
      }

      const isCardio = targets.some((t) => t.durationMin != null) || (rest == null && targets.every((t) => t.intensityLabel != null || t.groups.length === 0));
      const fontColor = dCell?.color ?? null;
      exercises.push({
        key: `d${dayNumber}.${order}`,
        order,
        name: info.name,
        rawName,
        muscleGroup: isCardio ? null : (guessGroupByName(info.name) ?? (fontColor ? colors.get(fontColor) : undefined) ?? null),
        fontColor,
        restSec: rest,
        optional: info.optional,
        note: info.note,
        weightsKg: info.weightsKg,
        supersetGroup: superset ? `d${dayNumber}.${order}` : null,
        isCardio,
        targets,
      });
      prevOrder = order;
    }

    // Biseries: dos filas con el mismo orden → mismo grupo y claves "a" / "b".
    const byOrder = new Map<number, PlanExercise[]>();
    for (const e of exercises) byOrder.set(e.order, [...(byOrder.get(e.order) ?? []), e]);
    for (const [order, list] of byOrder) {
      if (list.length < 2) continue;
      list.forEach((e, i) => {
        e.key = `d${dayNumber}.${order}${String.fromCharCode(97 + i)}`;
        e.supersetGroup = `d${dayNumber}.${order}`;
      });
    }

    const optional = /opcional/i.test(name);
    const isCardio = /cardio/i.test(name) || (exercises.length > 0 && exercises.every((e) => e.isCardio));
    days.push({ dayNumber, name, subtitle, isCardio, optional, exercises });
  }

  if (days.length === 0) warnings.push("No se encontró ningún bloque \"DÍA n\" en la pestaña.");
  return { sheetName: sh.name, phase, title, notes: notes.length ? notes.join("\n") : null, days, legend, warnings };
}

/** Pestaña por defecto: la primera visible. */
export function defaultSheet(book: XlsxBook): string | null {
  return book.sheets.find((s) => s.visible)?.name ?? book.sheets[0]?.name ?? null;
}

export function parsePlan(book: XlsxBook, sheetName?: string | null): ParsedPlan {
  const name = sheetName && book.sheets.some((s) => s.name === sheetName) ? sheetName : defaultSheet(book);
  if (!name) throw new Error("El archivo no tiene pestañas");
  return parsePlanSheet(book.sheet(name));
}

// ---------------------------------------------------------------------------
// Consultas sobre el plan
// ---------------------------------------------------------------------------

export const totalSets = (t: PlanTarget) => t.groups.reduce((n, g) => n + g.sets, 0);

/** Series directas por grupo muscular en una semana del plan (como la tabla de volumen del Excel). */
export function plannedVolume(plan: Pick<ParsedPlan, "days">, week: number, groupOf?: (e: PlanExercise) => string | null): Record<string, number> {
  const out: Record<string, number> = {};
  for (const day of plan.days) {
    if (day.isCardio) continue;
    for (const e of day.exercises) {
      const g = groupOf ? groupOf(e) : e.muscleGroup;
      if (!g || e.isCardio) continue;
      const t = e.targets[week - 1];
      if (!t) continue;
      out[g] = (out[g] ?? 0) + totalSets(t);
    }
  }
  return out;
}

export function findPlanExercise(plan: Pick<ParsedPlan, "days">, key: string): { day: PlanDay; exercise: PlanExercise } | null {
  for (const day of plan.days) for (const exercise of day.exercises) if (exercise.key === key) return { day, exercise };
  return null;
}
