import { FormEvent, useState } from "react";
import { AudioFormat, Download, FORMATS, isActive } from "../downloads";
import { formatDate } from "../history";
import { SavedPlaylist, canAutoSync } from "../playlists";
import { SERVICE_NAME } from "../streaming";
import { Thumb } from "./Thumb";

interface Props {
  playlists: SavedPlaylist[];
  downloads: Download[];
  /** Qué está haciendo cada playlist que se está sincronizando ahora. */
  syncing: Record<string, string>;
  /** Se está analizando un enlace. */
  resolving: boolean;
  onAdd: (url: string) => void;
  onSync: (ids: string[]) => void;
  onChange: (id: string, fields: Partial<SavedPlaylist>) => void;
  onChooseFolder: (p: SavedPlaylist) => void;
  onReview: (p: SavedPlaylist) => void;
  onSkipReview: (p: SavedPlaylist) => void;
  onRemove: (p: SavedPlaylist) => void;
}

const songs = (n: number) => `${n} ${n === 1 ? "canción" : "canciones"}`;

/** Playlists guardadas: cada una baja solo las canciones que se han añadido desde la última vez. */
export function PlaylistsView(props: Props) {
  const { playlists, syncing, resolving, onAdd, onSync } = props;
  const [link, setLink] = useState("");
  const busy = Object.keys(syncing).length > 0;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!link.trim()) return;
    onAdd(link);
    setLink("");
  }

  return (
    <section className="list">
      <form className="toolbar" onSubmit={submit}>
        <input
          className="grow"
          type="text"
          aria-label="Enlace de la playlist"
          placeholder="Enlace de la playlist que quieres guardar"
          value={link}
          onChange={(e) => setLink(e.currentTarget.value)}
        />
        <button type="submit" className="secondary" disabled={resolving || !link.trim()}>
          {resolving ? "Analizando…" : "Guardar playlist"}
        </button>
        {playlists.length > 0 && (
          <button type="button" disabled={busy} onClick={() => onSync(playlists.map((p) => p.id))}>
            Sincronizar todas
          </button>
        )}
      </form>
      {playlists.length === 0 && (
        <p className="empty">
          Guarda una playlist y la app bajará solo las canciones que se añadan. Vale cualquiera de YouTube, SoundCloud,
          Spotify, Tidal o Qobuz. Si ya la tienes descargada, podrás elegir su carpeta y bajar solo lo que falte.
        </p>
      )}
      {playlists.map((p) => (
        <Card key={p.id} playlist={p} busy={busy} {...props} />
      ))}
    </section>
  );
}

function Card({
  playlist: p,
  busy,
  downloads,
  syncing,
  onSync,
  onChange,
  onChooseFolder,
  onReview,
  onSkipReview,
  onRemove,
}: Props & { playlist: SavedPlaylist; busy: boolean }) {
  const mine = downloads.filter((d) => d.sync?.playlist === p.id);
  const pending = mine.filter((d) => d.status === "queued" || isActive(d)).length;
  const failed = mine.filter((d) => d.status === "error").length;
  const status =
    syncing[p.id] ??
    [
      pending > 0 && `Bajando ${songs(pending)}`,
      failed > 0 && `${failed} con error en Descargas`,
      pending + failed === 0 &&
        !p.error &&
        p.review.length === 0 &&
        (p.added > 0 ? `${songs(p.added)} ${p.added === 1 ? "nueva" : "nuevas"} la última vez` : "Al día"),
      p.checkedAt && `comprobada el ${formatDate(p.checkedAt)}`,
    ]
      .filter(Boolean)
      .join(" · ")
      .replace(/^c/, "C");

  return (
    <article className="card item saved-playlist">
      <div className="item-head">
        <Thumb src={p.thumbnail} size={56} />
        <div className="item-title">
          <strong>{p.title ?? p.url}</strong>
          <span className="meta">
            {[p.service && SERVICE_NAME[p.service], songs(p.total)].filter(Boolean).join(" · ")}
          </span>
          <span className="meta" role="status">
            {status}
          </span>
        </div>
        <button disabled={busy} onClick={() => onSync([p.id])}>
          {syncing[p.id] ? "Sincronizando…" : "Sincronizar"}
        </button>
      </div>

      {p.error && <p className="error">No se ha podido sincronizar: {p.error}</p>}
      {p.note && (
        <p className="hint notice">
          {p.note} Las canciones nuevas que queden fuera no se detectan.
        </p>
      )}
      {p.review.length > 0 && (
        <div className="saved-review">
          <span className="meta">
            {songs(p.review.length)} por revisar: no hay una coincidencia segura en YouTube Music
          </span>
          <button className="secondary" onClick={() => onReview(p)}>
            Revisar
          </button>
          <button className="secondary" onClick={() => onSkipReview(p)}>
            No bajarlas
          </button>
        </div>
      )}

      <div className="saved-options">
        {canAutoSync(p) && (
          <label className="inline check">
            <input
              type="checkbox"
              checked={p.auto}
              onChange={(e) => onChange(p.id, { auto: e.currentTarget.checked })}
            />
            Sincronizar al abrir la app
          </label>
        )}
        <select
          aria-label="Formato"
          value={p.format}
          onChange={(e) => onChange(p.id, { format: e.currentTarget.value as AudioFormat })}
        >
          {FORMATS.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
        <button className="secondary" title={p.outputDir} onClick={() => onChooseFolder(p)}>
          Cambiar carpeta
        </button>
        <button className="secondary" onClick={() => onRemove(p)}>
          Quitar
        </button>
      </div>
    </article>
  );
}
