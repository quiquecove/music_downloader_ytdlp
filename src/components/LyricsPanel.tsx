import { useEffect, useMemo, useRef, useState } from "react";
import type { Track } from "../library";
import { Lyrics, fetchLyrics, lineAt, loadShift, parseLrc, saveShift } from "../lyrics";
import type { Player } from "../usePlayer";

const SHIFT_STEP = 0.5;
/** Tras desplazar la letra a mano, tiempo que se espera para volver a seguir la canción (ms). */
const FOLLOW_AGAIN = 4000;

/** Letra de la canción que suena: resalta y sigue la línea actual; un clic salta a esa línea. */
export function LyricsPanel({ player: p, track }: { player: Player; track: Track }) {
  const [lyrics, setLyrics] = useState<Lyrics | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Se incrementa con «Buscar otra vez». */
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stale = false;
    setLyrics(null);
    setError(null);
    fetchLyrics(track, attempt > 0).then(
      (l) => !stale && setLyrics(l),
      (e) => !stale && setError(String(e)),
    );
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.path, attempt]);

  const lines = useMemo(() => (lyrics?.synced ? parseLrc(lyrics.synced) : []), [lyrics]);
  const retry = (
    <button type="button" className="lyrics-retry" onClick={() => setAttempt((n) => n + 1)}>
      Buscar otra vez
    </button>
  );

  if (error) {
    return (
      <div className="lyrics-empty">
        <p>{error}</p>
        {retry}
      </div>
    );
  }
  if (!lyrics) return <p className="lyrics-empty">Buscando la letra…</p>;
  if (lines.length > 0) return <SyncedLyrics player={p} path={track.path} lines={lines} />;
  if (lyrics.plain) {
    return (
      <div className="lyrics-plain">
        <p className="full-album">Esta letra no tiene tiempos, así que no sigue la canción.</p>
        <p>{lyrics.plain}</p>
      </div>
    );
  }
  if (lyrics.instrumental) return <p className="lyrics-empty">Esta canción es instrumental.</p>;
  return (
    <div className="lyrics-empty">
      <p>No hay letra para esta canción.</p>
      <p className="full-album">
        Se busca por título y artista. También puedes poner un archivo .lrc con el mismo nombre junto a la canción.
      </p>
      {retry}
    </div>
  );
}

function SyncedLyrics({ player: p, path, lines }: { player: Player; path: string; lines: ReturnType<typeof parseLrc> }) {
  const [shift, setShift] = useState(() => loadShift(path));
  const [active, setActive] = useState(() => lineAt(lines, p.position() - shift));
  const box = useRef<HTMLDivElement>(null);
  const touched = useRef(0);
  const { position } = p;

  // `timeupdate` llega cada 250 ms, demasiado poco para que la línea cambie a tiempo.
  useEffect(() => {
    const update = () => setActive(lineAt(lines, position() - shift));
    update();
    const timer = setInterval(update, 80);
    return () => clearInterval(timer);
  }, [lines, shift, position]);

  useEffect(() => {
    const el = box.current;
    if (!el || Date.now() - touched.current < FOLLOW_AGAIN) return;
    const line = el.querySelectorAll<HTMLElement>(".lyrics-line")[Math.max(0, active)];
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({
      top: line.offsetTop - el.clientHeight / 2 + line.offsetHeight / 2,
      behavior: calm ? "auto" : "smooth",
    });
  }, [active]);

  const move = (by: number) => {
    const next = by === 0 ? 0 : shift + by;
    setShift(next);
    saveShift(path, next);
  };
  const byHand = () => {
    touched.current = Date.now();
  };

  return (
    <>
      <div className="lyrics-lines" ref={box} onWheel={byHand} onTouchMove={byHand}>
        {lines.map((l, i) => (
          <button
            key={i}
            type="button"
            className={`lyrics-line ${i === active ? "active" : i < active ? "past" : ""}`}
            aria-current={i === active || undefined}
            onClick={(e) => {
              touched.current = 0;
              // Sin el foco, la barra espaciadora sigue pausando.
              e.currentTarget.blur();
              p.seek(Math.max(0, l.time + shift));
            }}
          >
            {l.text || "♪"}
          </button>
        ))}
      </div>
      <div className="lyrics-shift">
        <button type="button" title="La letra va tarde: adelantarla medio segundo" onClick={() => move(-SHIFT_STEP)}>
          Adelantar
        </button>
        <button type="button" title="Quitar el ajuste" disabled={shift === 0} onClick={() => move(0)}>
          {shift === 0 ? "En su sitio" : `${shift > 0 ? "+" : "−"}${Math.abs(shift).toLocaleString("es")} s`}
        </button>
        <button type="button" title="La letra va pronto: retrasarla medio segundo" onClick={() => move(SHIFT_STEP)}>
          Retrasar
        </button>
      </div>
    </>
  );
}
