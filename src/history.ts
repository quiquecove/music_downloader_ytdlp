import type { AudioFormat } from "./downloads";

/** Una descarga terminada. Se guarda en localStorage, que en Tauri persiste entre sesiones. */
export interface HistoryEntry {
  key: string;
  url: string;
  title: string;
  path: string;
  format: AudioFormat;
  thumbnail?: string | null;
  /** Fecha ISO. */
  date: string;
}

const KEY = "history";
const MAX_ENTRIES = 5000;

/**
 * Identificador estable de una canción para detectar duplicados. En YouTube el mismo vídeo
 * puede llegar con URLs distintas (youtu.be, music.youtube.com, &list=…), así que se usa su id.
 */
export function mediaKey(url: string): string {
  const yt = url.match(/(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/)([\w-]{11})/);
  if (yt) return `yt:${yt[1]}`;
  return url
    .trim()
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "")
    .toLowerCase();
}

export function loadHistory(): HistoryEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveHistory(entries: HistoryEntry[]) {
  localStorage.setItem(KEY, JSON.stringify(entries.slice(0, MAX_ENTRIES)));
}

/** Añade al principio; si la misma canción ya estaba en ese formato, la sustituye. */
export function addEntry(entries: HistoryEntry[], entry: HistoryEntry): HistoryEntry[] {
  return [entry, ...entries.filter((e) => !(e.key === entry.key && e.format === entry.format))];
}

export function findByUrl(entries: HistoryEntry[], url: string): HistoryEntry | undefined {
  const key = mediaKey(url);
  return entries.find((e) => e.key === key);
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" });
}
