// Formato de números y fechas según el idioma (es-AR: 2.500 · 76,45; en-US: 2,500 · 76.45).

import { addDays, dayOfWeek, diffDays, type ISODate } from "../../shared/dates";
import { getLang, locale, tr } from "./i18n";

// Formateadores por idioma, creados una sola vez.
const formatters = new Map<string, ReturnType<typeof makeFormatters>>();
function makeFormatters(loc: string) {
  return {
    int: new Intl.NumberFormat(loc, { maximumFractionDigits: 0 }),
    one: new Intl.NumberFormat(loc, { maximumFractionDigits: 1 }),
    kg: new Intl.NumberFormat(loc, { minimumFractionDigits: 1, maximumFractionDigits: 2 }),
    perKg: new Intl.NumberFormat(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    delta: new Intl.NumberFormat(loc, { minimumFractionDigits: 1, maximumFractionDigits: 2, signDisplay: "exceptZero" }),
  };
}
function fmt() {
  const loc = locale();
  let f = formatters.get(loc);
  if (!f) {
    f = makeFormatters(loc);
    formatters.set(loc, f);
  }
  return f;
}

export const fmtInt = (n: number) => fmt().int.format(Math.round(n));
export const fmtKcal = (n: number) => fmt().int.format(Math.round(n));
/** Gramos de macros: enteros salvo cantidades chicas. */
export const fmtG = (n: number) => (Math.abs(n) < 10 ? fmt().one.format(n) : fmt().int.format(Math.round(n)));
export const fmtNum = (n: number) => fmt().one.format(n);
export const fmtKg = (n: number) => fmt().kg.format(n);
/** Gramos por kg de peso, con dos decimales: 1,76 y 1,8 se distinguen. */
export const fmtPerKg = (n: number) => fmt().perKg.format(n);
/** Centímetros con un decimal: 84,5. */
export const fmtCm = (n: number) => fmt().one.format(n);
export const fmtCmDelta = (n: number) => (Math.abs(n) < 0.05 ? fmt().one.format(0) : fmt().delta.format(Math.round(n * 10) / 10));
export const fmtKgDelta = (n: number) => (Math.abs(n) < 0.005 ? fmt().kg.format(0) : fmt().delta.format(n));

/** Acepta "76,45", "76.45", " 150 ". Devuelve null si no es un número. */
export function parseDecimal(value: string): number | null {
  const clean = value.trim().replace(/\s/g, "").replace(",", ".");
  if (clean === "" || !/^-?\d*\.?\d+$|^-?\d+\.$/.test(clean)) return null;
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
}

/** Número a texto editable ("76,45"). */
export function toInputValue(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "";
  const text = String(Math.round(n * 100) / 100);
  return getLang() === "en" ? text : text.replace(".", ",");
}

const WEEKDAYS = {
  es: ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"],
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
};
const WEEKDAYS_LONG = {
  es: ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"],
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
};
const WEEKDAY_LETTER = { es: ["D", "L", "M", "M", "J", "V", "S"], en: ["S", "M", "T", "W", "T", "F", "S"] };
const MONTHS = {
  es: ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"],
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
};

function parts(date: ISODate) {
  const [y, m, d] = date.split("-").map(Number);
  return { y, m, d };
}

/** "26 nov" / "Nov 26" */
export function fmtDayMonth(date: ISODate): string {
  const { m, d } = parts(date);
  const lang = getLang();
  return lang === "en" ? `${MONTHS.en[m - 1]} ${d}` : `${d} ${MONTHS.es[m - 1]}`;
}

/** "jue 26 nov" */
export function fmtShortDate(date: ISODate): string {
  return `${WEEKDAYS[getLang()][dayOfWeek(date)]} ${fmtDayMonth(date)}`;
}

/** "26/11/2026" (en inglés, "11/26/2026") */
export function fmtNumericDate(date: ISODate): string {
  const { y, m, d } = parts(date);
  const dd = String(d).padStart(2, "0");
  const mm = String(m).padStart(2, "0");
  return getLang() === "en" ? `${mm}/${dd}/${y}` : `${dd}/${mm}/${y}`;
}

export function weekdayLetter(date: ISODate): string {
  return WEEKDAY_LETTER[getLang()][dayOfWeek(date)];
}

export function weekdayLong(date: ISODate): string {
  return WEEKDAYS_LONG[getLang()][dayOfWeek(date)];
}

/** "Hoy", "Ayer", "Mañana" o "jue 26 nov". */
export function fmtRelativeDay(date: ISODate, today: ISODate): string {
  const diff = diffDays(date, today);
  if (diff === 0) return tr("Hoy", "Today");
  if (diff === -1) return tr("Ayer", "Yesterday");
  if (diff === 1) return tr("Mañana", "Tomorrow");
  const label = fmtShortDate(date);
  return parts(date).y === parts(today).y ? label : `${label} ${parts(date).y}`;
}

/** "24 – 30 nov" o "29 dic – 4 ene". */
export function fmtWeekRange(start: ISODate): string {
  const end = addDays(start, 6);
  const a = parts(start);
  const b = parts(end);
  if (a.m !== b.m) return `${fmtDayMonth(start)} – ${fmtDayMonth(end)}`;
  return getLang() === "en" ? `${MONTHS.en[b.m - 1]} ${a.d} – ${b.d}` : `${a.d} – ${b.d} ${MONTHS.es[b.m - 1]}`;
}

export function pluralize(n: number, one: string, many: string): string {
  return `${fmtInt(n)} ${n === 1 ? one : many}`;
}

/** Texto de la cantidad de un registro: "150 g", "1 porción (taza)". */
export function fmtQuantity(quantity: number, unit: "g" | "serving" | "quick", servingLabel?: string | null): string {
  if (unit === "quick") return tr("carga rápida", "quick add");
  if (unit === "g") return `${fmtNum(quantity)} g`;
  const n = fmtNum(quantity);
  const word = quantity === 1 ? tr("porción", "serving") : tr("porciones", "servings");
  return servingLabel ? `${n} ${word} (${servingLabel})` : `${n} ${word}`;
}

/** Quita acentos y pasa a minúsculas para buscar ("boloñesa" ≈ "bolonesa"). */
export function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}
