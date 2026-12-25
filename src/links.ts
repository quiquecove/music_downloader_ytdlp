/** Utilidades para sacar enlaces de texto pegado, arrastrado o copiado. */

const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;

/** Webs de música/vídeo habituales: solo estas se ofrecen desde el portapapeles. */
const KNOWN_HOSTS = [
  "youtube.com",
  "youtu.be",
  "soundcloud.com",
  "bandcamp.com",
  "mixcloud.com",
  "vimeo.com",
  "dailymotion.com",
  "audiomack.com",
  "twitch.tv",
  "tiktok.com",
  "instagram.com",
  "x.com",
  "twitter.com",
  "facebook.com",
  "bilibili.com",
  "nicovideo.jp",
  // Se leen sus listas y se buscan las canciones en YouTube Music.
  "open.spotify.com",
  "tidal.com",
  "qobuz.com",
];

/** Todos los enlaces http(s) del texto, sin repetir y sin la puntuación final. */
export function extractUrls(text: string): string[] {
  const found = (text.match(URL_RE) ?? []).map((u) => u.replace(/[),.;:!?\]]+$/, ""));
  return [...new Set(found)];
}

/**
 * Lo que hay que resolver a partir de lo que ha escrito el usuario: los enlaces que contenga o,
 * si no hay ninguno, el texto tal cual (yt-dlp también acepta cosas como "ytsearch:…").
 */
export function linksFromInput(text: string): string[] {
  const urls = extractUrls(text);
  if (urls.length > 0) return urls;
  const plain = text.trim();
  return plain ? [plain] : [];
}

/** Lo que yt-dlp entiende sin ser un enlace http: "spotify:track:…", "ytsearch5:…", "file://…". */
const SPECIAL_RE = /^(?:spotify:|\w*search\w*:|\w+:\/\/)/i;
/** Un enlace pegado sin "https://": "youtu.be/abc", "www.youtube.com/watch?v=abc". */
const BARE_URL_RE = /^(?:[\w-]+\.)+[a-z]{2,}\/\S+$/i;

/**
 * Nombres de canciones que buscar, uno por línea. Vacío si el texto lleva algún enlace (entonces
 * se añade con `linksFromInput`).
 */
export function songQueries(text: string): string[] {
  if (extractUrls(text).length > 0) return [];
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/\s+/g, " "))
    .filter(Boolean);
  if (lines.some((l) => SPECIAL_RE.test(l) || BARE_URL_RE.test(l))) return [];
  return [...new Set(lines)];
}

export function isKnownMediaUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return KNOWN_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

/**
 * Clave de lo que hay copiado, para no ofrecer dos veces la misma copia (null = no hay enlaces).
 * `change` es el contador de cambios del portapapeles: si se vuelve a copiar el mismo enlace, sube.
 * Solo lleva los enlaces, nunca el resto del texto copiado.
 */
export function clipboardKey(links: string[], change: number | null): string | null {
  return links.length > 0 ? [change ?? "", ...links].join("\n") : null;
}

/** Enlaces del portapapeles que merece la pena ofrecer. */
export function clipboardLinks(text: string): string[] {
  return extractUrls(text).filter(isKnownMediaUrl);
}
