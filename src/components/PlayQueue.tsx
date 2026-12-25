import { DragEvent, useEffect, useRef, useState } from "react";
import { coverSrc, formatTime, totalDuration, trackArtist } from "../library";
import type { Player } from "../usePlayer";
import type { Shortcuts } from "../useShortcuts";
import { Icon } from "./Icon";
import { PlaybackSettings } from "./PlaybackSettings";
import { Thumb } from "./Thumb";

/** Cola de reproducción: se reordena arrastrando, se quitan canciones y se salta a cualquiera. */
interface Props {
  player: Player;
  shortcuts: Shortcuts;
  showSettings: boolean;
  onToggleSettings: () => void;
}

export function PlayQueue({ player: p, shortcuts, showSettings, onToggleSettings }: Props) {
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const currentRow = useRef<HTMLLIElement>(null);
  const upcoming = p.queue.slice(p.index + 1);

  // Al abrirla, la canción actual a la vista.
  useEffect(() => {
    currentRow.current?.scrollIntoView({ block: "nearest" });
  }, []);

  if (p.queue.length === 0) {
    return (
      <section className="list">
        <div className="toolbar">
          <span className="meta">Nada en la cola</span>
          <button
            className={`secondary icon-text ${showSettings ? "selected-btn" : ""}`}
            aria-pressed={showSettings}
            onClick={onToggleSettings}
          >
            <Icon name="settings" size={16} /> Ajustes
          </button>
        </div>
        {showSettings && <PlaybackSettings player={p} shortcuts={shortcuts} />}
        <p className="empty">
          La cola está vacía. En la Biblioteca puedes reproducir un disco, una playlist o toda la carpeta en aleatorio.
        </p>
      </section>
    );
  }

  function onDragStart(e: DragEvent, i: number) {
    setDragFrom(i);
    e.dataTransfer.effectAllowed = "move";
    // Firefox/WebKitGTK necesitan algún dato para empezar a arrastrar.
    e.dataTransfer.setData("application/x-queue-index", String(i));
  }

  function onDragOver(e: DragEvent, i: number) {
    if (dragFrom == null) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    setDragOver(i);
  }

  function onDrop(e: DragEvent, i: number) {
    if (dragFrom == null) return;
    e.preventDefault();
    e.stopPropagation();
    p.move(dragFrom, i);
    setDragFrom(null);
    setDragOver(null);
  }

  return (
    <section className="list">
      <div className="toolbar">
        <span className="meta">
          {upcoming.length === 0
            ? "No hay más canciones después de esta"
            : `${upcoming.length} a continuación · ${totalDuration(upcoming.map((i) => i.track))}`}
          {p.shuffle && " · aleatorio"}
        </span>
        {p.queue.length > 1 && (
          <button className="secondary" onClick={p.clear} title="Quita todo salvo la canción que está sonando">
            Vaciar cola
          </button>
        )}
        <button
          className={`secondary icon-text ${showSettings ? "selected-btn" : ""}`}
          aria-pressed={showSettings}
          onClick={onToggleSettings}
        >
          <Icon name="settings" size={16} /> Ajustes
        </button>
      </div>
      {showSettings && <PlaybackSettings player={p} shortcuts={shortcuts} />}
      <p className="hint">Arrastra las canciones para cambiar el orden. Doble clic para escuchar una.</p>
      <ol className="track-list queue-list">
        {p.queue.map((it, i) => {
          const t = it.track;
          const state = i < p.index ? "played" : i === p.index ? "current" : "";
          return (
            <li
              key={it.uid}
              ref={i === p.index ? currentRow : undefined}
              className={`track-row ${state} ${dragOver === i && dragFrom !== i ? (dragFrom! < i ? "drop-after" : "drop-before") : ""} ${dragFrom === i ? "dragging" : ""}`}
              draggable
              onDragStart={(e) => onDragStart(e, i)}
              onDragOver={(e) => onDragOver(e, i)}
              onDrop={(e) => onDrop(e, i)}
              onDragEnd={() => {
                setDragFrom(null);
                setDragOver(null);
              }}
              onDoubleClick={() => p.jump(i)}
            >
              <span className="grip" aria-hidden="true">
                <Icon name="grip" size={16} />
              </span>
              <Thumb src={coverSrc(t.path)} size={36} />
              <div className="track-text">
                <span className="title" title={t.title}>
                  {i === p.index && <span className="now-badge">{p.playing ? "Sonando" : "En pausa"}</span>}
                  {t.title}
                </span>
                <span className="meta">{[trackArtist(t), t.album].filter(Boolean).join(" · ")}</span>
              </div>
              <span className="duration">{formatTime(t.duration)}</span>
              <span className="row-actions">
                {i !== p.index && (
                  <button type="button" className="icon-btn" title="Reproducir ahora" onClick={() => p.jump(i)}>
                    <Icon name="play" size={16} />
                  </button>
                )}
                <button type="button" className="icon-btn" title="Quitar de la cola" onClick={() => p.remove(it.uid)}>
                  <Icon name="close" size={16} />
                </button>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
