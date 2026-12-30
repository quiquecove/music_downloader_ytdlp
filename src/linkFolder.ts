import type { AudioFormat } from "./downloads";
import type { HistoryEntry } from "./history";
import type { Track } from "./library";
import type { PreviewGroup, PreviewItem } from "./preview";
import { artistKeys, titleKey } from "./cleanup.ts";
import { needsReview, urlKey } from "./playlists.ts";
import { lookupQuery } from "./preview.ts";

/**
 * Enlazar una carpeta ya descargada con su playlist: qué canciones de la playlist están ya en la
 * carpeta y cómo seguir guardando en ella. Sin efectos.
 */

/** Carpeta enlazada a una playlist: las canciones van a ella tal cual, sin subcarpeta. */
export interface LinkedFolder {
  dir: string;
  /** Formato de lo que ya hay (null = el elegido en la app). */
  format: AudioFormat | null;
  /** Lo que hay está en subcarpetas Artista/Álbum: lo nuevo también. */
  organize: boolean;
  /** Los archivos llevan número delante. */
  numbered: boolean;
  /** Último número usado en los archivos. null = las canciones ya vienen numeradas. */
  last: number | null;
}

/** Con el mismo título y artista, el videoclip y la canción pueden durar algo distinto (s). */
const SAME_ARTIST_DIFF = 30;
/** Si el artista no coincide (p. ej. es el nombre del canal), la duración tiene que ser casi igual. */
const OTHER_ARTIST_DIFF = 4;

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;
export const parentDir = (path: string) => path.replace(/[\\/][^\\/]*$/, "");
const fileNumber = (path: string) => Number(baseName(path).match(/^(\d{1,3})\s*[-._)]\s*\D/)?.[1] ?? NaN);
const samePath = (path: string) => path.replace(/\\/g, "/").normalize("NFC");

interface Name {
  title: string;
  artists: Set<string>;
}

/** Cómo se puede llamar una canción: con sus datos tal cual y separando "Artista - Título". */
function names(song: { title: string | null; artist: string | null; duration: number | null }): Name[] {
  const parsed = lookupQuery({ ...song, topic: false });
  return [
    { title: titleKey(song.title ?? ""), artists: artistKeys(song.artist) },
    ...(parsed ? [{ title: titleKey(parsed.title), artists: artistKeys(parsed.artist) }] : []),
  ].filter((n) => n.title);
}

/** Busca el archivo de cada canción de la playlist. */
function fileFinder(tracks: Track[], history: HistoryEntry[]) {
  const byKey = new Map<string, Track>();
  const byPath = new Map(tracks.map((t) => [samePath(t.path), t]));
  // Lo que bajó la app: se sabe de qué enlace salió, aunque se hayan cambiado las etiquetas.
  for (const h of history) {
    const track = byPath.get(samePath(h.path));
    if (track) byKey.set(urlKey(h.url), track);
  }
  const byTitle = new Map<string, { track: Track; artists: Set<string> }[]>();
  for (const track of tracks) {
    // yt-dlp en la terminal pone el id en el nombre: "Título [dQw4w9WgXcQ].mp3".
    const id = baseName(track.path).match(/\[([\w-]{11})\]\.\w+$/)?.[1];
    if (id) byKey.set(`yt:${id}`, track);
    for (const { title, artists } of names({ ...track, artist: track.artist ?? track.albumArtist })) {
      byTitle.set(title, [...(byTitle.get(title) ?? []), { track, artists }]);
    }
  }
  return (item: PreviewItem): Track | undefined => {
    const exact = item.url ? byKey.get(urlKey(item.url)) : undefined;
    if (exact) return exact;
    const near = (t: Track, max: number, unknown: boolean) =>
      item.duration == null || t.duration == null ? unknown : Math.abs(item.duration - t.duration) <= max;
    const options = names(item).flatMap((n) => (byTitle.get(n.title) ?? []).map((o) => ({ ...o, wanted: n.artists })));
    const sameArtist = options.find(
      (o) => [...o.wanted].some((a) => o.artists.has(a)) && near(o.track, SAME_ARTIST_DIFF, true),
    );
    return (sameArtist ?? options.find((o) => near(o.track, OTHER_ARTIST_DIFF, false)))?.track;
  };
}

/** El formato de la mayoría. En M4A y Opus no se sabe si es el original o una conversión. */
function folderFormat(tracks: Track[]): AudioFormat | null {
  const most = (["mp3", "flac", "wav"] as const).find(
    (ext) => tracks.filter((t) => t.path.toLowerCase().endsWith(`.${ext}`)).length > tracks.length / 2,
  );
  return most ?? null;
}

/** Lo que se marca de serie: lo que no se tiene y ya se sabe de dónde bajar. */
const wanted = (i: PreviewItem) =>
  !i.downloaded && !!i.url && (!i.streaming || i.streaming.state === "found" || i.streaming.state === "manual");

/**
 * Enlaza la playlist con la carpeta `dir`, de la que `tracks` son las canciones. Lo que ya está en
 * ella queda desmarcado; al confirmar se guarda la playlist para sincronizarla.
 */
export function linkFolder(group: PreviewGroup, dir: string, tracks: Track[], history: HistoryEntry[]): PreviewGroup {
  const find = fileFinder(tracks, history);
  const found: Track[] = [];
  const items = group.items.map((item): PreviewItem => {
    const track = find(item);
    if (track) {
      found.push(track);
      return { ...item, checked: false, inFolder: track.path };
    }
    // Estaba en la carpeta elegida antes, pero no en esta.
    return item.inFolder ? { ...item, inFolder: undefined, checked: wanted(item) } : item;
  });
  // Los números solo cuentan en la propia carpeta, no en sus subcarpetas.
  const direct = tracks.filter((t) => t.folder === "");
  const numbers = direct.map((t) => fileNumber(t.path)).filter((n) => !Number.isNaN(n));
  return {
    ...group,
    items,
    follow: true,
    linked: {
      dir,
      format: folderFormat(found.length > 0 ? found : tracks),
      organize: found.filter((t) => t.folder.includes("/")).length > found.length / 2,
      numbered: direct.length === 0 || numbers.length >= direct.length / 2,
      last: Math.max(0, ...numbers),
    },
  };
}

/**
 * Numera lo que se va a bajar a una carpeta enlazada a continuación de los archivos que ya hay: la
 * posición en la playlist podría repetir un número. En un álbum manda el número de pista.
 */
export function numberLinked(group: PreviewGroup): PreviewGroup {
  const { linked } = group;
  if (!linked || linked.last == null || group.album) return group;
  let last = linked.last;
  const items = group.items.map((i) =>
    i.checked || needsReview(i) ? { ...i, index: linked.numbered ? ++last : null } : i,
  );
  return { ...group, items, linked: { ...linked, last } };
}

export const inFolderCount = (group: PreviewGroup) => group.items.filter((i) => i.inFolder).length;
export const folderName = (dir: string) => baseName(dir.replace(/[\\/]+$/, "")) || dir;
