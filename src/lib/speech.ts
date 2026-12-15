// Dictado con el reconocimiento de voz del navegador (Web Speech API). Donde no
// existe (o no deja usarlo) queda el dictado del teclado del teléfono.

import { useCallback, useEffect, useRef, useState } from "react";
import { getLang } from "./i18n";

interface RecognitionResult {
  readonly length: number;
  readonly [index: number]: { readonly transcript: string };
}
interface RecognitionEvent {
  readonly results: { readonly length: number; readonly [index: number]: RecognitionResult };
}
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const speechSupported = () => recognitionCtor() != null;

/** Errores que significan "este dispositivo no deja dictar acá" (no vale reintentar). */
const BLOCKED = new Set(["not-allowed", "service-not-allowed", "language-not-supported"]);

/**
 * Dictado: `onText` recibe el texto dictado hasta el momento (se va corrigiendo
 * mientras se habla). `onError` avisa si falló; `blocked` es true si no deja usarlo.
 */
export function useSpeechInput(onText: (spoken: string) => void, onError: (blocked: boolean) => void) {
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);
  const handlers = useRef({ onText, onError });
  handlers.current = { onText, onError };

  const stop = useCallback(() => rec.current?.stop(), []);

  const start = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor) return handlers.current.onError(true);
    const r = new Ctor();
    r.lang = getLang() === "en" ? "en-US" : "es-AR";
    r.interimResults = true;
    r.continuous = false;
    r.onresult = (e) => {
      let spoken = "";
      for (let i = 0; i < e.results.length; i++) spoken += e.results[i][0].transcript;
      handlers.current.onText(spoken.trim());
    };
    r.onerror = (e) => {
      // "no-speech" y "aborted" son normales (no dijo nada, o paró él).
      if (e.error !== "no-speech" && e.error !== "aborted") handlers.current.onError(BLOCKED.has(e.error));
    };
    r.onend = () => {
      setListening(false);
      if (rec.current === r) rec.current = null;
    };
    rec.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      rec.current = null;
      handlers.current.onError(false);
    }
  }, []);

  // Al cerrar la hoja se corta el micrófono.
  useEffect(() => () => rec.current?.abort(), []);

  return { listening, start, stop };
}
