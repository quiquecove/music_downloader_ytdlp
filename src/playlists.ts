import { isVideo } from "./downloads.ts";
import type { AudioFormat, Download } from "./downloads";
import type { HistoryEntry } from "./history";
import type { LinkedFolder } from "./linkFolder";
import type { Preview, PreviewGroup, PreviewItem } from "./preview";
import type { Service } from "./streaming";

/** Una playlist guardada: al sincronizarla solo se bajan las canciones que aún no se han visto. */
export interface SavedPlaylist {
  id: string;
  url: string;
  title: string | null;
  thumbnail: string | null;
  service?: Service;
  /** Carpeta y ajustes con los que se guardó: no cambian aunque la playlist cambie de nombre. */
  folder: string | null;
  album: boolean;
  format: AudioFormat;
  outputDir: string;
  cookies: string;
  organize: boolean;
  /** `outputDir` ya es la carpeta de la playlist (se enlazó una que ya existía). */
  ownDir?: boolean;
  /** false = los archivos de la carpeta enlazada no llevan número. */
  numbered?: boolean;
  musicbrainz: boolean;
  /** Sincronizar sola al abrir la app. */
  auto: boolean;
  /** Claves de las canciones ya descargadas o que el usuario no quiso. */
  seen: string[];
  /** Canciones de Spotify/Tidal sin una coincidencia segura en YouTube, a la espera del usuario. */
  review: PreviewItem[];
  /** Último número usado en los archivos: las nuevas siguen desde aquí. */
  lastIndex: number;
  /** Canciones que tenía la playlist la última vez. */
  total: number;
  checkedAt: string | null;
  /** Canciones nuevas encontradas la última vez. */
  added: number;
  note: string | null;
  error: string | null;
}

const KEY = "savedPlaylists";

