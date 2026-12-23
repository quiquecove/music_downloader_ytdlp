import { Download, formatBytes, formatEta, formatShort, isActive, isVideo } from "../downloads";
import { AlternativeProps, FailedList } from "./FailedList";
import { Thumb } from "./Thumb";

const STATUS_LABEL: Record<Download["status"], string> = {
  queued: "En cola",
  starting: "Preparando…",
  downloading: "Descargando",
  processing: "Procesando",
  done: "Completado",
  error: "Error",
  cancelled: "Cancelado",
};

interface Props {
  downloads: Download[];
  onCancel: (d: Download) => void;
  onRetry: (items: Download[]) => void;
  onRemove: (items: Download[]) => void;
  onReveal: (path: string) => void;
  onPlay: (path: string) => void;
  alternatives: AlternativeProps;
}

export function QueueList({ downloads, onCancel, onRetry, onRemove, onReveal, onPlay, alternatives }: Props) {
  return (
    <section className="list">
      {downloads.length === 0 && (
        <p className="empty">Aún no hay descargas. Pega enlaces arriba o arrástralos a la ventana.</p>
      )}
      <FailedList downloads={downloads} onRetry={onRetry} onRemove={onRemove} {...alternatives} />
      {downloads.filter((d) => d.status !== "error").map((d) => (
        <article key={d.id} className={`card item ${d.status}`}>
          <div className="item-head">
            <Thumb src={d.thumbnail} size={40} />
            <div className="item-title">
              <strong>
                {d.index != null && <span className="index">{String(d.index).padStart(2, "0")}</span>}
                {d.title ?? d.url}
              </strong>
              <span className="meta">
                {STATUS_LABEL[d.status]}
                {d.status === "downloading" && d.speed != null && ` · ${formatBytes(d.speed)}/s`}
                {d.status === "downloading" && d.eta != null && ` · quedan ${formatEta(d.eta)}`}
                {d.status === "processing" && d.step && ` · ${d.step}`}
                {d.artist && ` · ${d.artist}`}
                {` · ${formatShort(d.format)}`}
                {d.source && ` (origen ${d.source})`}
                {d.playlist && ` · ${d.playlist}`}
              </span>
            </div>
            {(d.status === "queued" || isActive(d)) && (
              <button className="secondary" onClick={() => onCancel(d)}>
                Cancelar
              </button>
            )}
            {d.status === "cancelled" && (
              <button className="secondary" onClick={() => onRetry([d])}>
                Reintentar
              </button>
            )}
            {d.status === "done" && d.path && !isVideo(d.format) && (
              <button className="secondary" onClick={() => onPlay(d.path!)}>
                Escuchar
              </button>
            )}
            {d.status === "done" && d.path && (
              <button className="secondary" onClick={() => onReveal(d.path!)}>
                Mostrar
              </button>
            )}
          </div>
          {isActive(d) && (
            <div className={`bar ${d.percent == null ? "indeterminate" : ""}`}>
              <div style={{ width: `${d.percent ?? 30}%` }} />
            </div>
          )}
        </article>
      ))}
    </section>
  );
}
