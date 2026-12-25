import { FormEvent, useEffect, useRef, useState } from "react";
import { MAX_SLEEP_MINUTES, SLEEP_MINUTES, formatRemaining, sleepIn, sleepRemaining } from "../sleepTimer";
import type { Player } from "../usePlayer";
import { Icon } from "./Icon";

/** Botón del temporizador de apagado, con su menú. Encendido enseña lo que falta. */
export function SleepButton({ player: p }: { player: Player }) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState("");
  const [, tick] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const timer = p.sleepTimer;
  const remaining = sleepRemaining(timer);

  // La cuenta atrás avanza también con la música en pausa.
  useEffect(() => {
    if (timer?.kind !== "time") return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [timer]);

  // Se cierra al hacer clic fuera o con Esc (que entonces no sale de la pantalla completa).
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  function choose(next: typeof timer) {
    p.setSleepTimer(next);
    setOpen(false);
  }

  const customTimer = custom.trim() ? sleepIn(Number(custom)) : null;
  function submitCustom(e: FormEvent) {
    e.preventDefault();
    if (!customTimer) return;
    choose(customTimer);
    setCustom("");
  }

  const left = timer?.kind === "track" ? "al acabar la canción" : remaining != null ? formatRemaining(remaining) : null;
  const title = !timer
    ? "Temporizador de apagado"
    : timer.kind === "track"
      ? "La música para al acabar la canción"
      : `La música para en ${left}`;

  return (
    <div className="sleep" ref={root}>
      <button
        type="button"
        className={`icon-btn sleep-btn ${timer ? "on" : ""}`}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={title}
        title={title}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="sleep" size={18} />
        {timer && <span className="sleep-left">{timer.kind === "track" ? "fin" : left}</span>}
      </button>
      {open && (
        <div className="sleep-menu" role="group" aria-label="Temporizador de apagado">
          <strong>Parar la música</strong>
          {SLEEP_MINUTES.map((m) => (
            <button key={m} type="button" onClick={() => choose(sleepIn(m))}>
              En {m === 60 ? "1 hora" : m === 90 ? "1 hora y media" : `${m} minutos`}
            </button>
          ))}
          <button
            type="button"
            className={timer?.kind === "track" ? "selected" : ""}
            onClick={() => choose({ kind: "track" })}
          >
            Al acabar esta canción
          </button>
          <form onSubmit={submitCustom}>
            <input
              type="number"
              min={1}
              max={MAX_SLEEP_MINUTES}
              placeholder="Otro"
              aria-label="Minutos"
              value={custom}
              onChange={(e) => setCustom(e.currentTarget.value)}
            />
            min
            <button type="submit" className="secondary" disabled={!customTimer}>
              Poner
            </button>
          </form>
          {timer && (
            <button type="button" className="sleep-off" onClick={() => choose(null)}>
              Quitar el temporizador
            </button>
          )}
        </div>
      )}
    </div>
  );
}
