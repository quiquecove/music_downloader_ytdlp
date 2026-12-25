import { invoke } from "@tauri-apps/api/core";
import type { PlaylistEntry } from "./downloads";

/** Una canción tal y como la da Spotify, Tidal o Qobuz (ver src-tauri/src/streaming.rs). */
export interface StreamingTrack {
  title: string;
  artists: string[];
  album: string | null;
  albumArtist: string | null;
  date: string | null;
  trackNumber: number | null;
  /** Segundos. */
  duration: number | null;
  isrc: string | null;
  cover: string | null;
}

export type Service = "spotify" | "tidal" | "qobuz";

export interface StreamingList {
  service: Service;
  kind: "playlist" | "album" | "track";
  title: string | null;
  cover: string | null;
  tracks: StreamingTrack[];
  note: string | null;
}

/** Claves de las APIs. Opcionales en Spotify (sin ellas se lee la página pública), necesarias en Tidal. */
export interface Credentials {
  spotifyId: string;
  spotifySecret: string;
  tidalId: string;
  tidalSecret: string;
}

export const EMPTY_CREDENTIALS: Credentials = { spotifyId: "", spotifySecret: "", tidalId: "", tidalSecret: "" };

export const SERVICE_NAME: Record<Service, string> = { spotify: "Spotify", tidal: "Tidal", qobuz: "Qobuz" };

const STREAMING_RE =
  /^(?:spotify:(?:playlist|album|track):|https?:\/\/(?:open\.spotify\.com|(?:[\w-]+\.)?(?:tidal|qobuz)\.com)\/(?:[\w-]+\/)*(?:playlists?|album|track)\/)/i;

export const isStreamingUrl = (url: string) => STREAMING_RE.test(url.trim());

/** País del catálogo de Tidal: el de la configuración regional del sistema ("es-ES" → "ES"). */
export function countryFromLocale(locale = navigator.language): string {
  const region = locale.split(/[-_]/)[1];
  return region && /^[a-z]{2}$/i.test(region) ? region.toUpperCase() : "US";
}

export function fetchStreaming(url: string, credentials: Credentials): Promise<StreamingList> {
  return invoke<StreamingList>("fetch_streaming", { url, credentials, country: countryFromLocale() });
}

export interface MatchResult {
  best: PlaylistEntry | null;
  confidence: "high" | "low" | null;
  candidates: PlaylistEntry[];
}

/** Busca la canción en YouTube Music y comprueba duración y artista de las mejores candidatas. */
export function matchTrack(
  track: Pick<StreamingTrack, "title" | "artists" | "duration">,
  cookies: string,
): Promise<MatchResult> {
  return invoke<MatchResult>("match_track", {
    query: { title: track.title, artists: track.artists, duration: track.duration },
    cookiesBrowser: cookies || null,
  });
}

/** Coincidencia en YouTube de una canción de Spotify/Tidal. */
export interface StreamingMatch {
  track: StreamingTrack;
  /** found: duración y artista encajan · doubtful: conviene revisarla · manual: elegida a mano. */
  state: "searching" | "found" | "doubtful" | "none" | "manual" | "error";
  chosen: PlaylistEntry | null;
  candidates: PlaylistEntry[];
  error?: string;
}

/** Metadatos que se escriben en el archivo (ver musicbrainz::Tags en Rust). */
export interface Tags {
  title: string;
  artist: string;
  album: string | null;
  albumArtist: string | null;
  date: string | null;
  track: number | null;
}

export function toTags(t: StreamingTrack): Tags {
  return {
    title: t.title,
    artist: t.artists.join(", "),
    album: t.album,
    albumArtist: t.albumArtist,
    date: t.date,
    track: t.trackNumber,
  };
}

/** Aplica el resultado de la búsqueda. Las dudosas y las no encontradas empiezan desmarcadas. */
export function applyMatch(m: StreamingMatch, r: MatchResult): StreamingMatch {
  const state = !r.best ? "none" : r.confidence === "high" ? "found" : "doubtful";
  return { ...m, state, chosen: r.best, candidates: r.candidates };
}

/** Un enlace de YouTube pegado a mano. */
export function manualEntry(url: string): PlaylistEntry | null {
  const trimmed = url.trim();
  if (!/^https?:\/\/([\w-]+\.)?(youtube\.com|youtu\.be)\//i.test(trimmed)) return null;
  return { url: trimmed, title: null, index: 0, duration: null, artist: null, thumbnail: null, topic: false };
}

/** "Bad Bunny, Chencho Corleone". */
export const artistsLabel = (t: StreamingTrack) => t.artists.join(", ");
