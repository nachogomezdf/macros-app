// Con qué clave se hace una llamada a la IA (leer una etiqueta, describir una comida):
// la del usuario si la mandó, o la del servidor dentro del cupo. Un solo lugar para
// que las dos funciones compartan el mismo cupo mensual y diario.

import { eq } from "drizzle-orm";
import type { Context } from "hono";
import type { AiProvider } from "../../shared/api";
import { L } from "../../shared/i18n";
import { schema } from "../db/client";
import type { LabelReader } from "../services/label-ai";
import type { AppEnv } from "../types";
import { dailyUsage, isPaidUser, isUnlimitedEmail, labelAccess, monthlyLimitFor, monthlyUsage, recordUsage } from "./ai-quota";
import { ApiError } from "./errors";

export async function resolveAiReader(c: Context<AppEnv>, provider: AiProvider | undefined, apiKey: string | undefined): Promise<LabelReader> {
  if (provider != null && apiKey != null) {
    // Clave del usuario: sin cupo, y no se guarda ni se registra.
    return { provider, apiKey, ownKey: true, model: provider === "openai" ? c.env.OPENAI_MODEL : c.env.ANTHROPIC_MODEL };
  }

  const db = c.get("db");
  const userId = c.get("userId");
  const [[user], paid, monthUsed, dayUsed] = await Promise.all([
    db.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, userId)).limit(1),
    isPaidUser(db, userId),
    monthlyUsage(db, userId),
    dailyUsage(db, userId),
  ]);
  const freeLimit = monthlyLimitFor(c.env, paid);
  const dailyLimit = Number(c.env.AI_DAILY_LIMIT) || 40;
  const access = labelAccess({
    ownKey: false,
    serverKey: Boolean(c.env.ANTHROPIC_API_KEY),
    unlimited: isUnlimitedEmail(c.env.AI_UNLIMITED_EMAILS, user?.email ?? ""),
    monthUsed,
    dayUsed,
    freeLimit,
    dailyLimit,
  });
  if (access.via === "denied") {
    if (access.reason === "disabled") {
      throw new ApiError(503, "label_disabled", L("La lectura con IA incluida está apagada. Cargá tu propia API key en Ajustes.", "Included AI reading is off. Add your own API key in Settings."));
    }
    if (access.reason === "daily_limit") {
      throw new ApiError(429, "label_daily_limit", L(`Llegaste al límite de ${dailyLimit} lecturas por día. Cargalo a mano.`, `You reached the limit of ${dailyLimit} reads per day. Enter it manually.`));
    }
    if (freeLimit === 0) {
      throw new ApiError(429, "label_not_included", L("Tu cuenta no incluye lecturas con IA. Cargá tu propia API key en Ajustes, o cargalo a mano.", "Your account doesn't include AI reads. Add your own API key in Settings, or enter it manually."));
    }
    throw new ApiError(
      429,
      "label_free_limit",
      L(
        `Usaste las ${freeLimit} lecturas incluidas de este mes. Cargá tu propia API key en Ajustes para seguir, o cargalo a mano.`,
        `You used this month's ${freeLimit} included reads. Add your own API key in Settings to keep going, or enter it manually.`,
      ),
    );
  }
  // Se cuenta el intento: cada llamada a la IA cuesta, salga bien o no.
  await recordUsage(db, userId);
  return { provider: "anthropic", apiKey: c.env.ANTHROPIC_API_KEY, ownKey: false, model: c.env.ANTHROPIC_MODEL };
}
