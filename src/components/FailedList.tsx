import { useState } from "react";
import { Alternative, alternativeQuery } from "../alternatives";
import { Download, PlaylistEntry, formatShort } from "../downloads";
import { songText } from "../findSong";
import { explainFailure, groupFailures } from "../failures";
import { Icon } from "./Icon";
import { MatchPicker, entrySummary } from "./MatchPicker";
import { Thumb } from "./Thumb";

export interface AlternativeProps {
  /** Otras versiones buscadas, por id de descarga. */
  alternatives: Record<number, Alternative>;
  onSearch: (items: Download[]) => void;
  onChoose: (d: Download, entry: PlaylistEntry) => void;
  /** Descarga la versión elegida en lugar del enlace que falló. */
  onReplace: (items: Download[]) => void;
  /** Navegador del que leer cookies al buscar. */
  cookies: string;
}

interface Props extends AlternativeProps {
  downloads: Download[];
  onRetry: (items: Download[]) => void;
  onRemove: (items: Download[]) => void;
}

/** Pistas que han fallado, aparte del resto y agrupadas por playlist o álbum. */
export function FailedList({ downloads, onRetry, onRemove, alternatives, onSearch, onChoose, onReplace, cookies }: Props) {
  const groups = groupFailures(downloads);
  const all = groups.flatMap((g) => g.items);
  if (all.length === 0) return null;

  const searchable = all.filter(
    (d) => !alternatives[d.id] && explainFailure(d.error).replaceable && alternativeQuery(d),
  );
  // Las dudosas se quedan fuera: hay que mirarlas una a una.
  const ready = all.filter((d) => ["found", "manual"].includes(alternatives[d.id]?.state));

  return (
    <section className="card failed" aria-labelledby="failed-title">
      <div className="failed-head">
        <h2 id="failed-title">{all.length === 1 ? "1 pista con error" : `${all.length} pistas con error`}</h2>
        {all.length > 1 && <Actions label="todas" items={all} onRetry={onRetry} onRemove={onRemove} />}
      </div>
      {(searchable.length > 1 || ready.length > 1) && (
        <div className="failed-head notice">
          <span>
            {ready.length > 1
              ? `Hay otra versión de ${ready.length} pistas.`
              : `${searchable.length} pistas no se arreglan reintentando.`}
          </span>
          <div className="actions">
            {searchable.length > 1 && (
              <button type="button" className="secondary" onClick={() => onSearch(searchable)}>
                Buscar otras versiones
              </button>
            )}
            {ready.length > 1 && (
              <button type="button" onClick={() => onReplace(ready)}>
                Descargar las {ready.length}
              </button>
            )}
          </div>
        </div>
      )}
      {groups.map((g) => (
        <div key={g.key} className="failed-group">
          {(g.playlist != null || groups.length > 1) && (
            <div className="failed-head">
              <h3>
                {g.playlist ?? "Canciones sueltas"} <span className="meta">· {g.items.length}</span>
              </h3>
              {groups.length > 1 && g.items.length > 1 && (
                <Actions label="estas" items={g.items} onRetry={onRetry} onRemove={onRemove} />
              )}
            </div>
          )}
          <ul className="failed-list">
            {g.items.map((d) => (
              <FailedRow
                key={d.id}
                d={d}
                alternative={alternatives[d.id]}
                onRetry={() => onRetry([d])}
                onRemove={() => onRemove([d])}
                onSearch={() => onSearch([d])}
                onChoose={(entry) => onChoose(d, entry)}
                onReplace={() => onReplace([d])}
                cookies={cookies}
              />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function Actions({
  label,
  items,
  onRetry,
  onRemove,
}: { label: string; items: Download[] } & Pick<Props, "onRetry" | "onRemove">) {
  return (
    <div className="actions">
      {items.some((d) => d.url) && (
        <button type="button" className="secondary" onClick={() => onRetry(items)}>
          Reintentar {label}
        </button>
      )}
      <button type="button" className="secondary" onClick={() => onRemove(items)}>
        Quitar {label}
      </button>
    </div>
  );
}

interface RowProps {
  d: Download;
  alternative: Alternative | undefined;
  onRetry: () => void;
  onRemove: () => void;
  onSearch: () => void;
  onChoose: (entry: PlaylistEntry) => void;
  onReplace: () => void;
  cookies: string;
}

function FailedRow({ d, alternative, onRetry, onRemove, onSearch, onChoose, onReplace, cookies }: RowProps) {
  const { reason, detail, replaceable } = explainFailure(d.error);
  const name = d.title ?? d.url;
  return (
    <li>
      <div className="failed-row">
        <Thumb src={d.thumbnail} size={36} />
        <div className="item-title">
          <strong title={name}>
            {d.index != null && <span className="index">{String(d.index).padStart(2, "0")}</span>}
            {name}
          </strong>
          <span className="meta">{[d.artist, formatShort(d.format)].filter(Boolean).join(" · ")}</span>
          <span className="error">{reason}</span>
          {detail && (
            <details className="meta">
              <summary>Ver detalle</summary>
              {detail}
            </details>
          )}
        </div>
        <div className="failed-buttons">
          {replaceable && !alternative && (
            <button type="button" className="secondary" onClick={onSearch}>
              {alternativeQuery(d) ? "Buscar otra versión" : "Usar otro enlace"}
            </button>
          )}
          {d.url && (
            <button type="button" className="secondary" aria-label={`Reintentar ${name}`} onClick={onRetry}>
              Reintentar
            </button>
          )}
        </div>
        <button
          type="button"
          className="icon-btn"
          title="Quitar de la lista"
          aria-label={`Quitar ${name}`}
          onClick={onRemove}
        >
          <Icon name="close" size={18} />
        </button>
      </div>
      {alternative && (
        <AlternativeRow
          d={d}
          alternative={alternative}
          onSearch={onSearch}
          onChoose={onChoose}
          onReplace={onReplace}
          cookies={cookies}
        />
      )}
    </li>
  );
}

/** El resultado de buscar otra versión, debajo de la pista que falló. */
function AlternativeRow({
  d,
  alternative: a,
  onSearch,
  onChoose,
  onReplace,
  cookies,
}: Pick<RowProps, "d" | "onSearch" | "onChoose" | "onReplace" | "cookies"> & { alternative: Alternative }) {
  const [open, setOpen] = useState(false);
  if (a.state === "searching") return <p className="alternative meta">Buscando en YouTube Music…</p>;

  const query = alternativeQuery(d);
  const picker = (
    <MatchPicker
      candidates={a.candidates}
      chosen={a.chosen}
      query={query ? songText(query) : ""}
      duration={query?.duration ?? null}
      cookies={cookies}
      onChoose={(entry) => {
        onChoose(entry);
        setOpen(false);
      }}
    />
  );
  if (!a.chosen) {
    return (
      <div className="alternative">
        {a.state === "error" ? (
          <span className="error">
            No se ha podido buscar: {explainFailure(a.error ?? null).reason}
            <button type="button" className="link" onClick={onSearch}>
              Buscar otra vez
            </button>
          </span>
        ) : (
          query && (
            <span className="meta">
              {a.candidates.length > 0
                ? "Ninguna encaja con seguridad. Elige una de estas:"
                : "No hay nada parecido en YouTube. Prueba con otro texto o pega un enlace."}
            </span>
          )
        )}
        {picker}
      </div>
    );
  }
  return (
    <div className="alternative">
      <div className="alternative-found">
        <Thumb src={a.chosen.thumbnail} size={36} />
        <div className="item-title">
          <span className="meta">
            {a.state === "doubtful" ? "Otra versión · revísala, no cuadra del todo" : "Otra versión"}
          </span>
          <span className="title" title={a.chosen.url}>
            {entrySummary(a.chosen, query?.duration ?? null)}
          </span>
        </div>
        <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Cerrar" : "Cambiar"}
        </button>
        <button type="button" onClick={onReplace}>
          Descargar esta
        </button>
      </div>
      {open && picker}
    </div>
  );
}
