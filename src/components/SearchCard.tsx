import { useState } from "react";
import { AudioFormat, Download, formatEta, formatShort, isActive } from "../downloads";
import { HistoryEntry, findByUrl } from "../history";
import { queueKey } from "../preview";
import { Search, SearchGroup, SearchKind, Song } from "../search";
import { Icon } from "./Icon";
import { Thumb } from "./Thumb";

const KINDS: { value: SearchKind; label: string; hint: string }[] = [
  { value: "songs", label: "Canciones", hint: "El audio oficial de los discos" },
  { value: "videos", label: "Vídeos", hint: "Videoclips, directos, versiones y lo que no está en los discos" },
];

interface Props {
  search: Search;
  format: AudioFormat;
  downloads: Download[];
  history: HistoryEntry[];
  /** Hay carpeta de destino elegida. */
  canDownload: boolean;
  onKind: (kind: SearchKind) => void;
  onDownload: (song: Song) => void;
  onClose: () => void;
}

/** Resultados de buscar canciones por nombre. Se queda abierta para poder bajar varias. */
export function SearchCard({ search, onKind, onClose, ...rest }: Props) {
  // Con un solo nombre se enseñan más; con varios, lo justo para ver todos de un vistazo.
  const initial = search.groups.length === 1 ? 6 : 3;
  return (
    <section className="card search" aria-label="Resultados de la búsqueda">
      <div className="search-head">
        <div className="presets" role="radiogroup" aria-label="Qué buscar">
          {KINDS.map((k) => (
            <button
              key={k.value}
              type="button"
              role="radio"
              aria-checked={search.kind === k.value}
              className={search.kind === k.value ? "selected" : ""}
              title={k.hint}
              onClick={() => search.kind !== k.value && onKind(k.value)}
            >
              {k.label}
            </button>
          ))}
        </div>
        <button type="button" className="icon-btn" title="Cerrar" aria-label="Cerrar la búsqueda" onClick={onClose}>
          <Icon name="close" size={18} />
        </button>
      </div>
      {search.groups.map((g) => (
        <Results key={`${search.kind}|${g.query}`} group={g} initial={initial} {...rest} />
      ))}
    </section>
  );
}

function Results({
  group: { query, results, error },
  initial,
  ...rest
}: { group: SearchGroup; initial: number } & Omit<Props, "search" | "onKind" | "onClose">) {
  const [all, setAll] = useState(false);
  return (
    <div className="search-group">
      <h2>{query}</h2>
      {!results && !error && (
        <p className="hint" role="status">
          Buscando…
        </p>
      )}
      {error && <p className="error">No se ha podido buscar: {error}</p>}
      {results?.length === 0 && <p className="hint">No hay resultados. Prueba con el artista y el título.</p>}
      {results && results.length > 0 && (
        <ul className="search-list">
          {(all ? results : results.slice(0, initial)).map((s) => (
            <SongRow key={s.url} song={s} {...rest} />
          ))}
        </ul>
      )}
      {!all && results && results.length > initial && (
        <button type="button" className="link" onClick={() => setAll(true)}>
          Ver {results.length - initial} más
        </button>
      )}
    </div>
  );
}

function SongRow({
  song,
  format,
  downloads,
  history,
  canDownload,
  onDownload,
}: { song: Song } & Omit<Props, "search" | "onKind" | "onClose">) {
  const key = queueKey(song.url, format);
  const pending = downloads.find((d) => (d.status === "queued" || isActive(d)) && queueKey(d.url, d.format) === key);
  const owned = findByUrl(history, song.url);
  const title = song.title ?? song.url;
  const details = [song.artist, song.album].filter(Boolean).join(" · ");
  return (
    <li>
      <Thumb src={song.thumbnail} size={44} />
      <div className="item-title">
        <strong title={title}>{title}</strong>
        <span className="meta" title={details}>
          {details}
        </span>
      </div>
      {owned && !pending && (
        <span className="tag" title={owned.path}>
          Ya la tienes · {formatShort(owned.format)}
        </span>
      )}
      <span className="meta duration">{formatEta(song.duration)}</span>
      {pending ? (
        <span className="meta search-state">{pending.status === "queued" ? "En cola" : "Descargando"}</span>
      ) : (
        <button
          type="button"
          className={owned ? "secondary" : ""}
          aria-label={`Descargar ${title}${song.artist ? ` de ${song.artist}` : ""}`}
          disabled={!canDownload}
          onClick={() => onDownload(song)}
        >
          Descargar
        </button>
      )}
    </li>
  );
}
