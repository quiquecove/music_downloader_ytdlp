import { useState } from "react";
import { PlaylistEntry, formatEta } from "../downloads";
import { findSongs } from "../findSong";
import { manualEntry } from "../streaming";

/** "Título · Artista · 3:45 · +4 s · YouTube Music". `duration` es la de la canción original. */
export function entrySummary(entry: PlaylistEntry, duration: number | null): string {
  const off = entry.duration != null && duration != null ? Math.round(entry.duration - duration) : null;
  return [
    entry.title ?? entry.url,
    entry.artist,
    entry.duration != null && formatEta(entry.duration),
    off != null && Math.abs(off) >= 3 && `${off > 0 ? "+" : ""}${off} s`,
    entry.topic && "YouTube Music",
  ]
    .filter(Boolean)
    .join(" · ");
}

interface Props {
  candidates: PlaylistEntry[];
  chosen: PlaylistEntry | null;
  /** Texto con el que empieza la búsqueda a mano. */
  query: string;
  duration: number | null;
  cookies: string;
  onChoose: (entry: PlaylistEntry) => void;
}

/** Elegir a mano la versión de YouTube: de los resultados, buscando otro texto o pegando un enlace. */
export function MatchPicker({ candidates, chosen, query, duration, cookies, onChoose }: Props) {
  const [text, setText] = useState(query);
  const [results, setResults] = useState<PlaylistEntry[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pasted = manualEntry(text);
  const isLink = /^https?:\/\//i.test(text.trim());
  const shown = results ?? candidates;

  async function submit() {
    if (pasted) return onChoose(pasted);
    setSearching(true);
    setError(null);
    try {
      setResults(await findSongs(text.trim(), cookies));
    } catch (err) {
      setError(String(err));
    }
    setSearching(false);
  }

  return (
    <div className="match-picker">
      <form
        className="match-link"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <input
          type="text"
          placeholder="Artista y título, o un enlace de YouTube"
          aria-label="Buscar la canción o pegar un enlace de YouTube"
          value={text}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setText(e.currentTarget.value)}
        />
        <button type="submit" className="secondary" disabled={searching || !text.trim() || (isLink && !pasted)}>
          {searching ? "Buscando…" : pasted ? "Usar enlace" : "Buscar"}
        </button>
      </form>
      {error && <p className="error">No se ha podido buscar: {error}</p>}
      {results?.length === 0 && <p className="hint">No hay resultados. Prueba con otro texto o pega un enlace.</p>}
      {shown.length > 0 && (
        <ul>
          {shown.map((c) => (
            <li key={c.url}>
              <button
                type="button"
                className={`link candidate ${c.url === chosen?.url ? "selected" : ""}`}
                onClick={() => onChoose(c)}
              >
                {entrySummary(c, duration)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
