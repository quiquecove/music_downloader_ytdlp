import { FormEvent, useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { formatEta } from "../downloads";
import { Track, audioSrc, coverSrc, editTrack, prepareCover } from "../library";
import { Song, searchSongs } from "../search";
import { Thumb } from "./Thumb";

interface Props {
  track: Track;
  onSaved: (track: Track) => void;
  onClose: () => void;
}

/** Corrige título, artista, disco y portada de un archivo. */
export function EditTrack({ track, onSaved, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(track.title);
  const [artist, setArtist] = useState(track.artist ?? "");
  const [album, setAlbum] = useState(track.album ?? "");
  /** Portada nueva ya preparada (null = la que tiene el archivo). */
  const [cover, setCover] = useState<string | null>(null);
  const [loadingCover, setLoadingCover] = useState(false);
  const [results, setResults] = useState<Song[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Solo cuenta la última portada pedida. */
  const request = useRef(0);

  useEffect(() => {
    dialog.current?.showModal();
    // showModal da el foco al primer botón.
    titleInput.current?.focus();
  }, []);

  async function loadCover(source: string) {
    const id = ++request.current;
    setLoadingCover(true);
    setError(null);
    try {
      const path = await prepareCover(source);
      if (request.current === id) setCover(path);
    } catch (err) {
      if (request.current === id) setError(String(err));
    } finally {
      if (request.current === id) setLoadingCover(false);
    }
  }

  async function chooseImage() {
    const file = await open({ filters: [{ name: "Imágenes", extensions: ["jpg", "jpeg", "png", "webp"] }] });
    if (typeof file === "string") loadCover(file);
  }

  async function search() {
    setSearching(true);
    setError(null);
    try {
      setResults((await searchSongs(`${artist} ${title}`, "songs", "")).slice(0, 8));
    } catch (err) {
      setError(`No se ha podido buscar: ${err}`);
    } finally {
      setSearching(false);
    }
  }

  function applyAll(s: Song) {
    if (s.title) setTitle(s.title);
    if (s.artist) setArtist(s.artist);
    if (s.album) setAlbum(s.album);
    if (s.thumbnail) loadCover(s.thumbnail);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      onSaved(await editTrack(track, { title, artist, album, cover }));
    } catch (err) {
      setError(String(err));
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="edit-track"
      aria-label="Editar canción"
      // Esc: mientras se guarda no se cierra.
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) onClose();
      }}
    >
      <form onSubmit={save}>
        <h2>Editar canción</h2>
        <div className="edit-main">
          <div className="edit-cover">
            <Thumb src={cover ? audioSrc(cover) : coverSrc(track)} size={140} />
            <button type="button" className="secondary" onClick={chooseImage} disabled={saving}>
              {loadingCover ? "Preparando…" : "Elegir imagen"}
            </button>
          </div>
          <div className="edit-fields">
            <label>
              Título
              <input ref={titleInput} value={title} onChange={(e) => setTitle(e.currentTarget.value)} required />
            </label>
            <label>
              Artista
              <input value={artist} onChange={(e) => setArtist(e.currentTarget.value)} />
            </label>
            <label>
              Disco
              <input value={album} onChange={(e) => setAlbum(e.currentTarget.value)} />
            </label>
          </div>
        </div>
        <button
          type="button"
          className="secondary"
          onClick={search}
          disabled={searching || saving || !`${artist}${title}`.trim()}
        >
          {searching ? "Buscando…" : "Buscar los datos en YouTube Music"}
        </button>
        {results?.length === 0 && <p className="hint">No hay resultados. Prueba a cambiar el título o el artista.</p>}
        {results && results.length > 0 && (
          <ul className="search-list edit-results">
            {results.map((s) => (
              <li key={s.url}>
                <Thumb src={s.thumbnail} size={44} />
                <div className="item-title">
                  <strong title={s.title ?? ""}>{s.title}</strong>
                  <span className="meta">
                    {[s.artist, s.album, s.duration && formatEta(s.duration)].filter(Boolean).join(" · ")}
                  </span>
                </div>
                <button
                  type="button"
                  className="secondary"
                  disabled={!s.thumbnail || saving}
                  onClick={() => s.thumbnail && loadCover(s.thumbnail)}
                >
                  Solo portada
                </button>
                <button type="button" className="secondary" disabled={saving} onClick={() => applyAll(s)}>
                  Usar todo
                </button>
              </li>
            ))}
          </ul>
        )}
        {error && <p className="error">{error}</p>}
        <p className="hint" title={track.path}>
          Cambia los datos del archivo, no su nombre ni el audio.
        </p>
        <div className="actions">
          <button type="button" className="secondary" onClick={onClose} disabled={saving}>
            Cancelar
          </button>
          <button type="submit" disabled={saving || loadingCover || !title.trim()}>
            {saving ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
