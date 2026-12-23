import { useState } from "react";
import { PlaylistEntry, formatEta } from "../downloads";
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
  onChoose: (entry: PlaylistEntry) => void;
}

/** Elegir a mano la versión de YouTube: entre los resultados de la búsqueda o pegando un enlace. */
export function MatchPicker({ candidates, chosen, onChoose }: Props) {
  const [link, setLink] = useState("");
  const pasted = manualEntry(link);
  return (
    <div className="match-picker">
      {candidates.length > 0 && (
        <ul>
          {candidates.map((c) => (
            <li key={c.url}>
              <button
                type="button"
                className={`link candidate ${c.url === chosen?.url ? "selected" : ""}`}
                onClick={() => onChoose(c)}
              >
                {c.title ?? c.url}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="match-link"
        onSubmit={(e) => {
          e.preventDefault();
          if (!pasted) return;
          onChoose(pasted);
          setLink("");
        }}
      >
        <input
          type="url"
          placeholder={candidates.length > 0 ? "O pega un enlace de YouTube" : "Pega un enlace de YouTube"}
          aria-label="Enlace de YouTube"
          value={link}
          onChange={(e) => setLink(e.currentTarget.value)}
        />
        <button type="submit" className="secondary" disabled={!pasted}>
          Usar
        </button>
      </form>
    </div>
  );
}
