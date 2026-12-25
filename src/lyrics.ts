import { invoke } from "@tauri-apps/api/core";
import type { Track } from "./library";

/** Lo que devuelve `lyrics.rs`. Sin `synced`, `plain` ni `instrumental`: no hay letra. */
export interface Lyrics {
  /** Texto LRC, con tiempos. */
  synced: string | null;
  plain: string | null;
  instrumental: boolean;
  source: "file" | "tags" | "lrclib" | null;
}

export interface LyricLine {
  /** Segundos. */
  time: number;
  /** Vacío en los tramos sin voz. */
  text: string;
}

export const fetchLyrics = ({ path, title, artist, albumArtist, album, duration }: Track, refresh = false) =>
  invoke<Lyrics>("track_lyrics", {
    query: { path, title, artist: artist ?? albumArtist, album, duration },
    refresh,
  });

const TIME = /^\s*\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]/;

/**
 * Líneas de un LRC por orden de tiempo. Admite varios tiempos por línea (estribillos), la etiqueta
 * [offset:ms] y quita los tiempos por palabra (<00:12.30>).
 */
export function parseLrc(lrc: string): LyricLine[] {
  // Un offset positivo adelanta la letra.
  const offset = Number(/^\s*\[offset:\s*([+-]?\d+)\s*\]/im.exec(lrc)?.[1] ?? 0) / 1000;
  const lines: LyricLine[] = [];
  for (const raw of lrc.split(/\r?\n/)) {
    const times: number[] = [];
    let rest = raw;
    for (let m = TIME.exec(rest); m; m = TIME.exec(rest)) {
      times.push(Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(`0.${m[3]}`) : 0));
      rest = rest.slice(m[0].length);
    }
    const text = rest.replace(/<\d+:\d{1,2}(?:[.:]\d{1,3})?>/g, "").replace(/\s+/g, " ").trim();
    for (const t of times) lines.push({ time: Math.max(0, t - offset), text });
  }
  return lines.sort((a, b) => a.time - b.time);
}

/** Línea que suena en el segundo `time` (-1 = aún no ha empezado la primera). */
export function lineAt(lines: LyricLine[], time: number) {
  let lo = 0;
  let hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

// --- Preferencias -------------------------------------------------------------------------

const SHOW_KEY = "showLyrics";
const SHIFT_KEY = "lyricsShift";

export const loadShowLyrics = () => localStorage.getItem(SHOW_KEY) === "1";
export const saveShowLyrics = (show: boolean) => localStorage.setItem(SHOW_KEY, show ? "1" : "0");

function shifts(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(SHIFT_KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

/** Ajuste a mano de una canción, en segundos (positivo = la letra sale más tarde). */
export const loadShift = (path: string) => Number(shifts()[path]) || 0;

export function saveShift(path: string, seconds: number) {
  const all = shifts();
  if (seconds) all[path] = seconds;
  else delete all[path];
  localStorage.setItem(SHIFT_KEY, JSON.stringify(all));
}
