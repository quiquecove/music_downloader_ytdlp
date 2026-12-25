import { useCallback, useEffect, useMemo, useState } from "react";
import type { Track } from "./library";
import {
  FAVORITES,
  OwnPlaylist,
  addSongs,
  loadOwnPlaylists,
  moveSong,
  relink,
  removeSong,
  replaceSong,
  saveOwnPlaylists,
} from "./ownPlaylists";

/** Playlists propias y favoritas. Vive en App: se usan desde la biblioteca y desde el reproductor. */
export function useOwnPlaylists() {
  const [lists, setLists] = useState<OwnPlaylist[]>(loadOwnPlaylists);
  /** Canciones para las que se está eligiendo playlist. */
  const [picking, setPicking] = useState<Track[] | null>(null);

  useEffect(() => saveOwnPlaylists(lists), [lists]);

  const favorites = useMemo(
    () => new Set(lists.find((p) => p.id === FAVORITES)?.songs.map((s) => s.path)),
    [lists],
  );

  return {
    lists,
    isFavorite: (t: Track) => favorites.has(t.path),
    toggleFavorite: (t: Track) =>
      setLists((l) => (favorites.has(t.path) ? removeSong(l, FAVORITES, t.path) : addSongs(l, FAVORITES, [t]))),
    picking,
    pick: (tracks: Track[]) => setPicking(tracks),
    closePicker: useCallback(() => setPicking(null), []),
    /** Crea una playlist, con canciones o vacía, y devuelve su id. */
    create(name: string, tracks: Track[] = []) {
      const id = crypto.randomUUID();
      setLists((l) => addSongs([...l, { id, name, songs: [] }], id, tracks));
      return id;
    },
    rename: (id: string, name: string) => setLists((l) => l.map((p) => (p.id === id ? { ...p, name } : p))),
    remove: (id: string) => setLists((l) => l.filter((p) => p.id !== id)),
    addSongs: (id: string, tracks: Track[]) => setLists((l) => addSongs(l, id, tracks)),
    removeSong: (id: string, path: string) => setLists((l) => removeSong(l, id, path)),
    moveSong: (id: string, path: string, target: string) => setLists((l) => moveSong(l, id, path, target)),
    /** `path` ya no está: en su sitio queda `kept`, otra copia de la misma canción. */
    replaceSong: (path: string, kept: Track) => setLists((l) => replaceSong(l, path, kept)),
    relink: useCallback((tracks: Track[]) => setLists((l) => relink(l, tracks)), []),
  };
}

export type OwnPlaylists = ReturnType<typeof useOwnPlaylists>;
