import { useEffect, useRef, useState } from "react";
import { emit, emitTo, listen } from "@tauri-apps/api/event";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { Track } from "./library";
import type { Repeat } from "./player";
import type { Player } from "./usePlayer";

/**
 * Mini reproductor: una ventanita sin bordes, siempre encima de las demás apps. El audio sigue
 * sonando en la ventana principal; la mini solo pinta el estado que le llega por eventos y
 * devuelve las órdenes de los botones.
 */
export const MINI_LABEL = "mini";
export const MINI_WIDTH = 360;
export const MINI_HEIGHT = 112;
const POSITION_KEY = "miniPosition";

export const STATE_EVENT = "player:state";
export const COMMAND_EVENT = "player:command";
export const HELLO_EVENT = "player:hello";

export interface MiniState {
  track: Track | null;
  playing: boolean;
  time: number;
  duration: number;
  shuffle: boolean;
  repeat: Repeat;
  hasNext: boolean;
}

export type MiniCommand =
  | { action: "toggle" | "next" | "prev" | "shuffle" | "repeat" | "show-main" }
  | { action: "seek"; value: number };

export const isMiniWindow = () => window.location.hash === "#mini";

export function savePosition(x: number, y: number) {
  localStorage.setItem(POSITION_KEY, JSON.stringify({ x: Math.round(x), y: Math.round(y) }));
}

function initialPosition() {
  try {
    const p = JSON.parse(localStorage.getItem(POSITION_KEY) ?? "null");
    if (Number.isFinite(p?.x) && Number.isFinite(p?.y)) return p as { x: number; y: number };
  } catch {
    // Posición guardada rota: se usa la de por defecto.
  }
  // Abajo a la derecha de la pantalla, como el PiP de los vídeos.
  const s = window.screen as Screen & { availLeft?: number; availTop?: number };
  return {
    x: (s.availLeft ?? 0) + s.availWidth - MINI_WIDTH - 24,
    y: (s.availTop ?? 0) + s.availHeight - MINI_HEIGHT - 24,
  };
}

/** Lado de la ventana principal: abre la mini, le manda el estado y obedece sus botones. */
export function useMiniPlayer(player: Player) {
  const [open, setOpen] = useState(false);
  const playerRef = useRef(player);
  playerRef.current = player;

  const state: MiniState = {
    track: player.current,
    playing: player.playing,
    time: player.time,
    duration: player.duration || player.current?.duration || 0,
    shuffle: player.shuffle,
    repeat: player.repeat,
    hasNext: player.index + 1 < player.queue.length,
  };
  const stateRef = useRef(state);
  stateRef.current = state;

  // Al abrir la app, por si la mini quedó abierta tras recargar la ventana principal.
  useEffect(() => {
    WebviewWindow.getByLabel(MINI_LABEL)
      .then((w) => w && setOpen(true))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const unlisten = [
      listen<MiniCommand>(COMMAND_EVENT, ({ payload }) => {
        const p = playerRef.current;
        switch (payload.action) {
          case "toggle":
            return p.toggle();
          case "next":
            return p.next();
          case "prev":
            return p.prev();
          case "shuffle":
            return p.toggleShuffle();
          case "repeat":
            return p.cycleRepeat();
          case "seek":
            return p.seek(payload.value);
          case "show-main":
            return showMain();
        }
      }),
      listen(HELLO_EVENT, () => {
        setOpen(true);
        emitTo(MINI_LABEL, STATE_EVENT, stateRef.current).catch(() => {});
      }),
    ];
    return () => unlisten.forEach((u) => u.then((f) => f()));
  }, []);

  // Estado a la mini cuando cambia (el tiempo, a medio segundo, para no saturar).
  const time = Math.floor(state.time * 2);
  useEffect(() => {
    if (!open) return;
    emitTo(MINI_LABEL, STATE_EVENT, stateRef.current).catch(() => {});
  }, [open, state.track?.path, state.playing, time, state.duration, state.shuffle, state.repeat, state.hasNext]);

  async function toggleMini() {
    const existing = await WebviewWindow.getByLabel(MINI_LABEL).catch(() => null);
    if (existing) {
      await existing.close().catch(() => {});
      setOpen(false);
      return;
    }
    const { x, y } = initialPosition();
    const win = new WebviewWindow(MINI_LABEL, {
      url: "index.html#mini",
      title: "Mini reproductor",
      width: MINI_WIDTH,
      height: MINI_HEIGHT,
      x,
      y,
      resizable: false,
      maximizable: false,
      minimizable: false,
      decorations: false,
      alwaysOnTop: true,
      visibleOnAllWorkspaces: true,
      skipTaskbar: true,
      shadow: true,
      focus: false,
    });
    win.once("tauri://error", () => setOpen(false));
    win.once("tauri://destroyed", () => setOpen(false));
    setOpen(true);
  }

  return { open, toggle: toggleMini };
}

/** Vuelve a la ventana principal (desde la mini o con el atajo global). */
export async function showMain() {
  const main = await WebviewWindow.getByLabel("main").catch(() => null);
  if (!main) return;
  await main.unminimize().catch(() => {});
  await main.show().catch(() => {});
  await main.setFocus().catch(() => {});
}

export const sendCommand = (command: MiniCommand) => emitTo("main", COMMAND_EVENT, command).catch(() => {});
export const sayHello = () => emit(HELLO_EVENT).catch(() => {});
