import { formatEta } from "../downloads";
import { formatDate } from "../history";
import { Preview, PreviewGroup, checkedCount, setChecked } from "../preview";
import { Thumb } from "./Thumb";

interface Props {
  preview: Preview;
  onChange: (p: Preview) => void;
  onConfirm: () => void;
  onDiscard: () => void;
}

/** Vista previa antes de descargar: portada, duración y una casilla por canción. */
export function PreviewCard({ preview, onChange, onConfirm, onDiscard }: Props) {
  const total = checkedCount(preview);

  return (
    <div className="card preview">
      {preview.groups.map((g) => (
        <Group key={g.key} group={g} onToggle={(checked, i) => onChange(setChecked(preview, g.key, checked, i))} />
      ))}

      {preview.errors.map((e) => (
        <p key={e.url} className="error">
          No se ha podido leer {e.url}: {e.message}
        </p>
      ))}

      <div className="actions">
        <button type="button" className="secondary" onClick={onDiscard}>
          Descartar
        </button>
        <button type="button" onClick={onConfirm} disabled={total === 0}>
          Añadir {total} {total === 1 ? "canción" : "canciones"}
        </button>
      </div>
    </div>
  );
}

function Group({ group, onToggle }: { group: PreviewGroup; onToggle: (checked: boolean, index?: number) => void }) {
  const checked = group.items.filter((i) => i.checked).length;
  const downloaded = group.items.filter((i) => i.downloaded).length;
  const duration = group.items.reduce((s, i) => s + (i.duration ?? 0), 0);

  if (group.kind === "single") {
    const [item] = group.items;
    return (
      <label className="preview-row single">
        <input type="checkbox" checked={item.checked} onChange={(e) => onToggle(e.currentTarget.checked, 0)} />
        <Thumb src={item.thumbnail} size={56} />
        <span className="item-title">
          <strong>{item.title ?? item.url}</strong>
          <span className="meta">
            {[item.artist, item.duration != null && formatEta(item.duration)].filter(Boolean).join(" · ")}
          </span>
          {item.downloaded && <Downloaded date={item.downloaded.date} format={item.downloaded.format} />}
        </span>
      </label>
    );
  }

  return (
    <section className="preview-group">
      <div className="preview-head">
        <Thumb src={group.thumbnail} size={64} />
        <div className="item-title">
          <strong>{group.title ?? "Playlist"}</strong>
          <span className="meta">
            {group.items.length} canciones{duration > 0 && ` · ${formatEta(duration)}`} · carpeta «{group.folder}»
            {downloaded > 0 && ` · ${downloaded} ya descargadas`}
          </span>
        </div>
        <div className="select-all">
          <button
            type="button"
            className="link"
            onClick={() => onToggle(true)}
            disabled={checked === group.items.length}
          >
            Todas
          </button>
          <button type="button" className="link" onClick={() => onToggle(false)} disabled={checked === 0}>
            Ninguna
          </button>
        </div>
      </div>
      <ul className="preview-list">
        {group.items.map((item, i) => (
          <li key={`${item.url}|${i}`}>
            <label className="preview-row">
              <input type="checkbox" checked={item.checked} onChange={(e) => onToggle(e.currentTarget.checked, i)} />
              <span className="index">{String(item.index ?? i + 1).padStart(2, "0")}</span>
              <Thumb src={item.thumbnail} size={36} />
              <span className="item-title">
                <span className="title">{item.title ?? item.url}</span>
                {(item.artist || item.downloaded) && (
                  <span className="meta">
                    {item.artist}
                    {item.downloaded && <Downloaded date={item.downloaded.date} format={item.downloaded.format} />}
                  </span>
                )}
              </span>
              <span className="meta duration">{formatEta(item.duration)}</span>
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Downloaded({ date, format }: { date: string; format: string }) {
  return (
    <span className="tag" title={`Descargada el ${formatDate(date)}`}>
      Ya la tienes en {format.toUpperCase()}
    </span>
  );
}
