import { FormEvent, MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  Collection,
  Track,
  albums,
  applyEdits,
  cachedLibrary,
  compareText,
  coverSrc,
  folders,
  formatTime,
  matches,
  sameTracks,
  scanLibrary,
  songCount,
  totalDuration,
  trackArtist,
} from "../library";
import { folderName, parentDir } from "../linkFolder";
import { linksFromInput } from "../links";
import { FAVORITES, ownCollections } from "../ownPlaylists";
import { SavedPlaylist, playlistInFolder } from "../playlists";
import type { OwnPlaylists } from "../useOwnPlaylists";
import type { Player } from "../usePlayer";
import { useReorder } from "../useReorder";
import type { Transfer } from "../useTransfer";
import { CleanupView } from "./CleanupView";
import { EditTrack } from "./EditTrack";
import { FavoriteButton } from "./FavoriteButton";
import { Icon } from "./Icon";
import { Thumb } from "./Thumb";
import { TransferView } from "./TransferView";

type Mode = "albums" | "folders" | "own" | "songs";
const MODES: { value: Mode; label: string }[] = [
  { value: "albums", label: "Discos" },
  { value: "folders", label: "Playlists y carpetas" },
  { value: "own", label: "Mis playlists" },
  { value: "songs", label: "Canciones" },
];
/** Canciones que se pintan de golpe en "Canciones" (el resto con "Mostrar más"). */
const PAGE = 300;
/** Al volver a la ventana se buscan canciones nuevas, pero no más a menudo que esto (ms). */
const FOCUS_INTERVAL = 5000;

/** Última lista leída: al volver a la pestaña se ve sin esperar. */
let lastSeen: { dir: string; tracks: Track[] } | null = null;

interface Props {
  dir: string;
  /** Cambia cada vez que termina una descarga, para volver a leer la carpeta. */
  version: number;
  player: Player;
  own: OwnPlaylists;
  /** Copia de música al móvil. */
  transfer: Transfer;
  onChooseFolder: () => void;
  /** Playlists guardadas en «Playlists», para saber qué carpetas ya tienen la suya. */
  playlists: SavedPlaylist[];
  /** Se está analizando un enlace. */
  linking: boolean;
  /** Enlaza una carpeta con el enlace de su playlist. */
  onLink: (folder: string, link: string) => void;
}

