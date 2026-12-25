import { MouseEvent, useEffect, useMemo, useState } from "react";
import {
  Collection,
  Track,
  albums,
  compareText,
  coverSrc,
  folders,
  formatTime,
  matches,
  scanLibrary,
  totalDuration,
  trackArtist,
} from "../library";
import type { Player } from "../usePlayer";
import type { Transfer } from "../useTransfer";
import { CleanupView } from "./CleanupView";
import { EditTrack } from "./EditTrack";
import { Icon } from "./Icon";
import { Thumb } from "./Thumb";
import { TransferView } from "./TransferView";

type Mode = "albums" | "folders" | "songs";
const MODES: { value: Mode; label: string }[] = [
  { value: "albums", label: "Discos" },
  { value: "folders", label: "Playlists y carpetas" },
  { value: "songs", label: "Canciones" },
];
/** Canciones que se pintan de golpe en "Canciones" (el resto con "Mostrar más"). */
const PAGE = 300;

interface Props {
  dir: string;
  /** Cambia cada vez que termina una descarga, para volver a leer la carpeta. */
  version: number;
  player: Player;
  /** Copia de música al móvil. */
  transfer: Transfer;
  onChooseFolder: () => void;
}

export function LibraryView({ dir, version, player, transfer, onChooseFolder }: Props) {
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem("libraryMode") as Mode) || "albums");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  /** "Pasar al móvil" abierto, con la playlist o el disco que sale marcado (null = ninguno). */
  const [transferring, setTransferring] = useState<{ initial: string | null } | null>(null);
  /** «Limpiar» abierto: repetidas y sin portada. */
  const [cleaning, setCleaning] = useState(false);
  const [editing, setEditing] = useState<Track | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [reload, setReload] = useState(0);

  useEffect(() => localStorage.setItem("libraryMode", mode), [mode]);

  useEffect(() => {
    if (!dir) return;
    let cancelled = false;
    setLoading(true);
    scanLibrary(dir)
      .then((list) => {
        if (cancelled) return;
        setTracks(list);
        setError(null);
      })
      .catch((err) => !cancelled && setError(String(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [dir, version, reload]);

  const shown = useMemo(() => (tracks ?? []).filter((t) => matches(t, query.trim())), [tracks, query]);
  const groups = useMemo(() => (mode === "albums" ? albums(shown) : mode === "folders" ? folders(shown) : []), [shown, mode]);
  const songs = useMemo(
    () =>
      mode === "songs"
        ? [...shown].sort((a, b) => compareText(trackArtist(a), trackArtist(b)) || compareText(a.title, b.title))
        : [],
    [shown, mode],
  );
  const selected = open ? groups.find((g) => g.key === open) : undefined;

  useEffect(() => setLimit(PAGE), [query, mode]);

  const all = tracks ?? [];

  // Se cambia solo esa canción en la lista: no hace falta volver a leer la carpeta.
  const changed = (track: Track) => {
    setTracks((list) => list && list.map((t) => (t.path === track.path ? track : t)));
    player.update(track);
  };
  const trashed = (path: string) => {
    setTracks((list) => list && list.filter((t) => t.path !== path));
    player.removePath(path);
  };
  const editor = editing && (
    <EditTrack
      key={editing.path}
      track={editing}
      onSaved={(t) => {
        changed(t);
        setEditing(null);
      }}
      onClose={() => setEditing(null)}
    />
  );

  if (cleaning) {
    return (
      <section className="list library">
        <CleanupView
          tracks={all}
          player={player}
          onEdit={setEditing}
          onChanged={changed}
          onTrashed={trashed}
          onBack={() => setCleaning(false)}
        />
        {editor}
      </section>
    );
  }

  if (transferring && all.length > 0) {
    return (
      <section className="list library">
        <TransferView
          tracks={all}
          library={dir}
          transfer={transfer}
          initial={transferring.initial}
          onBack={() => setTransferring(null)}
        />
      </section>
    );
  }

  const openTransfer = (initial: string | null) => {
    if (!transfer.running) transfer.clear();
    setTransferring({ initial });
  };

  return (
    <section className="list library">
      <div className="toolbar">
        <span className="meta grow-text" title={dir}>
          {loading && !tracks
            ? "Leyendo la carpeta…"
            : `${all.length} canciones${all.length ? ` · ${totalDuration(all)}` : ""} en ${dir.split(/[\\/]/).pop() || dir}`}
        </span>
        <button type="button" className="secondary" onClick={onChooseFolder} title={dir}>
          Cambiar carpeta
        </button>
        <button
          type="button"
          className="secondary icon-text"
          onClick={() => setReload((n) => n + 1)}
          disabled={loading}
          title="Volver a leer la carpeta"
        >
          <Icon name="refresh" size={16} />
        </button>
        <button
          type="button"
          className="secondary icon-text"
          disabled={all.length === 0}
          onClick={() => openTransfer(null)}
          title="Copiar playlists o discos a un USB o a una carpeta sincronizada"
        >
          <Icon name="phone" size={16} />
          {transfer.running && transfer.progress
            ? `Pasando… ${transfer.progress.done} de ${transfer.progress.total}`
            : "Pasar al móvil"}
        </button>
        <button
          type="button"
          className="secondary icon-text"
          disabled={all.length === 0}
          onClick={() => setCleaning(true)}
          title="Buscar canciones repetidas o sin portada"
        >
          <Icon name="clean" size={16} /> Limpiar
        </button>
        <button
          type="button"
          className="icon-text"
          disabled={all.length === 0}
          onClick={() => player.play(all, undefined, true)}
          title="Toda la carpeta en orden aleatorio"
        >
          <Icon name="shuffle" size={16} /> Aleatorio de todo
        </button>
      </div>

      {error && <p className="error">{error}</p>}

      {tracks && tracks.length === 0 && !error && (
        <p className="empty">
          No hay canciones en esta carpeta todavía. Lo que descargues aparecerá aquí para escucharlo.
        </p>
      )}

      {all.length > 0 && !selected && (
        <div className="toolbar">
          <div className="segmented" role="tablist">
            {MODES.map((m) => (
              <button
                key={m.value}
                type="button"
                role="tab"
                aria-selected={mode === m.value}
                className={mode === m.value ? "selected" : ""}
                onClick={() => setMode(m.value)}
              >
                {m.label}
              </button>
            ))}
          </div>
          <input
            className="grow"
            type="search"
            placeholder="Buscar canción, artista o disco"
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
        </div>
      )}

      {selected && (
        <CollectionDetail
          collection={selected}
          player={player}
          onEdit={setEditing}
          onBack={() => setOpen(null)}
          onTransfer={() => openTransfer(selected.key)}
        />
      )}

      {!selected && mode === "albums" && all.length > 0 && (
        <>
          {groups.length === 0 && (
            <p className="empty">
              {query ? "Nada coincide con la búsqueda." : "Ninguna canción tiene el disco en las etiquetas. Mira en Playlists y carpetas."}
            </p>
          )}
          <div className="album-grid">
            {groups.map((g) => (
              <AlbumCard key={g.key} collection={g} player={player} onOpen={() => setOpen(g.key)} />
            ))}
          </div>
        </>
      )}

      {!selected && mode === "folders" && all.length > 0 && (
        <ul className="track-list">
          {groups.length === 0 && <p className="empty">Nada coincide con la búsqueda.</p>}
          {groups.map((g) => (
            <li key={g.key} className="track-row clickable" onClick={() => setOpen(g.key)}>
              <Thumb src={coverSrc(g.tracks[0])} size={40} />
              <div className="track-text">
                <span className="title">{g.name}</span>
                <span className="meta">
                  {[g.subtitle, `${g.tracks.length} canciones`, totalDuration(g.tracks)].filter(Boolean).join(" · ")}
                </span>
              </div>
              <CollectionButtons collection={g} player={player} compact />
            </li>
          ))}
        </ul>
      )}

      {!selected && mode === "songs" && all.length > 0 && (
        <>
          {songs.length === 0 && <p className="empty">Nada coincide con la búsqueda.</p>}
          <TrackList tracks={songs.slice(0, limit)} player={player} onPlay={(i) => player.play(songs, i)} onEdit={setEditing} showCover />
          {songs.length > limit && (
            <button type="button" className="secondary" onClick={() => setLimit((l) => l + PAGE)}>
              Mostrar más ({songs.length - limit})
            </button>
          )}
        </>
      )}
      {editor}
    </section>
  );
}

function AlbumCard({ collection: g, player, onOpen }: { collection: Collection; player: Player; onOpen: () => void }) {
  return (
    <article className="album-card" onClick={onOpen}>
      <div className="album-cover">
        <Thumb src={coverSrc(g.tracks[0])} size={160} />
        <button
          type="button"
          className="icon-btn play album-play"
          title="Reproducir"
          onClick={(e) => {
            e.stopPropagation();
            player.play(g.tracks, 0);
          }}
        >
          <Icon name="play" size={20} />
        </button>
      </div>
      <strong title={g.name}>{g.name}</strong>
      <span className="meta" title={g.subtitle}>
        {g.subtitle || `${g.tracks.length} canciones`}
      </span>
    </article>
  );
}

function CollectionButtons({ collection: g, player, compact }: { collection: Collection; player: Player; compact?: boolean }) {
  const stop = (fn: () => void) => (e: MouseEvent) => {
    e.stopPropagation();
    fn();
  };
  return (
    <span className="row-actions always">
      <button type="button" className="icon-btn" title="Reproducir" onClick={stop(() => player.play(g.tracks, 0, false))}>
        <Icon name="play" size={compact ? 16 : 18} />
      </button>
      <button type="button" className="icon-btn" title="Aleatorio" onClick={stop(() => player.play(g.tracks, undefined, true))}>
        <Icon name="shuffle" size={compact ? 16 : 18} />
      </button>
      <button type="button" className="icon-btn" title="Reproducir a continuación" onClick={stop(() => player.playNext(g.tracks))}>
        <Icon name="playNext" size={compact ? 16 : 18} />
      </button>
      <button type="button" className="icon-btn" title="Añadir al final de la cola" onClick={stop(() => player.add(g.tracks))}>
        <Icon name="add" size={compact ? 16 : 18} />
      </button>
    </span>
  );
}

interface DetailProps {
  collection: Collection;
  player: Player;
  onEdit: (track: Track) => void;
  onBack: () => void;
  onTransfer: () => void;
}

function CollectionDetail({ collection: g, player, onEdit, onBack, onTransfer }: DetailProps) {
  return (
    <div className="collection">
      <button type="button" className="secondary icon-text back" onClick={onBack}>
        <Icon name="back" size={16} /> Volver
      </button>
      <div className="collection-head">
        <Thumb src={coverSrc(g.tracks[0])} size={112} />
        <div className="collection-info">
          <h2>{g.name}</h2>
          <span className="meta">
            {[g.subtitle, `${g.tracks.length} canciones`, totalDuration(g.tracks)].filter(Boolean).join(" · ")}
          </span>
          <div className="actions">
            <button type="button" className="icon-text" onClick={() => player.play(g.tracks, 0, false)}>
              <Icon name="play" size={16} /> Reproducir
            </button>
            <button type="button" className="secondary icon-text" onClick={() => player.play(g.tracks, undefined, true)}>
              <Icon name="shuffle" size={16} /> Aleatorio
            </button>
            <button type="button" className="secondary icon-text" onClick={() => player.playNext(g.tracks)} title="Reproducir a continuación">
              <Icon name="playNext" size={16} /> A continuación
            </button>
            <button type="button" className="secondary icon-text" onClick={() => player.add(g.tracks)} title="Añadir al final de la cola">
              <Icon name="add" size={16} /> A la cola
            </button>
            <button type="button" className="secondary icon-text" onClick={onTransfer} title="Copiar a un USB o a una carpeta sincronizada">
              <Icon name="phone" size={16} /> Pasar al móvil
            </button>
          </div>
        </div>
      </div>
      <TrackList tracks={g.tracks} player={player} onPlay={(i) => player.play(g.tracks, i)} onEdit={onEdit} numbered />
    </div>
  );
}

interface TrackListProps {
  tracks: Track[];
  player: Player;
  onPlay: (index: number) => void;
  onEdit: (track: Track) => void;
  numbered?: boolean;
  showCover?: boolean;
}

function TrackList({ tracks, player, onPlay, onEdit, numbered, showCover }: TrackListProps) {
  const playing = player.current?.path;
  return (
    <ol className="track-list">
      {tracks.map((t, i) => (
        <li
          key={t.path}
          className={`track-row ${t.path === playing ? "current" : ""}`}
          onDoubleClick={() => onPlay(i)}
        >
          {numbered && <span className="index">{t.track ?? i + 1}</span>}
          {showCover && <Thumb src={coverSrc(t)} size={36} />}
          <div className="track-text">
            <span className="title" title={t.title}>
              {t.title}
            </span>
            <span className="meta">{[trackArtist(t), !numbered && t.album].filter(Boolean).join(" · ")}</span>
          </div>
          <span className="duration">{formatTime(t.duration)}</span>
          <span className="row-actions">
            <button type="button" className="icon-btn" title="Reproducir" onClick={() => onPlay(i)}>
              <Icon name="play" size={16} />
            </button>
            <button type="button" className="icon-btn" title="Reproducir a continuación" onClick={() => player.playNext([t])}>
              <Icon name="playNext" size={16} />
            </button>
            <button type="button" className="icon-btn" title="Añadir al final de la cola" onClick={() => player.add([t])}>
              <Icon name="add" size={16} />
            </button>
            <button type="button" className="icon-btn" title="Editar título, artista y portada" onClick={() => onEdit(t)}>
              <Icon name="edit" size={16} />
            </button>
          </span>
        </li>
      ))}
    </ol>
  );
}
