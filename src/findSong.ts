import type { SongQuery } from "./alternatives";
import type { PlaylistEntry } from "./downloads";
import { Song, searchSongs } from "./search";
import { pickVideo } from "./unresolved";

/** "Artista Título", para buscar. */
export const songText = (q: SongQuery) => [q.artists[0], q.title].filter(Boolean).join(" ");

/** Busca entre los vídeos lo que no está en la sección de canciones (remixes, sellos pequeños…). */
export async function findVideo(
  query: SongQuery,
  cookies: string,
): Promise<{ chosen: PlaylistEntry | null; candidates: PlaylistEntry[] }> {
  const videos = await searchSongs(songText(query), "videos", cookies);
  return { chosen: pickVideo(query, videos), candidates: videos.slice(0, 5) };
}

/** Búsqueda a mano: canciones y vídeos juntos. */
export async function findSongs(text: string, cookies: string): Promise<Song[]> {
  const [songs, videos] = await Promise.all([
    searchSongs(text, "songs", cookies),
    searchSongs(text, "videos", cookies),
  ]);
  return [...new Map([...songs.slice(0, 4), ...videos.slice(0, 4)].map((s) => [s.url, s])).values()];
}