export function loadPlaylists(): SavedPlaylist[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function savePlaylists(list: SavedPlaylist[]) {
  localStorage.setItem(KEY, JSON.stringify(list));
}

/** La misma playlist puede llegar con enlaces distintos (music.youtube.com, ?si=…). */
export function playlistId(url: string): string {
  const u = url.trim();
  const yt = /^https?:\/\/(?:[\w-]+\.)?(?:youtube\.com|youtu\.be)\//i.test(u) && u.match(/[?&]list=([\w-]+)/);
  if (yt) return `yt:${yt[1]}`;
  const streaming = u.match(/(spotify|tidal)(?:\.com)?[/:](?:.*[/:])?(playlist|album)[/:]([\w-]+)/i);
  if (streaming) return `${streaming[1].toLowerCase()}:${streaming[2].toLowerCase()}:${streaming[3]}`;
  // En Qobuz el nombre puede ir entre el tipo y el id: /us-en/album/rumours-fleetwood-mac/0603497941032.
  const qobuz = u.match(/^https?:\/\/(?:[\w-]+\.)?qobuz\.com\/(?:[\w-]+\/)??(playlist|album)s?\/(?:[^/?#]+\/)*([\w-]+)/i);
  if (qobuz) return `qobuz:${qobuz[1].toLowerCase()}:${qobuz[2]}`;
  return u.replace(/#.*$/, "").replace(/\/+$/, "");
}

/**
 * Clave de una canción por su enlace. A diferencia de mediaKey conserva los parámetros: en webs
 * donde identifican la canción, ignorarlos haría pasar por vista una que es nueva.
 */
export function urlKey(url: string): string {
  const yt = url.match(/(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/)([\w-]{11})/);
  return yt ? `yt:${yt[1]}` : url.trim().replace(/#.*$/, "");
}

/**
 * Clave de una canción dentro de su playlist. Las de Spotify/Tidal usan título y artistas, que es
 * lo único que dan todas las formas de leerlas (con y sin claves de la API).
 */
export function trackKey(item: Pick<PreviewItem, "url" | "streaming">): string {
  const t = item.streaming?.track;
  if (!t) return urlKey(item.url);
  return `${t.title}|${t.artists.join(", ")}`.toLowerCase().replace(/\s+/g, " ").trim();
}

/** YouTube deja en la playlist los vídeos borrados o privados con estos títulos. */
const isUnavailable = (item: PreviewItem) =>
  /^\[(?:deleted|private) video\]$/i.test(item.title ?? "") && !item.streaming;

const union = (a: string[], b: string[]) => [...new Set([...a, ...b])];

/** Una canción de Spotify/Tidal que no se ha podido elegir sola y no se va a descargar todavía. */
export const needsReview = (i: PreviewItem) =>
  !!i.streaming && !i.checked && !i.downloaded && !i.inFolder && i.streaming.state !== "found";

/** Lo que queda por revisar se guarda sin búsquedas a medias: se repetirán al sincronizar. */
const toReview = (i: PreviewItem): PreviewItem =>
  i.streaming?.state === "searching" ? { ...i, streaming: { ...i.streaming, state: "error" } } : i;

/**
 * Guarda una playlist al confirmar su vista previa, o actualiza la que ya estaba. Lo marcado se
 * dará por visto cuando termine de bajar; lo desmarcado, ya (salvo lo que falte por revisar).
 */
export function follow(list: SavedPlaylist[], group: PreviewGroup, preview: Preview): SavedPlaylist[] {
  const url = group.url ?? "";
  const id = playlistId(url);
  const old = list.find((p) => p.id === id);
  const keys = new Set(group.items.map(trackKey));
  const seen = group.items.filter((i) => !i.checked && !needsReview(i) && !isUnavailable(i)).map(trackKey);
  const review = [
    ...(old?.review ?? []).filter((i) => !keys.has(trackKey(i))),
    ...group.items.filter(needsReview).map(toReview),
  ];
  const { linked } = group;
  // Recién enlazada (no al revisar una que ya lo estaba): la numeración es la de la carpeta.
  const lastIndex =
    linked?.last != null && !group.album
      ? linked.last
      : Math.max(old?.lastIndex ?? 0, ...group.items.map((i) => i.index ?? 0));
  const folder = linked && {
    outputDir: linked.dir,
    ownDir: true,
    organize: linked.organize,
    numbered: linked.numbered,
    ...(linked.format && { format: linked.format }),
  };
  if (old) {
    return list.map((p) => (p === old ? { ...p, ...folder, seen: union(p.seen, seen), review, lastIndex } : p));
  }
  return [
    ...list,
    {
      id,
      url,
      title: group.title,
      thumbnail: group.thumbnail,
      service: group.service,
      folder: group.folder,
      album: group.album,
      format: preview.format,
      outputDir: preview.outputDir,
      cookies: preview.cookies,
      organize: preview.organize,
      musicbrainz: preview.musicbrainz,
      auto: canAutoSync(group),
      seen,
      review,
      lastIndex,
      total: group.items.length,
      checkedAt: new Date().toISOString(),
      added: 0,
      note: group.note ?? null,
      error: null,
      ...folder,
    },
  ];
}

/** La playlist guardada que baja a esta carpeta, si la hay. */
export function playlistInFolder(list: SavedPlaylist[], dir: string): SavedPlaylist | undefined {
  const norm = (path: string) => path.replace(/[\\/]+/g, "/").replace(/\/$/, "").normalize("NFC");
  return list.find((p) => {
    if (p.organize) return false;
    return norm(p.ownDir ? p.outputDir : `${p.outputDir}/${p.folder ?? ""}`) === norm(dir);
  });
}

/** Una playlist guardada que ya tiene su carpeta, para seguir usándola en la vista previa. */
export const savedFolder = (p: SavedPlaylist): LinkedFolder | undefined =>
  p.ownDir
    ? { dir: p.outputDir, format: p.format, organize: p.organize, numbered: p.numbered !== false, last: null }
    : undefined;

/** Leer Qobuz abre una ventana: no se hace sola al abrir la app, solo al pulsar «Sincronizar». */
export const canAutoSync = (p: { service?: Service }) => p.service !== "qobuz";

export function markSeen(list: SavedPlaylist[], id: string, keys: string[]): SavedPlaylist[] {
  return list.map((p) =>
    p.id === id
      ? { ...p, seen: union(p.seen, keys), review: p.review.filter((i) => !keys.includes(trackKey(i))) }
      : p,
  );
}

/** Añade canciones por revisar, sin repetir las que ya lo estaban. */
export function addReview(p: SavedPlaylist, items: PreviewItem[]): SavedPlaylist {
  const keys = new Set(items.map(trackKey));
  return { ...p, review: [...p.review.filter((i) => !keys.has(trackKey(i))), ...items.map(toReview)] };
}

/**
 * Compara lo que tiene ahora la playlist con lo ya visto. Devuelve las canciones nuevas, numeradas
 * a continuación de las anteriores, y la playlist actualizada.
 */
export function planSync(
  p: SavedPlaylist,
  group: PreviewGroup,
  history: HistoryEntry[],
  downloads: Download[],
): { fresh: PreviewItem[]; playlist: SavedPlaylist } {
  const seen = new Set(p.seen);
  // Una canción bajada como vídeo no cuenta como descargada en una playlist de audio, ni al revés.
  const owned = new Set(history.filter((h) => isVideo(h.format) === isVideo(p.format)).map((h) => urlKey(h.url)));
  // Lo que sigue en Descargas (también con error) se gestiona allí.
  const queued = new Set(
    downloads.flatMap((d) => [
      ...(d.sync?.playlist === p.id ? [d.sync.key] : []),
      ...(isVideo(d.format) === isVideo(p.format) ? [urlKey(d.url)] : []),
    ]),
  );
  const pending = new Map(p.review.map((i) => [trackKey(i), i]));
  const review: PreviewItem[] = [];
  const fresh: PreviewItem[] = [];
  let lastIndex = p.lastIndex;

  for (const item of new Map(group.items.map((i) => [trackKey(i), i])).values()) {
    const key = trackKey(item);
    if (seen.has(key) || isUnavailable(item)) continue;
    if (owned.has(key)) {
      seen.add(key);
      continue;
    }
    if (queued.has(key)) continue;
    const old = pending.get(key);
    if (old && ["doubtful", "manual"].includes(old.streaming?.state ?? "")) {
      review.push(old);
      continue;
    }
    // En un álbum manda el número de pista; en una playlist se sigue la numeración de los archivos.
    const index = old ? old.index : p.album ? item.index : p.numbered === false ? null : ++lastIndex;
    fresh.push({ ...item, index, downloaded: null, checked: !item.streaming });
  }
  return {
    fresh,
    playlist: {
      ...p,
      title: group.title ?? p.title,
      thumbnail: group.thumbnail ?? p.thumbnail,
      seen: [...seen],
      review,
      lastIndex,
      total: group.items.length,
      checkedAt: new Date().toISOString(),
      added: fresh.filter((i) => !pending.has(trackKey(i))).length,
      note: group.note ?? null,
      error: null,
    },
  };
}
