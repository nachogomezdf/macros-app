// Recordatorio de creatina: tres avisos por día, hora local del usuario, mientras
// no haya marcado el check.

/** Minutos desde la medianoche de cada turno: 18:00, 22:00 y 23:50. */
export const CREATINE_SLOTS = [18 * 60, 22 * 60, 23 * 60 + 50] as const;

/** "18:00" */
export function slotLabel(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** Aviso semanal de medidas y fotos: 10:00 locales del día elegido. */
export const MEASURE_REMINDER_MINUTES = 10 * 60;
