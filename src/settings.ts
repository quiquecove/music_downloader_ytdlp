import type { AudioFormat } from "./downloads";
import type { Credentials } from "./streaming";

/** Preferencias que se recuerdan entre sesiones. */
export interface Settings {
  format: AudioFormat;
  outputDir: string;
  cookies: string;
  concurrency: number;
  /** Ofrecer los enlaces que se copian en el portapapeles. */
  watchClipboard: boolean;
  /** En «original», no bajar Opus (muchos reproductores MP3 no lo leen). */
  avoidOpus: boolean;
  /** Guardar en carpetas Artista/Álbum/NN - Título. */
  organize: boolean;
  /** Buscar la versión oficial de YouTube Music de los vídeos. */
  preferOfficial: boolean;
  /** Completar álbum, fecha y número de pista con MusicBrainz. */
  musicbrainz: boolean;
  /** Claves de las APIs de Spotify y Tidal (solo en este equipo). */
  credentials: Credentials;
}

const KEY = "settings";
const FORMATS: AudioFormat[] = ["best", "alac", "flac", "mp3", "wav", "mp4", "video4k"];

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
    for (const key of ["watchClipboard", "avoidOpus", "organize", "preferOfficial", "musicbrainz"] as const) {
      if (typeof raw[key] === "boolean") s[key] = raw[key];
    }
    const c = raw.credentials;
    if (c && typeof c === "object") {
      const str = (v: unknown) => (typeof v === "string" ? v : "");
      s.credentials = {
        spotifyId: str(c.spotifyId),
        spotifySecret: str(c.spotifySecret),
        tidalId: str(c.tidalId),
        tidalSecret: str(c.tidalSecret),
      };
    }
    return s;
  } catch {
    return {};
  }
}

export function saveSettings(s: Settings) {
  localStorage.setItem(KEY, JSON.stringify(s));
}
