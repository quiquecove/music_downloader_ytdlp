import { Channel, invoke } from "@tauri-apps/api/core";
import type { Tags } from "./streaming";

export type AudioFormat = "best" | "alac" | "flac" | "mp3" | "wav" | "mp4" | "video4k";

export const isVideo = (f: AudioFormat) => f === "mp4" || f === "video4k";

/** Presets de un clic. Cada uno fija el formato de salida. */
export const FORMATS: { value: AudioFormat; label: string; short: string; hint: string }[] = [
  {
    value: "best",
    short: "ORIGINAL",
    label: "Máxima calidad · original",
    hint: "El audio tal cual lo da la web, sin recodificar (Opus o AAC). Muchos reproductores MP3 y coches no leen Opus.",
  },
  {
    value: "alac",
    short: "ALAC",
    label: "Apple Music · ALAC",
    hint: "Sin pérdida (.m4a). Apple Music, el Finder y el iPhone lo leen con su portada.",
  },
  {
    value: "flac",
    short: "FLAC",
    label: "Álbum para CD · FLAC",
    hint: "Sin pérdida, con portada y número de pista. Apple Music y el Finder no lo leen.",
  },
  {
    value: "mp3",
    short: "MP3",
    label: "Coche y móvil · MP3",
    hint: "VBR de máxima calidad. Funciona en cualquier reproductor, también en radios de coche.",
  },
  {
    value: "wav",
    short: "WAV",
    label: "WAV sin comprimir",
    hint: "Sin portada ni metadatos fiables (WAV no los admite). Mejor FLAC.",
  },
  {
    value: "mp4",
    short: "MP4",
    label: "Vídeo MP4 · 1080p",
    hint: "H.264 hasta 1080p con subtítulos en español e inglés. Se ve en cualquier sitio: Mac, iPhone, Windows, TV.",
  },
  {
    value: "video4k",
    short: "MKV 4K",
    label: "Vídeo 4K · MKV",
    hint: "La máxima resolución (4K, 8K) con subtítulos. MKV: usa VLC o IINA; QuickTime no lo abre.",
  },
];

/** Lo que hace «original» si se evita Opus. */
export const NO_OPUS_HINT =
  "El audio tal cual lo da la web, en un formato que lee casi cualquier reproductor (en YouTube, AAC). Si solo está en Opus, se pasa a MP3.";

export const formatShort = (f: AudioFormat) => FORMATS.find((x) => x.value === f)?.short ?? f.toUpperCase();

export const BROWSERS: { value: string; label: string }[] = [
  { value: "", label: "Ninguno" },
  { value: "firefox", label: "Firefox" },
  { value: "chrome", label: "Chrome" },
  { value: "safari", label: "Safari" },
  { value: "edge", label: "Edge" },
  { value: "brave", label: "Brave" },
  { value: "opera", label: "Opera" },
  { value: "vivaldi", label: "Vivaldi" },
  { value: "chromium", label: "Chromium" },
];

/** Eventos que emite el backend de Rust (ver src-tauri/src/download.rs). */
export type DownloadEvent =
  | { event: "title"; data: { title: string } }
  | {
      event: "progress";
      data: {
        percent: number | null;
        downloadedBytes: number | null;
        totalBytes: number | null;
        speed: number | null;
        eta: number | null;
      };
    }
  | { event: "processing"; data: { step: string } }
  | { event: "finished"; data: { path: string } }
  | { event: "failed"; data: { message: string } }
  | { event: "cancelled" };

export type DownloadStatus = "queued" | "starting" | "downloading" | "processing" | "done" | "error" | "cancelled";

