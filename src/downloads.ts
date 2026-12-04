import { Channel, invoke } from "@tauri-apps/api/core";

export type AudioFormat = "best" | "mp3" | "flac" | "wav";

export const FORMATS: { value: AudioFormat; label: string; hint: string }[] = [
  { value: "best", label: "Original (máxima calidad)", hint: "Sin recodificar. Normalmente Opus o AAC." },
  { value: "flac", label: "FLAC", hint: "Sin pérdida respecto al original, pero no mejora el sonido." },
  { value: "wav", label: "WAV", hint: "Sin comprimir. Archivos muy grandes." },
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

export type DownloadStatus = "starting" | "downloading" | "processing" | "done" | "error" | "cancelled";

export interface Download {
  id: number;
  url: string;
  format: AudioFormat;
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

export function startDownload(
  id: number,
  url: string,
  format: AudioFormat,
  outputDir: string,
  onEvent: (e: DownloadEvent) => void,
): Promise<void> {
  const channel = new Channel<DownloadEvent>();
  channel.onmessage = onEvent;
  return invoke("start_download", { id, url, format, outputDir, onEvent: channel });
}

export function cancelDownload(id: number): Promise<void> {
  return invoke("cancel_download", { id });
}

/** Aplica un evento del backend al estado de una descarga. */
export function reduce(d: Download, e: DownloadEvent): Download {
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
