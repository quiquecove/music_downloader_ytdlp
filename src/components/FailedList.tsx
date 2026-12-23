import { Download, formatShort } from "../downloads";
import { explainFailure, groupFailures } from "../failures";
import { Icon } from "./Icon";
import { Thumb } from "./Thumb";

interface Props {
  downloads: Download[];
  onRetry: (items: Download[]) => void;
  onRemove: (items: Download[]) => void;
}

/** Pistas que han fallado, aparte del resto y agrupadas por playlist o álbum. */
export function FailedList({ downloads, onRetry, onRemove }: Props) {
  const groups = groupFailures(downloads);
  const all = groups.flatMap((g) => g.items);
  if (all.length === 0) return null;

  return (
    <section className="card failed" aria-labelledby="failed-title">
      <div className="failed-head">
        <h2 id="failed-title">{all.length === 1 ? "1 pista con error" : `${all.length} pistas con error`}</h2>
        {all.length > 1 && <Actions label="todas" items={all} onRetry={onRetry} onRemove={onRemove} />}
      </div>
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
              <FailedRow key={d.id} d={d} onRetry={() => onRetry([d])} onRemove={() => onRemove([d])} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function Actions({ label, items, onRetry, onRemove }: { label: string; items: Download[] } & Omit<Props, "downloads">) {
  return (
    <div className="actions">
      <button type="button" className="secondary" onClick={() => onRetry(items)}>
        Reintentar {label}
      </button>
      <button type="button" className="secondary" onClick={() => onRemove(items)}>
        Quitar {label}
      </button>
    </div>
  );
}

function FailedRow({ d, onRetry, onRemove }: { d: Download; onRetry: () => void; onRemove: () => void }) {
  const { reason, detail } = explainFailure(d.error);
  const name = d.title ?? d.url;
  return (
    <li>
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
      <button type="button" className="secondary" aria-label={`Reintentar ${name}`} onClick={onRetry}>
        Reintentar
      </button>
      <button type="button" className="icon-btn" title="Quitar de la lista" aria-label={`Quitar ${name}`} onClick={onRemove}>
        <Icon name="close" size={18} />
      </button>
    </li>
  );
}
