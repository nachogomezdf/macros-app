// Fotos de progreso: poses y límites. Las fotos son privadas: la app las achica antes
// de subirlas y el Worker las guarda en un bucket que nunca es público.

export const PHOTO_POSES = ["front", "side", "back"] as const;
export type PhotoPose = (typeof PHOTO_POSES)[number];

/** Tamaño máximo de una foto ya achicada (la app manda ~300 KB). */
export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
/** Lado largo al que la app achica la foto antes de subirla. */
export const PHOTO_MAX_EDGE = 1600;
