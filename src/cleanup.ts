import type { Song } from "./search";
import type { Track } from "./library";

/**
 * Limpiar la biblioteca: qué canciones están repetidas y qué resultado de YouTube Music es la
 * misma canción. Sin efectos; lo que toca archivos está en `library.ts` y `tags.rs`.
 */

/** Diferencia de duración (s) con la que dos archivos aún se consideran la misma grabación. */
const MAX_DIFF = 4;

const LOSSLESS = /\.(flac|wav)$/i;

/** Palabras que no distinguen una canción de otra. "Live", "Remix" o "Acústico" sí distinguen. */
const NOISE = new Set(
  (
    "official oficial video videoclip clip music musical audio lyric lyrics letra letras visualizer visualiser " +
    "hd hq 4k mv remaster remastered remasterizado remasterizada version"
  ).split(" "),
);

function words(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`´]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** "Official Video", "Remastered 2011"… (pero no "2011" ni "Version" a secas). */
function isNoise(text: string) {
  const w = words(text);
  const strong = w.some((x) => NOISE.has(x) && x !== "version");
  return w.length === 0 || (strong && w.every((x) => NOISE.has(x) || /^(19|20)\d\d$/.test(x)));
}

const FEAT = /^\s*(feat|ft|featuring|con|with)\b/i;

/** Título sin adornos, para comparar: "Tusa (Official Video) [feat. X]" → "tusa". */
export function titleKey(title: string): string {
  const clean = title
    .replace(/\(([^()]*)\)|\[([^[\]]*)\]/g, (all, a, b) => (FEAT.test(a ?? b) || isNoise(a ?? b) ? " " : all))
    .replace(/\s(feat|ft|featuring)\.?\s.*$/i, "")
    .split(/\s[-–|]\s/)
    .filter((part, i) => i === 0 || !isNoise(part))
    .join(" ");
  return words(clean).join(" ") || title.trim().toLowerCase();
}

/** Artistas por separado: "KAROL G & Nicki Minaj" → karol g, nicki minaj. */
export function artistKeys(artist: string | null | undefined): Set<string> {
  return new Set(
    (artist ?? "")
      .replace(/ - topic$/i, "")
      .split(/[,;&/]|\s(?:feat|ft|featuring|con|with|and|y|x)\b\.?\s/i)
      .map((a) => words(a).join(" "))
      .filter(Boolean),
  );
}

const overlaps = (a: Set<string>, b: Set<string>) => [...a].some((x) => b.has(x));

const closeDuration = (a: number | null | undefined, b: number | null | undefined) =>
  a == null || b == null || Math.abs(a - b) <= MAX_DIFF;

export interface DuplicateGroup {
  /** Cambia si aparece o desaparece una copia: así una descartada vuelve a salir si hay otra nueva. */
  key: string;
  /** La primera es la que se sugiere conservar. */
  tracks: Track[];
  sameFolder: boolean;
}

/** La que conviene conservar primero: sin pérdida, más bitrate, con disco. */
function byQuality(a: Track, b: Track) {
  return (
    Number(LOSSLESS.test(b.path)) - Number(LOSSLESS.test(a.path)) ||
    (b.bitrate ?? 0) - (a.bitrate ?? 0) ||
    Number(!!b.album) - Number(!!a.album) ||
    a.path.length - b.path.length ||
    (a.path < b.path ? -1 : 1)
  );
}

/** Canciones con el mismo título, algún artista en común y casi la misma duración. */
export function findDuplicates(tracks: Track[]): DuplicateGroup[] {
  const byTitle = new Map<string, { track: Track; artists: Set<string> }[]>();
  for (const track of tracks) {
    const key = titleKey(track.title);
    const entry = { track, artists: artistKeys(track.artist ?? track.albumArtist) };
    const list = byTitle.get(key);
    if (list) list.push(entry);
    else byTitle.set(key, [entry]);
  }
  const groups: DuplicateGroup[] = [];
  for (const list of byTitle.values()) {
    let rest = list;
    while (rest.length > 1) {
      const [first, ...others] = rest;
      // Sin artista no hay con qué comparar: solo cuentan si ninguna de las dos lo tiene.
      const same: typeof list = [];
      const artists = new Set(first.artists);
      for (let grown = true; grown; ) {
        grown = false;
        for (const o of others) {
          if (same.includes(o) || !closeDuration(first.track.duration, o.track.duration)) continue;
          if (!overlaps(artists, o.artists) && (artists.size > 0 || o.artists.size > 0)) continue;
          same.push(o);
          o.artists.forEach((x) => artists.add(x));
          grown = true;
        }
      }
      if (same.length > 0) {
        const found = [first, ...same].map((e) => e.track).sort(byQuality);
        groups.push({
          key: found
            .map((t) => t.path)
            .sort()
            .join("\n"),
          tracks: found,
          sameFolder: new Set(found.map((t) => t.folder)).size === 1,
        });
      }
      rest = others.filter((o) => !same.includes(o));
    }
  }
  return groups.sort((a, b) => a.tracks[0].title.localeCompare(b.tracks[0].title, "es"));
}

/** Primer resultado que es, con seguridad, la misma canción: para poner portadas sin preguntar. */
export function sameSong(track: Track, results: Song[]): Song | undefined {
  const title = titleKey(track.title);
  const artists = artistKeys(track.artist ?? track.albumArtist);
  return results.find(
    (s) =>
      !!s.thumbnail &&
      titleKey(s.title ?? "") === title &&
      overlaps(artists, artistKeys(s.artist)) &&
      closeDuration(track.duration, s.duration),
  );
}

// --- Grupos que el usuario ha dicho que no son repetidas ------------------------------------

const KEY = "notDuplicates";

export function loadIgnored(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export const saveIgnored = (keys: string[]) => localStorage.setItem(KEY, JSON.stringify(keys));
