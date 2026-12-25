import { useState } from "react";
import { AudioFormat, FORMATS, PlaylistEntry, chosenSource, formatEta, formatShort, sourceLabel } from "../downloads";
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
import { songText } from "../findSong";
import { SERVICE_NAME, StreamingMatch } from "../streaming";
import { streamingSections, unresolvedItems } from "../unresolved";
import { MatchPicker, entrySummary } from "./MatchPicker";
import { Thumb } from "./Thumb";

interface Props {
  preview: Preview;
  /** En «original» se evita Opus: cambia el audio que se bajará. */
  avoidOpus: boolean;
  onChange: (p: Preview) => void;
  onConfirm: () => void;
  /** Busca entre los vídeos las canciones de Spotify/Tidal no encontradas. */
  onSearchVideos: (groupKey: string, indexes: number[]) => void;
  onDiscard: () => void;
}

/** Vista previa antes de descargar: portada, duración y una casilla por canción. */
export function PreviewCard({ preview, avoidOpus, onChange, onConfirm, onSearchVideos, onDiscard }: Props) {
  const total = checkedCount(preview);
  const saving = preview.groups.some((g) => g.follow && !g.saved);
  const left = preview.groups.map((g) => ({ n: unresolvedItems(g).length, saved: !!(g.follow && g.url) }));
  const toFailed = left.reduce((n, g) => n + (g.saved ? 0 : g.n), 0);
  const toPlaylists = left.reduce((n, g) => n + (g.saved ? g.n : 0), 0);
  const lossy = losslessFromLossy(preview);
  const formatLabel = FORMATS.find((f) => f.value === preview.format)?.label;

  return (
    <div className="card preview">
      {preview.groups.map((g) => (
        <Group
          key={g.key}
          group={g}
          organize={preview.organize}
          sourceOf={(item) => sourceLabel(chosenSource(item.source, preview.format, avoidOpus))}
          cookies={preview.cookies}
          onSearchVideos={(indexes) => onSearchVideos(g.key, indexes)}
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

      {(total > 0 || saving) && toFailed + toPlaylists > 0 && (
        <p className="hint">
          {[
            toFailed > 0 && `${toFailed} sin resolver ${toFailed === 1 ? "pasará" : "pasarán"} a «pistas con error», en Descargas.`,
            toPlaylists > 0 && `${toPlaylists} sin resolver ${toPlaylists === 1 ? "quedará" : "quedarán"} por revisar en «Playlists».`,
          ]
            .filter(Boolean)
            .join(" ")}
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
  /** Audio que se bajará, p. ej. "AAC 129 kbps". */
  sourceOf: (item: PreviewItem) => string | null;
  organize: boolean;
  cookies: string;
  onSearchVideos: (indexes: number[]) => void;
  onToggle: (checked: boolean, index?: number | number[]) => void;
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

function Group({ group, sourceOf, organize, cookies, onSearchVideos, onToggle, onOfficial, onFollow, onMatch }: GroupProps) {
  const checked = group.items.filter((i) => i.checked).length;
  const downloaded = group.items.filter((i) => i.downloaded).length;
  const duration = group.items.reduce((s, i) => s + (i.duration ?? 0), 0);
  const selectable = group.items.filter((i) => i.url).length;

  if (group.service) {
    const searching = group.items.filter((i) => i.streaming?.state === "searching").length;
    const { missing, doubtful, rest } = streamingSections(group.items);
    const rows = (indexes: number[]) => (
      <ul>
        {indexes.map((i) => (
          <StreamingRow
            key={i}
            item={group.items[i]}
            position={group.items[i].index ?? i + 1}
            cookies={cookies}
            onToggle={(c) => onToggle(c, i)}
            onMatch={(m) => onMatch(i, m)}
          />
        ))}
      </ul>
    );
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
                : missing.length + doubtful.length > 0
                  ? [
                      missing.length > 0 && `${missing.length} no ${missing.length === 1 ? "encontrada" : "encontradas"}`,
                      doubtful.length > 0 && `${doubtful.length} por confirmar`,
                      `${rest.length} ${rest.length === 1 ? "lista" : "listas"}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")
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
        <div className="preview-list streaming-list">
          {missing.length > 0 && (
            <section>
              <div className="section-head">
                <h3>No encontradas · {missing.length}</h3>
                <button type="button" className="secondary" onClick={() => onSearchVideos(missing)}>
                  Buscar entre los vídeos
                </button>
              </div>
              {rows(missing)}
            </section>
          )}
          {doubtful.length > 0 && (
            <section>
              <div className="section-head">
                <h3>Por confirmar · {doubtful.length}</h3>
                <button
                  type="button"
                  className="secondary"
                  disabled={doubtful.every((i) => group.items[i].checked)}
                  onClick={() => onToggle(true, doubtful)}
                >
                  Marcar estas
                </button>
              </div>
              {rows(doubtful)}
            </section>
          )}
          {rest.length > 0 && (
            <section>
              {missing.length + doubtful.length > 0 && (
                <div className="section-head">
                  <h3>
                    {searching > 0 ? "Encontradas y buscando" : "Encontradas"} · {rest.length}
                  </h3>
                </div>
              )}
              {rows(rest)}
            </section>
          )}
        </div>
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
                sourceOf(item) && `Origen: ${sourceOf(item)}`,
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
  cookies,
  onToggle,
  onMatch,
}: {
  item: PreviewItem;
  position: number;
  cookies: string;
  onToggle: (checked: boolean) => void;
  onMatch: (m: StreamingMatch) => void;
}) {
  const m = item.streaming!;
  const [open, setOpen] = useState(false);
  const chosen = m.chosen;

  function choose(entry: PlaylistEntry) {
    onMatch({ ...m, state: "manual", chosen: entry });
    setOpen(false);
  }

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
              {entrySummary(chosen, item.duration)}
            </span>
          )}
          {m.state === "error" && m.error && <span className="title">{m.error}</span>}
        </span>
        {m.state !== "searching" && (
          <button type="button" className="link" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? "Cerrar" : chosen ? "Cambiar" : "Buscar a mano"}
          </button>
        )}
      </div>
      {open && (
        <MatchPicker
          candidates={m.candidates}
          chosen={chosen}
          query={songText(m.track)}
          duration={item.duration}
          cookies={cookies}
          onChoose={choose}
        />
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
