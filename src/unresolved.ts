import type { Download, PlaylistEntry } from "./downloads";
import type { SongQuery } from "./alternatives";
import type { PreviewGroup, PreviewItem } from "./preview";

/** Mensajes con los que pasan a «pistas con error» (ver failures.ts). */
export const NOT_FOUND = "No encontrada en YouTube Music.";
export const NOT_CONFIRMED = "La versión de YouTube no cuadra del todo y no la confirmaste.";
export const NOT_SEARCHED = "No se ha llegado a buscar en YouTube Music.";

export interface StreamingSections {
  missing: number[];
  doubtful: number[];
  rest: number[];
}

/** Reparte las canciones de Spotify/Tidal (por posición) según lo que haya que hacer con ellas. */
export function streamingSections(items: PreviewItem[]): StreamingSections {
  const sections: StreamingSections = { missing: [], doubtful: [], rest: [] };
  items.forEach((item, i) => {
    const state = item.streaming?.state;
    if (item.inFolder) sections.rest.push(i);
    else if (state === "none" || state === "error") sections.missing.push(i);
    else if (state === "doubtful") sections.doubtful.push(i);
    else sections.rest.push(i);
  });
  return sections;
}

/** Las que se quedarían fuera al confirmar sin que nadie lo haya decidido. */
export function unresolvedItems(group: PreviewGroup): PreviewItem[] {
  return group.items.filter(
    (i) =>
      !i.checked &&
      !i.downloaded &&
      !i.inFolder &&
      ["none", "error", "doubtful", "searching"].includes(i.streaming?.state ?? ""),
  );
}

export function unresolvedReason(item: PreviewItem): string {
  const state = item.streaming?.state;
  if (state === "doubtful") return NOT_CONFIRMED;
  return state === "none" ? NOT_FOUND : NOT_SEARCHED;
}

/** Descargas sin repetir las pistas sin enlace que ya estaban en la lista. */
export function addUnresolved(list: Download[], items: Download[]): Download[] {
  const key = (d: Download) => [d.outputDir, d.playlist, d.title, d.artist, d.format].join("\n");
  const known = new Set(list.filter((d) => d.status === "error" && !d.url).map(key));
  return [...list, ...items.filter((d) => !known.has(key(d)))];
}

const words = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Diferencia de duración (s) para proponer un vídeo. */
const PLAUSIBLE = 10;

/**
 * El primer vídeo que puede ser la canción: tiene todas las palabras del título (sin lo que va
 * entre paréntesis), algún artista y una duración parecida. Siempre lo confirma el usuario.
 */
export function pickVideo<T extends PlaylistEntry>(query: SongQuery, videos: T[]): T | null {
  const title = words(query.title.replace(/\s*[([].*?[)\]]/g, "") || query.title);
  if (title.length === 0) return null;
  const artists = query.artists.map(words).filter((a) => a.length > 0);
  return (
    videos.find((v) => {
      const text = new Set(words(`${v.title ?? ""} ${v.artist ?? ""}`));
      const close =
        query.duration == null || v.duration == null || Math.abs(query.duration - v.duration) <= PLAUSIBLE;
      return (
        close &&
        title.every((w) => text.has(w)) &&
        (artists.length === 0 || artists.some((a) => a.every((w) => text.has(w))))
      );
    }) ?? null
  );
}
