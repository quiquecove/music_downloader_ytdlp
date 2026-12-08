import type { AudioFormat } from "./downloads";

/** Preferencias que se recuerdan entre sesiones. */
export interface Settings {
  format: AudioFormat;
  outputDir: string;
  cookies: string;
  concurrency: number;
  /** Ofrecer los enlaces que se copian en el portapapeles. */
  watchClipboard: boolean;
}

const KEY = "settings";
const FORMATS: AudioFormat[] = ["best", "alac", "flac", "mp3", "wav"];

export function loadSettings(): Partial<Settings> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    const s: Partial<Settings> = {};
    if (FORMATS.includes(raw.format)) s.format = raw.format;
    if (typeof raw.outputDir === "string" && raw.outputDir) s.outputDir = raw.outputDir;
    if (typeof raw.cookies === "string") s.cookies = raw.cookies;
    if (Number.isInteger(raw.concurrency) && raw.concurrency >= 1 && raw.concurrency <= 5) {
      s.concurrency = raw.concurrency;
    }
    if (typeof raw.watchClipboard === "boolean") s.watchClipboard = raw.watchClipboard;
    return s;
  } catch {
    return {};
  }
}

export function saveSettings(s: Settings) {
  localStorage.setItem(KEY, JSON.stringify(s));
}
