import { Channel, invoke } from "@tauri-apps/api/core";
import type { Collection } from "./library";

/** Calidad con la que se pasa la música: la original o convertida para que ocupe menos. */
export type Codec = "original" | "aac" | "mp3";
export type Bitrate = 128 | 192 | 256;

export interface TransferSettings {
  dest: string;
  codec: Codec;
  kbps: Bitrate;
  /** Con calidad original, pasar a MP3 lo que esté en Opus. */
  convertOpus: boolean;
}

export const CODECS: { value: Codec; label: string }[] = [
  { value: "original", label: "Calidad original" },
  { value: "aac", label: "AAC" },
  { value: "mp3", label: "MP3" },
];
export const BITRATES: { value: Bitrate; label: string }[] = [
  { value: 256, label: "Alta (256 kbps)" },
  { value: 192, label: "Media (192 kbps)" },
  { value: 128, label: "Baja (128 kbps)" },
];

const KEY = "transfer";

export function loadTransferSettings(): TransferSettings {
  const fallback: TransferSettings = { dest: "", codec: "original", kbps: 192, convertOpus: true };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return {
      dest: typeof raw.dest === "string" ? raw.dest : fallback.dest,
      codec: CODECS.some((c) => c.value === raw.codec) ? raw.codec : fallback.codec,
      kbps: BITRATES.some((b) => b.value === raw.kbps) ? raw.kbps : fallback.kbps,
      convertOpus: typeof raw.convertOpus === "boolean" ? raw.convertOpus : fallback.convertOpus,
    };
  } catch {
    return fallback;
  }
}

export const saveTransferSettings = (s: TransferSettings) => localStorage.setItem(KEY, JSON.stringify(s));

/** Lo que pasaría con lo elegido (lo calcula `transfer.rs` sin tocar nada). */
export interface TransferPlan {
  pending: number;
  converted: number;
  present: number;
  bytes: number;
  free: number | null;
}

export interface TransferProgress {
  done: number;
  total: number;
  title: string;
}

export interface TransferSummary {
  copied: number;
  converted: number;
  present: number;
  failed: { title: string; message: string }[];
  cancelled: boolean;
  stopped: string | null;
}

/** Carpeta de cada playlist o disco en el destino. */
export function targetFolder(c: Collection) {
  if (c.key === "f:") return "Canciones sueltas";
  if (c.key.startsWith("f:")) return c.key.slice(2);
  // Las barras de los nombres ("AC/DC") no son subcarpetas.
  const first = c.tracks[0];
  const artist = first.albumArtist ?? (c.subtitle.startsWith("Varios artistas") ? "Varios artistas" : first.artist);
  return [artist, c.name].filter(Boolean).join(" - ").replace(/[\\/]/g, "_");
}

function request(settings: TransferSettings, library: string, collections: Collection[]) {
  return {
    dest: settings.dest,
    library,
    quality: {
      shrink: settings.codec === "original" ? null : { codec: settings.codec, kbps: settings.kbps },
      convertOpus: settings.convertOpus,
    },
    groups: collections.map((c) => ({
      folder: targetFolder(c),
      playlist: c.key !== "f:",
      songs: c.tracks.map(({ path, title, artist, duration, bitrate }) => ({ path, title, artist, duration, bitrate })),
    })),
  };
}

export const planTransfer = (settings: TransferSettings, library: string, collections: Collection[]) =>
  invoke<TransferPlan>("transfer_plan", request(settings, library, collections));

export function startTransfer(
  settings: TransferSettings,
  library: string,
  collections: Collection[],
  onProgress: (p: TransferProgress) => void,
) {
  const channel = new Channel<TransferProgress>();
  channel.onmessage = onProgress;
  return invoke<TransferSummary>("transfer_start", { ...request(settings, library, collections), onProgress: channel });
}

export const cancelTransfer = () => invoke<void>("transfer_cancel");
export const openDest = (dest: string) => invoke<void>("transfer_open", { dest });

export function formatBytes(bytes: number) {
  const mb = bytes / 1e6;
  if (mb >= 1000) return `${(mb / 1000).toLocaleString("es", { maximumFractionDigits: 1 })} GB`;
  return `${mb.toLocaleString("es", { maximumFractionDigits: mb < 10 ? 1 : 0 })} MB`;
}

const songs = (n: number) => `${n} ${n === 1 ? "canción" : "canciones"}`;

/** Resumen de una línea de cómo ha ido. */
export function describeSummary(s: TransferSummary) {
  const parts = [
    s.copied > 0 && `${songs(s.copied)} ${s.copied === 1 ? "pasada" : "pasadas"}`,
    s.present > 0 && `${s.present} ya ${s.present === 1 ? "estaba" : "estaban"}`,
    s.failed.length > 0 && `${s.failed.length} con error`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "No se ha pasado ninguna canción";
}
