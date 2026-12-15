// Calcula las calorías y macros de una comida descripta con palabras, con Claude.
// Usa la API key del Worker (secreto ANTHROPIC_API_KEY) o la del usuario, que se usa
// solo para ese pedido y no se guarda.

import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { L } from "../../shared/i18n";
import { MEAL_SYSTEM_PROMPT, type MealParse, MealParseSchema, mealUserText, type SavedFoodRef } from "../../shared/meal-ai";
import { ApiError } from "../lib/errors";
import type { LabelReader } from "./label-ai";

const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5-5";
/** Una comida de 25 ítems ocupa unos pocos miles de tokens; el resto es margen para razonar. */
const MAX_OUTPUT_TOKENS = 6000;
const TIMEOUT_MS = 60_000;

const errors = {
  needsClaude: () =>
    new ApiError(
      422,
      "meal_needs_claude",
      L("Describir comidas funciona con Claude. Cargá una API key de Claude en Ajustes.", "Describing meals works with Claude. Add a Claude API key in Settings."),
    ),
  badKey: () => new ApiError(422, "label_bad_key", L("Tu API key no funciona. Revisala en Ajustes.", "Your API key doesn't work. Check it in Settings.")),
  misconfigured: () =>
    new ApiError(503, "label_misconfigured", L("La IA no está bien configurada (API key).", "AI is misconfigured (API key).")),
  rateLimited: () =>
    new ApiError(429, "label_rate_limited", L("La IA está saturada. Probá de nuevo en un rato.", "The AI is busy. Try again in a while.")),
  timeout: () => new ApiError(504, "label_timeout", L("La IA tardó demasiado. Probá de nuevo.", "The AI took too long. Try again.")),
  failed: () =>
    new ApiError(502, "meal_failed", L("La IA no respondió bien. Probá de nuevo o cargalo a mano.", "The AI didn't respond properly. Try again or enter it manually.")),
  refused: () =>
    new ApiError(422, "meal_refused", L("No pude calcular esa descripción. Probá con otras palabras o cargalo a mano.", "I couldn't work that description out. Try different words or enter it manually.")),
  unreadable: () =>
    new ApiError(502, "meal_unreadable", L("No pude entender la respuesta. Probá de nuevo o cargalo a mano.", "I couldn't understand the answer. Try again or enter it manually.")),
};

export async function describeMeal(reader: LabelReader, text: string, foods: readonly SavedFoodRef[]): Promise<MealParse> {
  if (reader.provider !== "anthropic") throw errors.needsClaude();
  const client = new Anthropic({ apiKey: reader.apiKey, maxRetries: 1, timeout: TIMEOUT_MS });

  let response;
  try {
    response = await client.beta.messages.parse({
      model: reader.model || DEFAULT_ANTHROPIC_MODEL,
      max_tokens: MAX_OUTPUT_TOKENS,
      // Si el modelo declina por política, la API reintenta con el modelo de respaldo recomendado.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: betaZodOutputFormat(MealParseSchema) },
      system: MEAL_SYSTEM_PROMPT,
      messages: [{ role: "user", content: mealUserText(text, foods) }],
    });
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      throw reader.ownKey ? errors.badKey() : errors.misconfigured();
    }
    if (error instanceof Anthropic.RateLimitError) throw errors.rateLimited();
    if (error instanceof Anthropic.APIConnectionError) throw errors.timeout();
    if (error instanceof Anthropic.APIError) throw errors.failed();
    throw error;
  }

  if (response.stop_reason === "refusal") throw errors.refused();
  if (!response.parsed_output) throw errors.unreadable();
  return response.parsed_output;
}
