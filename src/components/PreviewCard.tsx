import { useState } from "react";
import { AudioFormat, FORMATS, PlaylistEntry, formatEta, formatShort, sourceLabel } from "../downloads";
import { formatDate } from "../history";
import {
  Preview,
  PreviewGroup,
  PreviewItem,
  checkedCount,
  losslessFromLossy,
  setChecked,
  setFollow,
  setStreamingMatch,
  toggleOfficial,
  updateItem,
} from "../preview";
import { SERVICE_NAME, StreamingMatch, manualEntry } from "../streaming";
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
  const saving = preview.groups.some((g) => g.follow && !g.saved);
  const lossy = losslessFromLossy(preview);
  const formatLabel = FORMATS.find((f) => f.value === preview.format)?.label;

  return (
    <div className="card preview">
      {preview.groups.map((g) => (
        <Group
          key={g.key}
          group={g}
          organize={preview.organize}
          onToggle={(checked, i) => onChange(setChecked(preview, g.key, checked, i))}
          onOfficial={(i) => onChange(updateItem(preview, g.key, i, toggleOfficial))}
          onFollow={(f) => onChange(setFollow(preview, g.key, f))}
          onMatch={(i, m) => onChange(updateItem(preview, g.key, i, (it) => setStreamingMatch(it, m)))}
        />
      ))}

      {preview.errors.map((e) => (
        <p key={e.url} className="error">
          No se ha podido leer {e.url}: {e.message}
        </p>
      ))}

      {lossy && (
        <p className="hint notice">
          El original es {sourceLabel(lossy)}, con pérdida. Convertirlo a {formatShort(preview.format)} no recupera
          calidad, solo ocupa más. «Máxima calidad · original» guarda ese audio tal cual.
          <button type="button" className="link" onClick={() => onChange({ ...preview, format: "best" })}>
            Usar el original
          </button>
        </p>
      )}

      <div className="actions">
        <span className="meta grow-text">{formatLabel}</span>
        <button type="button" className="secondary" onClick={onDiscard}>
          Descartar
        </button>
        <button type="button" onClick={onConfirm} disabled={total === 0 && !saving}>
          {total === 0 && saving
            ? "Guardar playlist"
            : `Añadir ${total} ${total === 1 ? "canción" : "canciones"}${saving ? " y guardar" : ""}`}
        </button>
      </div>
    </div>
  );
}

interface GroupProps {
  group: PreviewGroup;
  organize: boolean;
  onToggle: (checked: boolean, index?: number) => void;
  onOfficial: (index: number) => void;
  onFollow: (follow: boolean) => void;
  onMatch: (index: number, match: StreamingMatch) => void;
}

/** Guardar la playlist para bajar más adelante solo las canciones nuevas. */
function Follow({ group, onFollow }: { group: PreviewGroup; onFollow: (follow: boolean) => void }) {
  if (group.kind !== "playlist" || !group.url) return null;
  if (group.saved) return <p className="hint">Guardada en «Playlists».</p>;
  return (
    <label className="inline check follow">
      <input type="checkbox" checked={!!group.follow} onChange={(e) => onFollow(e.currentTarget.checked)} />
      Guardar la playlist y bajar después solo las canciones nuevas
    </label>
  );
}