export function LibraryView({
  dir,
  version,
  player,
  own,
  transfer,
  onChooseFolder,
  playlists,
  linking,
  onLink,
}: Props) {
  const [tracks, setTracks] = useState<Track[] | null>(() => (lastSeen?.dir === dir ? lastSeen.tracks : null));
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
  /** Pide otra lectura; `force` abre todas las canciones, aunque no parezcan cambiadas. */
  const [reload, setReload] = useState({ force: false });
  const lastReload = useRef(reload);
  const lastScan = useRef(0);
  /** Lo editado o quitado desde que empezó la última lectura, que puede traerlo como estaba antes. */
  const edits = useRef(new Map<string, Track | null>());
  const [newName, setNewName] = useState("");

  useEffect(() => localStorage.setItem("libraryMode", mode), [mode]);

  useEffect(() => {
    if (!dir) return;
    let cancelled = false;
    let scanned = false;
    // `force` vale solo para la lectura que lo pidió, no para las siguientes (otra carpeta, descargas…).
    const force = reload !== lastReload.current && reload.force;
    lastReload.current = reload;
    edits.current.clear();
    const show = (read: Track[], replace: boolean) => {
      const list = applyEdits(read, edits.current);
      lastSeen = { dir, tracks: list };
      setTracks((prev) => (!replace && prev && sameTracks(prev, list) ? prev : list));
    };
    setLoading(true);
    if (lastSeen?.dir !== dir) {
      // Primero lo guardado de la última vez; mientras, se busca lo que haya cambiado.
      setTracks(null);
      cachedLibrary(dir)
        .then((list) => !cancelled && !scanned && list.length > 0 && show(list, false))
        .catch(() => {});
    }
    scanLibrary(dir, force)
      .then((list) => {
        if (cancelled) return;
        scanned = true;
        show(list, force);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        scanned = true;
        setError(String(err));
      })
      .finally(() => {
        if (cancelled) return;
        lastScan.current = Date.now();
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dir, version, reload]);

  // Canciones copiadas o borradas desde fuera de la app: se miran al volver a la ventana.
  useEffect(() => {
    const onFocus = () => {
      if (loading || Date.now() - lastScan.current < FOCUS_INTERVAL) return;
      setReload({ force: false });
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loading]);

  const shown = useMemo(() => (tracks ?? []).filter((t) => matches(t, query.trim())), [tracks, query]);
  const groups = useMemo(() => {
    if (mode === "albums") return albums(shown);
    if (mode === "folders") return folders(shown);
    if (mode === "songs") return [];
    // Las propias salen enteras aunque se busque: así se pueden reordenar.
    const q = query.trim();
    return ownCollections(own.lists, tracks ?? []).filter(
      (g) => g.name.toLowerCase().includes(q.toLowerCase()) || g.tracks.some((t) => matches(t, q)),
    );
  }, [shown, mode, tracks, query, own.lists]);
  const songs = useMemo(
    () =>
      mode === "songs"
        ? [...shown].sort((a, b) => compareText(trackArtist(a), trackArtist(b)) || compareText(a.title, b.title))
        : [],
    [shown, mode],
  );
  const selected = open ? groups.find((g) => g.key === open) : undefined;

  useEffect(() => setLimit(PAGE), [query, mode]);

  // Si una canción de una playlist propia ha cambiado de archivo, se vuelve a encontrar.
  const { relink } = own;
  useEffect(() => {
    if (tracks) relink(tracks);
  }, [tracks, relink]);

  const all = tracks ?? [];

  // Se cambia solo esa canción en la lista: no hace falta volver a leer la carpeta.
  const edited = (path: string, track: Track | null) => {
    edits.current.set(path, track);
    const change = new Map([[path, track]]);
    if (lastSeen?.dir === dir) lastSeen = { dir, tracks: applyEdits(lastSeen.tracks, change) };
    setTracks((list) => list && applyEdits(list, change));
  };
  // Las playlists propias se enteran del título nuevo con `relink`, como de cualquier otro cambio.
  const changed = (track: Track) => {
    edited(track.path, track);
    player.update(track);
  };
  const trashed = (path: string, kept?: Track) => {
    if (kept) own.replaceSong(path, kept);
    edited(path, null);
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
          own={own.lists}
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

  function createPlaylist(e: FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    own.create(newName.trim());
    setNewName("");
    setQuery("");
  }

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
          onClick={() => setReload({ force: true })}
          disabled={loading}
          title="Volver a leer todas las canciones (lo nuevo ya se busca solo)"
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
          key={selected.key}
          collection={selected}
          player={player}
          own={own}
          onEdit={setEditing}
          onBack={() => setOpen(null)}
          onTransfer={() => openTransfer(selected.key)}
          playlists={playlists}
          linking={linking}
          onLink={onLink}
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

      {!selected && mode === "own" && all.length > 0 && (
        <form className="toolbar" onSubmit={createPlaylist}>
          <input
            className="grow"
            type="text"
            aria-label="Nombre de la playlist nueva"
            placeholder="Nombre de la playlist nueva"
            value={newName}
            onChange={(e) => setNewName(e.currentTarget.value)}
          />
          <button type="submit" className="secondary" disabled={!newName.trim()}>
            Crear playlist
          </button>
        </form>
      )}

      {!selected && (mode === "folders" || mode === "own") && all.length > 0 && (
        <ul className="track-list">
          {groups.length === 0 && <p className="empty">Nada coincide con la búsqueda.</p>}
          {groups.map((g) => (
            <li key={g.key} className="track-row clickable" onClick={() => setOpen(g.key)}>
              <Thumb src={g.tracks[0] ? coverSrc(g.tracks[0]) : null} size={40} />
              <div className="track-text">
                <span className="title">{g.name}</span>
                <span className="meta">
                  {[g.subtitle, songCount(g.tracks.length), totalDuration(g.tracks)].filter(Boolean).join(" · ")}
                </span>
              </div>
              {g.tracks.length > 0 && <CollectionButtons collection={g} player={player} own={own} />}
            </li>
          ))}
        </ul>
      )}

      {!selected && mode === "songs" && all.length > 0 && (
        <>
          {songs.length === 0 && <p className="empty">Nada coincide con la búsqueda.</p>}
          <TrackList
            tracks={songs.slice(0, limit)}
            player={player}
            own={own}
            onPlay={(i) => player.play(songs, i)}
            onEdit={setEditing}
            showCover
          />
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
        {g.subtitle || songCount(g.tracks.length)}
      </span>
    </article>
  );
}

function CollectionButtons({ collection: g, player, own }: { collection: Collection; player: Player; own: OwnPlaylists }) {
  const stop = (fn: () => void) => (e: MouseEvent) => {
    e.stopPropagation();
    fn();
  };
  return (
    <span className="row-actions always">
      <button type="button" className="icon-btn" title="Reproducir" onClick={stop(() => player.play(g.tracks, 0, false))}>
        <Icon name="play" size={16} />
      </button>
      <button type="button" className="icon-btn" title="Aleatorio" onClick={stop(() => player.play(g.tracks, undefined, true))}>
        <Icon name="shuffle" size={16} />
      </button>
      <button type="button" className="icon-btn" title="Reproducir a continuación" onClick={stop(() => player.playNext(g.tracks))}>
        <Icon name="playNext" size={16} />
      </button>
      <button type="button" className="icon-btn" title="Añadir al final de la cola" onClick={stop(() => player.add(g.tracks))}>
        <Icon name="add" size={16} />
      </button>
      <button type="button" className="icon-btn" title="Añadir a una playlist" onClick={stop(() => own.pick(g.tracks))}>
        <Icon name="playlist" size={16} />
      </button>
    </span>
  );
}

interface DetailProps extends Pick<Props, "playlists" | "linking" | "onLink"> {
  collection: Collection;
  player: Player;
  own: OwnPlaylists;
  onEdit: (track: Track) => void;
  onBack: () => void;
  onTransfer: () => void;
}

function CollectionDetail({
  collection: g,
  player,
  own,
  onEdit,
  onBack,
  onTransfer,
  playlists,
  linking,
  onLink,
}: DetailProps) {
  /** Las playlists propias se pueden editar. */
  const id = g.key.startsWith("p:") ? g.key.slice(2) : null;
  const [renaming, setRenaming] = useState<string | null>(null);
  const empty = g.tracks.length === 0;
  /** Carpeta en el disco: solo en «Playlists y carpetas». */
  const folder = g.key.startsWith("f:") && !empty ? parentDir(g.tracks[0].path) : null;
  const saved = folder ? playlistInFolder(playlists, folder) : undefined;
  /** Enlace de la playlist que se está escribiendo (null = cerrado). */
  const [link, setLink] = useState<string | null>(null);

  function submitLink(e: FormEvent) {
    e.preventDefault();
    if (!folder || !link) return;
    onLink(folder, link);
    setLink(null);
  }


  function rename(e: FormEvent) {
    e.preventDefault();
    if (id && renaming?.trim()) own.rename(id, renaming.trim());
    setRenaming(null);
  }

  function remove() {
    if (!id || !confirm(`¿Borrar la playlist «${g.name}»? Las canciones no se tocan.`)) return;
    own.remove(id);
    onBack();
  }

  return (
    <div className="collection">
      <button type="button" className="secondary icon-text back" onClick={onBack}>
        <Icon name="back" size={16} /> Volver
      </button>
      <div className="collection-head">
        <Thumb src={empty ? null : coverSrc(g.tracks[0])} size={112} />
        <div className="collection-info">
          {renaming == null ? (
            <h2>{g.name}</h2>
          ) : (
            <form className="toolbar" onSubmit={rename}>
              <input
                className="grow"
                type="text"
                aria-label="Nombre de la playlist"
                autoFocus
                value={renaming}
                onChange={(e) => setRenaming(e.currentTarget.value)}
                onKeyDown={(e) => e.key === "Escape" && setRenaming(null)}
              />
              <button type="submit" className="secondary" disabled={!renaming.trim()}>
                Guardar
              </button>
            </form>
          )}
          <span className="meta">
            {[g.subtitle, songCount(g.tracks.length), totalDuration(g.tracks)].filter(Boolean).join(" · ")}
          </span>
          <div className="actions">
            <button type="button" className="icon-text" disabled={empty} onClick={() => player.play(g.tracks, 0, false)}>
              <Icon name="play" size={16} /> Reproducir
            </button>
            <button type="button" className="secondary icon-text" disabled={empty} onClick={() => player.play(g.tracks, undefined, true)}>
              <Icon name="shuffle" size={16} /> Aleatorio
            </button>
            <button type="button" className="secondary icon-text" disabled={empty} onClick={() => player.playNext(g.tracks)} title="Reproducir a continuación">
              <Icon name="playNext" size={16} /> A continuación
            </button>
            <button type="button" className="secondary icon-text" disabled={empty} onClick={() => player.add(g.tracks)} title="Añadir al final de la cola">
              <Icon name="add" size={16} /> A la cola
            </button>
            <button type="button" className="secondary icon-text" disabled={empty} onClick={() => own.pick(g.tracks)}>
              <Icon name="playlist" size={16} /> A una playlist
            </button>
            <button type="button" className="secondary icon-text" disabled={empty} onClick={onTransfer} title="Copiar a un USB o a una carpeta sincronizada">
              <Icon name="phone" size={16} /> Pasar al móvil
            </button>
            {folder && !saved && link == null && (
              <button
                type="button"
                className="secondary icon-text"
                disabled={linking}
                onClick={() => setLink("")}
                title="Bajar a esta carpeta solo las canciones que falten de una playlist"
              >
                <Icon name="refresh" size={16} /> {linking ? "Analizando…" : "Enlazar con su playlist"}
              </button>
            )}
            {id && id !== FAVORITES && (
              <>
                <button type="button" className="secondary" onClick={() => setRenaming(g.name)}>
                  Cambiar nombre
                </button>
                <button type="button" className="secondary" onClick={remove}>
                  Borrar
                </button>
              </>
            )}
          </div>
        </div>
      </div>
      {saved && <p className="hint">Enlazada con «{saved.title ?? saved.url}». Se sincroniza en «Playlists».</p>}
      {folder && link != null && (
        <form className="toolbar" onSubmit={submitLink}>
          <input
            className="grow"
            type="text"
            aria-label={`Enlace de la playlist de «${folderName(folder)}»`}
            placeholder="Enlace de la playlist (YouTube, Spotify, Tidal…)"
            autoFocus
            value={link}
            onChange={(e) => setLink(e.currentTarget.value)}
            onKeyDown={(e) => e.key === "Escape" && setLink(null)}
          />
          <button type="submit" disabled={linking || linksFromInput(link).length !== 1}>
            Buscar lo que falta
          </button>
          <button type="button" className="secondary" onClick={() => setLink(null)}>
            Cancelar
          </button>
        </form>
      )}
      {empty && (
        <p className="empty">
          {id === FAVORITES
            ? "Marca canciones con el corazón y aparecerán aquí."
            : "Está vacía. Añade canciones o discos con el botón «Añadir a una playlist»."}
        </p>
      )}
      {id && g.tracks.length > 1 && <p className="hint">Arrastra las canciones para cambiar el orden.</p>}
      <TrackList
        tracks={g.tracks}
        player={player}
        own={own}
        onPlay={(i) => player.play(g.tracks, i)}
        onEdit={onEdit}
        numbered={!id}
        showCover={!!id}
        editing={id}
      />
    </div>
  );
}

interface TrackListProps {
  tracks: Track[];
  player: Player;
  own: OwnPlaylists;
  onPlay: (index: number) => void;
  onEdit: (track: Track) => void;
  numbered?: boolean;
  showCover?: boolean;
  /** Playlist propia que se está viendo: se reordena y se le quitan canciones. */
  editing?: string | null;
}

function TrackList({ tracks, player, own, onPlay, onEdit, numbered, showCover, editing }: TrackListProps) {
  const playing = player.current?.path;
  const reorder = useReorder((from, to) => editing && own.moveSong(editing, tracks[from].path, tracks[to].path));
  if (tracks.length === 0) return null;
  return (
    <ol className={`track-list ${editing ? "queue-list" : ""}`}>
      {tracks.map((t, i) => (
        <li
          key={t.path}
          className={`track-row ${t.path === playing ? "current" : ""} ${reorder.className(i)}`}
          {...(editing ? reorder.row(i) : {})}
          onDoubleClick={() => onPlay(i)}
        >
          {editing && (
            <span className="grip" aria-hidden="true">
              <Icon name="grip" size={16} />
            </span>
          )}
          {numbered && <span className="index">{t.track ?? i + 1}</span>}
          {showCover && <Thumb src={coverSrc(t)} size={36} />}
          <div className="track-text">
            <span className="title" title={t.title}>
              {t.title}
            </span>
            <span className="meta">{[trackArtist(t), !numbered && t.album].filter(Boolean).join(" · ")}</span>
          </div>
          <FavoriteButton track={t} own={own} />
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
            <button type="button" className="icon-btn" title="Añadir a una playlist" onClick={() => own.pick([t])}>
              <Icon name="playlist" size={16} />
            </button>
            {editing && (
              <button type="button" className="icon-btn" title="Quitar de la playlist" onClick={() => own.removeSong(editing, t.path)}>
                <Icon name="close" size={16} />
              </button>
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}
