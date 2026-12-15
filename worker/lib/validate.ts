import { zValidator } from "@hono/zod-validator";
import type { ValidationTargets } from "hono";
import { z } from "zod";
import { requestLang } from "./lang";
import { ApiError } from "./errors";

const enErrors = z.locales.en().localeError;

/** Mensajes propios de los esquemas (en castellano) → inglés. */
const CUSTOM_EN: Record<string, string> = {
  "Fecha inválida (YYYY-MM-DD)": "Invalid date (YYYY-MM-DD)",
  "El código de barras debe tener entre 6 y 14 dígitos": "The barcode must have 6 to 14 digits",
  "La contraseña debe tener al menos 8 caracteres": "The password must have at least 8 characters",
  "Zona horaria inválida": "Invalid time zone",
  "Hora inválida (HH:MM)": "Invalid time (HH:MM)",
  "Poné un nombre": "Enter a name",
  "Indicá qué es una porción (gramos o descripción)": "Say what a serving is (grams or description)",
  "Escribí qué comiste": "Write what you ate",
  "Es muy largo: dividilo en dos comidas": "That's too long: split it into two meals",
};

/** Validador de Hono que responde 400 con los errores por campo, en el idioma del pedido. */
export function validate<T extends z.ZodType, Target extends keyof ValidationTargets>(target: Target, schema: T) {
  return zValidator(target, schema, (result, c) => {
    if (result.success) return;
    let issues = result.error.issues;
    const en = requestLang(c) === "en";
    if (en) {
      const again = schema.safeParse(result.data, { error: enErrors });
      if (!again.success) issues = again.error.issues;
    }
    const fields: Record<string, string> = {};
    for (const issue of issues) {
      const key = issue.path.join(".") || "_";
      fields[key] ??= en ? (CUSTOM_EN[issue.message] ?? issue.message) : issue.message;
    }
    const first = Object.values(fields)[0] ?? (en ? "Invalid data" : "Datos inválidos");
    throw new ApiError(400, "validation_error", first, fields);
  });
}
