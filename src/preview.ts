import { AudioFormat, Resolved, playlistFolder } from "./downloads";
import { HistoryEntry, findByUrl, mediaKey } from "./history";

/** Una canción en la vista previa, con su casilla. */
export interface PreviewItem {
  url: string;
  title: string | null;
  artist: string | null;
  duration: number | null;
  thumbnail: string | null;
  /** Posición en la playlist (null en canciones sueltas). */
  index: number | null;
  checked: boolean;
  /** Si ya está en el historial, cuándo y cómo se descargó. */
  downloaded: HistoryEntry | null;
}

/** Lo que dio un enlace: una canción suelta o una playlist con sus canciones. */
export interface PreviewGroup {
  key: string;
  kind: "single" | "playlist";
  title: string | null;
  thumbnail: string | null;
  /** Subcarpeta donde se guardará (solo playlists). */
  folder: string | null;
  album: boolean;
  items: PreviewItem[];
}

export interface Preview {
  groups: PreviewGroup[];
  /** Enlaces que yt-dlp no ha podido leer. */
  errors: { url: string; message: string }[];
  format: AudioFormat;
  outputDir: string;
  cookies: string;
}

/** Convierte la respuesta de yt-dlp en un grupo. Lo ya descargado empieza desmarcado. */
export function toGroup(key: string, info: Resolved, history: HistoryEntry[]): PreviewGroup {
  const item = (e: Omit<PreviewItem, "checked" | "downloaded">): PreviewItem => {
    const downloaded = findByUrl(history, e.url) ?? null;
    return { ...e, downloaded, checked: !downloaded };
  };
  if (info.kind === "single") {
    return {
      key,
      kind: "single",
      title: info.title,
      thumbnail: info.thumbnail,
      folder: null,
      album: false,
      items: [item({ ...info, index: null })],
    };
  }
  const { folder, album } = playlistFolder(info.title);
  return {
    key,
    kind: "playlist",
    title: info.title,
    thumbnail: info.thumbnail ?? info.entries.find((e) => e.thumbnail)?.thumbnail ?? null,
    folder,
    album,
    items: info.entries.map((e) => item(e)),
  };
}

/** Un solo enlace a una canción nueva no necesita confirmación: va directo a la cola. */
export function needsConfirmation(p: Preview): boolean {
  if (p.errors.length > 0 || p.groups.length !== 1) return true;
  const [g] = p.groups;
  return g.kind === "playlist" || g.items.some((i) => i.downloaded);
}

export const checkedCount = (p: Preview) => p.groups.reduce((n, g) => n + g.items.filter((i) => i.checked).length, 0);

/** Marca o desmarca canciones. Sin `index` afecta a todo el grupo. */
export function setChecked(p: Preview, groupKey: string, checked: boolean, index?: number): Preview {
  return {
    ...p,
    groups: p.groups.map((g) =>
      g.key !== groupKey
        ? g
        : { ...g, items: g.items.map((it, i) => (index === undefined || i === index ? { ...it, checked } : it)) },
    ),
  };
}

/** Clave para no meter dos veces la misma canción en el mismo formato. */
export const queueKey = (url: string, format: AudioFormat) => `${mediaKey(url)}|${format}`;
