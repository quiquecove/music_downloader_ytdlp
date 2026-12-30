import { playlistFolder } from "./downloads.ts";
import { findByUrl, mediaKey } from "./history.ts";
import { artistsLabel } from "./streaming.ts";
import type { AudioFormat, PlaylistEntry, Resolved, SourceAudio } from "./downloads";
import type { HistoryEntry } from "./history";
import type { LinkedFolder } from "./linkFolder";
import type { Service, StreamingList, StreamingMatch } from "./streaming";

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
  topic: boolean;
  source: SourceAudio | null;
  /** Archivo de esta canción en la carpeta enlazada. */
  inFolder?: string;
  /** Búsqueda de la versión oficial de YouTube Music (solo canciones sueltas de YouTube). */
  official?: Official;
  /** Canción de Spotify/Tidal y su coincidencia en YouTube Music (la URL es la de la elegida). */
  streaming?: StreamingMatch;
}

export type Official =
  | { state: "searching" }
  | { state: "found"; entry: PlaylistEntry }
  | { state: "none" }
  /** Ya se ha cambiado: se guarda el original para poder volver. */
  | { state: "used"; original: Pick<PreviewItem, "url" | "title" | "artist" | "duration" | "thumbnail" | "source"> };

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
  /** Enlace del que salió. */
  url?: string;
  /** Guardarla en «Playlists» al confirmar, para bajar después solo lo nuevo. */
  follow?: boolean;
  /** Ya estaba guardada. */
  saved?: boolean;
  /** Carpeta ya descargada en la que seguir guardando (ver linkFolder.ts). */
  linked?: LinkedFolder;
  /** La lista viene de Spotify o Tidal. */
  service?: Service;
  /** Aviso del servicio (p. ej. que solo se han leído las 100 primeras). */
  note?: string | null;
}

export interface Preview {
  groups: PreviewGroup[];
  /** Enlaces que yt-dlp no ha podido leer. */
  errors: { url: string; message: string }[];
  format: AudioFormat;
  outputDir: string;
  cookies: string;
  organize: boolean;
  musicbrainz: boolean;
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
      items: [item({ ...info, index: null, official: wantsOfficial(info) ? { state: "searching" } : undefined })],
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
    items: info.entries.map((e) => item({ ...e, source: null })),
  };
}

/**
 * Una playlist, álbum o canción de Spotify/Tidal. Las canciones aún no tienen URL: se buscan
 * después en YouTube Music y empiezan desmarcadas hasta que se encuentran.
 */
export function toStreamingGroup(key: string, list: StreamingList): PreviewGroup {
  const single = list.kind === "track";
  const title = list.title ?? (single ? (list.tracks[0]?.title ?? null) : null);
  return {
    key,
    kind: single ? "single" : "playlist",
    title,
    thumbnail: list.cover ?? list.tracks.find((t) => t.cover)?.cover ?? null,
    folder: single ? null : (title ?? "Playlist"),
    album: list.kind === "album",
    service: list.service,
    note: list.note,
    items: list.tracks.map((t, i) => ({
      url: "",
      title: t.title,
      artist: artistsLabel(t) || null,
      duration: t.duration,
      thumbnail: t.cover,
      index: single ? null : (list.kind === "album" && t.trackNumber) || i + 1,
      checked: false,
      downloaded: null,
      topic: false,
      source: null,
      streaming: { track: t, state: "searching", chosen: null, candidates: [] },
    })),
  };
}

/** Cambia la coincidencia de una canción de Spotify/Tidal (o la quita con null). */
export function setStreamingMatch(item: PreviewItem, match: StreamingMatch, history: HistoryEntry[] = []): PreviewItem {
  const url = match.chosen?.url ?? "";
  const downloaded = (url && findByUrl(history, url)) || null;
  const usable = !!url && (match.state === "found" || match.state === "manual");
  return { ...item, url, streaming: match, downloaded, checked: usable && !downloaded };
}

const isYoutube = (url: string) => /^https?:\/\/([\w-]+\.)?(youtube\.com|youtu\.be)\//i.test(url);

/** Vídeos de YouTube que no son de un canal "- Topic": puede haber una versión oficial mejor. */
function wantsOfficial(info: Extract<Resolved, { kind: "single" }>): boolean {
  return isYoutube(info.url) && !info.topic && !!info.title;
}

/** Coletillas de vídeo que no ayudan a buscar la canción. Igual que TITLE_NOISE en download.rs. */
const TITLE_NOISE =
  /\s*[([](?:official\s+)?(?:music\s+)?(?:video|audio|visuali[sz]er|lyrics?|lyric\s+video|letra|videoclip|video\s+oficial|audio\s+oficial|clip\s+oficial|hd|hq|4k)(?:\s+remaster(?:ed)?)?(?:\s+oficial)?[)\]]/gi;

export function officialQuery(item: PreviewItem): string {
  const title = (item.title ?? "").replace(TITLE_NOISE, "").trim();
  // Si el título ya es "Artista - Canción", no se repite el artista.
  return item.artist && !title.includes(" - ") ? `${item.artist} ${title}` : title;
}

/**
 * La mejor candidata de la búsqueda: la primera de un canal "- Topic" que no sea el mismo vídeo.
 * Si ninguna es "- Topic", la primera de la lista (la sección "Canciones" ya son versiones de audio).
 */
