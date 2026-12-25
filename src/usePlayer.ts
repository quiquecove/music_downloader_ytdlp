import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sendNotification } from "@tauri-apps/plugin-notification";
import { Track, audioSrc, coverSrc, existingFiles, fallbackFile, readTracks, trackArtist } from "./library";
import { PlayerSettings, gainFor, loadSettings, saveSettings, trackLoudness } from "./playerSettings";
import { SleepTimer, sleepRemaining, sleepVolume } from "./sleepTimer";
import {
  QueueState,
  advance,
  back,
  clear,
  cycleRepeat,
  enqueue,
  jump,
  loadQueue,
  move,
  playTracks,
  remove,
  saveQueue,
  setShuffle,
  shuffled,
} from "./player";

const POSITION_KEY = "playerPosition";
const VOLUME_KEY = "playerVolume";
/** "Anterior" reinicia la canción si ya lleva este tiempo sonando. */
const RESTART_AFTER = 3;
/** Duración de los fundidos (ms). */
const FADE_OUT = 220;
const FADE_IN = 350;
/** Cambio de volumen cuando llega la medida de una canción que ya suena. */
const GAIN_RAMP = 900;

function loadVolume() {
  const v = Number(localStorage.getItem(VOLUME_KEY));
  return Number.isFinite(v) && v >= 0 && v <= 1 && localStorage.getItem(VOLUME_KEY) !== null ? v : 0.8;
}

function isTyping(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(el.tagName);
}

export type Player = ReturnType<typeof usePlayer>;

