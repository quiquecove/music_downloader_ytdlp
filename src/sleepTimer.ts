/**
 * Temporizador de apagado: para la música pasado un rato o al acabar la canción. Aquí solo están
 * las cuentas; usePlayer.ts lo comprueba y pausa. No se guarda: al cerrar la app se olvida.
 */
export type SleepTimer = { kind: "time"; endsAt: number } | { kind: "track" };

/** Opciones del menú, en minutos. */
export const SLEEP_MINUTES = [15, 30, 45, 60, 90];
export const MAX_SLEEP_MINUTES = 720;
/** El volumen baja poco a poco durante este tiempo antes de parar (ms). */
export const SLEEP_FADE = 15_000;

/** Temporizador de `minutes` minutos, o null si no es una duración válida. */
export function sleepIn(minutes: number, now = Date.now()): SleepTimer | null {
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > MAX_SLEEP_MINUTES) return null;
  return { kind: "time", endsAt: now + minutes * 60_000 };
}

/** Milisegundos que faltan (0 si ya ha pasado), o null si no va por tiempo. */
export function sleepRemaining(timer: SleepTimer | null, now = Date.now()) {
  return timer?.kind === "time" ? Math.max(0, timer.endsAt - now) : null;
}

/** Volumen (0 a 1) que toca según lo que falta. */
export const sleepVolume = (remaining: number) => Math.min(1, Math.max(0, remaining / SLEEP_FADE));

/** "1 h 05 min", "12 min" o, en el último minuto, "40 s". */
export function formatRemaining(ms: number) {
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}
