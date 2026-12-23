import type { AudioFormat, Download, PlaylistEntry } from "./downloads";
import type { MatchResult } from "./streaming";

/** Otra versión en YouTube Music para una pista que ha fallado. */
export interface Alternative {
  /** doubtful: conviene revisarla · none: no hay ninguna que encaje · manual: elegida a mano. */
  state: "searching" | "found" | "doubtful" | "none" | "manual" | "error";
  chosen: PlaylistEntry | null;
  candidates: PlaylistEntry[];
  error?: string;
}

export interface SongQuery {
  title: string;
  artists: string[];
  duration: number | null;
}

/** Así llama YouTube a los vídeos que ya no se pueden ver dentro de una playlist. */
const PLACEHOLDER = /^\[(?:deleted|private) video\]$/i;

const knownTitle = (d: Download) => (d.title && !PLACEHOLDER.test(d.title.trim()) ? d.title : null);

const VIDEO: AudioFormat[] = ["mp4", "video4k"];

/**
 * Qué buscar para sustituir la pista, o null si no se puede buscar: no se sabe el título, o es
 * vídeo (en YouTube Music solo hay audio con una imagen fija).
 */
export function alternativeQuery(d: Download): SongQuery | null {
  if (VIDEO.includes(d.format)) return null;
  if (d.tags) return { title: d.tags.title, artists: d.tags.artist.split(", "), duration: d.song?.duration ?? null };
  const song = d.song ?? d.lookup;
  if (song) return { title: song.title, artists: [song.artist], duration: song.duration };
  const title = knownTitle(d);
  return title ? { title, artists: d.artist ? [d.artist] : [], duration: null } : null;
}

/** Traduce el resultado de la búsqueda, sin volver a ofrecer el enlace que ha fallado. */
export function toAlternative(r: MatchResult, isFailed: (url: string) => boolean): Alternative {
  const candidates = r.candidates.filter((c) => !isFailed(c.url));
  const chosen = r.best && !isFailed(r.best.url) ? r.best : null;
  return { state: !chosen ? "none" : r.confidence === "high" ? "found" : "doubtful", chosen, candidates };
}

/** La misma pista (número, carpeta y metadatos) con el enlace de la otra versión. */
export function withAlternative(d: Download, entry: PlaylistEntry): Download {
  return {
    ...d,
    url: entry.url,
    title: knownTitle(d) ?? entry.title,
    artist: d.artist ?? entry.artist,
    // La carátula de Spotify/Tidal sigue valiendo; la miniatura de un vídeo borrado, no.
    thumbnail: d.cover ?? entry.thumbnail ?? d.thumbnail,
    source: null,
  };
}
