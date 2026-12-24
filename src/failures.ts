import type { Download } from "./downloads";
import { NOT_CONFIRMED, NOT_FOUND, NOT_SEARCHED } from "./unresolved.ts";

/**
 * Mensajes habituales de yt-dlp, en claro. Se prueban en orden: gana el primero que encaje.
 * El último valor dice si el problema es de ese enlace, y por tanto otra versión puede servir.
 */
const REASONS: [RegExp, string, boolean?][] = [
  // Mensajes propios de las canciones de Spotify/Tidal sin resolver en la vista previa.
  ...[NOT_FOUND, NOT_CONFIRMED, NOT_SEARCHED].map((m): [RegExp, string, boolean] => [new RegExp(`^${m}$`), m, true]),
  [/private video|video is private/i, "Es un vídeo privado.", true],
  [/music premium|premium members/i, "Solo para YouTube Music Premium. Elige las cookies de tu navegador y reinténtalo.", true],
  [/members[- ]only|channel's members|join this channel/i, "Solo para miembros del canal.", true],
  [/not a bot/i, "YouTube pide comprobar que no eres un robot. Elige las cookies de tu navegador y reinténtalo."],
  [
    /confirm your age|age[- ]restricted|inappropriate for some users/i,
    "Tiene restricción de edad. Elige las cookies de tu navegador y reinténtalo.",
    true,
  ],
  [/(?:in|from) your (?:country|location)|geo[- ]?restrict/i, "No está disponible en tu país.", true],
  [/copyright/i, "Retirada por derechos de autor.", true],
  [/cookies/i, "No se han podido leer las cookies del navegador elegido."],
  [/removed by the (?:uploader|user)|account .*terminated|no longer available/i, "La han borrado de la web.", true],
  [/premieres in|live event will begin/i, "Todavía no se ha estrenado."],
  [/HTTP Error 429|too many requests|rate[- ]limit/i, "La web pide ir más despacio. Espera unos minutos y reinténtalo."],
  [/HTTP Error 403/i, "La web ha rechazado la descarga. Reinténtalo; si sigue igual, busca actualizaciones de yt-dlp."],
  [/HTTP Error 404/i, "El enlace ya no existe.", true],
  [/no space left|not enough space/i, "No queda espacio en el disco."],
  [/permission denied|access is denied|read-only file system/i, "No se puede escribir en la carpeta de destino."],
  [
    /timed out|getaddrinfo|name resolution|network is unreachable|connection (?:reset|refused|aborted)|failed to resolve/i,
    "Fallo de conexión. Reinténtalo.",
  ],
  [/requested format is not available/i, "La web no ofrece ningún audio o vídeo descargable en este formato.", true],
  [/video unavailable|video is (?:unavailable|not available)|content isn't available/i, "Ya no está disponible en la web.", true],
];

export interface Failure {
  reason: string;
  /** El mensaje original, solo si el motivo no lo muestra ya. */
  detail: string | null;
  /** Falla el enlace en sí: tiene sentido buscar otra versión de la canción. */
  replaceable: boolean;
}

/** Motivo legible de un error. */
export function explainFailure(message: string | null): Failure {
  const original = (message ?? "").trim();
  if (!original) return { reason: "Error desconocido.", detail: null, replaceable: false };
  const known = REASONS.find(([pattern]) => pattern.test(original.replace(/’/g, "'")));
  if (known) return { reason: known[1], detail: known[1] === original ? null : original, replaceable: known[2] ?? false };
  // "[youtube] dQw4w9WgXcQ: Mensaje" → "Mensaje"
  return { reason: original.replace(/^\[[^\]]+\]\s*(?:\S+:\s+)?/, "") || original, detail: null, replaceable: false };
}

export interface FailureGroup {
  key: string;
  /** Nombre de la playlist o álbum (null = canciones sueltas). */
  playlist: string | null;
  items: Download[];
}

/** Las descargas con error, agrupadas por playlist o álbum y en el orden de la lista. */
export function groupFailures(downloads: Download[]): FailureGroup[] {
  const groups = new Map<string, FailureGroup>();
  for (const d of downloads) {
    if (d.status !== "error") continue;
    const key = d.playlist == null ? "" : `${d.outputDir}\n${d.playlist}`;
    const group = groups.get(key);
    if (group) group.items.push(d);
    else groups.set(key, { key, playlist: d.playlist, items: [d] });
  }
  return [...groups.values()];
}
