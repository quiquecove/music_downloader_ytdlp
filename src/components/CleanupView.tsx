import { useEffect, useMemo, useRef, useState } from "react";
import { DuplicateGroup, findDuplicates, loadIgnored, sameSong, saveIgnored } from "../cleanup";
import {
  Track,
  coverSrc,
  editTrack,
  formatTime,
  missingCovers,
  prepareCover,
  trackArtist,
  trashTrack,
} from "../library";
import { searchSongs } from "../search";
import type { Player } from "../usePlayer";
import { Icon } from "./Icon";
import { Thumb } from "./Thumb";

type Mode = "duplicates" | "covers";
/** Filas que se pintan de golpe. */
const PAGE = 100;

interface Props {
  tracks: Track[];
  player: Player;
  onEdit: (track: Track) => void;
  onChanged: (track: Track) => void;
  /** `kept` es la copia que se queda, para que ocupe su sitio en las playlists propias. */
  onTrashed: (path: string, kept?: Track) => void;
  onBack: () => void;
}

const extension = (path: string) => path.split(".").pop()!.toUpperCase();
const folderName = (t: Track) => t.folder || "Canciones sueltas";
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** «Limpiar»: canciones repetidas y canciones sin portada. */
export function CleanupView({ tracks, player, onEdit, onChanged, onTrashed, onBack }: Props) {
  const [mode, setMode] = useState<Mode>("duplicates");
  const [sameFolder, setSameFolder] = useState(false);
  const [ignored, setIgnored] = useState(loadIgnored);
  const [missing, setMissing] = useState<Set<string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [auto, setAuto] = useState<{ done: number; total: number; found: number; running: boolean } | null>(null);
  const stop = useRef(false);
  const latest = useRef(tracks);
  latest.current = tracks;

  useEffect(() => setLimit(PAGE), [mode]);
  // Al salir de la pantalla se deja de buscar.
  useEffect(() => {
    stop.current = false;
    return () => {
      stop.current = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    missingCovers(tracks)
      .then((set) => !cancelled && setMissing(set))
      .catch((err) => !cancelled && setError(String(err)));
    return () => {
      cancelled = true;
    };
  }, [tracks]);

  const found = useMemo(() => findDuplicates(tracks), [tracks]);
  const groups = useMemo(() => {
    const hidden = new Set(ignored);
    return found.filter((g) => !hidden.has(g.key) && (!sameFolder || g.sameFolder));
  }, [found, ignored, sameFolder]);
  const hiddenCount = useMemo(() => found.filter((g) => ignored.includes(g.key)).length, [found, ignored]);
  const coverless = useMemo(() => tracks.filter((t) => missing?.has(t.path)), [tracks, missing]);

  function changeIgnored(keys: string[]) {
    setIgnored(keys);
    saveIgnored(keys);
  }

  async function trash(list: Track[], kept?: Track) {
    setBusy(true);
    setError(null);
    try {
      for (const t of list) {
        await trashTrack(t.path);
        onTrashed(t.path, kept);
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  /** Busca cada canción y le pone la portada solo si el resultado es, con seguridad, la misma. */
  async function findCovers() {
    const pending = coverless;
    stop.current = false;
    setError(null);
    let count = 0;
    let failed = 0;
    let streak = 0;
    let lastError = "";
    for (const [i, t] of pending.entries()) {
      if (stop.current) break;
      setAuto({ done: i, total: pending.length, found: count, running: true });
      try {
        const song = sameSong(t, await searchSongs(`${t.artist ?? t.albumArtist ?? ""} ${t.title}`, "songs", ""));
        const cover = song?.thumbnail && !stop.current ? await prepareCover(song.thumbnail) : null;
        // Si entretanto se ha editado a mano o se ha quitado, no se toca.
        if (cover && latest.current.some((x) => x.path === t.path && x.modified === t.modified)) {
          onChanged(await editTrack(t, { title: t.title, artist: t.artist ?? "", album: t.album ?? "", cover }));
          count++;
        }
        streak = 0;
      } catch (err) {
        failed++;
        lastError = String(err);
        // Un fallo suelto no para el resto; varios seguidos, sí (sin conexión, disco lleno…).
        if (++streak >= 3) break;
      }
    }
    if (failed > 0) setError(`${plural(failed, "canción ha fallado", "canciones han fallado")}: ${lastError}`);
    setAuto({ done: pending.length, total: pending.length, found: count, running: false });
  }

  return (
    <div className="collection cleanup">
      <button type="button" className="secondary icon-text back" onClick={onBack}>
        <Icon name="back" size={16} /> Volver
      </button>
      <div className="toolbar">
        <div className="segmented" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "duplicates"}
            className={mode === "duplicates" ? "selected" : ""}
            onClick={() => setMode("duplicates")}
          >
            Repetidas ({groups.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "covers"}
            className={mode === "covers" ? "selected" : ""}
            onClick={() => setMode("covers")}
          >
            Sin portada ({missing ? coverless.length : "…"})
          </button>
        </div>
        {mode === "duplicates" && (
          <label className="inline check">
            <input type="checkbox" checked={sameFolder} onChange={(e) => setSameFolder(e.currentTarget.checked)} />
            Solo dentro de la misma carpeta
          </label>
        )}
      </div>
      {error && <p className="error">{error}</p>}

      {mode === "duplicates" && (
        <>
          <p className="hint">
            Mismo título y artista, y casi la misma duración. Lo que quites va a la papelera. Si está en la carpeta de
            una playlist descargada, deja de salir en ella; en «Mis playlists» ocupa su sitio la que conserves.
          </p>
          {groups.length === 0 && <p className="empty">No hay canciones repetidas.</p>}
          {groups.slice(0, limit).map((g) => (
            <Group
              key={g.key}
              group={g}
              player={player}
              busy={busy}
              onEdit={onEdit}
              onTrash={trash}
              onIgnore={() => changeIgnored([...ignored, g.key])}
            />
          ))}
          <More total={groups.length} limit={limit} onMore={() => setLimit((l) => l + PAGE)} />
          {hiddenCount > 0 && (
            <p className="hint">
              {plural(hiddenCount, "grupo marcado", "grupos marcados")} como «no son repetidas».{" "}
              <button type="button" className="link inline-link" onClick={() => changeIgnored([])}>
                Volver a mostrar
              </button>
            </p>
          )}
        </>
      )}

      {mode === "covers" && (
        <>
          {!missing && !error && <p className="hint">Mirando las portadas…</p>}
          {missing && coverless.length === 0 && <p className="empty">Todas las canciones tienen portada.</p>}
          {(coverless.length > 0 || auto) && (
            <div className="toolbar">
              <span className="meta" role="status">
                {auto?.running
                  ? `Buscando… ${auto.done} de ${auto.total} · ${plural(auto.found, "portada puesta", "portadas puestas")}`
                  : auto
                    ? `${plural(auto.found, "portada puesta", "portadas puestas")}. ${coverless.length > 0 ? "El resto, edítalas a mano." : ""}`
                    : "Se buscan en YouTube Music y solo se ponen si es la misma canción."}
              </span>
              {auto?.running ? (
                <button type="button" className="secondary" onClick={() => (stop.current = true)}>
                  Parar
                </button>
              ) : (
                coverless.length > 0 && (
                  <button type="button" onClick={findCovers}>
                    Buscar portadas
                  </button>
                )
              )}
            </div>
          )}
          {coverless.length > 0 && (
            <ul className="track-list">
              {coverless.slice(0, limit).map((t) => (
                <Row key={t.path} track={t} player={player} onEdit={onEdit} detail={folderName(t)} />
              ))}
            </ul>
          )}
          <More total={coverless.length} limit={limit} onMore={() => setLimit((l) => l + PAGE)} />
        </>
      )}
    </div>
  );
}

function More({ total, limit, onMore }: { total: number; limit: number; onMore: () => void }) {
  if (total <= limit) return null;
  return (
    <button type="button" className="secondary" onClick={onMore}>
      Mostrar más ({total - limit})
    </button>
  );
}

interface GroupProps {
  group: DuplicateGroup;
  player: Player;
  busy: boolean;
  onEdit: (track: Track) => void;
  onTrash: (tracks: Track[], kept?: Track) => void;
  onIgnore: () => void;
}

function Group({ group: g, player, busy, onEdit, onTrash, onIgnore }: GroupProps) {
  const [best, ...others] = g.tracks;
  return (
    <section className="duplicate" aria-label={best.title}>
      <ul className="track-list">
        {g.tracks.map((t) => (
          <Row
            key={t.path}
            track={t}
            player={player}
            onEdit={onEdit}
            tag={t === best ? "Sugerida" : undefined}
            detail={[t.album, folderName(t), extension(t.path), t.bitrate && `${t.bitrate} kbps`]
              .filter(Boolean)
              .join(" · ")}
            onTrash={busy ? undefined : () => onTrash([t], g.tracks.find((x) => x !== t))}
          />
        ))}
      </ul>
      <div className="duplicate-actions">
        <button type="button" className="link" disabled={busy} onClick={onIgnore}>
          No son repetidas
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={() => onTrash(others, best)}>
          Quedarme solo con la sugerida
        </button>
      </div>
    </section>
  );
}

interface RowProps {
  track: Track;
  player: Player;
  detail: string;
  tag?: string;
  onEdit: (track: Track) => void;
  onTrash?: () => void;
}

function Row({ track: t, player, detail, tag, onEdit, onTrash }: RowProps) {
  return (
    <li className={`track-row ${t.path === player.current?.path ? "current" : ""}`} title={t.path}>
      <Thumb src={coverSrc(t)} size={40} />
      <div className="track-text">
        <span className="title">
          {t.title} <span className="meta">{trackArtist(t)}</span>
        </span>
        <span className="meta">{detail}</span>
      </div>
      {tag && <span className="tag">{tag}</span>}
      <span className="duration">{formatTime(t.duration)}</span>
      <span className="row-actions always">
        <button type="button" className="icon-btn" title="Reproducir" onClick={() => player.play([t], 0, false)}>
          <Icon name="play" size={16} />
        </button>
        <button type="button" className="icon-btn" title="Editar título, artista y portada" onClick={() => onEdit(t)}>
          <Icon name="edit" size={16} />
        </button>
        {onTrash && (
          <button type="button" className="icon-btn" title="Mover a la papelera" onClick={onTrash}>
            <Icon name="trash" size={16} />
          </button>
        )}
      </span>
    </li>
  );
}
