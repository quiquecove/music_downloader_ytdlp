import type { Track } from "./library";

/**
 * Cola de reproducción, sin efectos (el `<audio>` vive en usePlayer.ts).
 *
 * `items` es el orden en que van a sonar, el que se ve y se edita. Con el aleatorio activo se
 * baraja lo que queda por sonar y se guarda el orden original para poder volver a él.
 */
export type Repeat = "off" | "all" | "one";

export interface QueueItem {
  uid: number;
  track: Track;
}

export interface QueueState {
  items: QueueItem[];
  /** Posición de la canción actual (-1 = nada). */
  index: number;
  shuffle: boolean;
  repeat: Repeat;
  /** Orden antes de barajar (uids), para recuperarlo al quitar el aleatorio. */
  original: number[] | null;
}

export const EMPTY_QUEUE: QueueState = { items: [], index: -1, shuffle: false, repeat: "off", original: null };

let nextUid = 1;
/** Tras restaurar una cola guardada, para no repetir uids. */
export function reserveUids(items: QueueItem[]) {
  nextUid = Math.max(nextUid, ...items.map((i) => i.uid + 1));
}
const toItems = (tracks: Track[]): QueueItem[] => tracks.map((track) => ({ uid: nextUid++, track }));

export function shuffled<T>(list: T[], random = Math.random): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Sustituye la cola por `tracks` y empieza por `start`. `shuffle` fuerza el aleatorio (true: el
 * botón "Aleatorio" de un disco o de toda la biblioteca) o lo quita (false); si no se indica, se
 * respeta el modo actual.
 */
export function playTracks(
  s: QueueState,
  tracks: Track[],
  start?: number,
  shuffle?: boolean,
  random = Math.random,
): QueueState {
  const items = toItems(tracks);
  if (items.length === 0) return s;
  const on = shuffle ?? s.shuffle;
  if (!on) return { ...s, items, index: Math.min(start ?? 0, items.length - 1), shuffle: false, original: null };
  const original = items.map((i) => i.uid);
  if (start == null) return { ...s, items: shuffled(items, random), index: 0, shuffle: true, original };
  const first = items[start];
  const rest = items.filter((_, i) => i !== start);
  return { ...s, items: [first, ...shuffled(rest, random)], index: 0, shuffle: true, original };
}

/** Añade al final de la cola o, con `next`, justo después de la canción actual. */
export function enqueue(s: QueueState, tracks: Track[], next = false): QueueState {
  const added = toItems(tracks);
  if (added.length === 0) return s;
  const at = next ? s.index + 1 : s.items.length;
  const items = [...s.items.slice(0, at), ...added, ...s.items.slice(at)];
  let original = s.original;
  if (original) {
    const uids = added.map((i) => i.uid);
    const cur = s.items[s.index]?.uid;
    const pos = next && cur != null ? original.indexOf(cur) + 1 : original.length;
    original = [...original.slice(0, pos), ...uids, ...original.slice(pos)];
  }
  return { ...s, items, index: s.index < 0 ? 0 : s.index, original };
}

export function remove(s: QueueState, uid: number): QueueState {
  const pos = s.items.findIndex((i) => i.uid === uid);
  if (pos < 0) return s;
  const items = s.items.filter((i) => i.uid !== uid);
  // Si se quita la actual, pasa a sonar la siguiente (misma posición).
  let index = pos < s.index ? s.index - 1 : s.index;
  if (index >= items.length) index = items.length - 1;
  return { ...s, items, index, original: s.original?.filter((u) => u !== uid) ?? null };
}

/** Arrastrar una canción de `from` a `to` (posiciones en `items`). La actual sigue siendo la actual. */
export function move(s: QueueState, from: number, to: number): QueueState {
  if (from === to || from < 0 || from >= s.items.length || to < 0 || to >= s.items.length) return s;
  const cur = s.items[s.index]?.uid;
  const items = [...s.items];
  const [it] = items.splice(from, 1);
  items.splice(to, 0, it);
  return { ...s, items, index: cur == null ? s.index : items.findIndex((i) => i.uid === cur) };
}

/** Vacía la cola salvo la canción que está sonando. */
export function clear(s: QueueState): QueueState {
  const cur = s.items[s.index];
  if (!cur) return { ...s, items: [], index: -1, original: s.shuffle ? [] : null };
  return { ...s, items: [cur], index: 0, original: s.shuffle ? [cur.uid] : null };
}

export function setShuffle(s: QueueState, on: boolean, random = Math.random): QueueState {
  if (on === s.shuffle) return s;
  const played = s.items.slice(0, s.index + 1);
  const rest = s.items.slice(s.index + 1);
  if (on) {
    return { ...s, shuffle: true, original: s.items.map((i) => i.uid), items: [...played, ...shuffled(rest, random)] };
  }
  // Lo que queda por sonar vuelve a su orden original; lo añadido sin orden conocido, al final.
  const order = new Map((s.original ?? []).map((uid, i) => [uid, i]));
  const pos = (i: QueueItem) => order.get(i.uid) ?? Number.MAX_SAFE_INTEGER;
  const restored = [...rest].sort((a, b) => pos(a) - pos(b));
  return { ...s, shuffle: false, original: null, items: [...played, ...restored] };
}

export const cycleRepeat = (r: Repeat): Repeat => (r === "off" ? "all" : r === "all" ? "one" : "off");

/**
 * Siguiente canción. `auto` es cuando termina sola (ahí cuenta repetir una). `ended` indica que
 * la cola se ha acabado y hay que parar.
 */
export function advance(s: QueueState, auto: boolean, random = Math.random): { state: QueueState; ended: boolean } {
  if (s.items.length === 0) return { state: s, ended: true };
  if (auto && s.repeat === "one") return { state: s, ended: false };
  if (s.index + 1 < s.items.length) return { state: { ...s, index: s.index + 1 }, ended: false };
  if (s.repeat === "off") return { state: s, ended: true };
  // Vuelta a empezar; con aleatorio, en otro orden.
  if (s.shuffle && s.items.length > 1) {
    return { state: { ...s, items: shuffled(s.items, random), index: 0 }, ended: false };
  }
  return { state: { ...s, index: 0 }, ended: false };
}

export function back(s: QueueState): QueueState {
  if (s.index > 0) return { ...s, index: s.index - 1 };
  if (s.repeat === "all" && s.items.length > 0) return { ...s, index: s.items.length - 1 };
  return s;
}

export function jump(s: QueueState, index: number): QueueState {
  return index >= 0 && index < s.items.length ? { ...s, index } : s;
}

// --- Persistencia -------------------------------------------------------------------------

const KEY = "player";

export function loadQueue(): QueueState {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!raw || !Array.isArray(raw.items)) return EMPTY_QUEUE;
    const items: QueueItem[] = raw.items.filter(
      (i: QueueItem) => Number.isInteger(i?.uid) && typeof i?.track?.path === "string",
    );
    reserveUids(items);
    const index = Number.isInteger(raw.index) ? Math.min(Math.max(raw.index, -1), items.length - 1) : -1;
    return {
      items,
      index: items.length > 0 ? Math.max(index, 0) : -1,
      shuffle: raw.shuffle === true,
      repeat: raw.repeat === "all" || raw.repeat === "one" ? raw.repeat : "off",
      original: Array.isArray(raw.original) ? raw.original.filter(Number.isInteger) : null,
    };
  } catch {
    return EMPTY_QUEUE;
  }
}

export function saveQueue(s: QueueState) {
  localStorage.setItem(KEY, JSON.stringify(s));
}