export interface Download {
  id: number;
  url: string;
  format: AudioFormat;
  outputDir: string;
  /** Nombre de la playlist: las canciones se guardan en una subcarpeta con ese nombre. */
  playlist: string | null;
  /** `outputDir` ya es la carpeta de la playlist: no se crea una subcarpeta. */
  ownDir?: boolean;
  /** Posición en la playlist, para numerar los archivos. */
  index: number | null;
  /** La playlist es un álbum: los archivos se nombran solo "NN - Título". */
  album: boolean;
  /** Navegador del que leer cookies ("" = ninguno). */
  cookies: string;
  title: string | null;
  /** Miniatura y artista que dio la vista previa (opcionales: las colas antiguas no los tienen). */
  thumbnail?: string | null;
  artist?: string | null;
  /** Ordenar en carpetas Artista/Álbum en vez de la carpeta de la playlist. */
  organize?: boolean;
  /** Artista y título para completar los metadatos con MusicBrainz (null = no buscar). */
  lookup?: { artist: string; title: string; duration: number | null } | null;
  /** Artista, título y duración, para buscar otra versión si el enlace falla (null = no se saben). */
  song?: { artist: string; title: string; duration: number | null } | null;
  /** Metadatos de Spotify/Tidal: mandan sobre los de YouTube (MusicBrainz solo completa lo que falte). */
  tags?: Tags | null;
  /** Carátula original de Spotify/Tidal, que sustituye a la miniatura de YouTube. */
  cover?: string | null;
  /** Audio de origen, p. ej. "Opus 160 kbps". */
  source?: string | null;
  /** Playlist guardada de la que viene y clave de la canción en ella (ver playlists.ts). */
  sync?: { playlist: string; key: string } | null;
  status: DownloadStatus;
  percent: number | null;
  speed: number | null;
  eta: number | null;
  step: string | null;
  path: string | null;
  error: string | null;
}

export function defaultOutputDir(): Promise<string> {
  return invoke<string>("default_output_dir");
}

export function startDownload(d: Download, avoidOpus: boolean, onEvent: (e: DownloadEvent) => void): Promise<void> {
  const channel = new Channel<DownloadEvent>();
  channel.onmessage = onEvent;
  return invoke("start_download", {
    id: d.id,
    url: d.url,
    format: d.format === "best" && avoidOpus ? "compatible" : d.format,
    target: {
      outputDir: d.outputDir,
      // Al ordenar por artista no crea carpeta: solo da nombre al álbum que no lo tenga.
      subfolder: d.ownDir && !d.organize ? null : d.playlist,
      index: d.index,
      album: d.album,
      organize: d.organize ?? false,
    },
    cookiesBrowser: d.cookies || null,
    lookup: d.lookup ?? null,
    tags: d.tags ?? null,
    cover: d.cover ?? null,
    onEvent: channel,
  });
}

export interface PlaylistEntry {
  url: string;
  title: string | null;
  index: number;
  duration: number | null;
  artist: string | null;
  thumbnail: string | null;
  /** Canal "Artista - Topic": versión oficial de YouTube Music. */
  topic: boolean;
}

export interface SourceAudio {
  codec: string;
  kbps: number | null;
  lossless: boolean;
  /** Mejor audio que no es Opus, si lo hay. */
  compatible?: SourceAudio | null;
}

/** El audio que se bajará de verdad: si se evita Opus en «original», la mejor alternativa que haya. */
export function chosenSource(s: SourceAudio | null | undefined, format: AudioFormat, avoidOpus: boolean) {
  return format === "best" && avoidOpus ? (s?.compatible ?? s) : s;
}

export const sourceLabel = (s: SourceAudio | null | undefined) =>
  s ? [s.codec, s.kbps && `${s.kbps} kbps`].filter(Boolean).join(" ") : null;

export type Resolved =
  | {
      kind: "single";
      url: string;
      title: string | null;
      duration: number | null;
      artist: string | null;
      thumbnail: string | null;
      topic: boolean;
      source: SourceAudio | null;
    }
  | { kind: "playlist"; title: string | null; thumbnail: string | null; entries: PlaylistEntry[] };

/** Busca la canción en YouTube Music (las primeras 5 canciones). */
export function searchMusic(query: string, cookies: string): Promise<PlaylistEntry[]> {
  return invoke<PlaylistEntry[]>("search_music", { query, cookiesBrowser: cookies || null });
}

