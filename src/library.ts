import { convertFileSrc, invoke } from "@tauri-apps/api/core";

/** Una canción de la biblioteca (lo que devuelve `library.rs`). */
export interface Track {
  path: string;
  title: string;
  artist: string | null;
  album: string | null;
  albumArtist: string | null;
  track: number | null;
  disc: number | null;
  year: number | null;
  /** Segundos. */
  duration: number | null;
  /** kbps. */
  bitrate?: number | null;
  /** Carpeta relativa a la de la biblioteca ("" = la principal). */
  folder: string;
  modified: number | null;
}

/** Un disco o una carpeta (las playlists se descargan cada una en la suya). */
export interface Collection {
  key: string;
  name: string;
  subtitle: string;
  tracks: Track[];
}

/** La carpeta al día. Solo abre lo nuevo o cambiado; con `force`, todo. */
export const scanLibrary = (dir: string, force = false) => invoke<Track[]>("library_scan", { dir, force });
/** Lo que había la última vez, al momento (vacío si es la primera). */
export const cachedLibrary = (dir: string) => invoke<Track[]>("library_cached", { dir });
/** ¿La misma lista? Basta con ruta y fecha: al cambiar las etiquetas cambia la fecha del archivo. */
export const sameTracks = (a: Track[], b: Track[]) =>
  a.length === b.length && a.every((t, i) => t.path === b[i].path && t.modified === b[i].modified);
/** Canciones editadas (la nueva) o quitadas (null) en la app, por ruta. */
export type LibraryEdits = ReadonlyMap<string, Track | null>;
/** Pone al día una lista leída antes, o a la vez, que esas ediciones. */
export const applyEdits = (tracks: Track[], edits: LibraryEdits): Track[] =>
  edits.size === 0
    ? tracks
    : tracks.flatMap((t) => {
        const edited = edits.get(t.path);
        return edited === undefined ? [t] : edited === null ? [] : [edited];
      });
export const readTracks = (paths: string[]) => invoke<Track[]>("library_tracks", { paths });
/** De estas rutas, las que siguen en el disco (sin leer sus etiquetas). */
export const existingFiles = (paths: string[]) => invoke<string[]>("library_existing", { paths });
/** Copia en AAC de una canción que el WebView no sabe reproducir. */
export const fallbackFile = (path: string) => invoke<string>("player_fallback", { path });

/** Etiquetas nuevas de una canción. `cover` es lo que devuelve `prepareCover` (null = la que tenga). */
export interface TrackEdit {
  title: string;
  artist: string;
  album: string;
  cover: string | null;
}
/** Corrige las etiquetas del archivo (ver `tags.rs`) y devuelve la canción leída de nuevo. */
export const editTrack = async (t: Track, edit: TrackEdit): Promise<Track> => ({
  ...(await invoke<Track>("track_edit", { path: t.path, edit })),
  folder: t.folder,
});
/** Deja lista una imagen (archivo o enlace) para usarla de portada. Devuelve su ruta. */
export const prepareCover = (source: string) => invoke<string>("cover_prepare", { source });
export const trashTrack = (path: string) => invoke<void>("track_trash", { path });

const coverChecks = new Map<string, { modified: number | null; missing: boolean }>();
/** Rutas de las canciones sin portada. Solo se vuelven a mirar los archivos que han cambiado. */
export async function missingCovers(tracks: Track[]): Promise<Set<string>> {
  const pending = tracks.filter((t) => {
    const known = coverChecks.get(t.path);
    return !known || known.modified !== t.modified;
  });
  // Por tandas: hay que leer cada archivo.
  for (let i = 0; i < pending.length; i += 200) {
    const batch = pending.slice(i, i + 200);
    const missing = new Set(await invoke<string[]>("missing_covers", { paths: batch.map((t) => t.path) }));
    for (const t of batch) coverChecks.set(t.path, { modified: t.modified, missing: missing.has(t.path) });
  }
  return new Set(tracks.filter((t) => coverChecks.get(t.path)?.missing).map((t) => t.path));
}

