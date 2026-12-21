import { useState } from "react";
import { formatShort, isVideo } from "../downloads";
import { HistoryEntry, formatDate } from "../history";
import { Thumb } from "./Thumb";

interface Props {
  history: HistoryEntry[];
  onReveal: (path: string) => void;
  onRedownload: (h: HistoryEntry) => void;
  onPlay: (path: string) => void;
  onClear: () => void;
}

export function HistoryList({ history, onReveal, onRedownload, onClear, onPlay }: Props) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = q ? history.filter((h) => h.title.toLowerCase().includes(q)) : history;

  return (
    <section className="list">
      {history.length > 0 && (
        <div className="toolbar">
          <input
            className="grow"
            type="search"
            placeholder="Buscar en el historial"
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
          <button className="secondary" onClick={onClear}>
            Borrar historial
          </button>
        </div>
      )}
      {shown.length === 0 && (
        <p className="empty">
          {history.length === 0 ? "Todavía no has descargado nada." : "Nada coincide con la búsqueda."}
        </p>
      )}
      {shown.slice(0, 300).map((h) => (
        <article key={`${h.key}|${h.format}`} className="card item">
          <div className="item-head">
            <Thumb src={h.thumbnail} size={40} />
            <div className="item-title">
              <strong>{h.title}</strong>
              <span className="meta">
                {formatDate(h.date)} · {formatShort(h.format)}
              </span>
            </div>
            {!isVideo(h.format) && (
              <button className="secondary" onClick={() => onPlay(h.path)}>
                Escuchar
              </button>
            )}
            <button className="secondary" onClick={() => onReveal(h.path)}>
              Mostrar
            </button>
            <button className="secondary" onClick={() => onRedownload(h)}>
              Descargar de nuevo
            </button>
          </div>
        </article>
      ))}
    </section>
  );
}