/** Pregunta a yt-dlp si la URL es una canción o una playlist, sin descargar nada. */
export function resolveUrl(url: string, cookies: string): Promise<Resolved> {
  return invoke<Resolved>("resolve_url", { url, cookiesBrowser: cookies || null });
}

export function newDownload(
  id: number,
  fields: Pick<Download, "url" | "format" | "outputDir" | "cookies"> &
    Partial<
      Pick<
        Download,
        | "playlist"
        | "ownDir"
        | "index"
        | "title"
        | "album"
        | "thumbnail"
        | "artist"
        | "organize"
        | "source"
        | "lookup"
        | "song"
        | "tags"
        | "cover"
        | "sync"
      >
    >,
): Download {
  return {
    playlist: null,
    index: null,
    album: false,
    title: null,
    ...fields,
    id,
    status: "queued",
    percent: null,
    speed: null,
    eta: null,
    step: null,
    path: null,
    error: null,
  };
}

/** Vuelve a poner en cola una descarga fallida o cancelada. */
export function requeue(d: Download): Download {
  return { ...d, status: "queued", percent: null, speed: null, eta: null, step: null, path: null, error: null };
}

export const isActive = (d: Download) =>
  d.status === "starting" || d.status === "downloading" || d.status === "processing";

export function cancelDownload(id: number): Promise<void> {
  return invoke("cancel_download", { id });
}

/** Aplica un evento del backend al estado de una descarga. */
export function reduce(d: Download, e: DownloadEvent): Download {
  // Un evento tardío no debe resucitar una descarga cancelada.
  if (d.status === "cancelled" && e.event !== "cancelled") return d;
  switch (e.event) {
    case "title":
      return { ...d, title: e.data.title };
    case "progress":
      return { ...d, status: "downloading", percent: e.data.percent, speed: e.data.speed, eta: e.data.eta };
    case "processing":
      return { ...d, status: "processing", step: e.data.step, percent: 100 };
    case "finished":
      return { ...d, status: "done", path: e.data.path, percent: 100 };
    case "failed":
      return { ...d, status: "error", error: e.data.message };
    case "cancelled":
      return { ...d, status: "cancelled" };
  }
}

export function formatBytes(bytes: number | null): string {
  if (bytes == null) return "";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) {
    bytes /= 1024;
    i++;
  }
  return `${bytes.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

/** Segundos como "m:ss" o "h:mm:ss". */
export function formatEta(seconds: number | null): string {
  if (seconds == null) return "";
  const s = Math.round(seconds);
  const mmss = `${Math.floor((s % 3600) / 60)}:${String(s % 60).padStart(2, "0")}`;
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mmss.padStart(5, "0")}` : mmss;
}

/** YouTube Music llama a las playlists de álbum "Album - Nombre". */
export function playlistFolder(title: string | null): { folder: string; album: boolean } {
  const name = (title ?? "").trim() || "Playlist";
  const match = name.match(/^(?:album|álbum)\s*-\s*(.+)$/i);
  return match ? { folder: match[1].trim(), album: true } : { folder: name, album: false };
}

export interface YtdlpInfo {
  version: string;
  updated: boolean;
}

export function ytdlpVersion(): Promise<YtdlpInfo> {
  return invoke<YtdlpInfo>("ytdlp_version");
}

export function updateYtdlp(): Promise<{ version: string; changed: boolean }> {
  return invoke("update_ytdlp");
}

const QUEUE_KEY = "queue";

/** Guarda lo pendiente de la cola para retomarlo si se cierra la app. */
export function saveQueue(list: Download[]) {
  const pending = list.filter((d) => d.status !== "done");
  if (pending.length === 0) localStorage.removeItem(QUEUE_KEY);
  else localStorage.setItem(QUEUE_KEY, JSON.stringify(pending));
}

/** Lo que estaba descargándose al cerrar vuelve a la cola (yt-dlp retoma los .part). */
export function loadQueue(): Download[] {
  try {
    const raw = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.map((d: Download) => (isActive(d) ? requeue(d) : d));
  } catch {
    return [];
  }
}
