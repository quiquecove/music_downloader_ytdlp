import type { Collection, Track } from "./library";

/** Una canción de una playlist propia. Título y artista sirven para encontrarla si cambia de archivo. */
export interface SongRef {
  path: string;
  title: string;
  artist: string | null;
}

/** Playlist hecha por el usuario con canciones de su biblioteca, de cualquier carpeta. */
export interface OwnPlaylist {
  id: string;
  name: string;
  songs: SongRef[];
}

export const FAVORITES = "favorites";
const EMPTY: OwnPlaylist[] = [{ id: FAVORITES, name: "Favoritas", songs: [] }];
const KEY = "ownPlaylists";

const isSong = (s: SongRef) => typeof s?.path === "string" && typeof s?.title === "string";

/** Las guardadas, con Favoritas siempre la primera. */
export function loadOwnPlaylists(): OwnPlaylist[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(raw)) return EMPTY;
    const lists = raw
      .filter((p) => typeof p?.id === "string" && typeof p?.name === "string" && Array.isArray(p.songs))
      .map((p) => ({ id: p.id, name: p.name, songs: p.songs.filter(isSong) }));
    return lists.some((p) => p.id === FAVORITES) ? lists : [...EMPTY, ...lists];
  } catch {
    return EMPTY;
  }
}

export const saveOwnPlaylists = (lists: OwnPlaylist[]) => localStorage.setItem(KEY, JSON.stringify(lists));

const toRef = ({ path, title, artist }: Track): SongRef => ({ path, title, artist });

const change = (lists: OwnPlaylist[], id: string, fn: (songs: SongRef[]) => SongRef[]) =>
  lists.map((p) => (p.id === id ? { ...p, songs: fn(p.songs) } : p));

/** Añade al final las que aún no estén. */
export function addSongs(lists: OwnPlaylist[], id: string, tracks: Track[]): OwnPlaylist[] {
  return change(lists, id, (songs) => {
    const paths = new Set(songs.map((s) => s.path));
    return [...songs, ...tracks.filter((t) => !paths.has(t.path) && paths.add(t.path)).map(toRef)];
  });
}

export const removeSong = (lists: OwnPlaylist[], id: string, path: string) =>
  change(lists, id, (songs) => songs.filter((s) => s.path !== path));

/** Pone la canción `path` en el sitio de `target`. Va por ruta porque puede haber canciones que no se ven. */
export function moveSong(lists: OwnPlaylist[], id: string, path: string, target: string): OwnPlaylist[] {
  return change(lists, id, (songs) => {
    const from = songs.findIndex((s) => s.path === path);
    const to = songs.findIndex((s) => s.path === target);
    if (from < 0 || to < 0 || from === to) return songs;
    const next = [...songs];
    next.splice(to, 0, ...next.splice(from, 1));
    return next;
  });
}

/** Pone `kept` donde estuviera `path`, en todas las listas. Si ya estaba, solo se quita la otra. */
export const replaceSong = (lists: OwnPlaylist[], path: string, kept: Track): OwnPlaylist[] =>
  lists.map((p) => {
    if (path === kept.path || !p.songs.some((s) => s.path === path)) return p;
    const has = p.songs.some((s) => s.path === kept.path);
    return { ...p, songs: p.songs.flatMap((s) => (s.path !== path ? [s] : has ? [] : [toRef(kept)])) };
  });

const words = (s: SongRef | Track) => `${s.title}|${s.artist ?? ""}`.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Canciones que han cambiado de archivo (movidas, o bajadas en otro formato): se buscan en la
 * biblioteca por título y artista. Si hay varias iguales no se adivina, y las que no aparecen se
 * conservan por si vuelven (p. ej. un disco externo). De las que siguen en su sitio se guardan el
 * título y el artista de ahora, por si se han editado. Devuelve la misma lista si nada cambia.
 */
export function relink(lists: OwnPlaylist[], tracks: Track[]): OwnPlaylist[] {
  const byPath = new Map(tracks.map((t) => [t.path, t]));
  const same = (s: SongRef, t = byPath.get(s.path)) => t && t.title === s.title && t.artist === s.artist;
  if (lists.every((p) => p.songs.every((s) => same(s)))) return lists;
  const byWords = new Map<string, Track | null>();
  for (const t of tracks) byWords.set(words(t), byWords.has(words(t)) ? null : t);
  let changed = false;
  const next = lists.map((p) => {
    const used = new Set(p.songs.map((s) => s.path));
    const songs = p.songs.map((s) => {
      const here = byPath.get(s.path);
      if (here) {
        if (same(s, here)) return s;
        changed = true;
        return toRef(here);
      }
      const found = byWords.get(words(s));
      if (!found || used.has(found.path)) return s;
      used.add(found.path);
      changed = true;
      return toRef(found);
    });
    return { ...p, songs };
  });
  return changed ? next : lists;
}

/** Las playlists propias con los datos de la biblioteca, sin las canciones que ya no están. */
export function ownCollections(lists: OwnPlaylist[], tracks: Track[]): Collection[] {
  const byPath = new Map(tracks.map((t) => [t.path, t]));
  return lists.map((p) => {
    const found = p.songs.flatMap((s) => byPath.get(s.path) ?? []);
    const missing = p.songs.length - found.length;
    return {
      key: `p:${p.id}`,
      name: p.name,
      subtitle: missing > 0 ? `${missing} ${missing === 1 ? "no está" : "no están"} en la biblioteca` : "",
      tracks: found,
    };
  });
}