export function pickOfficial(item: PreviewItem, results: PlaylistEntry[]): PlaylistEntry | null {
  const key = mediaKey(item.url);
  const others = results.filter((r) => mediaKey(r.url) !== key);
  return others.find((r) => r.topic) ?? others[0] ?? null;
}

/**
 * Un solo enlace a una canción nueva no necesita confirmación: va directo a la cola.
 * Salvo que haya que ofrecer su versión oficial de YouTube Music.
 */
export function needsConfirmation(p: Preview): boolean {
  if (p.errors.length > 0 || p.groups.length !== 1) return true;
  const [g] = p.groups;
  return g.kind === "playlist" || g.items.some((i) => i.downloaded || i.official || i.streaming);
}

/** Cambia una canción de la vista previa. */
export function updateItem(p: Preview, groupKey: string, index: number, fn: (i: PreviewItem) => PreviewItem): Preview {
  return {
    ...p,
    groups: p.groups.map((g) =>
      g.key !== groupKey ? g : { ...g, items: g.items.map((it, i) => (i === index ? fn(it) : it)) },
    ),
  };
}

/** Usa la versión oficial encontrada (o vuelve a la original). */
export function toggleOfficial(item: PreviewItem): PreviewItem {
  const o = item.official;
  if (o?.state === "found") {
    const { url, title, artist, duration, thumbnail, source } = item;
    const e = o.entry;
    return {
      ...item,
      url: e.url,
      title: e.title ?? item.title,
      artist: e.artist ?? item.artist,
      duration: e.duration ?? item.duration,
      thumbnail: e.thumbnail ?? item.thumbnail,
      topic: e.topic,
      source: null,
      official: { state: "used", original: { url, title, artist, duration, thumbnail, source } },
    };
  }
  if (o?.state === "used") {
    const entry: PlaylistEntry = {
      url: item.url,
      title: item.title,
      index: 0,
      duration: item.duration,
      artist: item.artist,
      thumbnail: item.thumbnail,
      topic: item.topic,
    };
    return { ...item, ...o.original, topic: false, official: { state: "found", entry } };
  }
  return item;
}

/** Artista y título limpios para buscar en MusicBrainz, o null si no se pueden deducir. */
export function lookupQuery(
  item: Pick<PreviewItem, "title" | "artist" | "duration" | "topic">,
): { artist: string; title: string; duration: number | null } | null {
  let title = (item.title ?? "").replace(TITLE_NOISE, "").trim();
  let artist = (item.artist ?? "").replace(/\s*(?:- Topic|VEVO)$/i, "").trim();
  const split = title.match(/^(.+?) - (.+)$/);
  // En un vídeo, "Artista - Canción" en el título manda sobre el nombre del canal. En YouTube Music
  // ("- Topic") el artista ya viene aparte y un título como "Canción - Remastered" no se parte.
  if (split && (!artist || !item.topic)) {
    artist = split[1].trim();
    title = split[2].trim();
  }
  // "Let It Be - Remastered 2009" se busca como "Let It Be".
  title = title.replace(/\s+-\s+(?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?(?:\s+version)?$/i, "");
  // "Tusa (feat. Nicki Minaj)" se busca como "Tusa".
  title = title.replace(/\s*[([](?:feat|ft|with|con)\.?\s[^)\]]*[)\]]/i, "").trim();
  artist = artist.split(/\s*(?:,|&| x | feat\.? | ft\.? )\s*/i)[0].trim();
  return artist && title ? { artist, title, duration: item.duration } : null;
}

/** Hay audio de origen con pérdida y se ha elegido un formato sin pérdida: no gana calidad. */
export function losslessFromLossy(p: Preview): SourceAudio | null {
  if (!["flac", "alac", "wav"].includes(p.format)) return null; // Ni original, ni MP3, ni vídeo.
  for (const g of p.groups) for (const i of g.items) if (i.checked && i.source && !i.source.lossless) return i.source;
  return null;
}

export const checkedCount = (p: Preview) => p.groups.reduce((n, g) => n + g.items.filter((i) => i.checked).length, 0);

/** Decide si la playlist se guarda para sincronizarla. */
export function setFollow(p: Preview, groupKey: string, follow: boolean): Preview {
  return { ...p, groups: p.groups.map((g) => (g.key === groupKey ? { ...g, follow } : g)) };
}

/** Marca o desmarca canciones. Sin `index` (una o varias) afecta a todo el grupo. */
export function setChecked(p: Preview, groupKey: string, checked: boolean, index?: number | number[]): Preview {
  const only = index === undefined ? null : new Set([index].flat());
  return {
    ...p,
    groups: p.groups.map((g) =>
      g.key !== groupKey
        ? g
        : {
            ...g,
            // Las canciones de Spotify/Tidal sin coincidencia en YouTube no se pueden marcar.
            items: g.items.map((it, i) => ((!only || only.has(i)) && it.url ? { ...it, checked } : it)),
          },
    ),
  };
}

/** Clave para no meter dos veces la misma canción en el mismo formato. */
export const queueKey = (url: string, format: AudioFormat) => `${mediaKey(url)}|${format}`;