function Group({ group, organize, onToggle, onOfficial, onFollow, onMatch }: GroupProps) {
  const checked = group.items.filter((i) => i.checked).length;
  const downloaded = group.items.filter((i) => i.downloaded).length;
  const duration = group.items.reduce((s, i) => s + (i.duration ?? 0), 0);
  const selectable = group.items.filter((i) => i.url).length;

  if (group.service) {
    const searching = group.items.filter((i) => i.streaming?.state === "searching").length;
    const review = group.items.filter((i) => ["doubtful", "none", "error"].includes(i.streaming?.state ?? "")).length;
    return (
      <section className="preview-group">
        <div className="preview-head">
          <Thumb src={group.thumbnail} size={64} />
          <div className="item-title">
            <strong>{group.title ?? "Playlist"}</strong>
            <span className="meta">
              {SERVICE_NAME[group.service]} · {group.items.length} {group.items.length === 1 ? "canción" : "canciones"}
              {duration > 0 && ` · ${formatEta(duration)}`}
              {group.folder && ` · ${organize ? "en carpetas Artista/Álbum" : `carpeta «${group.folder}»`}`}
            </span>
            <span className="meta">
              {searching > 0
                ? `Buscando en YouTube Music… quedan ${searching}`
                : review > 0
                  ? `${review} para revisar: elige otra versión o pega un enlace de YouTube`
                  : "Todas encontradas en YouTube Music"}
            </span>
          </div>
          {group.items.length > 1 && (
            <div className="select-all">
              <button type="button" className="link" onClick={() => onToggle(true)} disabled={checked === selectable}>
                Todas
              </button>
              <button type="button" className="link" onClick={() => onToggle(false)} disabled={checked === 0}>
                Ninguna
              </button>
            </div>
          )}
        </div>
        <Follow group={group} onFollow={onFollow} />
        {group.note && <p className="hint notice">{group.note}</p>}
        <ul className="preview-list streaming-list">
          {group.items.map((item, i) => (
            <StreamingRow
              key={i}
              item={item}
              position={item.index ?? i + 1}
              onToggle={(c) => onToggle(c, i)}
              onMatch={(m) => onMatch(i, m)}
            />
          ))}
        </ul>
      </section>
    );
  }

  if (group.kind === "single") {
    const [item] = group.items;
    return (
      <div className="preview-single">
        <label className="preview-row single">
          <input type="checkbox" checked={item.checked} onChange={(e) => onToggle(e.currentTarget.checked, 0)} />
          <Thumb src={item.thumbnail} size={56} />
          <span className="item-title">
            <strong>{item.title ?? item.url}</strong>
            <span className="meta">
              {[
                item.artist,
                item.duration != null && formatEta(item.duration),
                item.source && `Origen: ${sourceLabel(item.source)}`,
                item.topic && "YouTube Music",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            {item.downloaded && <Downloaded date={item.downloaded.date} format={item.downloaded.format} />}
          </span>
        </label>
        <OfficialSuggestion item={item} onToggle={() => onOfficial(0)} />
      </div>
    );
  }

  return (
    <section className="preview-group">
      <div className="preview-head">
        <Thumb src={group.thumbnail} size={64} />
        <div className="item-title">
          <strong>{group.title ?? "Playlist"}</strong>
          <span className="meta">
            {group.items.length} canciones{duration > 0 && ` · ${formatEta(duration)}`} ·{" "}
            {organize
              ? group.album
                ? `en Artista/«${group.folder}»`
                : "en carpetas Artista/Álbum"
              : `carpeta «${group.folder}»`}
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
      <Follow group={group} onFollow={onFollow} />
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

const MATCH_LABEL: Record<StreamingMatch["state"], string> = {
  searching: "Buscando en YouTube Music…",
  found: "YouTube:",
  doubtful: "Revisa: no cuadra del todo",
  none: "No encontrada en YouTube Music",
  manual: "Elegida a mano:",
  error: "No se ha podido buscar",
};

/** Una canción de Spotify/Tidal: el original arriba y, debajo, la versión de YouTube que se bajará. */
function StreamingRow({
  item,
  position,
  onToggle,
  onMatch,
}: {
  item: PreviewItem;
  position: number;
  onToggle: (checked: boolean) => void;
  onMatch: (m: StreamingMatch) => void;
}) {
  const m = item.streaming!;
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState("");
  const chosen = m.chosen;
  const off = chosen?.duration != null && item.duration != null ? Math.round(chosen.duration - item.duration) : null;

  function choose(entry: PlaylistEntry) {
    onMatch({ ...m, state: "manual", chosen: entry });
    setOpen(false);
    setLink("");
  }

  const pasted = manualEntry(link);
  return (
    <li className={`streaming-row ${m.state}`}>
      <label className="preview-row">
        <input
          type="checkbox"
          checked={item.checked}
          disabled={!item.url}
          onChange={(e) => onToggle(e.currentTarget.checked)}
        />
        <span className="index">{String(position).padStart(2, "0")}</span>
        <Thumb src={item.thumbnail} size={36} />
        <span className="item-title">
          <span className="title">{item.title}</span>
          <span className="meta">
            {item.artist}
            {item.downloaded && <Downloaded date={item.downloaded.date} format={item.downloaded.format} />}
          </span>
        </span>
        <span className="meta duration">{formatEta(item.duration)}</span>
      </label>
      <div className="match">
        <span className="match-text">
          {MATCH_LABEL[m.state] && <span className="match-state">{MATCH_LABEL[m.state]}</span>}
          {chosen && (
            <span className="title" title={chosen.url}>
              {[
                chosen.title ?? chosen.url,
                chosen.artist,
                chosen.duration != null && formatEta(chosen.duration),
                off != null && Math.abs(off) >= 3 && `${off > 0 ? "+" : ""}${off} s`,
                chosen.topic && "YouTube Music",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          )}
          {m.state === "error" && m.error && <span className="title">{m.error}</span>}
        </span>
        {m.state !== "searching" && (
          <button type="button" className="link" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? "Cerrar" : "Cambiar"}
          </button>
        )}
      </div>
      {open && (
        <div className="match-picker">
          {m.candidates.length > 0 && (
            <ul>
              {m.candidates.map((c) => (
                <li key={c.url}>
                  <button
                    type="button"
                    className={`link candidate ${c.url === chosen?.url ? "selected" : ""}`}
                    onClick={() => choose(c)}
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
              if (pasted) choose(pasted);
            }}
          >
            <input
              type="url"
              placeholder="O pega un enlace de YouTube"
              value={link}
              onChange={(e) => setLink(e.currentTarget.value)}
            />
            <button type="submit" className="secondary" disabled={!pasted}>
              Usar
            </button>
          </form>
        </div>
      )}
    </li>
  );
}

/** Propone cambiar un vídeo por su versión de YouTube Music (canal "- Topic"). */
function OfficialSuggestion({ item, onToggle }: { item: PreviewItem; onToggle: () => void }) {
  const o = item.official;
  if (!o || o.state === "none") return null;
  if (o.state === "searching") return <p className="hint official">Buscando la versión oficial en YouTube Music…</p>;
  if (o.state === "used") {
    return (
      <p className="hint official">
        Usando la versión de YouTube Music en lugar de «{o.original.title}».
        <button type="button" className="link" onClick={onToggle}>
          Volver al vídeo
        </button>
      </p>
    );
  }
  const e = o.entry;
  return (
    <div className="official found">
      <Thumb src={e.thumbnail} size={40} />
      <span className="item-title">
        <span className="meta">Versión de YouTube Music{e.topic ? " (oficial)" : ""}</span>
        <span className="title">
          {e.title}
          {e.artist && ` · ${e.artist}`}
          {e.duration != null && ` · ${formatEta(e.duration)}`}
        </span>
      </span>
      <button type="button" className="secondary" onClick={onToggle}>
        Usar esta
      </button>
    </div>
  );
}

function Downloaded({ date, format }: { date: string; format: AudioFormat }) {
  return (
    <span className="tag" title={`Descargada el ${formatDate(date)}`}>
      Ya la tienes en {formatShort(format)}
    </span>
  );
}
