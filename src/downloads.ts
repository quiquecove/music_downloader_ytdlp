import { Channel, invoke } from "@tauri-apps/api/core";

export type AudioFormat = "best" | "mp3" | "flac" | "wav";

export const FORMATS: { value: AudioFormat; label: string; hint: string }[] = [
  {
    value: "best",
    label: "Original (máxima calidad)",
    hint: "Sin recodificar. Normalmente Opus o AAC. Con portada y metadatos.",
  },
  { value: "flac", label: "FLAC", hint: "Sin pérdida respecto al original, con portada. No mejora el sonido." },
  { value: "wav", label: "WAV", hint: "Sin comprimir y sin portada (WAV no la admite). Mejor FLAC." },
  { value: "mp3", label: "MP3 (VBR máx.)", hint: "Máxima compatibilidad. Recodifica con pérdida." },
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
  /** Posición en la playlist, para numerar los archivos. */
  index: number | null;
  /** La playlist es un álbum: los archivos se nombran solo "NN - Título". */
  album: boolean;
  title: string | null;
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

export function startDownload(d: Download, onEvent: (e: DownloadEvent) => void): Promise<void> {
  const channel = new Channel<DownloadEvent>();
  channel.onmessage = onEvent;
  return invoke("start_download", {
    id: d.id,
    url: d.url,
    format: d.format,
    target: { outputDir: d.outputDir, subfolder: d.playlist, index: d.index, album: d.album },
    onEvent: channel,
  });
}

export interface PlaylistEntry {
  url: string;
  title: string | null;
  index: number;
  duration: number | null;
}

export type Resolved =
  | { kind: "single"; url: string; title: string | null; duration: number | null }
  | { kind: "playlist"; title: string | null; entries: PlaylistEntry[] };

/** Pregunta a yt-dlp si la URL es una canción o una playlist, sin descargar nada. */
export function resolveUrl(url: string): Promise<Resolved> {
  return invoke<Resolved>("resolve_url", { url });
}

export function newDownload(
  id: number,
  fields: Pick<Download, "url" | "format" | "outputDir"> &
    Partial<Pick<Download, "playlist" | "index" | "title" | "album">>,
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

export function formatEta(seconds: number | null): string {
  if (seconds == null) return "";
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** YouTube Music llama a las playlists de álbum "Album - Nombre". */
export function playlistFolder(title: string | null): { folder: string; album: boolean } {
  const name = (title ?? "").trim() || "Playlist";
  const match = name.match(/^(?:album|álbum)\s*-\s*(.+)$/i);
  return match ? { folder: match[1].trim(), album: true } : { folder: name, album: false };
}
