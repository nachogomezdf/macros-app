// API key propia para leer etiquetas (Claude u OpenAI). Vive solo en este
// dispositivo: se manda con cada lectura y el servidor no la guarda.

import { useSyncExternalStore } from "react";
import { AI_PROVIDERS, type AiProvider } from "../../shared/api";
import { useSession } from "./session";

export interface OwnAiKey {
  provider: AiProvider;
  apiKey: string;
}

const STORAGE_KEY = "macros.aiKey";
const listeners = new Set<() => void>();
let cached: OwnAiKey | null | undefined;

function read(): OwnAiKey | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<OwnAiKey>;
    if (typeof value.apiKey !== "string" || !AI_PROVIDERS.includes(value.provider as AiProvider)) return null;
    return { provider: value.provider as AiProvider, apiKey: value.apiKey };
  } catch {
    return null;
  }
}

export function getOwnAiKey(): OwnAiKey | null {
  if (cached === undefined) cached = read();
  return cached;
}

/** Guarda la key (o la borra con null). Devuelve false si el dispositivo no deja guardar. */
export function setOwnAiKey(value: OwnAiKey | null): boolean {
  let stored = true;
  try {
    if (value) localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    stored = false;
  }
  cached = stored ? value : null;
  for (const fn of listeners) fn();
  return stored;
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useOwnAiKey(): OwnAiKey | null {
  return useSyncExternalStore(subscribe, getOwnAiKey, () => null);
}

/** La lectura de etiquetas anda si la cuenta tiene lecturas incluidas o si el usuario cargó su key. */
export function useLabelScanAvailable(): boolean {
  const { labelScanEnabled, labelFree } = useSession();
  const included = labelScanEnabled && (labelFree.limit == null || labelFree.limit > 0);
  return useOwnAiKey() != null || included;
}

/** La clave propia que sirve para describir comidas: solo Claude (con OpenAI se usa lo incluido, si hay). */
export function claudeOwnKey(): OwnAiKey | null {
  const key = getOwnAiKey();
  return key?.provider === "anthropic" ? key : null;
}

/** Describir comidas anda con una key propia de Claude o con las lecturas incluidas de la cuenta. */
export function useMealAiAvailable(): boolean {
  const { labelScanEnabled, labelFree } = useSession();
  const included = labelScanEnabled && (labelFree.limit == null || labelFree.limit > 0);
  const own = useOwnAiKey();
  return own?.provider === "anthropic" || included;
}
