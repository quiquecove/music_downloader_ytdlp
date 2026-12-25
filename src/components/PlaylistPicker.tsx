import { FormEvent, useEffect, useRef, useState } from "react";
import { songCount } from "../library";
import type { Track } from "../library";
import type { OwnPlaylists } from "../useOwnPlaylists";
import { Icon } from "./Icon";

/** «Añadir a una playlist»: elegir una de las propias o crear otra. */
export function PlaylistPicker({ tracks, own }: { tracks: Track[]; own: OwnPlaylists }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const close = own.closePicker;

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
  }, []);

  function create(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    own.create(name.trim(), tracks);
    close();
  }

  return (
    <dialog
      ref={dialog}
      className="picker"
      aria-label="Añadir a una playlist"
      onClose={close}
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <div className="picker-body">
        <div className="item-head">
          <div className="item-title">
            <strong>Añadir a una playlist</strong>
            <span className="meta">{tracks.length === 1 ? tracks[0].title : songCount(tracks.length)}</span>
          </div>
          <button type="button" className="icon-btn" title="Cerrar" onClick={close}>
            <Icon name="close" size={18} />
          </button>
        </div>
        <ul>
          {own.lists.map((p) => {
            const paths = new Set(p.songs.map((s) => s.path));
            const all = tracks.every((t) => paths.has(t.path));
            return (
              <li key={p.id}>
                <button
                  type="button"
                  disabled={all}
                  onClick={() => {
                    own.addSongs(p.id, tracks);
                    close();
                  }}
                >
                  <span className="title">{p.name}</span>
                  <span className="meta">
                    {all ? (tracks.length === 1 ? "Ya está" : "Ya están") : songCount(p.songs.length)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <form className="toolbar" onSubmit={create}>
          <input
            className="grow"
            type="text"
            aria-label="Nombre de la playlist nueva"
            placeholder="Playlist nueva"
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
          />
          <button type="submit" disabled={!name.trim()}>
            Crear y añadir
          </button>
        </form>
      </div>
    </dialog>
  );
}
