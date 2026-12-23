import { invoke } from "@tauri-apps/api/core";
import type { PlaylistEntry } from "./downloads";

/** songs: el audio oficial de los discos · videos: videoclips, directos y lo que sube la gente. */
export type SearchKind = "songs" | "videos";

export interface Song extends PlaylistEntry {
  album: string | null;
}

/** Resultados de un nombre. */
export interface SearchGroup {
  query: string;
  /** null = todavía buscando. */
  results: Song[] | null;
  error?: string;
}

export interface Search {
  kind: SearchKind;
  groups: SearchGroup[];
}

/** Busca canciones por nombre en YouTube Music (ver src-tauri/src/search.rs). */
export function searchSongs(query: string, kind: SearchKind, cookies: string): Promise<Song[]> {
  return invoke<Song[]>("search_songs", { query, kind, cookiesBrowser: cookies || null });
}