/** Un archivo; con la canción entera, el enlace cambia al editarla y no se usa lo que haya en caché. */
type Source = string | Pick<Track, "path" | "modified">;
const src = (source: Source, protocol?: string) =>
  typeof source === "string"
    ? convertFileSrc(source, protocol)
    : `${convertFileSrc(source.path, protocol)}?v=${source.modified ?? 0}`;
export const audioSrc = (source: Source) => src(source);
export const coverSrc = (source: Source) => src(source, "cover");

export const trackArtist = (t: Track) => t.artist ?? t.albumArtist ?? "Artista desconocido";

export function formatTime(seconds: number | null | undefined) {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "–:––";
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export const songCount = (n: number) => `${n} ${n === 1 ? "canción" : "canciones"}`;

export function totalDuration(tracks: Track[]) {
  const total = tracks.reduce((sum, t) => sum + (t.duration ?? 0), 0);
  const min = Math.round(total / 60);
  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
}

const collator = new Intl.Collator("es", { sensitivity: "base", numeric: true });
export const compareText = (a: string, b: string) => collator.compare(a, b);

/** Orden de un disco: disco, pista y título. */
export function byTrackNumber(a: Track, b: Track) {
  return (
    (a.disc ?? 1) - (b.disc ?? 1) ||
    (a.track ?? 9999) - (b.track ?? 9999) ||
    compareText(a.title, b.title)
  );
}

/** Discos según las etiquetas (artista del álbum + álbum). Las canciones sin álbum no cuentan. */
export function albums(tracks: Track[]): Collection[] {
  const map = new Map<string, Track[]>();
  for (const t of tracks) {
    if (!t.album) continue;
    const artist = t.albumArtist ?? t.artist ?? "";
    const key = `${artist.toLowerCase()}\u0000${t.album.toLowerCase()}`;
    const list = map.get(key);
    if (list) list.push(t);
    else map.set(key, [t]);
  }
  return [...map.entries()]
    .map(([key, list]) => {
      const sorted = [...list].sort(byTrackNumber);
      const first = sorted[0];
      const artists = new Set(sorted.map((t) => t.albumArtist ?? t.artist).filter(Boolean));
      const artist = first.albumArtist ?? (artists.size > 1 ? "Varios artistas" : (first.artist ?? ""));
      const year = sorted.find((t) => t.year)?.year;
      return {
        key: `a:${key}`,
        name: first.album!,
        subtitle: [artist, year].filter(Boolean).join(" · "),
        tracks: sorted,
      };
    })
    .sort((a, b) => compareText(a.subtitle, b.subtitle) || compareText(a.name, b.name));
}

/** Carpetas: cada playlist descargada va en la suya; "" son las canciones sueltas. */
export function folders(tracks: Track[]): Collection[] {
  const map = new Map<string, Track[]>();
  for (const t of tracks) {
    const list = map.get(t.folder);
    if (list) list.push(t);
    else map.set(t.folder, [t]);
  }
  return [...map.entries()]
    .map(([folder, list]) => ({
      key: `f:${folder}`,
      name: folder ? folder.split("/").pop()! : "Canciones sueltas",
      subtitle: folder.includes("/") ? folder.split("/").slice(0, -1).join(" / ") : "",
      // Dentro de una carpeta, el orden del nombre ("01 - …"), que es el de la playlist.
      tracks: [...list].sort((a, b) => compareText(a.path, b.path)),
    }))
    .sort((a, b) => (a.key === "f:" ? 1 : b.key === "f:" ? -1 : compareText(a.key, b.key)));
}

export function matches(t: Track, query: string) {
  if (!query) return true;
  const q = query.toLowerCase();
  return [t.title, t.artist, t.album, t.albumArtist, t.folder].some((v) => v?.toLowerCase().includes(q));
}
