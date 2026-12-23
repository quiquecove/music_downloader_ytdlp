import { invoke } from "@tauri-apps/api/core";

/** Ajustes de reproducción (se recuerdan entre sesiones). */
export interface PlayerSettings {
  /** Igualar el volumen entre canciones (sonoridad EBU R128). */
  normalize: boolean;
  /** Fundido corto al pausar y al reanudar, en lugar de un corte seco. */
  fade: boolean;
  /** Al acabar la cola: parar o seguir con canciones de la biblioteca al azar. */
  endOfQueue: "stop" | "library";
  /** Aviso del sistema con cada canción nueva, si la ventana no está delante. */
  notify: boolean;
}

export const DEFAULT_SETTINGS: PlayerSettings = { normalize: true, fade: true, endOfQueue: "stop", notify: false };

/**
 * Referencia de sonoridad (la de ReplayGain 2.0). La música actual suele estar entre -14 y -8
 * LUFS, así que casi todo se baja un poco; lo que está por debajo se deja como está (el `<audio>`
 * no puede subir el volumen por encima de 1).
 */
export const REFERENCE_LUFS = -18;

/** Multiplicador de volumen para una canción de `lufs` (entre 0.1 y 1). */
export function gainFor(lufs: number | null | undefined) {
  if (lufs == null || !Number.isFinite(lufs)) return 1;
  return Math.min(1, Math.max(0.1, 10 ** ((REFERENCE_LUFS - lufs) / 20)));
}

export const trackLoudness = (path: string) => invoke<number>("track_loudness", { path });

const KEY = "playerSettings";

export function loadSettings(): PlayerSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    const s = { ...DEFAULT_SETTINGS };
    for (const k of ["normalize", "fade", "notify"] as const) {
      if (typeof raw[k] === "boolean") s[k] = raw[k];
    }
    if (raw.endOfQueue === "stop" || raw.endOfQueue === "library") s.endOfQueue = raw.endOfQueue;
    return s;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: PlayerSettings) {
  localStorage.setItem(KEY, JSON.stringify(s));
}