/** Reproductor: un `<audio>` del WebView y la cola de player.ts. */
export function usePlayer() {
  const audio = useMemo(() => new Audio(), []);
  const [queue, setQueue] = useState<QueueState>(loadQueue);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(loadVolume);
  const [muted, setMuted] = useState(false);
  const [converting, setConverting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** La cola guardada se puede reproducir cuando Rust ha dado permiso a sus archivos. */
  const [ready, setReady] = useState(queue.items.length === 0);

  const queueRef = useRef(queue);
  queueRef.current = queue;
  /** Si al cambiar de canción hay que empezar a sonar (al abrir la app, no). */
  const wantPlay = useRef(false);
  const fallbackTried = useRef(false);
  const restorePosition = useRef(Number(localStorage.getItem(POSITION_KEY)) || 0);
  const lastSaved = useRef(0);

  const item = queue.items[queue.index];
  const current = item?.track ?? null;

  useEffect(() => saveQueue(queue), [queue]);

  const [settings, setSettingsState] = useState<PlayerSettings>(loadSettings);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  /** Sonoridad medida de cada archivo (null = no se pudo medir). */
  const [loudness, setLoudness] = useState<Record<string, number | null>>({});
  const measuring = useRef(new Set<string>());
  /** De dónde sacar canciones si la cola se acaba y está activado seguir con la biblioteca. */
  const librarySource = useRef<(() => Promise<Track[]>) | null>(null);

  const [sleepTimer, setSleepTimer] = useState<SleepTimer | null>(null);
  const sleepRef = useRef(sleepTimer);
  sleepRef.current = sleepTimer;

  // Volumen final = el del usuario × el que iguala la sonoridad × el del fundido × el del temporizador.
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const gainNow = useRef(1);
  const fadeNow = useRef(1);
  const sleepNow = useRef(1);
  const animations = useRef<Record<string, number>>({});
  const applyVolume = useCallback(() => {
    audio.volume = Math.min(1, Math.max(0, volumeRef.current * gainNow.current * fadeNow.current * sleepNow.current));
  }, [audio]);

  /** Lleva `which` hasta `to` en `ms` (fundidos y cambios de ganancia). */
  const animate = useCallback(
    (which: "gain" | "fade" | "sleep", to: number, ms: number) =>
      new Promise<void>((resolve) => {
        const ref = { gain: gainNow, fade: fadeNow, sleep: sleepNow }[which];
        cancelAnimationFrame(animations.current[which]);
        const from = ref.current;
        const t0 = performance.now();
        const step = (now: number) => {
          const k = ms <= 0 ? 1 : Math.min(1, (now - t0) / ms);
          ref.current = from + (to - from) * k;
          applyVolume();
          if (k < 1) animations.current[which] = requestAnimationFrame(step);
          else resolve();
        };
        // requestAnimationFrame se para con la ventana oculta: el fundido no puede quedarse a medias.
        if (document.hidden) {
          ref.current = to;
          applyVolume();
          resolve();
        } else animations.current[which] = requestAnimationFrame(step);
      }),
    [applyVolume],
  );

  useEffect(() => {
    applyVolume();
    audio.muted = muted;
    localStorage.setItem(VOLUME_KEY, String(volume));
  }, [audio, volume, muted, applyVolume]);

  useEffect(() => saveSettings(settings), [settings]);

  // Al abrir: permiso para leer los archivos de la cola guardada y se quitan los que ya no existen.
  useEffect(() => {
    const saved = queueRef.current.items;
    if (saved.length === 0) return;
    existingFiles([...new Set(saved.map((i) => i.track.path))])
      .then((found) => {
        const exists = new Set(found);
        setQueue((q) => q.items.filter((i) => !exists.has(i.track.path)).reduce((s, i) => remove(s, i.uid), q));
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  /** Empieza a sonar, con fundido de entrada si está activado. */
  const playAudio = useCallback(() => {
    if (settingsRef.current.fade && audio.paused) {
      fadeNow.current = 0;
      applyVolume();
      audio.play().then(() => animate("fade", 1, FADE_IN), () => {});
    } else {
      if (fadeNow.current < 1) animate("fade", 1, FADE_IN);
      audio.play().catch(() => {});
    }
  }, [audio, animate, applyVolume]);

  const start = useCallback(() => {
    wantPlay.current = true;
    playAudio();
  }, [playAudio]);

  // Igualar el volumen: se mide la canción actual y la siguiente (para que ya esté al llegar).
  const nextPath = queue.items[queue.index + 1]?.track.path;
  useEffect(() => {
    if (!settings.normalize) return;
    for (const path of [current?.path, nextPath]) {
      if (!path || path in loudness || measuring.current.has(path)) continue;
      measuring.current.add(path);
      trackLoudness(path)
        .then((lufs) => setLoudness((m) => ({ ...m, [path]: lufs })))
        .catch(() => setLoudness((m) => ({ ...m, [path]: null })))
        .finally(() => measuring.current.delete(path));
    }
  }, [settings.normalize, current?.path, nextPath, loudness]);

  const targetGain = settings.normalize && current ? gainFor(loudness[current.path]) : 1;
  const gainTrack = useRef<string | null>(null);
  useEffect(() => {
    // Canción nueva: su ganancia directamente. La misma (llega la medida o se cambia el ajuste): suave.
    if (gainTrack.current !== (current?.path ?? null)) {
      gainTrack.current = current?.path ?? null;
      cancelAnimationFrame(animations.current.gain);
      gainNow.current = targetGain;
      applyVolume();
    } else {
      animate("gain", targetGain, GAIN_RAMP);
    }
  }, [targetGain, current?.path, animate, applyVolume]);

  // Aviso del sistema con cada canción nueva (solo si la ventana no está delante).
  const notified = useRef<number | null>(item?.uid ?? null);
  useEffect(() => {
    if (!item || item.uid === notified.current) return;
    notified.current = item.uid;
    if (!settingsRef.current.notify || !wantPlay.current || document.hasFocus()) return;
    try {
      sendNotification({
        title: item.track.title,
        body: [trackArtist(item.track), item.track.album].filter(Boolean).join(" · "),
      });
    } catch {
      // Sin permiso de notificaciones: el aviso es opcional.
    }
  }, [item]);

  // Cambio de canción: se carga su archivo.
  useEffect(() => {
    if (!ready) return;
    fallbackTried.current = false;
    setError(null);
    setConverting(false);
    if (!current) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      setTime(0);
      setDuration(0);
      return;
    }
    audio.src = audioSrc(current);
    setTime(0);
    setDuration(current.duration ?? 0);
    if (restorePosition.current > 0) {
      audio.currentTime = restorePosition.current;
      setTime(restorePosition.current);
      restorePosition.current = 0;
    }
    if (wantPlay.current) playAudio();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.uid, ready]);

  const goNext = useCallback(
    (auto: boolean) => {
      const before = queueRef.current;
      const { state, ended } = advance(before, auto);
      if (ended && auto && settingsRef.current.endOfQueue === "library" && librarySource.current) {
        // Seguir con la biblioteca al azar: se añade a la cola (lo ya sonado se queda).
        librarySource.current()
          .then((tracks) => {
            const pool = shuffled(tracks);
            if (pool.length === 0) return;
            wantPlay.current = true;
            setQueue((q) => {
              const s = enqueue(q, pool);
              return { ...s, index: q.index + 1 };
            });
          })
          .catch(() => {});
        return;
      }
      if (ended) {
        // Fin de la cola: se para y se deja lista la primera para volver a empezar.
        wantPlay.current = false;
        audio.pause();
        if (before.items.length > 0) setQueue({ ...before, index: 0 });
        if (before.index === 0) audio.currentTime = 0;
        return;
      }
      wantPlay.current = true;
      if (state.items[state.index]?.uid === before.items[before.index]?.uid) {
        // Repetir una (o una cola de una sola canción): mismo archivo, desde el principio.
        audio.currentTime = 0;
        playAudio();
      }
      setQueue(state);
    },
    [audio, playAudio],
  );

  // Eventos del <audio>.
  useEffect(() => {
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onTime = () => {
      setTime(audio.currentTime);
      const now = Date.now();
      if (now - lastSaved.current > 5000) {
        lastSaved.current = now;
        localStorage.setItem(POSITION_KEY, String(Math.floor(audio.currentTime)));
      }
    };
    const onDuration = () => {
      if (Number.isFinite(audio.duration)) setDuration(audio.duration);
    };
    const onEnded = () => {
      if (sleepRef.current?.kind !== "track") return goNext(true);
      // Temporizador "al acabar la canción": se para con la siguiente ya preparada.
      setSleepTimer(null);
      wantPlay.current = false;
      const before = queueRef.current;
      const { state, ended } = advance(before, true);
      const next = ended ? { ...before, index: 0 } : state;
      if (next.items[next.index]?.uid === before.items[before.index]?.uid) audio.currentTime = 0;
      localStorage.setItem(POSITION_KEY, "0");
      setQueue(next);
    };
    const onError = () => {
      const q = queueRef.current;
      const track = q.items[q.index]?.track;
      if (!track || !audio.getAttribute("src")) return;
      if (fallbackTried.current) {
        setConverting(false);
        setError(`No se puede reproducir «${track.title}».`);
        if (wantPlay.current && q.items.length > 1) setTimeout(() => goNext(false), 1500);
        return;
      }
      // El sistema no sabe leer este formato (p. ej. ALAC en Windows): se convierte a AAC.
      fallbackTried.current = true;
      setConverting(true);
      const uid = q.items[q.index].uid;
      const at = audio.currentTime;
      fallbackFile(track.path)
        .then((path) => {
          const now = queueRef.current;
          if (now.items[now.index]?.uid !== uid) return;
          setConverting(false);
          audio.src = audioSrc(path);
          if (at > 0) audio.currentTime = at;
          if (wantPlay.current) playAudio();
        })
        .catch((err) => {
          setConverting(false);
          setError(String(err));
        });
    };
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("durationchange", onDuration);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onError);
    return () => {
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("durationchange", onDuration);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("error", onError);
    };
  }, [audio, goNext]);

  const toggle = useCallback(() => {
    if (!queueRef.current.items[queueRef.current.index]) return;
    // Durante el fundido de salida el audio aún suena pero ya se quiere en pausa: se reanuda.
    if (audio.paused || !wantPlay.current) start();
    else {
      wantPlay.current = false;
      localStorage.setItem(POSITION_KEY, String(Math.floor(audio.currentTime)));
      if (settingsRef.current.fade) {
        // Fundido de salida; si entretanto se ha vuelto a dar al play, no se pausa.
        animate("fade", 0, FADE_OUT).then(() => {
          if (!wantPlay.current) audio.pause();
        });
      } else audio.pause();
    }
  }, [audio, start, animate]);

  // Temporizador por tiempo: baja el volumen poco a poco y pausa. Se mira también con cada avance del
  // audio, porque con la ventana oculta el sistema puede retrasar los intervalos.
  useEffect(() => {
    if (sleepTimer?.kind !== "time") {
      if (sleepNow.current < 1) animate("sleep", 1, FADE_IN);
      return;
    }
    const check = () => {
      const remaining = sleepRemaining(sleepTimer) ?? 0;
      cancelAnimationFrame(animations.current.sleep);
      sleepNow.current = sleepVolume(remaining);
      if (remaining === 0) {
        wantPlay.current = false;
        localStorage.setItem(POSITION_KEY, String(Math.floor(audio.currentTime)));
        audio.pause();
        // Ya en pausa: el volumen queda listo para la próxima vez.
        sleepNow.current = 1;
        setSleepTimer(null);
      }
      applyVolume();
    };
    check();
    const id = setInterval(check, 250);
    audio.addEventListener("timeupdate", check);
    return () => {
      clearInterval(id);
      audio.removeEventListener("timeupdate", check);
    };
  }, [sleepTimer, audio, animate, applyVolume]);

  const prev = useCallback(() => {
    if (audio.currentTime > RESTART_AFTER) {
      audio.currentTime = 0;
      return;
    }
    const q = queueRef.current;
    const state = back(q);
    if (state === q) audio.currentTime = 0;
    else {
      wantPlay.current = !audio.paused || wantPlay.current;
      setQueue(state);
    }
  }, [audio]);

  const seek = useCallback(
    (t: number) => {
      audio.currentTime = t;
      setTime(t);
    },
    [audio],
  );

  /** Segundo exacto que suena ahora (`time` solo cambia unas cuatro veces por segundo). */
  const position = useCallback(() => audio.currentTime, [audio]);

  // Teclado: espacio para pausar (si no se está escribiendo). Las teclas multimedia, con Media Session.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat || isTyping(e.target)) return;
      // Con modificadores es otro atajo (p. ej. el global de pausa).
      if (e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
      if (!queueRef.current.items.length) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  useEffect(() => {
    const ms = navigator.mediaSession;
    if (!ms) return;
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ["play", () => start()],
      ["pause", () => toggle()],
      ["previoustrack", () => prev()],
      ["nexttrack", () => goNext(false)],
      ["seekto", (d) => d.seekTime != null && seek(d.seekTime)],
    ];
    for (const [action, handler] of handlers) {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Acción no soportada por este WebView.
      }
    }
  }, [start, toggle, prev, goNext, seek]);

  useEffect(() => {
    const ms = navigator.mediaSession;
    if (!ms || typeof MediaMetadata === "undefined") return;
    ms.metadata = current
      ? new MediaMetadata({
          title: current.title,
          artist: trackArtist(current),
          album: current.album ?? "",
          artwork: [{ src: coverSrc(current) }],
        })
      : null;
  }, [current]);

  /** Acciones que cambian la cola y empiezan a sonar. */
  const playNow = (fn: (q: QueueState) => QueueState) => {
    const next = fn(queueRef.current);
    if (next === queueRef.current) return;
    wantPlay.current = true;
    if (next.items[next.index]?.uid === queueRef.current.items[queueRef.current.index]?.uid) {
      audio.currentTime = 0;
      playAudio();
    }
    setQueue(next);
  };

  return {
    queue: queue.items,
    index: queue.index,
    current,
    playing,
    time,
    position,
    duration,
    volume,
    muted,
    converting,
    error,
    shuffle: queue.shuffle,
    repeat: queue.repeat,
    toggle,
    prev,
    next: () => goNext(false),
    seek,
    setVolume: (v: number) => {
      setVolumeState(v);
      setMuted(false);
    },
    toggleMute: () => setMuted((m) => !m),
    toggleShuffle: () => setQueue((q) => setShuffle(q, !q.shuffle)),
    cycleRepeat: () => setQueue((q) => ({ ...q, repeat: cycleRepeat(q.repeat) })),
    /** Sustituye la cola. `shuffle` true = botón "Aleatorio". */
    play: (tracks: Track[], startAt?: number, shuffle?: boolean) =>
      playNow((q) => playTracks(q, tracks, startAt, shuffle)),
    playNext: (tracks: Track[]) => {
      const empty = queueRef.current.items.length === 0;
      setQueue((q) => enqueue(q, tracks, true));
      if (empty) wantPlay.current = true;
    },
    add: (tracks: Track[]) => {
      const empty = queueRef.current.items.length === 0;
      setQueue((q) => enqueue(q, tracks));
      if (empty) wantPlay.current = true;
    },
    jump: (i: number) => playNow((q) => jump(q, i)),
    remove: (uid: number) => setQueue((q) => remove(q, uid)),
    move: (from: number, to: number) => setQueue((q) => move(q, from, to)),
    clear: () => setQueue(clear),
    /** Temporizador de apagado (null = quitado). */
    sleepTimer,
    setSleepTimer,
    /** Una canción editada: datos nuevos en la cola y, si está sonando, se sigue con el archivo nuevo. */
    update: (track: Track) => {
      const q = queueRef.current;
      if (!q.items.some((i) => i.track.path === track.path)) return;
      setQueue((s) => ({
        ...s,
        items: s.items.map((i) =>
          i.track.path === track.path ? { ...i, track: { ...track, folder: i.track.folder } } : i,
        ),
      }));
      // La copia convertida no cambia: solo hay que recargar si suena el archivo original.
      if (q.items[q.index]?.track.path !== track.path || fallbackTried.current || !audio.getAttribute("src")) return;
      const at = audio.currentTime;
      audio.src = audioSrc(track);
      if (at > 0) audio.currentTime = at;
      if (wantPlay.current) playAudio();
    },
    /** Quita de la cola una canción que ya no está en el disco. */
    removePath: (path: string) =>
      setQueue((q) => q.items.filter((i) => i.track.path === path).reduce((s, i) => remove(s, i.uid), q)),
    settings,
    setSettings: (patch: Partial<PlayerSettings>) => setSettingsState((s) => ({ ...s, ...patch })),
    /** Sonoridad de la canción actual (LUFS), si ya se ha medido. */
    loudness: current ? loudness[current.path] : undefined,
    /** Ganancia que se aplica ahora a la canción actual (1 = sin cambio). */
    gain: targetGain,
    /** Para "al acabar la cola, seguir con la biblioteca". */
    setLibrarySource: (fn: (() => Promise<Track[]>) | null) => {
      librarySource.current = fn;
    },
    /** Reproduce archivos sueltos (historial, descargas terminadas). */
    playFiles: async (paths: string[]) => {
      const tracks = await readTracks(paths);
      if (tracks.length === 0) throw new Error("No encuentro el archivo. Puede que lo hayas movido o borrado.");
      playNow((q) => playTracks(q, tracks, 0, false));
    },
  };
}
