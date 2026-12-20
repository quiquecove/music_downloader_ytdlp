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

export function isKnownMediaUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return KNOWN_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

/** Enlaces del portapapeles que merece la pena ofrecer. */
export function clipboardLinks(text: string): string[] {
  return extractUrls(text).filter(isKnownMediaUrl);
}
